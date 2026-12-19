/**
 * 过期积压的侧栏数字（Rei 2026-12-20「过期积压 也显示count」）：数字用 doableTasks，和过期积压页同一个函数，
 * 等于页上分段里的条数；做完、关闭、没到期、归档项目里、不在当前场景里的都不算；一天从几点开始照算。
 */
import { describe, expect, it } from 'vitest';
import { DAY_START_PREF, logicalToday, MemoryAdapter, Store } from '@mindough/core';
import { doableTasks } from './doable-items';
import { backlogSections } from './sections';

const local = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h, 0, 0, 0);

async function open(at: Date, dayStart = 0) {
  const store = await Store.open(new MemoryAdapter(), { deviceId: 'dev1', now: () => at });
  store.setPref(DAY_START_PREF, dayStart);
  return store;
}
const group = (store: Store, name: string) =>
  store.insert('group', { name, icon: '📁', start_at: null, end_at: null, category_id: null, default_type_id: null, my_day_auto: true });
const pageCount = (store: Store) => {
  const now = store.now();
  return backlogSections(doableTasks(store, now), now, logicalToday(now)).reduce((n, s) => n + s.tasks.length, 0);
};

describe('doableTasks：过期积压页和侧栏数字', () => {
  it('只算没做完、已经过期的；数字等于页上分段的条数', async () => {
    const store = await open(local(2026, 12, 20, 10));
    const a = store.createTask({ body_md: '昨天', scheduled_date: '2026-12-19' }, { joinMyDay: false });
    const b = store.createTask({ body_md: '上个月', scheduled_date: '2026-11-02' }, { joinMyDay: false });
    const c = store.createTask({ body_md: '做完了', scheduled_date: '2026-12-18' }, { joinMyDay: false });
    const d = store.createTask({ body_md: '关了', scheduled_date: '2026-12-17' }, { joinMyDay: false });
    store.createTask({ body_md: '今天', scheduled_date: '2026-12-20' }, { joinMyDay: false });
    store.createTask({ body_md: '下周', scheduled_date: '2026-12-27' }, { joinMyDay: false });
    store.createTask({ body_md: '没日期' }, { joinMyDay: false });
    store.setStatus(c.id, '完成');
    store.setStatus(d.id, '关闭');
    expect(doableTasks(store).map((t) => t.id)).toEqual([a.id, b.id]);
    expect(pageCount(store)).toBe(2);
  });

  it('归档项目里的不算', async () => {
    const store = await open(local(2026, 12, 20, 10));
    const g = group(store, '旧项目');
    store.createTask({ body_md: '归档里过期', scheduled_date: '2026-12-01', group_id: g.id }, { joinMyDay: false });
    const a = store.createTask({ body_md: '过期', scheduled_date: '2026-12-01' }, { joinMyDay: false });
    store.archiveGroup(g.id);
    expect(doableTasks(store).map((t) => t.id)).toEqual([a.id]);
  });

  it('跟着当前使用场景走，换回全部就都回来', async () => {
    const store = await open(local(2026, 12, 20, 10));
    const work = group(store, '工作');
    const home = group(store, '家里');
    const a = store.createTask({ body_md: '工作过期', scheduled_date: '2026-12-10', group_id: work.id }, { joinMyDay: false });
    store.createTask({ body_md: '家里过期', scheduled_date: '2026-12-11', group_id: home.id }, { joinMyDay: false });
    store.createTask({ body_md: '没项目过期', scheduled_date: '2026-12-12' }, { joinMyDay: false });
    expect(doableTasks(store)).toHaveLength(3);
    const sc = store.createScenario('上班', { groups: [work.id], ungrouped: false })!;
    store.setScenario(sc.id);
    expect(doableTasks(store).map((t) => t.id)).toEqual([a.id]);
    expect(pageCount(store)).toBe(1);
    store.setScenario(null);
    expect(doableTasks(store)).toHaveLength(3);
  });

  it('一天从 4 点开始：凌晨 2 点时昨天日期的任务还没过期', async () => {
    const at = local(2026, 12, 20, 2);
    const late = await open(at, 4);
    late.createTask({ body_md: '19 号', scheduled_date: '2026-12-19' }, { joinMyDay: false });
    expect(doableTasks(late)).toHaveLength(0);
    const early = await open(at, 0);
    early.createTask({ body_md: '19 号', scheduled_date: '2026-12-19' }, { joinMyDay: false });
    expect(doableTasks(early)).toHaveLength(1);
  });
});
