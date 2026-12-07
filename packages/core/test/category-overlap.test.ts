/**
 * 合并意思重叠的类型（Rei 2026-12-07，category-overlap.ts / seed/category-overlap.ts）：
 * 餐饮 → 饮食、采购 → 购物、娱乐 → 玩乐、医疗 → 健康、教育 → 学习、理财收益 → 理财、读书 → 书籍、观影 → 影视；
 * 人情、社交、服药都留。固定 id 优先、名字去空格不分大小写，自己建的同名也并；一次性、重放安全、两台设备各并一遍结果一样。
 */
import { describe, expect, it } from 'vitest';
import { Store, CATEGORY_OVERLAP_META, MONEY_CATEGORIES_META } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { FORMER_BUILTIN_CATEGORY_IDS as F, formerBuiltinCategory } from '../src/seed/builtin-checkin-categories';
import { MONEY_CATEGORIES } from '../src/seed/money-categories';
import { OVERLAP_RULES } from '../src/seed/category-overlap';
import { planOverlapMerges } from '../src/category-overlap';
import { fillCategory, resolveCategoryId } from '../src/categories';
import { CATEGORY_FREQUENT_PREF } from '../src/category-prefs';
import type { Category } from '../src/types';
import { local, mkTask, withFormerCategories } from './helpers';

const OLD = '0000000000005-0000-old';
const mid = (n: number) => `00000000-0000-7000-8002-${String(n).padStart(12, '0')}`;
/** 2026-12-06 那一版补的 13 个收支类别（n → 名字）。 */
const OLD_MONEY: Record<number, string> = { 1: '餐饮', 2: '交通', 3: '购物', 4: '居住', 5: '娱乐', 6: '医疗', 7: '教育', 8: '人情', 9: '其他支出', 10: '工资', 11: '奖金', 12: '理财收益', 13: '其他收入' };
const oldMoney = (n: number): Category => fillCategory({ id: mid(n), updated_at: '0000000000000-0000-builtin', deleted: false, name: OLD_MONEY[n]!, icon: 'tag', color: '#ff7a45', builtin: false, hidden: false, sort: 99 + n, merged_into: null });
const own = (id: string, name: string, extra: Partial<Category> = {}): Category => fillCategory({ id, updated_at: OLD, deleted: false, name, icon: 'star', color: '#123456', builtin: false, hidden: false, sort: 40, merged_into: null, ...extra });
const task = (id: string, category_id: string) => ({ ...mkTask(id), category_id, checkin_category_id: category_id, updated_at: OLD });

async function open(adapter: MemoryAdapter, deviceId = 'dev1') {
  let t = local(2026, 12, 7, 11).getTime();
  return Store.open(adapter, { deviceId, now: () => new Date((t += 10)) });
}

/**
 * 合并前的老设备：原来内置的 27 个；收支类别补过（标记已记），但「购物」因为 Rei 自己建过同名的被跳过；
 * 另有自己建的「影视」。每个类型挂一件任务。
 */
async function oldDevice(patch: (rows: Category[]) => Category[] = (r) => r) {
  const adapter = await withFormerCategories();
  const rows = patch([...Object.keys(OLD_MONEY).map(Number).filter((n) => n !== 3).map(oldMoney), own('own-shop', '购物', { icon: 'cart', color: '#111111' }), own('own-movie', ' 影视 ')]);
  await adapter.applyRemoteChanges(rows.map((row) => ({ table: 'category' as const, row })));
  const tasks: [string, string][] = [
    ['t-food', mid(1)], ['t-diet', F.diet], ['t-buy', F.shopping], ['t-shop', 'own-shop'], ['t-fun', mid(5)], ['t-play', F.fun], ['t-med', mid(6)], ['t-health', F.health],
    ['t-pill', F.medicine], ['t-edu', mid(7)], ['t-study', F.study], ['t-inv', mid(12)], ['t-fin', F.finance], ['t-read', F.reading], ['t-watch', F.watch], ['t-movie', 'own-movie'],
    ['t-gift', mid(8)], ['t-social', F.social],
  ];
  await adapter.applyRemoteChanges(tasks.map(([id, c]) => ({ table: 'task' as const, row: task(id, c) as never })));
  await adapter.setMeta(MONEY_CATEGORIES_META, '2026-12-06T00:00:00.000Z');
  return adapter;
}

const liveNames = (s: Store) => s.categories(true).map((c) => c.name);
const firstCat = (s: Store, id: string) => s.categoryIdsOfTask(s.get('task', id)!)[0];

describe('合并重叠类型', () => {
  it('老设备打开就并：最终映射、任务跟着搬、读书 / 观影改名、人情 / 社交 / 服药都留', async () => {
    const adapter = await oldDevice();
    const s = await open(adapter);
    expect(await adapter.getMeta(CATEGORY_OVERLAP_META)).toBeTruthy();
    const map: [string, string, string][] = [
      ['t-food', F.diet, '饮食'], ['t-diet', F.diet, '饮食'],
      ['t-buy', mid(3), '购物'], ['t-shop', mid(3), '购物'],
      ['t-fun', F.fun, '玩乐'], ['t-play', F.fun, '玩乐'],
      ['t-med', F.health, '健康'], ['t-health', F.health, '健康'], ['t-pill', F.medicine, '服药'],
      ['t-edu', F.study, '学习'], ['t-study', F.study, '学习'],
      ['t-inv', F.finance, '理财'], ['t-fin', F.finance, '理财'],
      ['t-read', F.reading, '书籍'], ['t-watch', F.watch, '影视'], ['t-movie', F.watch, '影视'],
      ['t-gift', mid(8), '人情'], ['t-social', F.social, '社交'],
    ];
    for (const [t, id, name] of map) {
      expect(firstCat(s, t), t).toBe(id);
      expect(s.category(id)?.name, t).toBe(name);
    }
    for (const gone of ['餐饮', '采购', '娱乐', '医疗', '教育', '理财收益', '读书', '观影']) expect(liveNames(s)).not.toContain(gone);
    // 同一个名字只剩一个
    const names = liveNames(s);
    expect(names.length).toBe(new Set(names).size);
    // 被并的打墓碑、记 merged_into；自己建的「购物」并进收支类别那个，「购物」补出来了，默认在「支出」组（缺口补上）
    expect(s.listAll('category').find((c) => c.id === mid(1))).toMatchObject({ deleted: true, merged_into: F.diet });
    expect(s.listAll('category').find((c) => c.id === 'own-shop')).toMatchObject({ deleted: true, merged_into: mid(3) });
    expect(s.categoryGroup(mid(3))).toBe('expense');
    // 新补的「购物」沿用自己建的那个的图标颜色
    expect(s.category(mid(3))).toMatchObject({ icon: 'cart', color: '#111111', hidden: false });
    // 单值也改写到留下的
    expect(s.get('task', 't-food')!.category_id).toBe(F.diet);
  });

  it('重放安全：再并一遍、重开都不写任何东西', async () => {
    const adapter = await oldDevice();
    const s = await open(adapter);
    await s.flush();
    const before = (await adapter.pendingOutbox(10000)).length;
    expect(s.mergeOverlappingCategories()).toBe(0);
    await s.flush();
    expect((await adapter.pendingOutbox(10000)).length).toBe(before);
    const again = await open(adapter);
    await again.flush();
    expect((await adapter.pendingOutbox(10000)).length).toBe(before);
    expect(await again.mergeOverlappingCategoriesOnce('open')).toBe(0);
    expect(liveNames(again).sort()).toEqual(liveNames(s).sort());
  });

  it('用户改过名的留下那行不改名，照样把别的并进去；都不显示才不显示', async () => {
    const adapter = await oldDevice((rows) => [
      ...rows.map((r) => (r.id === mid(1) ? { ...r, hidden: true } : r.id === mid(5) ? { ...r, hidden: true } : r)),
      { ...formerBuiltinCategory(F.diet)!, name: '吃喝', updated_at: '0000000000009-0000-dev0' },
      { ...formerBuiltinCategory(F.fun)!, hidden: true, updated_at: '0000000000009-0000-dev0' },
    ]);
    const s = await open(adapter);
    expect(s.category(mid(1))?.id).toBe(F.diet);
    expect(s.category(F.diet)).toMatchObject({ name: '吃喝', hidden: false });
    // 娱乐、玩乐都不显示 → 留下的玩乐还是不显示
    expect(s.category(mid(5))?.id).toBe(F.fun);
    expect(s.category(F.fun)?.hidden).toBe(true);
  });

  it('两台设备各自并、再同步：同一套 id、名字，没有重复、没有成环', async () => {
    const remote = new MemoryRemote();
    const dev = async (id: string) => {
      const store = await open(await oldDevice(), id);
      const engine = new SyncEngine(store, remote.transport(), { account: 'rei@example.com', now: () => store.now(), timers: { set: () => 0, clear: () => {} } });
      return { store, sync: () => engine.syncNow() };
    };
    const A = await dev('devA');
    const B = await dev('devB');
    await A.sync();
    await B.sync();
    await A.sync();
    const shape = (s: Store) =>
      s
        .categories(true)
        .map((c) => `${c.id}:${c.name}:${c.hidden}`)
        .sort();
    expect(shape(A.store)).toEqual(shape(B.store));
    for (const s of [A.store, B.store]) {
      for (const c of s.listAll('category')) {
        const to = resolveCategoryId((x) => s.listAll('category').find((r) => r.id === x), c.id)!;
        const row = s.listAll('category').find((r) => r.id === to);
        if (c.merged_into) expect(row && !row.deleted && !row.merged_into, c.id).toBe(true);
      }
      expect(firstCat(s, 't-buy')).toBe(mid(3));
      expect(firstCat(s, 't-movie')).toBe(F.watch);
    }
  });

  it('并完以后才同步到的同名类型（自己建的「购物」）照样并进固定 id 那行', async () => {
    const s = await open(await oldDevice());
    const late = own('late-shop', '购物', { updated_at: '0000000000010-0000-devX', sort: 1 });
    s.applyRemote([{ table: 'category', row: late }, { table: 'task', row: task('t-late', 'late-shop') as never }]);
    expect(s.category('late-shop')?.id).toBe(mid(3));
    expect(firstCat(s, 't-late')).toBe(mid(3));
  });

  it('老数据指着并掉的 id、本机又没有那一行：补成并进去的墓碑，不补成活的', async () => {
    const adapter = new MemoryAdapter();
    await adapter.applyRemoteChanges([
      { table: 'task', row: task('t1', mid(1)) as never },
      { table: 'task', row: task('t2', F.shopping) as never },
    ]);
    const s = await open(adapter);
    expect(s.category(mid(1))?.id).toBe(F.diet);
    expect(s.category(F.diet)?.name).toBe('饮食');
    expect(s.category(F.shopping)?.id).toBe(mid(3));
    expect(liveNames(s)).not.toContain('餐饮');
    expect(liveNames(s)).not.toContain('采购');
  });

  it('「常用」里存着被并掉的 id：算到留下的那个，不重复', async () => {
    const s = await open(await oldDevice());
    s.setPref(CATEGORY_FREQUENT_PREF, [mid(1), F.diet, mid(6)]);
    expect(s.frequentCategoryIds()).toEqual([F.diet, F.health]);
    expect(s.categoryState(F.diet)).toBe('frequent');
  });

  it('新设备空库：打开不并；第一次同步后（或没登录时）补收支类别再并，只做一次', async () => {
    const adapter = new MemoryAdapter();
    const s = await open(adapter);
    expect(await adapter.getMeta(CATEGORY_OVERLAP_META)).toBeFalsy();
    await s.seedMoneyCategoriesOnce('local');
    expect(await s.mergeOverlappingCategoriesOnce('local')).toBe(0);
    expect(await adapter.getMeta(CATEGORY_OVERLAP_META)).toBeTruthy();
    expect(liveNames(s)).toEqual(expect.arrayContaining(['饮食', '玩乐', '健康', '学习', '理财', '购物', '交通', '工资']));
    expect(s.categories(true)).toHaveLength(4 + MONEY_CATEGORIES.length + 5);
  });
});

describe('planOverlapMerges（纯函数）', () => {
  const def = (id: string) => formerBuiltinCategory(id) ?? MONEY_CATEGORIES.find((c) => c.id === id);
  it('什么都没对上就跳过，不补留下的那行', () => {
    expect(planOverlapMerges([own('x', '家')], def)).toEqual([]);
  });
  it('留下的那行已经被老客户端的同名合并并掉了：顺着 merged_into 用最后留下的', () => {
    const rows = [own('own-shop', '购物'), { ...MONEY_CATEGORIES.find((c) => c.id === mid(3))!, deleted: true, merged_into: 'own-shop' }, formerBuiltinCategory(F.shopping)!];
    const plan = planOverlapMerges(rows, def);
    const shop = plan.find((m) => m.rule.target === '购物')!;
    expect(shop.survivor.id).toBe('own-shop');
    expect(shop.losers.map((l) => l.id)).toEqual([F.shopping]);
  });
  it('名字去空格、不分大小写；规则表覆盖 Rei 同意的 8 组', () => {
    expect(OVERLAP_RULES.map((r) => `${r.fromNames.join('/')}→${r.target}`)).toEqual(['餐饮→饮食', '采购→购物', '娱乐→玩乐', '医疗→健康', '教育→学习', '理财收益→理财', '读书→书籍', '观影→影视']);
    const plan = planOverlapMerges([formerBuiltinCategory(F.watch)!, own('m', ' 影视 ')], def);
    expect(plan[0]!.survivor).toMatchObject({ id: F.watch, name: '影视' });
    expect(plan[0]!.losers.map((l) => l.id)).toEqual(['m']);
  });
});
