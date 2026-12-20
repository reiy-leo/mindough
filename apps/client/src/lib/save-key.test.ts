// @vitest-environment happy-dom
/** ⌘S / Ctrl+S 立即同步（Rei 2026-12-20，lib/save-key）：认键、先存正文、再同步、toast 说状态。 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@mindough/core';
import './i18n';
import { createSaveKeyHandler, isSaveShortcut, saveKeyGate, saveKeyLabel, saveKeyResult, type SaveKeyDeps } from './save-key';
import { createLiveSaver, flushPendingEdits, onPageHide } from './live-save';
import { statusZh, type AccountState } from './account';
import type { SyncView } from './sync';
import type { TapSyncToast } from './tab-sync';

setLocale('zh');
const IN: AccountState = { status: 'in', user: { email: 'a@b.c' } as never };
const idle: SyncView = { enabled: true, phase: 'idle', lastSyncedAt: null, error: null, needsLogin: false };

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { code: 'KeyS', key: 's', ...init });

describe('isSaveShortcut', () => {
  it('Mac 认 ⌘S，不认 Ctrl+S', () => {
    expect(isSaveShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSaveShortcut(key({ metaKey: true, ctrlKey: true }), true)).toBe(false);
  });
  it('Windows / Linux 认 Ctrl+S，不认 ⊞/⌘+S', () => {
    expect(isSaveShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSaveShortcut(key({ metaKey: true }), false)).toBe(false);
  });
  it('带 ⌥ / ⇧、别的键、输入法组字中都不算', () => {
    expect(isSaveShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isSaveShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isSaveShortcut(key({ metaKey: true, code: 'KeyF', key: 'f' }), true)).toBe(false);
    expect(isSaveShortcut(key({ metaKey: true, isComposing: true }), true)).toBe(false);
  });
  it('别的键盘布局：按物理键认；没有 code 时看字', () => {
    expect(isSaveShortcut(key({ ctrlKey: true, key: 'ы' }), false)).toBe(true);
    expect(isSaveShortcut(key({ ctrlKey: true, code: '', key: 'S' }), false)).toBe(true);
  });
  it('提示文字', () => {
    expect(saveKeyLabel(true)).toBe('⌘S');
    expect(saveKeyLabel(false)).toBe('Ctrl+S');
  });
});

describe('saveKeyGate', () => {
  it('登录、在线 → 可以同步；正在同步也不拦（引擎排下一轮）', () => {
    expect(saveKeyGate(false, IN, idle, true)).toBeNull();
    expect(saveKeyGate(false, IN, { ...idle, phase: 'syncing' }, true)).toBeNull();
  });
  it('演示模式、没登录：只说原因，不报错，带「去设置」', () => {
    expect(saveKeyGate(true, IN, idle, true)).toEqual({ tone: 'info', message: '演示模式下不同步', toSettings: true });
    expect(saveKeyGate(false, { status: 'out' }, { enabled: false }, true)).toEqual({ tone: 'info', message: '还没登录，登录后才能同步', toSettings: true });
  });
  it('离线、账户还在连接、服务端不可用', () => {
    expect(saveKeyGate(false, IN, idle, false)?.message).toBe('网络不通，稍后自动重试');
    expect(saveKeyGate(false, { status: 'loading' }, { enabled: false }, true)?.message).toBe('账户还在连接，稍后再试');
    expect(saveKeyGate(false, { status: 'unavailable', reason: '没开 wrangler dev。' }, { enabled: false }, true)).toMatchObject({ tone: 'error', message: '同步暂不可用：没开 wrangler dev' });
  });
});

describe('saveKeyResult', () => {
  it('已同步 / 网络不通 / 失败原因带状态码中文说明', () => {
    expect(saveKeyResult({ ...idle, lastSyncedAt: '2026-12-20T13:00:00Z' })).toEqual({ tone: 'success', message: '已同步' });
    expect(saveKeyResult({ ...idle, phase: 'offline' })).toEqual({ tone: 'info', message: '网络不通，稍后自动重试' });
    const err = `502 ${statusZh(502)}`.trim();
    expect(saveKeyResult({ ...idle, phase: 'error', error: err }).message).toBe(`同步失败：${err}`);
    expect(saveKeyResult({ ...idle, phase: 'error', error: '登录已过期（401 未登录），重新登录后继续同步', needsLogin: true })).toMatchObject({ tone: 'error', toSettings: true });
  });
});

function deps(over: Partial<SaveKeyDeps> = {}) {
  const shown: Array<TapSyncToast & { id: number }> = [];
  const dismissed: number[] = [];
  const order: string[] = [];
  let view: SyncView = idle;
  let release: (() => void) | null = null;
  // 像引擎：一轮在跑时再调，拿到的是同一轮（跑完再来一轮也算在里面）
  let running: Promise<void> | null = null;
  const d: SaveKeyDeps = {
    flushEdits: () => order.push('flush'),
    isDemo: () => false,
    account: () => IN,
    view: () => view,
    online: () => true,
    syncNow: vi.fn(() => {
      order.push('sync');
      return (running ??= new Promise<void>((r) => (release = r)));
    }),
    show: (t) => {
      shown.push({ ...t, id: shown.length + 1 });
      return shown.length;
    },
    dismiss: (id) => void dismissed.push(id),
    ...over,
  };
  return {
    d,
    shown,
    dismissed,
    order,
    finish(v: SyncView) {
      view = v;
      release?.();
    },
  };
}

describe('createSaveKeyHandler', () => {
  it('先存正文再同步；「正在同步…」换成「已同步」', async () => {
    const t = deps();
    const press = createSaveKeyHandler(t.d);
    const done = press();
    expect(t.order).toEqual(['flush', 'sync']);
    expect(t.shown.map((s) => s.message)).toEqual(['正在同步…']);
    t.finish({ ...idle, lastSyncedAt: 'x' });
    await done;
    expect(t.dismissed).toEqual([1]);
    expect(t.shown.at(-1)).toMatchObject({ tone: 'success', message: '已同步' });
  });

  it('一轮没跑完又按：照样交给引擎（排下一轮），不弹第二条「正在同步…」，最后只报一次结果', async () => {
    const t = deps();
    const press = createSaveKeyHandler(t.d);
    const a = press();
    const b = press();
    expect(t.d.syncNow).toHaveBeenCalledTimes(2);
    expect(t.order).toEqual(['flush', 'sync', 'flush', 'sync']);
    t.finish({ ...idle, phase: 'offline' });
    await a;
    await b;
    expect(t.shown.map((s) => s.message)).toEqual(['正在同步…', '网络不通，稍后自动重试']);
  });

  it('按住不放（自动重复）不再存、不再同步', async () => {
    const t = deps();
    const press = createSaveKeyHandler(t.d);
    void press();
    void press(true);
    void press(true);
    expect(t.d.syncNow).toHaveBeenCalledTimes(1);
    expect(t.order).toEqual(['flush', 'sync']);
  });

  it('演示模式：正文照样存进本机，不同步，说原因', async () => {
    const t = deps({ isDemo: () => true });
    await createSaveKeyHandler(t.d)();
    expect(t.order).toEqual(['flush']);
    expect(t.d.syncNow).not.toHaveBeenCalled();
    expect(t.shown).toEqual([{ tone: 'info', message: '演示模式下不同步', toSettings: true, id: 1 }]);
  });

  it('没登录：正文照样存，不同步，不报错', async () => {
    const t = deps({ account: () => ({ status: 'out' }), view: () => ({ enabled: false }) });
    await createSaveKeyHandler(t.d)();
    expect(t.order).toEqual(['flush']);
    expect(t.d.syncNow).not.toHaveBeenCalled();
    expect(t.shown[0]).toMatchObject({ tone: 'info', message: '还没登录，登录后才能同步' });
  });

  it('同步失败：报原因（状态码带中文）', async () => {
    const t = deps();
    const done = createSaveKeyHandler(t.d)();
    t.finish({ ...idle, phase: 'error', error: '401 未授权' });
    await done;
    expect(t.shown.at(-1)).toMatchObject({ tone: 'error', message: '同步失败：401 未授权' });
  });
});

describe('键盘 → 存正文 → 同步（接到真的边打边存上）', () => {
  afterEach(() => vi.useRealTimers());
  it('Ctrl+S：排着没存的正文马上存，再调 syncNow；浏览器的「保存网页」被挡掉', async () => {
    vi.useFakeTimers();
    const saved: string[] = [];
    const saver = createLiveSaver(() => saved.push('正文'), { composing: () => false });
    const off = onPageHide(() => saver.flush());
    saver.schedule();
    const order: string[] = [];
    const press = createSaveKeyHandler({
      flushEdits: () => {
        flushPendingEdits();
        order.push(`flush:${saved.length}`);
      },
      isDemo: () => false,
      account: () => IN,
      view: () => idle,
      online: () => true,
      syncNow: async () => void order.push('sync'),
      show: () => 1,
      dismiss: () => {},
    });
    const on = (e: KeyboardEvent) => {
      if (!isSaveShortcut(e, false)) return;
      e.preventDefault();
      void press(e.repeat);
    };
    window.addEventListener('keydown', on, true);
    const ev = new KeyboardEvent('keydown', { code: 'KeyS', key: 's', ctrlKey: true, cancelable: true, bubbles: true });
    document.body.dispatchEvent(ev);
    window.removeEventListener('keydown', on, true);
    off();
    expect(ev.defaultPrevented).toBe(true);
    expect(saved).toEqual(['正文']);
    expect(order).toEqual(['flush:1', 'sync']);
    expect(saver.pending).toBe(false);
    // 取消登记后不再调
    saver.schedule();
    flushPendingEdits();
    expect(saved).toHaveLength(1);
  });
});
