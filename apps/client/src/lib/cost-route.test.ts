/** 成本页的地址（Rei 2026-12-06，docs/MONEY.md）：#/cost，别名 #/money；手机上是抽屉里的顶级页、没有页头。 */
import { describe, expect, it } from 'vitest';
import { href, parseHash } from './router';
import { DRAWER_PAGES, HEADERLESS_PAGES } from './mobile-topbar';

describe('成本地址', () => {
  it('#/cost 和 #/money 都打开成本页，链接写 #/cost', () => {
    expect(parseHash('#/cost')).toEqual({ page: 'cost' });
    expect(parseHash('#/money')).toEqual({ page: 'cost' });
    expect(parseHash('#/cost?task=x')).toEqual({ page: 'cost' });
    expect(href({ page: 'cost' })).toBe('#/cost');
  });
  it('手机：抽屉顶级页、不放页头', () => {
    expect(DRAWER_PAGES).toContain('cost');
    expect(HEADERLESS_PAGES).toContain('cost');
  });
});
