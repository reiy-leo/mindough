/**
 * 合并意思重叠的类型（Rei 2026-12-07 同意的方案，docs/MULTI-TYPE.md「合并重叠的类型」）。规则表，逻辑在 category-overlap.ts。
 *
 * 每条规则：留下哪个（target 名字 + keepId 固定 id），哪些并进来（固定 id + 名字）。名字比较去空格、不分大小写，
 * Rei 自己建的同名类型也算。留下的那个永远是固定 id：本机没有就按原定义补上，这样每台设备算出来的是同一行。
 *
 * - 餐饮 → 饮食：餐饮记的是吃饭花的钱，饮食本来就管一日三餐、零食、外卖；「餐厅」是资料库（记哪家店），不是类型，不动。
 * - 采购 → 购物：留收支类别那个「购物」（8002 段），它默认在「支出」组。
 * - 娱乐 → 玩乐；医疗 → 健康（服药单独保留）；理财收益 → 理财。
 * - 教育 → 学习：「课程」是资料库（记哪门课），不是类型，不动。
 * - 读书 → 书籍、观影 → 影视：没有叫这两个名字的固定类型，原来的「读书」「观影」那一行（8001 段）改名留下。
 * - 人情、社交都留，不在这里。
 */
import { FORMER_BUILTIN_CATEGORY_IDS as F } from './builtin-checkin-categories';

const mid = (n: number) => `00000000-0000-7000-8002-${String(n).padStart(12, '0')}`;

export interface OverlapRule {
  /** 留下的名字（中文原名）。 */
  target: string;
  /** 留下的那一行的固定 id。 */
  keepId: string;
  /** 并进来的固定 id。 */
  fromIds: readonly string[];
  /** 并进来的名字（中文原名）。 */
  fromNames: readonly string[];
}

export const OVERLAP_RULES: readonly OverlapRule[] = [
  { target: '饮食', keepId: F.diet, fromIds: [mid(1)], fromNames: ['餐饮'] },
  { target: '购物', keepId: mid(3), fromIds: [F.shopping], fromNames: ['采购'] },
  { target: '玩乐', keepId: F.fun, fromIds: [mid(5)], fromNames: ['娱乐'] },
  { target: '健康', keepId: F.health, fromIds: [mid(6)], fromNames: ['医疗'] },
  { target: '学习', keepId: F.study, fromIds: [mid(7)], fromNames: ['教育'] },
  { target: '理财', keepId: F.finance, fromIds: [mid(12)], fromNames: ['理财收益'] },
  { target: '书籍', keepId: F.reading, fromIds: [], fromNames: ['读书'] },
  { target: '影视', keepId: F.watch, fromIds: [], fromNames: ['观影'] },
];

/** 留下的那些固定 id：同名合并时它们排在别的前面（categories.ts survivorOrder），和这里的迁移挑法一致。 */
export const OVERLAP_KEEP_IDS: ReadonlySet<string> = new Set(OVERLAP_RULES.map((r) => r.keepId));

/** 原内置的类型里被并掉的（采购）：老数据还指着、本机又没有这一行时，补成并进去的墓碑，不补成活的（Store.reviveFormerCategories）。 */
export const RETIRED_FORMER_CATEGORY_IDS: Readonly<Record<string, string>> = { [F.shopping]: mid(3) };
