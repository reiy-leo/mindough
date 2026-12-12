/**
 * 打卡进度：一律由 check_in 事件折叠得出，不存进度字段。
 * 多端合并时两台设备各点一次 +1，就是两条事件，不会丢。
 */
import { dayOf, logicalToday } from './day-start';
import { diffDays } from './dates';
import { ONCE_PERIOD, isDueOn, parseRecurrence, periodKeyFor, periodStart, computeStreak, type Recurrence, type Streak } from './recurrence';
import { isFinished, type CheckIn, type CheckInKind, type CompletionMode, type DateKey, type Task } from './types';

import { tr } from './i18n';
import { isMadeUpPeriod } from './makeup';
export interface Progress {
  mode: CompletionMode;
  /** 计时：已用毫秒；计量：累计数量；点一下：0/1；倒数日：剩余天数（过期为负）。 */
  value: number;
  target: number | null;
  /** 0..1 达成比例（倒数日：到期为 1，否则 0）。 */
  ratio: number;
  met: boolean;
  /** 计时是否正在走。 */
  running: boolean;
  paused: boolean;
  /** 计时当前段的开始时间（毫秒）。 */
  runningSince: number | null;
}

export type ProgressTask = Pick<Task, 'completion_mode' | 'target_value' | 'target_date' | 'recurrence'>;

function byTime(a: CheckIn, b: CheckIn): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface TimerFold {
  elapsed: number;
  running: boolean;
  paused: boolean;
  stopped: boolean;
  runningSince: number | null;
}

/** 计时状态机：start → (pause ↔ resume)* → stop；add 直接补时长（毫秒）。 */
export function foldTimer(events: readonly CheckIn[], nowMs: number): TimerFold {
  let elapsed = 0;
  let since: number | null = null;
  let paused = false;
  let stopped = false;
  for (const e of [...events].filter((x) => !x.deleted).sort(byTime)) {
    const t = Date.parse(e.at);
    switch (e.kind) {
      case 'start':
        if (since === null) {
          since = t;
          paused = false;
          stopped = false;
        }
        break;
      case 'pause':
        if (since !== null) {
          elapsed += Math.max(0, t - since);
          since = null;
          paused = true;
        }
        break;
      case 'resume':
        if (since === null && paused) {
          since = t;
          paused = false;
        }
        break;
      case 'stop':
        if (since !== null) elapsed += Math.max(0, t - since);
        since = null;
        paused = false;
        stopped = true;
        break;
      case 'add':
        elapsed += e.amount;
        break;
    }
  }
  const running = since !== null;
  if (running) elapsed += Math.max(0, nowMs - since!);
  return { elapsed, running, paused, stopped, runningSince: since };
}

export function sumAmounts(events: readonly CheckIn[]): number {
  return events.filter((e) => !e.deleted && e.kind === 'add').reduce((s, e) => s + e.amount, 0);
}

/** 某任务某周期的进度。events 只传该任务该周期的事件。 */
export function computeProgress(task: ProgressTask, events: readonly CheckIn[], now: Date): Progress {
  const base = { mode: task.completion_mode, running: false, paused: false, runningSince: null };
  switch (task.completion_mode) {
    case 'once': {
      const n = sumAmounts(events);
      return { ...base, value: n > 0 ? 1 : 0, target: 1, ratio: n > 0 ? 1 : 0, met: n > 0 };
    }
    case 'count': {
      const n = sumAmounts(events);
      const target = task.target_value && task.target_value > 0 ? task.target_value : 1;
      return { ...base, value: n, target, ratio: Math.min(1, Math.max(0, n / target)), met: n >= target };
    }
    case 'timer': {
      const f = foldTimer(events, now.getTime());
      const target = task.target_value && task.target_value > 0 ? task.target_value : null;
      const ratio = target ? Math.min(1, f.elapsed / target) : f.stopped && f.elapsed > 0 ? 1 : f.elapsed > 0 ? 0.5 : 0;
      const met = target ? f.stopped && f.elapsed >= target : f.stopped && f.elapsed > 0;
      return {
        ...base,
        value: f.elapsed,
        target,
        ratio,
        met,
        running: f.running,
        paused: f.paused,
        runningSince: f.runningSince,
      };
    }
    case 'countdown': {
      const today = logicalToday(now);
      const remaining = task.target_date ? diffDays(today, task.target_date) : 0;
      const manual = events.some((e) => !e.deleted && (e.kind === 'stop' || e.kind === 'add'));
      const met = manual || (task.target_date !== null && remaining <= 0);
      return { ...base, value: remaining, target: null, ratio: met ? 1 : 0, met };
    }
  }
}

/**
 * 这个周期已经达标了还要再记（Rei 2026-11-09 01:05「打卡 计数 完成4/4 居然还能继续加，不应该这样」）。
 * Store.checkIn 抛它；界面上按钮本来就灰掉，这是兜底（深链接、快捷方式、手输数字）。
 */
export class CheckInMetError extends Error {
  constructor() {
    super(tr('这次的打卡已经达标了，不能再加'));
    this.name = 'CheckInMetError';
  }
}

/**
 * 记一条打卡之前先看能不能记、记多少（Rei 2026-11-09）：
 * - 点一下 / 计数 / 计时：这个周期已经达标，再加量（add 正数）、开始、继续都不行（blocked）。
 *   减量（手输改小）、撤销照常，计数从 4/4 能退回 3/4。暂停、结束不拦（计时的达标要先结束才算）。
 * - 计数还没达标：加的量最多加到目标为止（3/4 再 +2 记成 +1，喝水 1800/2000 再 +330 记成 +200）。
 * - 倒数日不管。
 */
export function capCheckIn(mode: CompletionMode, before: Pick<Progress, 'met' | 'value' | 'target'> | null, kind: CheckInKind, amount: number): { blocked: boolean; amount: number } {
  if (mode === 'countdown' || !before) return { blocked: false, amount };
  const adding = (kind === 'add' && amount > 0) || kind === 'start' || kind === 'resume';
  if (before.met && adding) return { blocked: true, amount };
  if (mode === 'count' && kind === 'add' && amount > 0 && before.target) {
    const room = before.target - before.value;
    if (amount > room) return { blocked: false, amount: Math.round(room * 1e9) / 1e9 };
  }
  return { blocked: false, amount };
}

/** 按周期键分组事件。 */
export function groupByPeriod(events: readonly CheckIn[]): Map<string, CheckIn[]> {
  const m = new Map<string, CheckIn[]>();
  for (const e of events) {
    if (e.deleted) continue;
    const list = m.get(e.period_key);
    if (list) list.push(e);
    else m.set(e.period_key, [e]);
  }
  return m;
}

/**
 * 打卡用的重复规则：倒数日设了重复（Rei 2026-11-12，见 countdown-repeat.ts）不算打卡，返回 null；
 * 打卡页、补打卡、今天要打卡、连续次数、周期键都看它，别直接拿 parseRecurrence(task.recurrence) 判断是不是打卡。
 */
export function habitRule(task: Pick<Task, 'recurrence'> & { completion_mode?: CompletionMode }): Recurrence | null {
  if (task.completion_mode === 'countdown') return null;
  return parseRecurrence(task.recurrence);
}

/** 是打卡（重复、不是倒数日）吗。 */
export function isHabit(task: Pick<Task, 'recurrence'> & { completion_mode?: CompletionMode }): boolean {
  return !!task.recurrence && task.completion_mode !== 'countdown';
}

/** 任务在 date 所在周期的进度。 */
export function progressOn(task: ProgressTask, allEvents: readonly CheckIn[], date: DateKey, now: Date): Progress {
  const key = periodKeyFor(habitRule(task), date);
  return computeProgress(task, allEvents.filter((e) => !e.deleted && e.period_key === key), now);
}

/**
 * 跳过这一次（Rei 2026-12-13「打卡重复任务可以跳过这次打卡」）：这个周期不算完成，也不算漏打。
 * 存法：check_in 追加一条 kind = 'skip'、amount = 0 的事件（只追加，和别的打卡事件一样同步）；「撤销跳过」给它打墓碑。
 * 算不算跳过（periodSkipped）：
 * - 有一条活的 skip；
 * - 它之后没有别的活事件（跳过以后又打了卡，跳过自动作废；把那次打卡撤销了，跳过又算数）；
 * - 这个周期没达标（达标了就是完成，跳过不算）。
 * 先后按 at 比，同一时刻比 id（UUIDv7 本来就按时间排）。
 */
export function periodSkipped(task: ProgressTask, periodEvents: readonly CheckIn[], now: Date): boolean {
  const live = periodEvents.filter((e) => !e.deleted).sort(byTime);
  let lastSkip = -1;
  live.forEach((e, i) => {
    if (e.kind === 'skip') lastSkip = i;
  });
  if (lastSkip < 0) return false;
  if (live.slice(lastSkip + 1).some((e) => e.kind !== 'skip')) return false;
  return !computeProgress(task, live, now).met;
}

/** 跳过的周期集合（周期键）。 */
export function skippedPeriods(task: ProgressTask, allEvents: readonly CheckIn[], now: Date): Set<string> {
  const out = new Set<string>();
  for (const [k, evs] of groupByPeriod(allEvents)) if (evs.some((e) => e.kind === 'skip') && periodSkipped(task, evs, now)) out.add(k);
  return out;
}

/**
 * 能不能跳过 date 所在的这一次：重复打卡（不是倒数日）、没结束、没归档、这个周期已经开始（不早于创建那天）、
 * 还没达标、还没跳过、计时没在走（先结束或暂停再说）。
 */
export function canSkipPeriod(
  task: ProgressTask & Pick<Task, 'deleted' | 'status' | 'archived_at' | 'created_at'>,
  allEvents: readonly CheckIn[],
  date: DateKey,
  now: Date,
): boolean {
  if (task.deleted || isFinished(task.status) || task.archived_at) return false;
  const r = habitRule(task);
  if (!r) return false;
  const key = periodStart(r, date);
  if (!key || key < dayOf(task.created_at)) return false;
  const evs = allEvents.filter((e) => !e.deleted && e.period_key === key);
  const p = computeProgress(task, evs, now);
  if (p.met || p.running) return false;
  return !periodSkipped(task, evs, now);
}

/** 达标的周期集合。 */
export function metPeriods(task: ProgressTask, allEvents: readonly CheckIn[], now: Date): Set<string> {
  const out = new Set<string>();
  for (const [k, evs] of groupByPeriod(allEvents)) if (computeProgress(task, evs, now).met) out.add(k);
  return out;
}

export type StreakTask = ProgressTask & Pick<Task, 'created_at'>;

export function taskStreak(task: StreakTask, events: readonly CheckIn[], now: Date): Streak | null {
  const r = habitRule(task);
  if (!r) return null;
  const since = dayOf(task.created_at);
  return computeStreak(r, metPeriods(task, events, now), logicalToday(now), since, skippedPeriods(task, events, now));
}

/**
 * 打卡在界面上按哪种完成方式显示（Rei 2026-11-09 01:30「打卡 计数 最小数值2，打卡中"完成方式"可以选"勾选完成"」）：
 * 目标不到 2 的计数打卡（老数据里有目标 1 的）当「勾选完成」显示——进度算法本来就一样（加过一次就达标），不改数据。
 * 别的原样。
 */
export function checkInMode(task: Pick<Task, 'completion_mode' | 'target_value' | 'recurrence'>): CompletionMode {
  if (task.completion_mode === 'count' && isHabit(task) && (task.target_value ?? 1) < 2) return 'once';
  return task.completion_mode;
}

/** 打卡类任务（重复或非“点一下”）今天是否要打卡。 */
export function isCheckInTask(task: Pick<Task, 'completion_mode' | 'recurrence'>): boolean {
  return task.recurrence !== null || task.completion_mode !== 'once';
}

/** 重复任务从哪天起不再算应打卡日：结束（完成 / 关闭）那天或归档那天，取早的；都没有就是 null。 */
function endOfDue(t: Pick<Task, 'status' | 'done_at' | 'archived_at'>): DateKey | null {
  const ends = [isFinished(t.status) && t.done_at ? dayOf(t.done_at) : null, t.archived_at ? dayOf(t.archived_at) : null].filter((d): d is DateKey => !!d);
  return ends.length ? ends.sort()[0]! : null;
}

export function dueToday(task: Pick<Task, 'recurrence' | 'deleted' | 'status' | 'created_at' | 'archived_at'> & { completion_mode?: CompletionMode }, date: DateKey): boolean {
  // 已结束（完成 / 关闭）、归档了的重复任务不再要打卡；重复的倒数日不是打卡
  if (task.deleted || isFinished(task.status) || task.archived_at) return false;
  const r = habitRule(task);
  if (!r) return false;
  if (dayOf(task.created_at) > date) return false;
  return isDueOn(r, date);
}

export function periodKeyForTask(task: Pick<Task, 'recurrence'> & { completion_mode?: CompletionMode }, date: DateKey): string {
  return periodKeyFor(habitRule(task), date);
}

export { ONCE_PERIOD };

/** 毫秒 → “1 小时 05 分” / “12 分 30 秒”。 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return tr('{h} 小时 {padStart} 分', { h, padStart: String(m).padStart(2, '0') });
  if (m > 0) return tr('{m} 分 {padStart} 秒', { m, padStart: String(s).padStart(2, '0') });
  return tr('{s} 秒', { s });
}

/**
 * 热力图用的每日比例索引：先按 任务 → 周期 分组事件，再按需计算。
 * - taskRatio(task, date)：该任务在 date 这天（须是应打卡日）的达成比例，非应打卡日为 null。
 * - dayRatio(date)：当天所有应打卡任务的达成比例之和 / 应打卡数（每个任务最多计 1）；没有要打卡的为 null。
 */
export interface RatioIndex {
  taskRatio(taskId: string, date: DateKey): number | null;
  dayRatio(date: DateKey): number | null;
  /** 这个节点是补打卡补完的吗（Rei 2026-11-09 01:52，活动图画空心格；见 makeup.ts isMadeUpPeriod）。 */
  madeUp(taskId: string, date: DateKey): boolean;
  /** 这个节点跳过了吗（Rei 2026-12-13，活动图那格画灰色的叉；dayRatio 不把它算进当天要打的数）。 */
  skipped(taskId: string, date: DateKey): boolean;
}

export function buildRatioIndex(tasks: readonly Task[], checkIns: readonly CheckIn[], now: Date): RatioIndex {
  const recurring = tasks.filter((t) => !t.deleted && habitRule(t));
  const byTask = new Map<string, Map<string, CheckIn[]>>();
  for (const c of checkIns) {
    if (c.deleted) continue;
    let m = byTask.get(c.task_id);
    if (!m) byTask.set(c.task_id, (m = new Map()));
    const list = m.get(c.period_key);
    if (list) list.push(c);
    else m.set(c.period_key, [c]);
  }
  const cache = new Map<string, number | null>();
  // 已结束（完成 / 关闭）的重复任务：结束那天起不再算应打卡日，之前的历史照常显示；关闭本身不算达成
  const parsed = new Map(
    recurring.map((t) => [
      t.id,
      {
        task: t,
        rule: habitRule(t),
        since: dayOf(t.created_at),
        until: endOfDue(t),
      },
    ]),
  );
  const taskRatio = (taskId: string, date: DateKey): number | null => {
    const key = `${taskId}|${date}`;
    if (cache.has(key)) return cache.get(key)!;
    const p = parsed.get(taskId);
    let v: number | null = null;
    // 周期键 = 应打卡日，所以直接按 date 取该周期的事件；创建之前的日子不算
    if (p?.rule && date >= p.since && (p.until === null || date < p.until) && isDueOn(p.rule, date)) {
      v = computeProgress(p.task, byTask.get(taskId)?.get(date) ?? [], now).ratio;
    }
    cache.set(key, v);
    return v;
  };
  const skipped = (taskId: string, date: DateKey): boolean => {
    const p = parsed.get(taskId);
    if (!p?.rule || taskRatio(taskId, date) === null) return false;
    const evs = byTask.get(taskId)?.get(date);
    return !!evs?.some((e) => e.kind === 'skip') && periodSkipped(p.task, evs, now);
  };
  const dayRatio = (date: DateKey): number | null => {
    let due = 0;
    let sum = 0;
    for (const id of parsed.keys()) {
      const r = taskRatio(id, date);
      // 跳过的不算当天要打的（Rei 2026-12-13：不算完成也不算漏打）
      if (r === null || skipped(id, date)) continue;
      due++;
      sum += Math.min(1, r);
    }
    return due ? sum / due : null;
  };
  const madeUp = (taskId: string, date: DateKey): boolean => {
    const p = parsed.get(taskId);
    if (!p?.rule || taskRatio(taskId, date) === null) return false;
    return isMadeUpPeriod(p.task, byTask.get(taskId)?.get(date) ?? [], date, now);
  };
  return { taskRatio, dayRatio, madeUp, skipped };
}
