/**
 * 合并意思重叠的类型（Rei 2026-12-07，规则表在 seed/category-overlap.ts，docs/MULTI-TYPE.md「合并重叠的类型」）。纯函数。
 *
 * 和同名合并（categories.ts planCategoryMerges）用同一套搬法：被并的打墓碑、记 merged_into；任务、项目、任务的多类型行
 * 读的时候顺着 merged_into 找到留下的（Store.settleCategories 再把单值改写过去）。这里只多做两件事：
 * 按规则把不同名字的并到一起；留下的那行名字还是规则里的旧名字（读书、观影）就改成新名字（书籍、影视）。
 *
 * 一次性（Store.mergeOverlappingCategoriesOnce，本机标记 category_overlap_v1），但重放安全：
 * - 留下的永远是规则里的固定 id，本机没有就按原定义补上（时间戳照常走 HLC），两台设备各算一遍是同一行、同样的值；
 * - 已经并过的（墓碑）不再算；留下的那行被别的合并并掉了（老客户端同名合并），就顺着 merged_into 用最后留下的；
 * - 同名合并里固定 id 也排最前（survivorOrder），迁移之后才同步到的同名类型照样并进固定的那行，两边挑法不打架。
 * - 留下的那行用户改过名（名字不是规则里的任何一个），名字不动，照样把别的并进去。
 */
import { DEFAULT_CATEGORY_COLOR, normCategoryName, resolveCategoryId } from './categories';
import { OVERLAP_RULES, type OverlapRule } from './seed/category-overlap';
import type { Category } from './types';

export interface OverlapMerge {
  rule: OverlapRule;
  /** 留下的那一行（已经改好名字、不显示、图标颜色）。 */
  survivor: Category;
  /** 留下的这行是不是这次新补的（本机原来没有）。 */
  created: boolean;
  /** 留下的这行要不要写（新补的、改了名、改了不显示…）。 */
  survivorChanged: boolean;
  /** 并进去的（原样，还没打墓碑）。 */
  losers: Category[];
}

/**
 * 按规则算要并哪些。rows 是本机全部类型行（含墓碑），def(id) 给出固定 id 的原定义（本机没有这一行时按它补）。
 * 规则一条一条算，后一条看到的是前一条并完的样子。一条规则里什么都没对上（没有活着的行）就跳过，不补留下的那行。
 */
export function planOverlapMerges(rows: readonly Category[], def: (id: string) => Category | undefined, rules: readonly OverlapRule[] = OVERLAP_RULES): OverlapMerge[] {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  const live = (r: Category | undefined): r is Category => !!r && !r.deleted && !r.merged_into;
  const out: OverlapMerge[] = [];
  for (const rule of rules) {
    const names = new Set([rule.target, ...rule.fromNames].map(normCategoryName));
    const ids = new Set([rule.keepId, ...rule.fromIds]);
    const members = [...byId.values()].filter((r) => live(r) && (ids.has(r.id) || names.has(normCategoryName(r.name))));
    if (!members.length) continue;
    // 留下哪一行：固定 id；它已经被并进别的类型（老客户端的同名合并）就用最后留下的那个
    const sid = resolveCategoryId((x) => byId.get(x), rule.keepId) ?? rule.keepId;
    let survivor = live(byId.get(sid)) ? byId.get(sid)! : undefined;
    let created = false;
    if (!survivor) {
      const base = byId.get(rule.keepId) ?? def(rule.keepId);
      if (!base) continue;
      // 墓碑（没并给别人的）或本机没有：按原定义补活，名字直接用新名字
      survivor = { ...(def(rule.keepId) ?? base), id: rule.keepId, deleted: false, merged_into: null, name: rule.target };
      created = true;
    }
    const before = { ...survivor };
    const losers = members.filter((r) => r.id !== survivor!.id);
    // 名字：还是规则里的名字（旧名或新名）才换成新名字；用户自己改过的名字不动
    if (names.has(normCategoryName(survivor.name)) && survivor.name !== rule.target) survivor.name = rule.target;
    // 不显示：几个都不显示才不显示（有一个在用就别藏起来）；新补的只看被并的
    const pool = created ? losers : [survivor, ...losers];
    survivor.hidden = pool.length > 0 && pool.every((r) => r.hidden);
    // 新补的、或者还是种子原样（内置戳，没人改过）的那行：用户自己建过同名的，图标颜色沿用他的（他挑过）；改过的照留下那行原来的
    if (created || before.updated_at.endsWith('-builtin')) {
      const own = losers.find((r) => normCategoryName(r.name) === normCategoryName(rule.target));
      if (own?.icon) survivor.icon = own.icon;
      if (own?.color && own.color !== DEFAULT_CATEGORY_COLOR) survivor.color = own.color;
    } else if (!survivor.icon) survivor.icon = losers.find((r) => r.icon)?.icon ?? '';
    if (!survivor.note) survivor.note = losers.find((r) => r.note)?.note ?? '';
    const survivorChanged =
      created || before.name !== survivor.name || before.hidden !== survivor.hidden || before.icon !== survivor.icon || before.color !== survivor.color || before.note !== survivor.note;
    byId.set(survivor.id, survivor);
    for (const l of losers) byId.set(l.id, { ...l, deleted: true, merged_into: survivor.id });
    if (!losers.length && !survivorChanged) continue;
    out.push({ rule, survivor, created, survivorChanged, losers });
  }
  return out;
}
