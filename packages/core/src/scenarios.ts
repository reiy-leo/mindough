/**
 * 使用场景（Rei 2026-12-13，docs/SCENARIOS.md）：同一份数据换个看法。
 *
 * - 场景只是筛选：选几个项目、几个类型，再定没项目的任务显不显示。数据还是生产库那一份，什么都不挪、不删。
 * - 「全部」不筛选，是默认；「演示」是单独的演示库（docs/DEMO-MODE.md），都不存在这里。
 * - 自建场景一个一行同步偏好 `scenario.<场景 id>`，值是 JSON 字符串（名字、项目、类型、没项目的开关），各设备 LWW。
 *   场景 id = "sc-" + UUIDv7，按建的先后排。删场景就给那一行打墓碑。
 * - 每个场景有颜色和图标（Rei 2026-12-14「每个使用场景可以设置颜色和图标，像项目一样」），色板、图标选择和项目同一套。
 *   color 存 #rrggbb，没存（老场景）就按场景 id 从色板挑一个，跟没选过颜色的老项目一样（scenarioColor）；
 *   icon 存不带前缀的 Lucide 图标名，没存或认不出就用新建项目的默认图标 folder。
 * - 现在用哪个场景只记在这台设备上（client lib/scenario.ts），Store 只认 setScenario 给的 id。
 *
 * 一件任务算不算在场景里（scenarioIncludes）：
 * 1. 在选中的项目里，算；
 * 2. 挂了选中的类型（任意一个），算——项目和类型任一命中就显示（取并集）；
 * 3. 都没命中：没项目的任务看「显示没项目的任务」开关（默认开），有项目的不算。
 * 什么都没选、开关开着，就只剩没项目的任务。
 */
import type { Pref } from './types';
import { defaultIconColor, normalizeIconColor } from './icon-color';

export const SCENARIO_PREF_PREFIX = 'scenario.';
export const SCENARIO_ID_PREFIX = 'sc-';
/** 「全部」和「演示」的 id（不进偏好表，只在本机记现在用的哪个时用）。 */
export const ALL_SCENARIO_ID = 'all';
export const DEMO_SCENARIO_ID = 'demo';
/** 场景名最长多少字（超出截掉）。 */
export const SCENARIO_NAME_MAX = 40;
/** 场景没存图标时用的图标：和新建项目的默认一样。 */
export const DEFAULT_SCENARIO_ICON = 'folder';

const LUCIDE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** 图标名收拾：Lucide 名（不带前缀，带了 lucide: 也去掉）原样；空的、认不出的给默认 folder。 */
export function normalizeScenarioIcon(v: unknown): string {
  if (typeof v !== 'string') return DEFAULT_SCENARIO_ICON;
  const s = v.trim().replace(/^lucide:/, '');
  return LUCIDE_NAME.test(s) && s.length <= 40 ? s : DEFAULT_SCENARIO_ICON;
}

/** 场景图标的颜色：存了用存的，没存按 id 挑（同 groupColor）。 */
export function scenarioColor(s: { id?: string; color?: string | null } | null | undefined): string {
  return normalizeIconColor(s?.color) ?? defaultIconColor(s?.id);
}

export interface Scenario {
  id: string;
  name: string;
  /** 选中的项目 id */
  groups: string[];
  /** 选中的类型 id */
  categories: string[];
  /** 显示没项目的任务（默认开） */
  ungrouped: boolean;
  /** 颜色 #rrggbb；null = 没选过，显示时按 id 挑（scenarioColor） */
  color: string | null;
  /** Lucide 图标名（不带前缀），默认 folder */
  icon: string;
}

export type ScenarioPatch = Partial<Omit<Scenario, 'id'>>;

/** 名字收拾：NFKC、去头尾空白、连续空白并成一个、截到 SCENARIO_NAME_MAX。 */
export function normalizeScenarioName(name: string): string {
  return [...name.normalize('NFKC').trim().replace(/\s+/g, ' ')].slice(0, SCENARIO_NAME_MAX).join('');
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : []);

/** 偏好行 → 场景。key 不对、值认不出、名字空的返回 null。 */
export function parseScenario(key: string, value: unknown): Scenario | null {
  if (!key.startsWith(SCENARIO_PREF_PREFIX)) return null;
  const id = key.slice(SCENARIO_PREF_PREFIX.length);
  if (!id.startsWith(SCENARIO_ID_PREFIX)) return null;
  let v: unknown = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const name = typeof o.name === 'string' ? normalizeScenarioName(o.name) : '';
  if (!name) return null;
  return { id, name, groups: ids(o.groups), categories: ids(o.categories), ungrouped: o.ungrouped !== false, color: normalizeIconColor(o.color), icon: normalizeScenarioIcon(o.icon) };
}

/** 场景 → 偏好值（JSON 字符串，不含 id）。颜色没选过就不写 color，图标总写。 */
export function scenarioValue(s: Omit<Scenario, 'id' | 'color' | 'icon'> & { color?: string | null; icon?: string | null }): string {
  const color = normalizeIconColor(s.color);
  return JSON.stringify({
    name: normalizeScenarioName(s.name),
    groups: ids(s.groups),
    categories: ids(s.categories),
    ungrouped: s.ungrouped !== false,
    ...(color ? { color } : {}),
    icon: normalizeScenarioIcon(s.icon),
  });
}

/** 偏好表里的全部自建场景，按建的先后（id 是 UUIDv7，按字符串排就是先后）。 */
export function scenariosOf(prefs: readonly Pick<Pref, 'key' | 'value' | 'deleted'>[]): Scenario[] {
  const out: Scenario[] = [];
  for (const p of prefs) {
    if (p.deleted) continue;
    const s = parseScenario(p.key, p.value);
    if (s) out.push(s);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 任务在不在场景里（规则见文件头）。categoryIds 是任务挂的类型（已经顺着合并找到留下的）；
 * resolve 把场景里存的类型 id 也顺着合并找一遍（类型合并后场景不用改）。
 */
export function scenarioIncludes(
  s: Pick<Scenario, 'groups' | 'categories' | 'ungrouped'>,
  task: { group_id: string | null; categoryIds: readonly string[] },
  resolve: (id: string) => string | null = (id) => id,
): boolean {
  if (task.group_id && s.groups.includes(task.group_id)) return true;
  if (s.categories.length && task.categoryIds.length) {
    const want = new Set<string>();
    for (const c of s.categories) {
      want.add(c);
      const r = resolve(c);
      if (r) want.add(r);
    }
    if (task.categoryIds.some((c) => want.has(c))) return true;
  }
  return !task.group_id && s.ungrouped;
}

/**
 * 在场景里新建任务、又没说放哪儿时，默认放进哪个项目（代定，docs/SCENARIOS.md）：
 * 开着「显示没项目的任务」就不放（和平时一样）；关着就放进场景里第一个还在的项目，免得建完就看不见。
 * 没选项目、或选的都不在了，返回 null；这时由 newTaskCategory 给一个类型。
 */
export function scenarioNewTaskGroup(s: Scenario | null, groupAlive: (id: string) => boolean): string | null {
  if (!s || s.ungrouped) return null;
  return s.groups.find(groupAlive) ?? null;
}

/** 同上，没项目可放时挂场景里第一个还在的类型；开关开着或已经放进了项目返回 null。 */
export function scenarioNewTaskCategory(s: Scenario | null, groupAlive: (id: string) => boolean, categoryAlive: (id: string) => boolean): string | null {
  if (!s || s.ungrouped || scenarioNewTaskGroup(s, groupAlive)) return null;
  return s.categories.find(categoryAlive) ?? null;
}
