/**
 * 记住窗口大小和位置（设置 → 系统，默认开）。只有桌面 App（macOS / Windows / Linux）有：
 * 关窗口、退出时 Rust 那边（src-tauri/src/window_state.rs）把大小、位置、是否最大化存进应用配置目录的 window.json，
 * 下次启动先摆好再显示窗口。关掉后每次用默认大小在屏幕中间打开。只在这台电脑，不同步。
 * 网页、安卓、iOS 不显示这一项。
 */
import type { Platform } from '../skin/platform';
import { isTauri } from '../store/sqlite-tauri';

/** 截图 / 自查用（同 lib/autostart 的 ?sys=desktop）：网页按桌面 App 的样子显示，开关只改内存里的假值。 */
function previewing(): boolean {
  if (isTauri() || typeof location === 'undefined') return false;
  return new URLSearchParams(location.search).get('sys') === 'desktop';
}
let fake = true;

/** 这台设备显示「记住窗口大小和位置」吗：Tauri 桌面 App，macOS、Windows 或 Linux。 */
export function windowStateSupported(platform: Platform, tauri: boolean = isTauri()): boolean {
  return (tauri || previewing()) && (platform === 'macos' || platform === 'windows' || platform === 'linux');
}

export async function rememberWindow(): Promise<boolean> {
  if (previewing()) return fake;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('window_remember_get');
}

export async function setRememberWindow(on: boolean): Promise<void> {
  if (previewing()) {
    fake = on;
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('window_remember_set', { on });
}
