/**
 * 界面密度（Rei 2026-12-20「加一个紧凑、正常、舒服的选项可以切换，默认是正常」）：设置值、三皮肤三档的尺寸、
 * 手机布局不受影响、设置页的分段控件和九种语言的文案。浏览器里三皮肤 × 三档 × 亮暗的实际效果在 LightVela 截图脚本里量。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DENSITIES, normalizeDensity } from './settings';
import { EN } from '../i18n/en';

const raw = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const read = (p: string) => raw(p).replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('../skin/tokens.css');
const skins = read('../skin/skins.css');
const settingsPage = raw('../pages/Settings.tsx');

const ruleBody = (css: string, sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
};
const prop = (body: string, name: string) => new RegExp(`(?:^|[;{\\s])${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
const px = (v: string | undefined) => (v && /^\d+px$/.test(v) ? parseInt(v, 10) : NaN);

const SKINS = ['apple', 'winui', 'material'] as const;
const block = (skin: string | null, d: 'compact' | 'comfortable') =>
  ruleBody(tokens, `${skin ? `[data-skin='${skin}']` : ''}[data-layout='desktop'][data-density='${d}']`);
/** 各皮肤「正常」档：皮肤自己的原值 */
const normal = (skin: string) => ruleBody(tokens, `[data-skin='${skin}']`);
/** Material 电脑侧栏项、侧栏搜索框、分段按钮写在 skins.css 的后备值里 */
const MATERIAL_NORMAL: Record<string, number> = { '--nav-item-h': 44, '--sidebar-search-h': 48, '--segmented-item-h': 38, '--lib-tab-h': 32, '--nav-section-title-h': 40 };

describe('密度设置值', () => {
  it('三档，默认和认不出来的都当正常', () => {
    expect(DENSITIES).toEqual(['compact', 'normal', 'comfortable']);
    expect(normalizeDensity('compact')).toBe('compact');
    expect(normalizeDensity('comfortable')).toBe('comfortable');
    expect(normalizeDensity(undefined)).toBe('normal');
    expect(normalizeDensity('huge')).toBe('normal');
  });
});

describe('三皮肤三档尺寸', () => {
  it('正常档不设任何密度变量：没有 normal 的规则', () => {
    expect(tokens.includes("data-density='normal'")).toBe(false);
    expect(skins.includes("data-density='normal'")).toBe(false);
  });

  for (const skin of SKINS) {
    it(`${skin}：紧凑 < 正常 < 舒适（正文、页标题、控件、单行任务行）`, () => {
      const c = block(skin, 'compact');
      const f = block(skin, 'comfortable');
      const n = normal(skin);
      for (const v of ['--fs-body', '--fs-title', '--ctl-h', '--row-h']) {
        const base = px(prop(n, v));
        expect(base, `${skin} ${v}`).toBeGreaterThan(0);
        expect(px(prop(c, v)), `${skin} ${v} 紧凑`).toBeLessThan(base);
        expect(px(prop(f, v)), `${skin} ${v} 舒适`).toBeGreaterThan(base);
      }
    });
    it(`${skin}：紧凑档正文不小于 13、点击区不低于 28；舒适档不超过原值的 1.25 倍`, () => {
      const c = block(skin, 'compact');
      const f = block(skin, 'comfortable');
      expect(px(prop(c, '--fs-body'))).toBeGreaterThanOrEqual(13);
      expect(prop(c, '--fs-small')).toBeUndefined();
      for (const v of ['--ctl-h', '--row-h', '--nav-h', '--nav-item-h', '--sidebar-search-h']) {
        const val = prop(c, v);
        if (val) expect(px(val), `${skin} ${v}`).toBeGreaterThanOrEqual(28);
      }
      for (const v of ['--fs-body', '--fs-title', '--ctl-h', '--row-h', '--nav-h']) {
        const val = prop(f, v);
        const base = px(prop(normal(skin), v));
        if (val) expect(px(val) / base, `${skin} ${v}`).toBeLessThanOrEqual(1.25);
      }
    });
  }

  it('Material：电脑侧栏项、侧栏搜索框、分段按钮也跟着收放，后备值是原值', () => {
    expect(prop(ruleBody(skins, "[data-skin='material'] .app-desktop .nav-item"), 'height')).toBe('var(--nav-item-h, 44px)');
    expect(prop(ruleBody(skins, "[data-skin='material'] .sidebar-search"), 'height')).toBe('var(--sidebar-search-h, 48px)');
    expect(prop(ruleBody(skins, "[data-skin='material'] .segmented-item"), 'height')).toBe('var(--segmented-item-h, 38px)');
    expect(prop(ruleBody(skins, "[data-skin='material'] .lib-tab"), 'height')).toBe('var(--lib-tab-h, 32px)');
    expect(prop(ruleBody(skins, "[data-skin='material'] .page-title"), 'font-size')).toBe('var(--fs-title)');
    for (const [v, base] of Object.entries(MATERIAL_NORMAL)) {
      expect(px(prop(block('material', 'compact'), v)), v).toBeLessThan(base);
      expect(px(prop(block('material', 'comfortable'), v)), v).toBeGreaterThan(base);
    }
  });

  it('共用留白：紧凑收、舒适放', () => {
    const c = block(null, 'compact');
    const f = block(null, 'comfortable');
    const pairs: [string, number][] = [['--page-pad-bottom', 96], ['--add-bar-input-h', 34], ['--section-head-h', 32], ['--row-meta-h', 18], ['--icon-btn', 32]];
    for (const [v, base] of pairs) {
      expect(px(prop(c, v)), v).toBeLessThan(base);
      expect(px(prop(f, v)), v).toBeGreaterThan(base);
    }
  });
});

describe('手机布局不变', () => {
  it('密度规则都带 [data-layout=\'desktop\']', () => {
    for (const css of [tokens, skins]) {
      const sels = css.match(/[^{}]*data-density[^{}]*\{/g) ?? [];
      expect(sels.length).toBeGreaterThan(0);
      for (const s of sels) expect(s, s.trim()).toContain("[data-layout='desktop']");
    }
  });
  it('没用 color-mix()', () => {
    const densityCss = tokens.slice(tokens.indexOf("[data-layout='desktop'][data-density='compact']"));
    expect(densityCss.includes('color-mix')).toBe(false);
  });
});

describe('设置 → 外观', () => {
  it('分段控件：紧凑 / 正常 / 舒适，存本机设置 density', () => {
    expect(settingsPage).toMatch(/tr\('界面密度'\)/);
    expect(settingsPage).toMatch(/onChange=\{\(v\) => set\('density', v\)\}/);
    for (const [id, zh] of [['compact', '紧凑'], ['normal', '正常'], ['comfortable', '舒适']])
      expect(settingsPage).toContain(`{ id: '${id}', label: tr('${zh}') }`);
  });
  it('九种语言都有译文', async () => {
    const keys = ['界面密度', '紧凑', '正常', '舒适', '紧凑一屏放得下更多，舒适字和间距更大。只管电脑布局，只在这台设备上'];
    for (const k of keys) expect(EN[k], `en ${k}`).toBeTruthy();
    for (const lang of ['de', 'es', 'fr', 'id', 'ja', 'pt-BR', 'ru']) {
      const { MESSAGES } = (await import(`../i18n/locales/${lang}.ts`)) as { MESSAGES: Record<string, unknown> };
      for (const k of keys) expect(MESSAGES[k], `${lang} ${k}`).toBeTruthy();
    }
  });
});
