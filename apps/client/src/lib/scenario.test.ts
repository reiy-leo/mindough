// @vitest-environment happy-dom
/**
 * 使用场景在这台设备上（Rei 2026-12-13，docs/SCENARIOS.md）：现在用哪个存本机、换场景不重载、进出演示走 switchDemoMode、
 * 我的一天只留场景里的、新建任务的默认去处。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdapter, scenarioColor, Store } from '@mindough/core';

const demo = vi.hoisted(() => ({ on: false, switchDemoMode: vi.fn(async () => {}) }));
vi.mock('./demo-mode', () => ({ isDemoMode: () => demo.on, switchDemoMode: demo.switchDemoMode }));

import { cachedScenarioNames, currentScenarioId, installScenario, savedScenarioId, SCENARIO_KEY, SCENARIO_NAMES_KEY, switchScenario, withScenarioDefaults } from './scenario';
import { dayItems } from './myday-items';

async function setup() {
  const store = await Store.open(new MemoryAdapter(), { now: () => new Date(2026, 11, 13, 10) });
  const work = store.insert('group', { name: '工作', icon: '💼', start_at: null, end_at: null, category_id: null, default_type_id: null, my_day_auto: true });
  return { store, work };
}

beforeEach(() => {
  localStorage.clear();
  demo.on = false;
  demo.switchDemoMode.mockClear();
});

describe('使用场景（本机）', () => {
  it('启动时用本机记着的；名单抄到本机；换场景不重载、记下来', async () => {
    const { store, work } = await setup();
    const sc = store.createScenario('工作', { groups: [work.id], ungrouped: false })!;
    localStorage.setItem(SCENARIO_KEY, sc.id);
    const off = installScenario(store);
    expect(currentScenarioId(store)).toBe(sc.id);
    expect(cachedScenarioNames()).toEqual([{ id: sc.id, name: '工作', color: scenarioColor(sc), icon: 'folder' }]);
    store.updateScenario(sc.id, { name: '上班' });
    expect(cachedScenarioNames()[0]!.name).toBe('上班');
    await switchScenario(store, 'all');
    expect(currentScenarioId(store)).toBe('all');
    expect(savedScenarioId()).toBe('all');
    expect(demo.switchDemoMode).not.toHaveBeenCalled();
    off();
  });

  it('名单带颜色、图标；改了跟着抄；老名单没有的按 id 补默认', async () => {
    const { store } = await setup();
    const sc = store.createScenario('学习', { color: '#259d3c', icon: 'book-open' })!;
    const off = installScenario(store);
    expect(cachedScenarioNames()).toEqual([{ id: sc.id, name: '学习', color: '#259d3c', icon: 'book-open' }]);
    store.updateScenario(sc.id, { color: '#4786ee', icon: 'star' });
    expect(cachedScenarioNames()[0]).toMatchObject({ color: '#4786ee', icon: 'star' });
    off();
    localStorage.setItem(SCENARIO_NAMES_KEY, JSON.stringify([{ id: 'sc-old', name: '老的' }, { id: 'sc-bad', name: '乱', color: 'red', icon: 'Not An Icon' }]));
    expect(cachedScenarioNames()).toEqual([
      { id: 'sc-old', name: '老的', color: scenarioColor({ id: 'sc-old' }), icon: 'folder' },
      { id: 'sc-bad', name: '乱', color: scenarioColor({ id: 'sc-bad' }), icon: 'folder' },
    ]);
  });

  it('进演示、出演示都走 switchDemoMode；出演示前记下要回到哪个', async () => {
    const { store } = await setup();
    await switchScenario(store, 'demo');
    expect(demo.switchDemoMode).toHaveBeenCalledWith(store, true);
    demo.on = true;
    expect(currentScenarioId(store)).toBe('demo');
    await switchScenario(store, 'sc-x');
    expect(demo.switchDemoMode).toHaveBeenLastCalledWith(store, false);
    expect(savedScenarioId()).toBe('sc-x');
  });

  it('我的一天只留场景里的', async () => {
    const { store, work } = await setup();
    const a = store.createTask({ body_md: 'A', group_id: work.id });
    const b = store.createTask({ body_md: 'B' });
    store.addToMyDay(a.id);
    store.addToMyDay(b.id);
    const sc = store.createScenario('工作', { groups: [work.id], ungrouped: false })!;
    store.setScenario(sc.id);
    expect(dayItems(store).map((i) => i.task.id)).toEqual([a.id]);
    store.setScenario(null);
    expect(dayItems(store).length).toBe(2);
  });

  it('新建任务：场景关了「显示没项目的任务」才带上项目，给了项目的不动', async () => {
    const { store, work } = await setup();
    const sc = store.createScenario('工作', { groups: [work.id] })!;
    store.setScenario(sc.id);
    expect(withScenarioDefaults(store, { body_md: 'x' })).toEqual({ body_md: 'x' });
    store.updateScenario(sc.id, { ungrouped: false });
    expect(withScenarioDefaults(store, { body_md: 'x' })).toEqual({ body_md: 'x', group_id: work.id });
    expect(withScenarioDefaults(store, { body_md: 'x', group_id: 'g2' })).toEqual({ body_md: 'x', group_id: 'g2' });
  });
});
