import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { DEFAULT_RETRY_DELAYS_MS, SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { SyncHttpError, type SyncTransport } from '../src/sync/protocol';

/** 引擎 + 手动计时器：记下每个排上的计时器（毫秒、有没有被清掉），手动触发。 */
async function setup(transport: SyncTransport) {
  const store = await Store.open(new MemoryAdapter(), { deviceId: 'devA' });
  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  const engine = new SyncEngine(store, transport, {
    account: 'rei@example.com',
    debounceMs: 1500,
    timers: {
      set: (fn, ms) => timers.push({ fn, ms, live: true }) - 1,
      clear: (i) => {
        const t = timers[i as number];
        if (t) t.live = false;
      },
    },
  });
  const live = () => timers.filter((t) => t.live);
  return {
    store,
    engine,
    live,
    /** 触发排着的重试（只取 5 秒以上的，防抖是 1.5 秒），等这一轮跑完。 */
    async fireRetry() {
      const t = live().find((x) => x.ms >= 5000);
      if (!t) throw new Error('没有排着的重试');
      t.live = false;
      t.fn();
      await engine.syncNow();
    },
  };
}

describe('同步失败后自动重试（指数退避）', () => {
  it('离线：按 5、15、45 秒，之后每 60 秒再试；成功后从头算', async () => {
    const remote = new MemoryRemote();
    remote.offline = true;
    let pulls = 0;
    const base = remote.transport();
    const transport: SyncTransport = { push: base.push, pull: (c, l) => (pulls++, base.pull(c, l)) };
    const d = await setup(transport);
    await d.engine.syncNow();
    expect(d.engine.snapshot.phase).toBe('offline');
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
      const pending = d.live().filter((t) => t.ms >= 5000);
      expect(pending).toHaveLength(1);
      seen.push(pending[0]!.ms);
      await d.fireRetry();
    }
    expect(seen).toEqual([5000, 15000, 45000, 60000, 60000]);
    expect(pulls).toBe(6);
    // 联网了：下一次重试成功，不再排重试；之后再失败从 5 秒算起
    remote.offline = false;
    await d.fireRetry();
    expect(d.engine.snapshot.phase).toBe('idle');
    expect(d.live().filter((t) => t.ms >= 5000)).toHaveLength(0);
    remote.offline = true;
    await d.engine.syncNow();
    expect(d.live().filter((t) => t.ms >= 5000).map((t) => t.ms)).toEqual([5000]);
    expect(DEFAULT_RETRY_DELAYS_MS).toEqual([5000, 15000, 45000, 60000]);
  });

  it('定时 / 回到前台 / 联网触发的同步顶掉排着的重试，不会多跑一轮', async () => {
    const remote = new MemoryRemote();
    remote.offline = true;
    const d = await setup(remote.transport());
    await d.engine.syncNow();
    expect(d.live().filter((t) => t.ms >= 5000)).toHaveLength(1);
    // 外面触发了一次（还是失败）：旧的重试被清掉，只排一个新的（下一档 15 秒）
    await d.engine.syncNow();
    expect(d.live().filter((t) => t.ms >= 5000).map((t) => t.ms)).toEqual([15000]);
    remote.offline = false;
    await d.engine.syncNow();
    expect(d.live()).toHaveLength(0);
  });

  it('要重新登录（401）不自动重试；5xx 照样重试；stop 后清掉', async () => {
    let status = 401;
    const fail = async () => {
      throw new SyncHttpError(status, `${status}`);
    };
    const d = await setup({ push: fail, pull: fail });
    await d.engine.syncNow();
    expect(d.engine.snapshot.needsLogin).toBe(true);
    expect(d.live()).toHaveLength(0);
    status = 502;
    await d.engine.syncNow();
    expect(d.engine.snapshot.phase).toBe('error');
    expect(d.live().filter((t) => t.ms >= 5000)).toHaveLength(1);
    await d.engine.stop();
    expect(d.live()).toHaveLength(0);
  });

  it('在途的一轮卡住时，后来的触发只排队，不另开一轮；这一轮结束（超时报网络不通）后状态复原并排重试', async () => {
    let release: ((e: unknown) => void) | null = null;
    let calls = 0;
    const remote = new MemoryRemote();
    const base = remote.transport();
    const transport: SyncTransport = {
      push: base.push,
      pull: (c, l) => {
        calls++;
        if (calls === 1) return new Promise((_, rej) => (release = rej));
        return base.pull(c, l);
      },
    };
    const d = await setup(transport);
    const first = d.engine.syncNow();
    for (let i = 0; i < 100 && calls === 0; i++) await new Promise((r) => setTimeout(r, 0));
    expect(d.engine.snapshot.phase).toBe('syncing');
    const second = d.engine.syncNow();
    expect(calls).toBe(1);
    // 客户端的 20 秒超时到了：传输层报网络不通
    release!(new SyncHttpError(0, '网络不通'));
    await first;
    await second;
    expect(d.engine.snapshot.phase).toBe('offline');
    expect(d.live().filter((t) => t.ms >= 5000)).toHaveLength(1);
    await d.fireRetry();
    expect(d.engine.snapshot.phase).toBe('idle');
  });

  it('立即同步（⌘S）顶掉本机写入后排着的 1.5 秒防抖，改动这一轮就推上去', async () => {
    const remote = new MemoryRemote();
    let pushes = 0;
    const base = remote.transport();
    const transport: SyncTransport = { push: (rows) => (pushes++, base.push(rows)), pull: base.pull };
    const d = await setup(transport);
    await d.engine.start();
    await d.engine.syncNow();
    pushes = 0;
    d.store.createTask({ body_md: '刚打的字' });
    expect(d.live().filter((t) => t.ms === 1500)).toHaveLength(1);
    await d.engine.syncNow();
    expect(pushes).toBe(1);
    expect(d.live().filter((t) => t.ms === 1500)).toHaveLength(0);
    expect(d.engine.snapshot.phase).toBe('idle');
    await d.engine.stop();
  });
});
