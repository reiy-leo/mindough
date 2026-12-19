import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, Store, SyncEngine, SyncHttpError } from '@mindough/core';
import { NET_TIMEOUT_MS, NetTimeoutError, apiFetch, isNativeMobile, retryDelay, withTimeout } from './net';
import { TokenSource, httpTransport } from './sync';
import { fetchAccount } from './account';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const future = () => new Date(Date.now() + 3600_000).toISOString();

/** 永不返回的假 fetch：记下收到的 signal。 */
function hangingFetch() {
  const signals: AbortSignal[] = [];
  const f = vi.fn((_u: RequestInfo | URL, init?: RequestInit) => {
    if (init?.signal) signals.push(init.signal);
    return new Promise<Response>(() => {});
  });
  return { f: f as unknown as typeof fetch, signals, calls: () => f.mock.calls.length };
}

describe('请求超时（lib/net.ts）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('默认 20 秒；fetch 一直不返回 → 到点报 NetTimeoutError，并 abort 掉请求', async () => {
    expect(NET_TIMEOUT_MS).toBe(20_000);
    const h = hangingFetch();
    const p = withTimeout(h.f)('https://x/api/me');
    const caught = p.catch((e) => e);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(h.signals[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await caught).toBeInstanceOf(NetTimeoutError);
    expect(h.signals[0]!.aborted).toBe(true);
  });

  it('响应头到了、响应体停住不动 20 秒 → 也超时；一直有数据就不超时', async () => {
    const stalled = (async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"a"'));
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const caught = withTimeout(stalled, 1000)('https://x').catch((e) => e);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await caught).toBeInstanceOf(NetTimeoutError);

    // 每 800 毫秒来一段，总共 4 秒：每段之间没停够 1 秒，不算超时
    const parts = ['{"n":', '1', '2', '3', '}'];
    const slow = (async () =>
      new Response(
        new ReadableStream({
          async pull(c) {
            await new Promise((r) => setTimeout(r, 800));
            const p = parts.shift();
            if (p === undefined) c.close();
            else c.enqueue(new TextEncoder().encode(p));
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;
    const ok = withTimeout(slow, 1000)('https://x');
    await vi.advanceTimersByTimeAsync(5000);
    const res = await ok;
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ n: 123 });
  });

  it('正常响应原样返回（状态、头、内容）；204 没有响应体也行；网络错误原样抛', async () => {
    const res = await withTimeout((async () => json(503, { error: 'x' })) as unknown as typeof fetch)('https://x');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'x' });
    expect((await withTimeout((async () => new Response(null, { status: 204 })) as unknown as typeof fetch)('https://x')).status).toBe(204);
    await expect(withTimeout((async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch)('https://x')).rejects.toBeInstanceOf(TypeError);
  });

  it('调用方自己 abort：马上结束，不等 20 秒', async () => {
    const h = hangingFetch();
    const ctrl = new AbortController();
    const caught = withTimeout(h.f)('https://x', { signal: ctrl.signal }).catch((e) => e);
    ctrl.abort();
    expect((await caught).name).toBe('AbortError');
    expect(h.signals[0]!.aborted).toBe(true);
  });

  it('同步凭据、推拉、/api/me 卡住：20 秒后报网络不通（SyncHttpError 0）/ 离线', async () => {
    const h = hangingFetch();
    const tok = new TokenSource(h.f).get().catch((e) => e);
    await vi.advanceTimersByTimeAsync(NET_TIMEOUT_MS);
    const e1 = await tok;
    expect(e1).toBeInstanceOf(SyncHttpError);
    expect((e1 as SyncHttpError).offline).toBe(true);

    const tokens = new TokenSource((async () => json(200, { url: 'https://x/api/sync', token: 't', expires_at: future() })) as unknown as typeof fetch);
    const pull = httpTransport(tokens, h.f).pull(0, 10).catch((e) => e);
    await vi.advanceTimersByTimeAsync(NET_TIMEOUT_MS);
    expect(((await pull) as SyncHttpError).offline).toBe(true);

    const me = fetchAccount(h.f);
    await vi.advanceTimersByTimeAsync(NET_TIMEOUT_MS);
    expect(await me).toEqual({ status: 'offline' });
  });

  it('同步引擎：卡住的那一轮 20 秒后结束、状态变离线，不挡后面的同步；5 秒后自动重试，网络好了就同步成功', async () => {
    const store = await Store.open(new MemoryAdapter(), { deviceId: 'devA' });
    let hang = true;
    let calls = 0;
    const rows: unknown[] = [];
    const f = (async (url: string) => {
      calls++;
      if (hang) return new Promise<Response>(() => {});
      if (url.endsWith('/token')) return json(200, { url: 'https://x/api/sync', token: 't', expires_at: future() });
      if (url.endsWith('/pull')) return json(200, { rows, cursor: 0, more: false });
      return json(200, { applied: 0 });
    }) as unknown as typeof fetch;
    const engine = new SyncEngine(store, httpTransport(new TokenSource(f), f), { account: 'a@b.c' });
    await engine.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.snapshot.phase).toBe('syncing');
    // 卡着的时候再点「立即同步」：不另发请求
    void engine.syncNow();
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(NET_TIMEOUT_MS);
    expect(engine.snapshot.phase).toBe('offline');
    hang = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(engine.snapshot.phase).toBe('idle');
    expect(engine.snapshot.lastSyncedAt).not.toBeNull();
    await engine.stop();
  });
});

describe('走哪个 fetch', () => {
  it('网页 / 测试环境（不是 Tauri）：不算手机 app，用浏览器 fetch', async () => {
    expect(isNativeMobile()).toBe(false);
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, {}));
    await apiFetch('https://app.mindough.rei8t.dev/api/me');
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('重试间隔：5、15、45 秒，之后一直 60 秒', () => {
    expect([0, 1, 2, 3, 4, 10].map((n) => retryDelay(n))).toEqual([5000, 15000, 45000, 60000, 60000, 60000]);
  });
});
