import { describe, expect, it } from 'vitest';
import { windowStateSupported } from './window-state';

describe('记住窗口大小和位置只在桌面 App 显示', () => {
  it('Tauri macOS / Windows / Linux 显示', () => {
    expect(windowStateSupported('macos', true)).toBe(true);
    expect(windowStateSupported('windows', true)).toBe(true);
    expect(windowStateSupported('linux', true)).toBe(true);
  });
  it('网页、安卓、iOS 不显示', () => {
    expect(windowStateSupported('windows', false)).toBe(false);
    expect(windowStateSupported('linux', false)).toBe(false);
    expect(windowStateSupported('android', true)).toBe(false);
    expect(windowStateSupported('ios', true)).toBe(false);
  });
});
