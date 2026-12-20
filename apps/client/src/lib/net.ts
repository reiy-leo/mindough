/**
 * 到自家服务器（API_BASE）的请求：统一加超时，手机 app 改走原生网络。
 *
 * 为什么要超时：手机网络偶尔会把请求「吞掉」，fetch 既不成功也不报错，一直挂着。
 * 账户检查和同步都在等这一个请求，挂住了后面的同步就全卡住。
 * 所以每个请求 20 秒内必须收到响应头；读响应体时也一样，20 秒没有新数据就算失败。
 * 超时按网络错误处理（调用方把它当成「网络不通」）。
 * 用 AbortController 手动计时，不用 AbortSignal.timeout，老版本 WebView 没有它。
 *
 * 为什么手机走原生：安卓 WebView 发跨域请求要先发一个 OPTIONS 预检，Worker 日志里见过预检到了、
 * 真正的请求却没到。Tauri 手机端（Android / iOS）改用 @tauri-apps/plugin-http，由 Rust（reqwest）发请求，
 * 不经过 WebView，没有预检。桌面和网页照旧用浏览器的 fetch。只有发往 SERVER_ORIGIN 的请求走原生，
 * 权限也只放了这个地址（src-tauri/capabilities/mobile.json）。
 */
import { isTauri } from '../store/sqlite-tauri';
import { detectPlatform } from '../skin/platform';
import { SERVER_ORIGIN } from './origins';
import { DEFAULT_RETRY_DELAYS_MS } from '@mindough/core';

export const NET_TIMEOUT_MS = 20_000;

export class NetTimeoutError extends Error {
  constructor(ms: number) {
    super(`请求超过 ${Math.round(ms / 1000)} 秒没有响应`); // i18n-ignore：只进控制台，界面上换成「网络不通」
    this.name = 'NetTimeoutError';
  }
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * 给 fetcher 包一层超时：响应头 ms 内要到，响应体每段之间也不能停 ms 以上。
 * 响应体在这里读完，返回一个内容已经在内存里的 Response，调用方再 json() 不会再卡。
 * fetcher 不理 abort（比如一直不返回的假 fetch）也没关系：计时器到了直接报错。
 */
export function withTimeout(fetcher: typeof fetch, ms = NET_TIMEOUT_MS): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const ctrl = new AbortController();
      const outer = init?.signal;
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (err: unknown, res?: Response) => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimeout(timer);
        outer?.removeEventListener('abort', onOuterAbort);
        if (err !== undefined) reject(err);
        else resolve(res!);
      };
      const arm = () => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
          const err = new NetTimeoutError(ms);
          try {
            ctrl.abort(err);
          } catch {
            /* 老 WebView 的 abort() 不收参数 */
          }
          finish(err);
        }, ms);
      };
      function onOuterAbort() {
        ctrl.abort();
        finish(new DOMException('Aborted', 'AbortError'));
      }
      if (outer) {
        if (outer.aborted) return onOuterAbort();
        outer.addEventListener('abort', onOuterAbort);
      }
      arm();
      (async () => {
        const res = await fetcher(input, { ...init, signal: ctrl.signal });
        if (done) return;
        let buf: ArrayBuffer | null = null;
        if (!NULL_BODY.has(res.status)) {
          const reader = res.body?.getReader();
          if (reader) {
            const chunks: Uint8Array[] = [];
            let size = 0;
            for (;;) {
              arm();
              const { done: end, value } = await reader.read();
              if (done) {
                void reader.cancel().catch(() => {});
                return;
              }
              if (end) break;
              chunks.push(value);
              size += value.byteLength;
            }
            const all = new Uint8Array(size);
            let at = 0;
            for (const c of chunks) {
              all.set(c, at);
              at += c.byteLength;
            }
            buf = all.buffer;
          } else {
            buf = await res.arrayBuffer();
          }
        }
        if (done) return;
        finish(undefined, new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers }));
      })().catch((e) => finish(e ?? new Error('fetch failed')));
    });
}

/** Tauri 手机端（Android / iOS）。 */
export function isNativeMobile(): boolean {
  if (!isTauri() || typeof navigator === 'undefined') return false;
  const p = detectPlatform(navigator);
  return p === 'android' || p === 'ios';
}

let nativeFetch: Promise<typeof fetch | null> | null = null;
function loadNativeFetch(): Promise<typeof fetch | null> {
  nativeFetch ??= import('@tauri-apps/plugin-http').then(
    (m) => m.fetch as typeof fetch,
    (e) => {
      console.warn('原生网络插件没加载上，改用 WebView 的 fetch', e);
      return null;
    },
  );
  return nativeFetch;
}

/** 发往自家服务器的请求用哪个 fetch：手机 app 且目标是 SERVER_ORIGIN → 原生；其余 → 浏览器。 */
export const apiFetch: typeof fetch = async (input, init) => {
  const url = urlOf(input);
  if (isNativeMobile() && (url === SERVER_ORIGIN || url.startsWith(`${SERVER_ORIGIN}/`))) {
    const f = await loadNativeFetch();
    if (f) return f(input, init);
  }
  return fetch(input, init);
};

/** 带超时的 apiFetch：同步、账户、登录换会话都用它。 */
export const timedApiFetch: typeof fetch = withTimeout(apiFetch);

/** 失败后隔多久再试：5 秒、15 秒、45 秒，之后每 60 秒，和同步引擎用同一组（core DEFAULT_RETRY_DELAYS_MS）。 */
export function retryDelay(attempt: number, delays: readonly number[] = DEFAULT_RETRY_DELAYS_MS): number {
  return delays[Math.min(Math.max(attempt, 0), delays.length - 1)]!;
}
