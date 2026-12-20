/**
 * WinUI 电脑布局收紧（Rei 2026-12-20「字体大小和留白都感觉很大，展示不了多少东西」）：
 * 正文 13、单行任务行 32、控件 28、侧栏项 32、页标题 24，间距用变量收一圈。
 * 后来（同日「加一个紧凑、正常、舒服的选项可以切换，默认是正常」）这套变成界面密度的「紧凑」档：
 * 挂在 [data-skin='winui'][data-layout='desktop'][data-density='compact'] 和三皮肤共用的 [data-layout='desktop'][data-density='compact'] 上；
 * 基础规则写 var(--x, 原值)，正常档和手机拿到的还是原值。三档的整体测试在 density.test.ts。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('../skin/tokens.css');
const skins = read('../skin/skins.css');
const app = read('../styles/app.css');

/** 选择器正好是 sel 的第一条规则的声明体 */
const ruleBody = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
};
const prop = (body: string, name: string) => new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
const px = (v: string | undefined) => (v && /^\d+px$/.test(v) ? parseInt(v, 10) : NaN);

describe('WinUI 电脑布局紧凑档', () => {
  const compact = ruleBody(tokens, "[data-skin='winui'][data-layout='desktop'][data-density='compact']");
  const shared = ruleBody(tokens, "[data-layout='desktop'][data-density='compact']");
  const winui = ruleBody(tokens, "[data-skin='winui']");

  it('正文 13、行高 32、控件 28、侧栏项 32、页标题 24', () => {
    expect(prop(compact, '--fs-body')).toBe('13px');
    expect(prop(compact, '--row-h')).toBe('32px');
    expect(prop(compact, '--ctl-h')).toBe('28px');
    expect(prop(compact, '--nav-h')).toBe('32px');
    expect(prop(compact, '--fs-title')).toBe('24px');
  });

  it('小字不压到 12 以下，点击区不低于 28', () => {
    expect(prop(compact, '--fs-small')).toBeUndefined();
    expect(px(prop(winui, '--fs-small'))).toBeGreaterThanOrEqual(12);
    for (const v of ['--ctl-h', '--segmented-item-h', '--nav-h', '--row-h']) {
      expect(px(prop(compact, v)), v).toBeGreaterThanOrEqual(28);
    }
    expect(px(prop(shared, '--icon-btn'))).toBe(28);
  });

  it('WinUI 手机布局还是原来的尺寸', () => {
    expect(prop(winui, '--fs-body')).toBe('14px');
    expect(prop(winui, '--row-h')).toBe('40px');
    expect(prop(winui, '--ctl-h')).toBe('32px');
    expect(prop(winui, '--nav-h')).toBe('36px');
    expect(prop(winui, '--fs-title')).toBe('28px');
  });

  it('基础规则的后备值是原值，别的皮肤不受影响', () => {
    expect(prop(ruleBody(app, '.page'), 'padding')).toBe('var(--page-pad-top, var(--space-5)) var(--page-pad-x, var(--space-5)) var(--page-pad-bottom, 96px)');
    expect(prop(ruleBody(app, '.icon-btn'), 'height')).toBe('var(--icon-btn, 32px)');
    expect(prop(ruleBody(app, '.add-bar-input'), 'height')).toBe('var(--add-bar-input-h, 34px)');
    expect(prop(ruleBody(app, '.row-meta'), 'max-height')).toBe('var(--row-meta-h, 18px)');
    expect(prop(ruleBody(app, '.section-head'), 'min-height')).toBe('var(--section-head-h, 32px)');
    // 这些变量只在紧凑、舒适两档里赋值（正常档不设，拿后备值）
    for (const v of ['--page-pad-top', '--icon-btn', '--add-bar-input-h', '--row-meta-h', '--section-head-h', '--row-pad-y']) {
      const sets = tokens.match(new RegExp(`${v}:`, 'g'))?.length ?? 0;
      expect(sets, v).toBe(2);
      expect(prop(shared, v), v).toBeDefined();
      expect(skins.includes(`${v}:`), v).toBe(false);
    }
  });

  it('WinUI 写死的 32 / 36 换成变量，手机照旧拿到原值', () => {
    expect(prop(ruleBody(skins, "[data-skin='winui'] .nav-item"), 'height')).toBe('var(--nav-h)');
    expect(prop(ruleBody(skins, "[data-skin='winui'] .btn"), 'height')).toBe('var(--ctl-h)');
    expect(prop(ruleBody(skins, "[data-skin='winui'] .sidebar-search"), 'height')).toBe('var(--ctl-h)');
  });
});
