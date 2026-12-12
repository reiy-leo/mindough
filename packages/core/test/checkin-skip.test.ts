/**
 * 跳过这一次（Rei 2026-12-13「打卡重复任务可以跳过这次打卡」）：skip 事件、算不算跳过、连续次数、活动图比例、我的一天、补打卡、撤销。
 */
import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { checkInDayItems, isSkippedOn, myDayItems, suggestions, withoutSkipped } from '../src/myday';
import { buildRatioIndex, canSkipPeriod, computeProgress, foldTimer, periodSkipped, skippedPeriods, taskStreak } from '../src/checkin';
import { computeStreak, parseRecurrence } from '../src/recurrence';
import { toDateKey } from '../src/dates';
import { local } from './helpers';
import type { CheckIn } from '../src/types';

const DAY = 24 * 3600_000;
// 2026-11-02 是周一
async function open(t0 = local(2026, 11, 2, 9).getTime()) {
  let t = t0;
  const store = await Store.open(new MemoryAdapter(), { deviceId: 'dev1', now: () => new Date(t) });
  return { store, advance: (ms: number) => (t += ms) };
}
const ev = (kind: CheckIn['kind'], at: string, extra: Partial<CheckIn> = {}): CheckIn => ({ id: `e-${at}-${kind}`, updated_at: '', deleted: false, task_id: 't', period_key: '2026-11-02', kind, amount: kind === 'add' ? 1 : 0, at, ...extra });
const habit = { completion_mode: 'count' as const, target_value: 2, target_date: null, recurrence: 'FREQ=DAILY' };
const NOW = new Date('2026-11-02T12:00:00Z');

describe('periodSkipped：算不算跳过', () => {
  it('只有 skip：跳过；没有 skip：不算', () => {
    expect(periodSkipped(habit, [ev('skip', '2026-11-02T01:00:00Z')], NOW)).toBe(true);
    expect(periodSkipped(habit, [ev('add', '2026-11-02T01:00:00Z')], NOW)).toBe(false);
    expect(periodSkipped(habit, [], NOW)).toBe(false);
  });

  it('跳过之后又打了卡：跳过作废；跳过之前打过一点、之后没打：还算跳过', () => {
    expect(periodSkipped(habit, [ev('skip', '2026-11-02T01:00:00Z'), ev('add', '2026-11-02T02:00:00Z')], NOW)).toBe(false);
    expect(periodSkipped(habit, [ev('add', '2026-11-02T01:00:00Z'), ev('skip', '2026-11-02T02:00:00Z')], NOW)).toBe(true);
  });

  it('跳过后打的那条撤销了（墓碑）：跳过又算数；skip 自己是墓碑：不算', () => {
    expect(periodSkipped(habit, [ev('skip', '2026-11-02T01:00:00Z'), ev('add', '2026-11-02T02:00:00Z', { deleted: true })], NOW)).toBe(true);
    expect(periodSkipped(habit, [ev('skip', '2026-11-02T01:00:00Z', { deleted: true })], NOW)).toBe(false);
  });

  it('达标了就不算跳过', () => {
    const evs = [ev('add', '2026-11-02T01:00:00Z', { amount: 2 }), ev('skip', '2026-11-02T02:00:00Z')];
    expect(periodSkipped(habit, evs, NOW)).toBe(false);
  });

  it('skip 不改进度：计数、计时、勾选都当它不存在', () => {
    const s = ev('skip', '2026-11-02T01:00:00Z');
    expect(computeProgress(habit, [s], NOW).value).toBe(0);
    expect(foldTimer([s], NOW.getTime()).elapsed).toBe(0);
    expect(computeProgress({ ...habit, completion_mode: 'once' }, [s], NOW).met).toBe(false);
  });
});

describe('连续次数：跳过的不断也不算', () => {
  it('computeStreak：中间跳过一天，前后连着算', () => {
    const r = parseRecurrence('FREQ=DAILY')!;
    const met = new Set(['2026-11-01', '2026-11-03']);
    const s1 = computeStreak(r, met, '2026-11-03', '2026-11-01');
    expect(s1.current).toBe(1);
    const s2 = computeStreak(r, met, '2026-11-03', '2026-11-01', new Set(['2026-11-02']));
    expect(s2.current).toBe(2);
    expect(s2.best).toBe(2);
  });

  it('Store：打 → 跳过 → 打，连续 2；今天跳过了也不算断', async () => {
    const { store, advance } = await open();
    const h = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 1, recurrence: 'FREQ=DAILY' });
    store.checkIn(h.id, 'add', 1);
    advance(DAY);
    expect(store.skipCheckIn(h.id)).not.toBeNull();
    advance(DAY);
    store.checkIn(h.id, 'add', 1);
    const t = store.get('task', h.id)!;
    expect(taskStreak(t, store.checkInsOf(h.id), store.now())!.current).toBe(2);
    advance(DAY);
    store.skipCheckIn(h.id);
    advance(DAY);
    // 前天打、昨天跳过、今天还没打：连续还是 2
    expect(taskStreak(t, store.checkInsOf(h.id), store.now())!.current).toBe(2);
    expect(skippedPeriods(t, store.checkInsOf(h.id), store.now())).toEqual(new Set(['2026-11-03', '2026-11-05']));
  });
});

describe('Store：能不能跳过、跳过、撤销', () => {
  it('只给打卡：普通任务、倒数日、归档、结束、达标、计时在走的都不行', async () => {
    const { store } = await open();
    const once = store.createTask({ body_md: '买菜' });
    const cd = store.createTask({ body_md: '生日', completion_mode: 'countdown', target_date: '2026-12-01' });
    const met = store.createTask({ body_md: '喝水', completion_mode: 'count', target_value: 1, recurrence: 'FREQ=DAILY' });
    const tm = store.createTask({ body_md: '读书', completion_mode: 'timer', target_value: 60_000, recurrence: 'FREQ=DAILY' });
    const ok = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    store.checkIn(met.id, 'add', 1);
    store.checkIn(tm.id, 'start');
    expect(store.canSkipCheckIn(once.id)).toBe(false);
    expect(store.canSkipCheckIn(cd.id)).toBe(false);
    expect(store.canSkipCheckIn(met.id)).toBe(false);
    expect(store.canSkipCheckIn(tm.id)).toBe(false);
    expect(store.canSkipCheckIn(ok.id)).toBe(true);
    expect(store.skipCheckIn(once.id)).toBeNull();
    store.update('task', ok.id, { archived_at: store.now().toISOString() });
    expect(store.canSkipCheckIn(ok.id)).toBe(false);
  });

  it('跳过一次写一条 skip 事件；已经跳过了不再写；撤销跳过打墓碑', async () => {
    const { store } = await open();
    const h = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    const e = store.skipCheckIn(h.id)!;
    expect(e.kind).toBe('skip');
    expect(e.amount).toBe(0);
    expect(e.period_key).toBe('2026-11-02');
    expect(store.isCheckInSkipped(h.id)).toBe(true);
    expect(store.canSkipCheckIn(h.id)).toBe(false);
    expect(store.skipCheckIn(h.id)).toBeNull();
    expect(store.unskipCheckIn(h.id)).toBe(1);
    expect(store.isCheckInSkipped(h.id)).toBe(false);
    expect(store.listAll('check_in').find((c) => c.id === e.id)!.deleted).toBe(true);
    expect(store.canSkipCheckIn(h.id)).toBe(true);
  });

  it('跳过后又打卡：跳过作废；撤销那次打卡：又是跳过的', async () => {
    const { store, advance } = await open();
    const h = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    store.skipCheckIn(h.id);
    advance(1000);
    const r = store.checkIn(h.id, 'add', 1);
    expect(store.isCheckInSkipped(h.id)).toBe(false);
    store.undoCheckIn(r.event.id);
    expect(store.isCheckInSkipped(h.id)).toBe(true);
  });

  it('下一个周期照常', async () => {
    const { store, advance } = await open();
    const h = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    store.skipCheckIn(h.id);
    advance(DAY);
    expect(store.isCheckInSkipped(h.id)).toBe(false);
    expect(store.canSkipCheckIn(h.id)).toBe(true);
  });
});

describe('我的一天：跳过的这一次消失', () => {
  it('今天要打的虚拟行、拖过落成的真行、置顶的都去掉；isInMyDay 为 false；不进建议', async () => {
    const { store } = await open();
    const a = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    const b = store.createTask({ body_md: '喝水', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    const today = toDateKey(store.now());
    // b 拖过排序，落成真行
    store.reorderMyDay(today, [b.id]);
    expect(store.isInMyDay(a.id)).toBe(true);
    store.skipCheckIn(a.id);
    store.skipCheckIn(b.id);
    const tasks = store.list('task');
    const virt = checkInDayItems(tasks, store.list('group'), store.list('check_in'), today, store.now(), new Set([b.id]));
    const real = myDayItems(store.list('my_day'), new Map(tasks.map((t) => [t.id, t])), store.list('check_in'), today, store.now());
    expect(withoutSkipped([...virt, ...real], store.list('check_in'), today, store.now())).toEqual([]);
    expect(store.isInMyDay(a.id)).toBe(false);
    expect(store.isInMyDay(b.id)).toBe(false);
    const sug = suggestions({ tasks, entries: store.list('my_day'), checkIns: store.list('check_in'), derived: store.derived(), recentlyUnlocked: [], today, now: store.now() });
    expect(sug.map((x) => x.task.id)).not.toContain(a.id);
    // 撤销跳过：回来
    store.unskipCheckIn(a.id);
    expect(store.isInMyDay(a.id)).toBe(true);
  });

  it('手动加入我的一天 = 不跳过了', async () => {
    const { store } = await open();
    const a = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    store.skipCheckIn(a.id);
    store.addToMyDay(a.id);
    expect(store.isCheckInSkipped(a.id)).toBe(false);
    expect(store.isInMyDay(a.id)).toBe(true);
  });

  it('isSkippedOn 只认打卡；没有 skip 事件时 withoutSkipped 原样返回', async () => {
    const { store } = await open();
    const once = store.createTask({ body_md: '买菜' });
    const today = toDateKey(store.now());
    expect(isSkippedOn(once, store.list('check_in'), today, store.now())).toBe(false);
    const items = [{ task: once }];
    expect(withoutSkipped(items, [], today, store.now())).toEqual(items);
  });
});

describe('补打卡：跳过上一个节点就不用补', () => {
  it('周一、周四打：周二跳过（跳过的是周一那次），补打卡按钮没了，连续不断', async () => {
    const { store, advance } = await open();
    const h = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 1, recurrence: 'FREQ=WEEKLY;BYDAY=MO,TH' });
    advance(DAY); // 周二
    expect(store.makeupNode(h.id)).toBe('2026-11-02');
    const e = store.skipCheckIn(h.id)!;
    expect(e.period_key).toBe('2026-11-02');
    expect(store.makeupNode(h.id)).toBeNull();
    advance(2 * DAY); // 周四
    store.checkIn(h.id, 'add', 1);
    const t = store.get('task', h.id)!;
    expect(taskStreak(t, store.checkInsOf(h.id), store.now())!.current).toBe(1);
    expect(taskStreak(t, store.checkInsOf(h.id), store.now())!.best).toBe(1);
  });
});

describe('活动图比例：跳过的单独认，不算当天要打的', () => {
  it('两件打卡，一件达标一件跳过：当天比例 1；skipped 认得出', async () => {
    const { store } = await open();
    const a = store.createTask({ body_md: '跑步', completion_mode: 'count', target_value: 1, recurrence: 'FREQ=DAILY' });
    const b = store.createTask({ body_md: '喝水', completion_mode: 'count', target_value: 2, recurrence: 'FREQ=DAILY' });
    store.checkIn(a.id, 'add', 1);
    store.skipCheckIn(b.id);
    const idx = buildRatioIndex(store.list('task'), store.list('check_in'), store.now());
    expect(idx.dayRatio('2026-11-02')).toBe(1);
    expect(idx.skipped(b.id, '2026-11-02')).toBe(true);
    expect(idx.skipped(a.id, '2026-11-02')).toBe(false);
    // 只有跳过的那件：当天没有要打的
    store.undoCheckIn(store.lastCountAdd(a.id)!.id);
    store.skipCheckIn(a.id);
    const idx2 = buildRatioIndex(store.list('task'), store.list('check_in'), store.now());
    expect(idx2.dayRatio('2026-11-02')).toBeNull();
  });
});

describe('canSkipPeriod：周期早于创建日不行', () => {
  it('周三建的周一打卡，周三那天所在的是周一的节点（创建前）：不能跳过', () => {
    const t = { ...habit, recurrence: 'FREQ=WEEKLY;BYDAY=MO', deleted: false, status: '待办' as const, archived_at: null, created_at: '2026-11-04T01:00:00Z' };
    expect(canSkipPeriod(t, [], '2026-11-04', NOW)).toBe(false);
    expect(canSkipPeriod(t, [], '2026-11-09', NOW)).toBe(true);
  });
});
