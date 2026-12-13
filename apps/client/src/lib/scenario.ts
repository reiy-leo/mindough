/**
 * 使用场景在这台设备上的状态（Rei 2026-12-13，docs/SCENARIOS.md；规则在 core scenarios.ts）。
 *
 * - 场景定义跟着账户同步（偏好 scenario.<id>）；现在用哪个只记在本机 localStorage `mindough:scenario`
 *   （'all' 或自建场景的 id），每台设备各自选。
 * - 「演示」不是筛选，是单独的演示库：进出演示走 lib/demo-mode.ts 的 switchDemoMode（整页重载）。
 *   演示库里没有自建场景的定义，所以生产库里随时把场景名单抄一份到本机（`mindough:scenario-names`），
 *   演示里打开切换菜单也能列出来、直接切回某个场景。名单里带着每个场景的颜色和图标（Rei 2026-12-14），菜单照样画出来。
 * - 换场景（不含演示）不重载：Store.setScenario 换筛选，界面跟着刷新；Tauri 的设置窗口里换的，告诉主窗口（relay 'scenario'）。
 */
import { useSyncExternalStore } from 'react';
import { ALL_SCENARIO_ID, DEFAULT_SCENARIO_ICON, DEMO_SCENARIO_ID, normalizeIconColor, normalizeScenarioIcon, scenarioColor, type NewTaskInput, type Store } from '@mindough/core';
import { isDemoMode, switchDemoMode } from './demo-mode';
import { onRelay, relay } from './window-relay';

export const SCENARIO_KEY = 'mindough:scenario';
export const SCENARIO_NAMES_KEY = 'mindough:scenario-names';

export interface ScenarioName {
  id: string;
  name: string;
  /** 显示的颜色（#rrggbb，没选过的已经按 id 挑好） */
  color: string;
  /** Lucide 图标名 */
  icon: string;
}

/** 生产库里的场景 → 菜单要的名字、颜色、图标。 */
function namesOf(store: Store): ScenarioName[] {
  return store.scenarios().map((s) => ({ id: s.id, name: s.name, color: scenarioColor(s), icon: s.icon }));
}

function kv(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 本机记着的生产库场景：'all' 或自建场景 id。演示模式下它也留着，离开演示时回到它。 */
export function savedScenarioId(): string {
  const v = kv()?.getItem(SCENARIO_KEY);
  return v && v !== DEMO_SCENARIO_ID ? v : ALL_SCENARIO_ID;
}

function writeSavedScenario(id: string): void {
  kv()?.setItem(SCENARIO_KEY, id || ALL_SCENARIO_ID);
}

/** 本机抄着的场景名单（演示里列菜单用）。 */
export function cachedScenarioNames(): ScenarioName[] {
  try {
    const v = JSON.parse(kv()?.getItem(SCENARIO_NAMES_KEY) ?? '[]') as unknown;
    if (!Array.isArray(v)) return [];
    // 老名单（2026-12-14 以前抄的）没有颜色、图标：颜色按 id 挑，图标 folder，跟生产库里的老场景一样
    return v
      .filter((x): x is { id: string; name: string; color?: unknown; icon?: unknown } => !!x && typeof x.id === 'string' && typeof x.name === 'string')
      .map((x) => ({ id: x.id, name: x.name, color: normalizeIconColor(x.color) ?? scenarioColor({ id: x.id }), icon: x.icon === undefined ? DEFAULT_SCENARIO_ICON : normalizeScenarioIcon(x.icon) }));
  } catch {
    return [];
  }
}

/** 菜单、设置页列的自建场景：生产库直接读，演示里读本机抄的名单。 */
export function listedScenarios(store: Store): ScenarioName[] {
  return isDemoMode() ? cachedScenarioNames() : namesOf(store);
}

/** 这一页现在是哪个：'demo'、'all' 或自建场景 id（场景删了算 'all'）。 */
export function currentScenarioId(store: Store): string {
  if (isDemoMode()) return DEMO_SCENARIO_ID;
  return store.currentScenario()?.id ?? ALL_SCENARIO_ID;
}

/** 跟着 Store 刷新的「现在是哪个」。 */
export function useCurrentScenarioId(store: Store): string {
  return useSyncExternalStore(
    (fn) => store.subscribe(fn),
    () => currentScenarioId(store),
  );
}

/** 页面载入后把本机记着的场景交给 Store（演示库不筛选）；生产库里顺手把名单抄到本机。返回停止函数。 */
export function installScenario(store: Store): () => void {
  if (isDemoMode()) return () => {};
  store.setScenario(savedScenarioId());
  let last = '';
  const save = () => {
    const names = JSON.stringify(namesOf(store));
    if (names !== last) {
      last = names;
      kv()?.setItem(SCENARIO_NAMES_KEY, names);
    }
  };
  save();
  const off = store.subscribe(save);
  // Tauri：设置窗口里换了场景，主窗口跟着换（反过来也一样）
  const offRelay = onRelay('scenario', (id) => store.setScenario(typeof id === 'string' ? id : ALL_SCENARIO_ID));
  return () => {
    off();
    offRelay();
  };
}

/**
 * 换到某个场景（确认框点了以后调）：
 * - 生产库里换另一个场景：只换筛选，不重载；
 * - 进演示 / 出演示：记下要回到的场景，再整页重载换库。
 */
export async function switchScenario(store: Store, id: string): Promise<void> {
  const demo = isDemoMode();
  if (id === DEMO_SCENARIO_ID) {
    if (!demo) await switchDemoMode(store, true);
    return;
  }
  writeSavedScenario(id);
  if (demo) {
    await switchDemoMode(store, false);
    return;
  }
  store.setScenario(id);
  relay('scenario', id);
}

/**
 * 场景里新建任务、又没说放哪个项目时带上的默认值（代定，core Store.scenarioNewTaskDefaults）：
 * 场景开着「显示没项目的任务」就什么都不加；关着就放进场景第一个项目，没项目可放就挂第一个类型，免得建完就看不见。
 * 调用方已经给了 group_id（项目页、接着做）的不动；已经带了类型的只补项目。
 */
export function withScenarioDefaults<T extends NewTaskInput>(store: Store, input: T): T {
  if (input.group_id !== undefined && input.group_id !== null) return input;
  const d = store.scenarioNewTaskDefaults();
  if (d.group_id) return { ...input, group_id: d.group_id };
  if (d.category_id && !input.category_id) return { ...input, category_id: d.category_id };
  return input;
}
