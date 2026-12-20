/**
 * ⌘S / Ctrl+S 立即同步（Rei 2026-12-20「电脑端 cmd+s或者ctrl+s就立即同步，显示同步的状态」）。
 * - Mac（和 iPad 外接键盘）按 ⌘S，Windows / Linux 按 Ctrl+S；不带 ⌥ ⇧，输入法组字时不算。
 * - 在哪都能按，焦点在编辑器、输入框里也算；网页版挡掉浏览器的「保存网页」。按住不放（自动重复）只算一下。
 * - 先把开着的编辑器里没存的正文、打卡描述马上存下（lib/live-save flushPendingEdits），再调 syncNow。
 *   引擎正在同步时不另开一轮：引擎记下「跑完再来一轮」，等整轮跑完再报结果；排着的自动重试、本机写入后的防抖推送都被顶掉。
 * - 用 toast 说状态：先「正在同步…」，跑完换成「已同步」「网络不通，稍后自动重试」或失败原因（状态码带中文说明，如「401 未授权」）。
 * - 演示模式、没登录、同步暂不可用、账户还在连接：只说为什么不同步，不报错（同步暂不可用除外，它本来就是出错）。正文照样存进本机。
 * - 电脑布局才有（桌面 app 和网页的电脑布局）；手机布局不接。
 * 这里放纯判断和流程，App.tsx 接到键盘上。
 */
import type { AccountState } from './account';
import type { SyncView } from './sync';
import { tr } from './i18n';
import { imeBusy } from './ime';
import { isAppleKeyboard } from '../components/editor/shortcuts';
import { tapSyncResult, type TapSyncToast } from './tab-sync';

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'>;

/** 主键是不是 S：按物理键认（别的键盘布局也认），没有 code 时看 key。 */
const isS = (e: KeyLike) => (e.code ? e.code === 'KeyS' : e.key.toLowerCase() === 's');

/** 这一下是不是 ⌘S（Mac）/ Ctrl+S（别的系统）。 */
export function isSaveShortcut(e: KeyLike, mac: boolean = isAppleKeyboard()): boolean {
  if (imeBusy(e)) return false;
  if (e.altKey || e.shiftKey) return false;
  if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return false;
  return isS(e);
}

/** 提示里显示的快捷键：Mac「⌘S」，别的「Ctrl+S」。 */
export const saveKeyLabel = (mac: boolean = isAppleKeyboard()) => (mac ? '⌘S' : 'Ctrl+S');

/** 按下时能不能同步：null = 可以；否则返回要显示的 toast（只说原因）。正在同步不拦：交给引擎排下一轮。 */
export function saveKeyGate(demo: boolean, account: AccountState, view: SyncView, online: boolean): TapSyncToast | null {
  if (demo) return { tone: 'info', message: tr('演示模式下不同步'), toSettings: true };
  if (account.status === 'out') return { tone: 'info', message: tr('还没登录，登录后才能同步'), toSettings: true };
  if (account.status === 'unavailable') return { tone: 'error', message: tr('同步暂不可用：{reason}', { reason: account.reason.replace(/[。.]$/, '') }), toSettings: true };
  if (!online || account.status === 'offline') return { tone: 'info', message: tr('网络不通，稍后自动重试') };
  if (account.status === 'loading' || !view.enabled) return { tone: 'info', message: tr('账户还在连接，稍后再试') };
  return null;
}

/** 同步跑完后的 toast：连不上网说「网络不通」，其余和手机双击同步一样。 */
export function saveKeyResult(view: SyncView): TapSyncToast {
  if (view.enabled && view.phase === 'offline') return { tone: 'info', message: tr('网络不通，稍后自动重试') };
  return tapSyncResult(view);
}

export interface SaveKeyDeps {
  flushEdits: () => void;
  isDemo: () => boolean;
  account: () => AccountState;
  view: () => SyncView;
  online: () => boolean;
  syncNow: () => Promise<void>;
  /** 弹一条 toast，返回它的 id（换成结果时先关掉「正在同步…」）。 */
  show: (t: TapSyncToast) => number | void;
  dismiss: (id: number) => void;
}

/**
 * 按一下 ⌘S 的流程。返回的处理函数：传 true 表示这一下是按住不放的自动重复（只挡浏览器，不再同步）。
 * 一轮还没跑完又按：照样调 syncNow（引擎记下再来一轮），不再弹第二条「正在同步…」，结果等整轮跑完一起说。
 */
export function createSaveKeyHandler(d: SaveKeyDeps): (repeat?: boolean) => Promise<void> {
  let inFlight: Promise<void> | null = null;
  return (repeat = false) => {
    if (repeat) return inFlight ?? Promise.resolve();
    d.flushEdits();
    const gate = saveKeyGate(d.isDemo(), d.account(), d.view(), d.online());
    if (gate) {
      d.show(gate);
      return Promise.resolve();
    }
    if (inFlight) {
      void d.syncNow();
      return inFlight;
    }
    const id = d.show({ tone: 'info', message: tr('正在同步…') });
    inFlight = d
      .syncNow()
      .catch(() => {})
      .then(() => {
        inFlight = null;
        if (typeof id === 'number') d.dismiss(id);
        d.show(saveKeyResult(d.view()));
      });
    return inFlight;
  };
}
