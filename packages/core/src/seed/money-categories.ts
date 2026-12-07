/**
 * 收支类别（Rei 2026-12-06「是用现在的类型，补充现在的类型，添加收支类别」，docs/MONEY.md）。
 *
 * 收支类别就是普通的类型：能改名、换图标颜色、换分组、改档、设成不显示、归档，和自己建的一样，不锁定。
 * - 新的 id 固定（UUIDv7 格式、时间戳 0，第四段 8002，和原来内置的 8001 分开），两台设备各自补出来的是同一行，按 LWW 合并。
 * - 时间戳是内置戳：云端或别的设备上任何真改动（改名、删掉）都比它新，拉下来就盖掉它。
 * - 默认分组是两个固定的分组「支出」「收入」（category-prefs.ts CATEGORY_GROUPS 里的 expense / income）。
 * - 每台设备只补一次（Store.seedMoneyCategoriesOnce，本机标记 money_categories_seeded）。
 * - 图标都在客户端 lib/icons.ts 的 TYPE_ICONS 里（Lucide）。
 * - 名字存中文原名，界面用 dataLabel 按当前语言显示。
 *
 * 2026-12-07 合并重叠类型（Rei 同意，category-overlap.ts）：餐饮、娱乐、医疗、教育、理财收益不再新建，
 * 这几个 key 改指原来就有的饮食、玩乐、健康、学习、理财（原内置的 27 个之一，8001 段）；本机没有那一行时按原定义补上。
 * 它们的默认分组照旧（身体、爱好、学习和工作、生活），不挪进「支出」「收入」：成本页按任务的第一个类型算，不看分组。
 * 被并掉的五个 8002 id 永不复用，老数据里指着它们的顺着 merged_into 找到留下的（RETIRED_MONEY_CATEGORY_IDS）。
 */
import type { Category } from '../types';
import { FORMER_BUILTIN_CATEGORY_IDS as F, formerBuiltinCategory } from './builtin-checkin-categories';

const mid = (n: number) => `00000000-0000-7000-8002-${String(n).padStart(12, '0')}`;

export type MoneyGroup = 'expense' | 'income';

/** 新建的收支类别：[n, key, 名称, lucide 图标, 颜色, 分组]。n 是 id 的序号，空出来的 1、5、6、7、12 是并掉的，永不复用。 */
const SEED = [
  [2, 'transport', '交通', 'bus', '#32ade6', 'expense'],
  [3, 'shopping', '购物', 'shopping-bag', '#f5a623', 'expense'],
  [4, 'housing', '居住', 'home', '#a2845e', 'expense'],
  [8, 'gift', '人情', 'gift', '#e0569b', 'expense'],
  [9, 'other-expense', '其他支出', 'receipt', '#7a8a99', 'expense'],
  [10, 'salary', '工资', 'banknote', '#34c759', 'income'],
  [11, 'bonus', '奖金', 'award', '#c69c2b', 'income'],
  [13, 'other-income', '其他收入', 'coins', '#4caf50', 'income'],
] as const;

/** 指向原来就有的类型的收支 key（2026-12-07 合并后）：key → 原内置类型的 id。 */
const KEPT = {
  food: F.diet,
  entertainment: F.fun,
  medical: F.health,
  education: F.study,
  investment: F.finance,
} as const;

type SeedKey = (typeof SEED)[number][1] | keyof typeof KEPT;

/** 并掉的收支类别（2026-12-06 补过、2026-12-07 并进保留的类型）：旧 id → 留下的那个 id。id 永不复用。 */
export const RETIRED_MONEY_CATEGORY_IDS: Readonly<Record<string, string>> = {
  [mid(1)]: F.diet, // 餐饮 → 饮食
  [mid(5)]: F.fun, // 娱乐 → 玩乐
  [mid(6)]: F.health, // 医疗 → 健康
  [mid(7)]: F.study, // 教育 → 学习
  [mid(12)]: F.finance, // 理财收益 → 理财
};
/** 并掉之前的名字（迁移按名字认，Rei 自己建的同名也算）：旧 id → 名字。 */
export const RETIRED_MONEY_CATEGORY_NAMES: Readonly<Record<string, string>> = {
  [mid(1)]: '餐饮',
  [mid(5)]: '娱乐',
  [mid(6)]: '医疗',
  [mid(7)]: '教育',
  [mid(12)]: '理财收益',
};

/** 收支类别的 id（key → id）。并掉的 key 指向留下的类型。 */
export const MONEY_CATEGORY_IDS = {
  ...Object.fromEntries(SEED.map(([n, key]) => [key, mid(n)])),
  ...KEPT,
} as Record<SeedKey, string>;

/** 新建的收支类别的定义（8002 段，按这个顺序补）。 */
export const MONEY_CATEGORIES: readonly Category[] = SEED.map(([n, , name, icon, color]) => ({
  id: mid(n),
  updated_at: '0000000000000-0000-builtin',
  deleted: false,
  name,
  icon,
  color,
  builtin: false,
  hidden: false,
  // 顺序沿用 2026-12-06 补的时候（第 n 个是 99 + n），老设备上已有的行和新补的一样
  sort: 99 + n,
  merged_into: null,
  note: '',
}));

/** 收支要用到、本机没有就按原定义补上的原内置类型（饮食、玩乐、健康、学习、理财）。 */
export const MONEY_KEPT_CATEGORIES: readonly Category[] = Object.values(KEPT).map((id) => ({ ...formerBuiltinCategory(id)! }));

/** 收支类别的默认分组（id → 支出 / 收入）。用户换过组的存偏好 category.groups，不改这里。只含 8002 段新建的。 */
export const MONEY_CATEGORY_GROUPS: Record<string, MoneyGroup> = Object.fromEntries(SEED.map(([n, , , , , g]) => [mid(n), g]));

/** 演示数据要用到的几个（key → id）。 */
export const moneyCategoryId = (key: SeedKey): string => MONEY_CATEGORY_IDS[key];
