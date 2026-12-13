/**
 * 使用场景（Rei 2026-12-13，docs/SCENARIOS.md）：同一份数据的筛选。项目或类型任一命中就显示，没项目的看开关。
 */
import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { DEFAULT_SCENARIO_ICON, normalizeScenarioIcon, normalizeScenarioName, parseScenario, scenarioColor, scenarioIncludes, scenariosOf, scenarioValue, SCENARIO_PREF_PREFIX } from '../src/scenarios';
import { defaultIconColor, ICON_COLOR_HEXES } from '../src/icon-color';
import { local } from './helpers';

async function open(deviceId = 'dev1') {
  return Store.open(new MemoryAdapter(), { deviceId, now: () => local(2026, 12, 13, 10) });
}
const group = (store: Store, name: string) => store.insert('group', { name, icon: '📁', start_at: null, end_at: null, category_id: null, default_type_id: null, my_day_auto: true });

describe('scenarioIncludes 规则', () => {
  const s = { groups: ['g1'], categories: ['c1'], ungrouped: true };
  it('选中的项目里的任务算', () => expect(scenarioIncludes(s, { group_id: 'g1', categoryIds: [] })).toBe(true));
  it('别的项目里、挂了选中类型的也算（并集）', () => expect(scenarioIncludes(s, { group_id: 'g2', categoryIds: ['c1'] })).toBe(true));
  it('别的项目里、没挂选中类型的不算', () => expect(scenarioIncludes(s, { group_id: 'g2', categoryIds: ['c2'] })).toBe(false));
  it('没项目的看开关', () => {
    expect(scenarioIncludes(s, { group_id: null, categoryIds: [] })).toBe(true);
    expect(scenarioIncludes({ ...s, ungrouped: false }, { group_id: null, categoryIds: [] })).toBe(false);
    expect(scenarioIncludes({ ...s, ungrouped: false }, { group_id: null, categoryIds: ['c1'] })).toBe(true);
  });
  it('场景里存的类型顺着合并找', () => expect(scenarioIncludes({ groups: [], categories: ['old'], ungrouped: false }, { group_id: 'g', categoryIds: ['new'] }, (id) => (id === 'old' ? 'new' : id))).toBe(true));
});

describe('场景的偏好值', () => {
  it('来回不丢，名字收拾', () => {
    const v = scenarioValue({ name: '  工作 \n 日常 ', groups: ['a', 'a', 'b'], categories: [], ungrouped: false });
    expect(parseScenario(SCENARIO_PREF_PREFIX + 'sc-1', v)).toEqual({ id: 'sc-1', name: '工作 日常', groups: ['a', 'b'], categories: [], ungrouped: false, color: null, icon: 'folder' });
  });
  it('认不出的、名字空的、key 不对的不要', () => {
    expect(parseScenario('scenario.sc-1', '{bad')).toBeNull();
    expect(parseScenario('scenario.sc-1', JSON.stringify({ name: '  ' }))).toBeNull();
    expect(parseScenario('other.sc-1', JSON.stringify({ name: 'x' }))).toBeNull();
    expect(parseScenario('scenario.x-1', JSON.stringify({ name: 'x' }))).toBeNull();
  });
  it('开关没写算开；名字最长 40 字', () => {
    expect(parseScenario('scenario.sc-1', JSON.stringify({ name: 'x' }))!.ungrouped).toBe(true);
    expect([...normalizeScenarioName('字'.repeat(50))].length).toBe(40);
  });
  it('按建的先后排，墓碑不算', () => {
    const rows = [
      { key: 'scenario.sc-2', value: JSON.stringify({ name: 'b' }), deleted: false },
      { key: 'scenario.sc-1', value: JSON.stringify({ name: 'a' }), deleted: false },
      { key: 'scenario.sc-0', value: JSON.stringify({ name: 'z' }), deleted: true },
    ];
    expect(scenariosOf(rows).map((s) => s.name)).toEqual(['a', 'b']);
  });
});

describe('场景的颜色和图标', () => {
  it('老场景没存颜色、图标：颜色按 id 挑，图标 folder', () => {
    const s = parseScenario('scenario.sc-1', JSON.stringify({ name: 'x', groups: [], categories: [], ungrouped: true }))!;
    expect(s.color).toBeNull();
    expect(s.icon).toBe(DEFAULT_SCENARIO_ICON);
    expect(DEFAULT_SCENARIO_ICON).toBe('folder');
    expect(scenarioColor(s)).toBe(defaultIconColor('sc-1'));
    expect(ICON_COLOR_HEXES).toContain(scenarioColor(s));
    expect(scenarioColor({ id: 'sc-1' })).toBe(scenarioColor({ id: 'sc-1', color: null }));
  });
  it('存了就用存的；大写 hex 收成小写，认不出的颜色当没选', () => {
    const v = scenarioValue({ name: 'x', groups: [], categories: [], ungrouped: true, color: '#E45D58', icon: 'briefcase' });
    expect(JSON.parse(v)).toMatchObject({ color: '#e45d58', icon: 'briefcase' });
    const s = parseScenario('scenario.sc-1', v)!;
    expect(s).toMatchObject({ color: '#e45d58', icon: 'briefcase' });
    expect(scenarioColor(s)).toBe('#e45d58');
    expect(parseScenario('scenario.sc-1', JSON.stringify({ name: 'x', color: 'red' }))!.color).toBeNull();
    expect('color' in JSON.parse(scenarioValue({ name: 'x', groups: [], categories: [], ungrouped: true, color: null }))).toBe(false);
  });
  it('图标收拾：去 lucide: 前缀，emoji、乱写、空的给 folder', () => {
    expect(normalizeScenarioIcon('lucide:book-open')).toBe('book-open');
    expect(normalizeScenarioIcon(' heart ')).toBe('heart');
    expect(normalizeScenarioIcon('💼')).toBe('folder');
    expect(normalizeScenarioIcon('Bad Name')).toBe('folder');
    expect(normalizeScenarioIcon('')).toBe('folder');
    expect(normalizeScenarioIcon(42)).toBe('folder');
  });
});

describe('Store 里的场景', () => {
  it('颜色、图标能建能改，改别的不丢；清掉颜色回到按 id 挑', async () => {
    const store = await open();
    const sc = store.createScenario('学习', { color: '#259d3c', icon: 'book-open' })!;
    expect(sc).toMatchObject({ color: '#259d3c', icon: 'book-open' });
    expect(store.updateScenario(sc.id, { name: '读书' })!).toMatchObject({ name: '读书', color: '#259d3c', icon: 'book-open' });
    expect(store.updateScenario(sc.id, { color: '#4786ee', icon: 'star' })!).toMatchObject({ color: '#4786ee', icon: 'star' });
    const cleared = store.updateScenario(sc.id, { color: null })!;
    expect(cleared.color).toBeNull();
    expect(scenarioColor(cleared)).toBe(defaultIconColor(sc.id));
    const plain = store.createScenario('默认')!;
    expect(plain).toMatchObject({ color: null, icon: 'folder' });
  });

  it('建、改、删；删了正在用的退回全部', async () => {
    const store = await open();
    const sc = store.createScenario('工作')!;
    expect(store.scenarios().map((s) => s.name)).toEqual(['工作']);
    expect(store.updateScenario(sc.id, { name: '  ', ungrouped: false })!).toMatchObject({ name: '工作', ungrouped: false });
    store.setScenario(sc.id);
    expect(store.currentScenario()?.id).toBe(sc.id);
    store.deleteScenario(sc.id);
    expect(store.scenarios()).toEqual([]);
    expect(store.currentScenario()).toBeNull();
    expect(store.createScenario('  ')).toBeNull();
  });

  it('筛等待安排、积压和成本；提醒用的 activeTasks 不筛', async () => {
    const store = await open();
    const work = group(store, '工作');
    const home = group(store, '家');
    const a = store.createTask({ body_md: 'A', group_id: work.id }, { joinMyDay: false });
    const b = store.createTask({ body_md: 'B', group_id: home.id, money_cents: -500, scheduled_date: '2026-12-13' }, { joinMyDay: false });
    const c = store.createTask({ body_md: 'C' }, { joinMyDay: false });
    const sc = store.createScenario('工作', { groups: [work.id] })!;
    const v0 = store.version;
    store.setScenario(sc.id);
    expect(store.version).toBeGreaterThan(v0);
    expect(store.scopedTasks().map((t) => t.id).sort()).toEqual([a.id, c.id].sort());
    expect(store.activeTasks().length).toBe(3);
    expect(store.backlog().map((t) => t.id)).not.toContain(b.id);
    expect(store.ledgerEntries().length).toBe(0);
    store.updateScenario(sc.id, { ungrouped: false });
    expect(store.scopedTasks().map((t) => t.id)).toEqual([a.id]);
    store.setScenario('all');
    expect(store.scopedTasks().length).toBe(3);
    expect(store.ledgerEntries().length).toBe(1);
  });

  it('类型命中的项目也算看得见的项目', async () => {
    const store = await open();
    const work = group(store, '工作');
    const home = group(store, '家');
    const cat = store.createCategory('健身');
    const t = store.createTask({ body_md: 'T', group_id: home.id, category_id: cat.id }, { joinMyDay: false });
    const sc = store.createScenario('健康', { categories: [cat.id], ungrouped: false })!;
    store.setScenario(sc.id);
    expect(store.inScenario(t)).toBe(true);
    expect([...store.scenarioGroupIds()!]).toEqual([home.id]);
    expect(store.scenarioGroupIds()!.has(work.id)).toBe(false);
    store.setScenario(null);
    expect(store.scenarioGroupIds()).toBeNull();
  });

  it('新建任务的默认去处：开关开着不带；关着放进第一个还在的项目，没项目挂第一个类型', async () => {
    const store = await open();
    const work = group(store, '工作');
    const cat = store.createCategory('健身');
    const sc = store.createScenario('工作', { groups: [work.id], categories: [cat.id] })!;
    store.setScenario(sc.id);
    expect(store.scenarioNewTaskDefaults()).toEqual({});
    store.updateScenario(sc.id, { ungrouped: false });
    expect(store.scenarioNewTaskDefaults()).toEqual({ group_id: work.id });
    store.archiveGroup(work.id);
    expect(store.scenarioNewTaskDefaults()).toEqual({ category_id: cat.id });
    store.updateScenario(sc.id, { categories: [] });
    expect(store.scenarioNewTaskDefaults()).toEqual({});
  });

  it('场景定义跨设备同步，现在用哪个各设备自己定', async () => {
    const remote = new MemoryRemote();
    const a = await open('devA');
    const b = await open('devB');
    const opts = { account: 'rei@example.com', timers: { set: () => 0, clear: () => {} } };
    const ea = new SyncEngine(a, remote.transport(), opts);
    const eb = new SyncEngine(b, remote.transport(), opts);
    const sc = a.createScenario('工作', { ungrouped: false })!;
    a.setScenario(sc.id);
    await ea.syncNow();
    await eb.syncNow();
    expect(b.scenarios().map((s) => s.name)).toEqual(['工作']);
    expect(b.currentScenario()).toBeNull();
    b.deleteScenario(sc.id);
    await eb.syncNow();
    await ea.syncNow();
    expect(a.scenarios()).toEqual([]);
    expect(a.currentScenario()).toBeNull();
  });
});
