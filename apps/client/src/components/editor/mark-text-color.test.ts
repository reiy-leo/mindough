/**
 * 高亮的字色跟着底色：九种高亮用带颜色引用那组 --qt-*，没写颜色的 <mark> 当黄色；
 * 亮暗两套字和底的对比度都 ≥ 4.5:1；高亮里的链接跟高亮同色、带下划线；不用 color-mix（老 Chromium 不认）。
 * 浏览器里的实测在 LightVela 截图脚本（work/mark-text-color/mt.mjs）。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../styles/editor.css', import.meta.url)), 'utf8');
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;

/** 取某个块（:root 或 [data-theme='dark']）里定义的 --<prefix>-<色>，同名的后定义覆盖前面的。 */
function vars(prefix: string, dark: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  const head = dark ? "\\[data-theme='dark'\\]" : ':root';
  for (const m of css.matchAll(new RegExp(`(?:^|\\n)${head}\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const v of m[1]!.matchAll(new RegExp(`--${prefix}-([a-z]+):\\s*(#[0-9a-f]{6})`, 'g'))) out[v[1]!] = v[2]!;
  }
  return out;
}
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe('高亮的字色', () => {
  it('九种高亮各用同色引用的字色 --qt-*', () => {
    for (const c of COLORS) {
      expect(css).toContain(`:is(.ProseMirror, .md) mark[data-color='${c}'] { color: var(--qt-${c}); }`);
    }
  });
  it('没写颜色的高亮（==字== / <mark>）是黄色字', () => {
    const base = css.match(/\.ProseMirror mark,\s*\n\.md mark \{[^}]*\}/)?.[0] ?? '';
    expect(base).toMatch(/background: var\(--hl-yellow\)/);
    expect(base).toMatch(/color: var\(--qt-yellow\)/);
  });
  it('亮暗两套字和底对比 ≥ 4.5:1', () => {
    for (const dark of [false, true]) {
      const hl = vars('hl', dark);
      const qt = vars('qt', dark);
      for (const c of COLORS) {
        expect(hl[c], `${dark ? '暗' : '亮'} --hl-${c}`).toBeTruthy();
        expect(qt[c], `${dark ? '暗' : '亮'} --qt-${c}`).toBeTruthy();
        expect(contrast(hl[c]!, qt[c]!), `${dark ? '暗' : '亮'} ${c}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it('高亮里的链接跟高亮同色、带下划线；胶囊垫不透明底', () => {
    const link = css.match(/:is\(\.ProseMirror, \.md\) mark a\[href\][^{]*\{[^}]*\}/)?.[0] ?? '';
    const inner = css.match(/:is\(\.ProseMirror, \.md\) a\[href\]:not\(\.task-mention\) > mark \{[^}]*\}/)?.[0] ?? '';
    expect(inner).toMatch(/text-decoration: underline/);
    expect(inner).not.toMatch(/color: inherit/);
    expect(link).toMatch(/color: inherit/);
    expect(link).toMatch(/text-decoration: underline/);
    const chip = css.match(/:is\(\.ProseMirror, \.md\) mark \.date-mention,[^{]*\{[^}]*\}/)?.[0] ?? '';
    expect(chip).toMatch(/background-color: var\(--surface\)/);
  });
  it('高亮这几段不用 color-mix', () => {
    const start = css.indexOf('/* ───────── 高亮');
    const end = css.indexOf('/* 编辑器里点竖条换色');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(css.slice(start, end)).not.toMatch(/color-mix\(in /);
  });
});
