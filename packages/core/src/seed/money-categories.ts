/**
 * 收支类别（Rei 2026-12-06「是用现在的类型，补充现在的类型，添加收支类别」，docs/MONEY.md）。
 *
 * 收支类别就是普通的类型：能改名、换图标颜色、换分组、改档、设成不显示、归档，和自己建的一样，不锁定。
 * - id 固定（UUIDv7 格式、时间戳 0，第四段 8002，和原来内置的 8001 分开），两台设备各自补出来的是同一行，按 LWW 合并。
 * - 时间戳是内置戳：云端或别的设备上任何真改动（改名、删掉）都比它新，拉下来就盖掉它。
 * - 默认分组是两个固定的分组「支出」「收入」（category-prefs.ts CATEGORY_GROUPS 里的 expense / income）。
 * - 每台设备只补一次（Store.seedMoneyCategoriesOnce，本机标记 money_categories_seeded）；
 *   库里已经有同名的类型（去首尾空格、不分大小写）就不补那一个，免得同名合并把自己建的那个并掉。
 * - 图标都在客户端 lib/icons.ts 的 TYPE_ICONS 里（Lucide）。
 * - 名字存中文原名，界面用 dataLabel 按当前语言显示。
 * - 「理财」「学习」原来就是类型（原内置的 27 个之一），所以收入里叫「理财收益」，支出里叫「教育」，不撞名。
 */
import type { Category } from '../types';

const mid = (n: number) => `00000000-0000-7000-8002-${String(n).padStart(12, '0')}`;

export type MoneyGroup = 'expense' | 'income';

/** [n, key, 名称, lucide 图标, 颜色, 分组] */
const SEED = [
  [1, 'food', '餐饮', 'soup', '#ff7a45', 'expense'],
  [2, 'transport', '交通', 'bus', '#32ade6', 'expense'],
  [3, 'shopping', '购物', 'shopping-bag', '#f5a623', 'expense'],
  [4, 'housing', '居住', 'home', '#a2845e', 'expense'],
  [5, 'entertainment', '娱乐', 'ticket', '#ff6b9a', 'expense'],
  [6, 'medical', '医疗', 'stethoscope', '#ff453a', 'expense'],
  [7, 'education', '教育', 'school', '#30b0c7', 'expense'],
  [8, 'gift', '人情', 'gift', '#e0569b', 'expense'],
  [9, 'other-expense', '其他支出', 'receipt', '#7a8a99', 'expense'],
  [10, 'salary', '工资', 'banknote', '#34c759', 'income'],
  [11, 'bonus', '奖金', 'award', '#c69c2b', 'income'],
  [12, 'investment', '理财收益', 'chart-line', '#0fa3b1', 'income'],
  [13, 'other-income', '其他收入', 'coins', '#4caf50', 'income'],
] as const;

type SeedKey = (typeof SEED)[number][1];

/** 收支类别的 id（key → id）。 */
export const MONEY_CATEGORY_IDS = Object.fromEntries(SEED.map(([n, key]) => [key, mid(n)])) as Record<SeedKey, string>;

/** 收支类别的定义（按这个顺序补）。 */
export const MONEY_CATEGORIES: readonly Category[] = SEED.map(([n, , name, icon, color], i) => ({
  id: mid(n),
  updated_at: '0000000000000-0000-builtin',
  deleted: false,
  name,
  icon,
  color,
  builtin: false,
  hidden: false,
  sort: 100 + i,
  merged_into: null,
}));

/** 收支类别的默认分组（id → 支出 / 收入）。用户换过组的存偏好 category.groups，不改这里。 */
export const MONEY_CATEGORY_GROUPS: Record<string, MoneyGroup> = Object.fromEntries(SEED.map(([n, , , , , g]) => [mid(n), g]));

/** 演示数据要用到的几个（key → id）。 */
export const moneyCategoryId = (key: SeedKey): string => MONEY_CATEGORY_IDS[key];
