/**
 * 金钱和成本页的纯逻辑（Rei 2026-12-06，docs/MONEY.md）。
 *
 * - 任务上的金钱：task.money_cents，人民币，单位分；正 = 收入，负 = 支出，空 / 0 = 没记。只记人民币，不选币种。
 * - 输入：「35」「35.5」「-35」「+2000」「¥1,299.00」「1299元」都认；超过两位小数四舍五入到分。正负号可以写在数字前面，
 *   没写时听调用方给的方向（界面上「支出 / 收入」两个按钮）。
 * - 归到哪一天：设了日期就是日期（开始那天）；没设日期，做完了算做完那天；都没有算建的那天（后两种按「一天从几点开始」和任务时区）。
 * - 算不算：删掉的、关闭的（取消了）不算；待办、进行中、完成的都算。
 * - 成本页分组：按任务的第一个收支类别（分组是「支出」「收入」的类型）；没有就按第一个主类型（不算置顶、收藏这些标记）；都没有归「未分类」。
 *   一件任务只算一次，不会因为挂了几个类型重复计数。
 * - 时段：日 / 周 / 月 / 年。周从哪天开始跟着界面语言（weekStartsOn，中文周一）。
 */
import { addDays, daysInMonth, formatDate, parseDateKey, startOfWeek } from './dates';
import { dayOf } from './day-start';
import { formatMoney } from './money';
import { getLocale, intlLocale, weekStartsOn as localeWeekStart } from './i18n';
import { formatDateRange } from './date-range';
import type { DateKey, Task } from './types';

/** 最多记到 1000 亿（分），防止手滑多打一串零。 */
export const MONEY_MAX_CENTS = 10_000_000_000_000;

/** 存进任务前的样子：非零整数分（超出范围的截到上限），别的都当没记（null）。 */
export function normalizeMoneyCents(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.round(v);
  if (n === 0) return null;
  return Math.max(-MONEY_MAX_CENTS, Math.min(MONEY_MAX_CENTS, n));
}

/** 方向：支出（负）还是收入（正）。 */
export type MoneyDirection = 'expense' | 'income';

export const moneyDirectionOf = (cents: number | null | undefined): MoneyDirection | null => (!cents ? null : cents < 0 ? 'expense' : 'income');

/**
 * 解析输入框里的金额。返回：
 * - { cents, sign }：cents 是带正负号的分（sign 写了 '+' / '-' 就按它，否则按 direction）；
 * - null：空的（清掉）；
 * - 'invalid'：认不出（「三十」「35元左右」）。
 */
export function parseMoneyInput(text: string, direction: MoneyDirection): { cents: number; sign: '+' | '-' | null } | null | 'invalid' {
  let s = text.normalize('NFKC').replace(/\s+/g, '').replace(/[，,]/g, '');
  if (!s) return null;
  // 中文减号、长横、负号都当减号
  s = s.replace(/^[−–—－]/, '-');
  let sign: '+' | '-' | null = null;
  const m0 = /^([+-])/.exec(s);
  if (m0) {
    sign = m0[1] as '+' | '-';
    s = s.slice(1);
  }
  s = s.replace(/^(?:¥|rmb|cny)/i, '').replace(/(?:元|块|rmb|cny)$/i, '');
  if (!sign) {
    const m1 = /^([+-])/.exec(s);
    if (m1) {
      sign = m1[1] as '+' | '-';
      s = s.slice(1);
    }
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return 'invalid';
  const yuan = Number(s);
  if (!Number.isFinite(yuan)) return 'invalid';
  const abs = Math.min(MONEY_MAX_CENTS, Math.round(yuan * 100));
  if (abs === 0) return null;
  const neg = sign ? sign === '-' : direction === 'expense';
  return { cents: neg ? -abs : abs, sign };
}

/** 输入框里显示的样子：不带符号和正负号的元（「35」「35.50」）。 */
export function moneyInputText(cents: number | null | undefined): string {
  if (!cents) return '';
  const abs = Math.abs(cents);
  return abs % 100 === 0 ? String(abs / 100) : (abs / 100).toFixed(2);
}

/** 不带正负号的金额：「¥35」「¥35.50」「¥1,299」。 */
export function formatCny(cents: number): string {
  return formatMoney({ amount: Math.abs(cents) / 100, currency: 'CNY' });
}

/** 带正负号的金额：收入「+¥2,000」，支出「−¥35.50」（U+2212 减号，和加号一样宽），0 是「¥0」。 */
export function formatSignedCny(cents: number): string {
  if (!cents) return formatCny(0);
  return `${cents < 0 ? '−' : '+'}${formatCny(cents)}`;
}

type LedgerTask = Pick<Task, 'id' | 'deleted' | 'status' | 'scheduled_date' | 'done_at' | 'created_at' | 'time_zone'> & { money_cents?: number | null };

/** 这件任务算不算进成本：没删、没关闭，记了非零金额。 */
export function countsInLedger(t: LedgerTask): boolean {
  return !t.deleted && t.status !== '关闭' && !!normalizeMoneyCents(t.money_cents);
}

/** 金钱归到哪一天（见文件头）。 */
export function moneyDay(t: Pick<Task, 'scheduled_date' | 'done_at' | 'created_at' | 'status' | 'time_zone'>): DateKey {
  if (t.scheduled_date) return t.scheduled_date;
  if (t.status === '完成' && t.done_at) return dayOf(t.done_at, t.time_zone);
  return dayOf(t.created_at, t.time_zone);
}

// ───────────── 时段 ─────────────

export type PeriodKind = 'day' | 'week' | 'month' | 'year';
export const PERIOD_KINDS: readonly PeriodKind[] = ['day', 'week', 'month', 'year'];
export const isPeriodKind = (v: unknown): v is PeriodKind => typeof v === 'string' && (PERIOD_KINDS as readonly string[]).includes(v);

export interface Period {
  kind: PeriodKind;
  /** 第一天（含）。 */
  start: DateKey;
  /** 最后一天（含）。 */
  end: DateKey;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 某一天所在的时段。 */
export function periodOf(kind: PeriodKind, date: DateKey, weekStart: 0 | 1 = localeWeekStart()): Period {
  const { y, m } = parseDateKey(date);
  switch (kind) {
    case 'day':
      return { kind, start: date, end: date };
    case 'week': {
      const start = startOfWeek(date, weekStart);
      return { kind, start, end: addDays(start, 6) };
    }
    case 'month':
      return { kind, start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(daysInMonth(y, m))}` };
    case 'year':
      return { kind, start: `${y}-01-01`, end: `${y}-12-31` };
  }
}

/** 往前 / 往后翻 n 个时段。 */
export function stepPeriod(p: Period, n: number, weekStart: 0 | 1 = localeWeekStart()): Period {
  const { y, m } = parseDateKey(p.start);
  switch (p.kind) {
    case 'day':
      return periodOf('day', addDays(p.start, n), weekStart);
    case 'week':
      return periodOf('week', addDays(p.start, 7 * n), weekStart);
    case 'month': {
      const idx = y * 12 + (m - 1) + n;
      return periodOf('month', `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}-01`, weekStart);
    }
    case 'year':
      return periodOf('year', `${y + n}-01-01`, weekStart);
  }
}

/** 换一种时段，落在原来那段里的哪一天：今天在原来那段里就用今天，否则用那段的第一天。 */
export function switchPeriodKind(p: Period, kind: PeriodKind, today: DateKey, weekStart: 0 | 1 = localeWeekStart()): Period {
  const anchor = today >= p.start && today <= p.end ? today : p.start;
  return periodOf(kind, anchor, weekStart);
}

/** 这一段包不包括今天。 */
export const isCurrentPeriod = (p: Period, today: DateKey): boolean => today >= p.start && today <= p.end;

/** 时段的标题：日「12月6日 周日」、周「12月1日 – 7日」、月「2026年12月」、年「2026年」。不是今年的带年份。 */
export function periodLabel(p: Period, today: DateKey): string {
  const year = parseDateKey(p.start).y;
  const otherYear = year !== parseDateKey(today).y;
  switch (p.kind) {
    case 'day':
      return formatDate(p.start, { weekday: true, year: otherYear });
    case 'week':
      return formatDateRange(p.start, p.end, today);
    case 'month': {
      const { m } = parseDateKey(p.start);
      if (getLocale() === 'zh') return `${year}年${m}月`; // i18n-ignore 中文分支
      return new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', year: 'numeric', month: 'long' }).format(new Date(Date.UTC(year, m - 1, 1)));
    }
    case 'year':
      if (getLocale() === 'zh') return `${year}年`; // i18n-ignore 中文分支
      return new Intl.DateTimeFormat(intlLocale(), { timeZone: 'UTC', year: 'numeric' }).format(new Date(Date.UTC(year, 0, 1)));
  }
}

// ───────────── 汇总 ─────────────

/** 一笔：哪件任务、多少分（带正负）、哪天、归哪个类型（null = 未分类）。 */
export interface LedgerEntry<T = LedgerTask> {
  task: T;
  cents: number;
  day: DateKey;
  categoryId: string | null;
}

export interface LedgerGroup<T = LedgerTask> {
  /** 类型 id；null = 未分类。 */
  categoryId: string | null;
  /** 这组的合计（支出组是负数，收入组是正数）。 */
  cents: number;
  /** 按日期从新到旧，同一天金额大的在前。 */
  entries: LedgerEntry<T>[];
}

export interface Ledger<T = LedgerTask> {
  period: Period;
  /** 总支出（负数或 0）。 */
  expense: number;
  /** 总收入（正数或 0）。 */
  income: number;
  /** 结余 = 收入 + 支出。 */
  net: number;
  /** 一共几笔。 */
  count: number;
  /** 支出按类型分组，花得多的在前。 */
  expenseGroups: LedgerGroup<T>[];
  /** 收入按类型分组，挣得多的在前。 */
  incomeGroups: LedgerGroup<T>[];
}

function groupBy<T>(entries: readonly LedgerEntry<T>[]): LedgerGroup<T>[] {
  const m = new Map<string | null, LedgerGroup<T>>();
  for (const e of entries) {
    let g = m.get(e.categoryId);
    if (!g) m.set(e.categoryId, (g = { categoryId: e.categoryId, cents: 0, entries: [] }));
    g.cents += e.cents;
    g.entries.push(e);
  }
  const groups = [...m.values()];
  for (const g of groups) g.entries.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0) || Math.abs(b.cents) - Math.abs(a.cents));
  // 金额大的在前；一样大时「未分类」排最后，其余按 id 稳定排
  return groups.sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || (a.categoryId === null ? 1 : b.categoryId === null ? -1 : a.categoryId < b.categoryId ? -1 : 1));
}

/** 一个时段的汇总。entries 是全部记了钱的（countsInLedger 过的），这里只挑落在时段里的。 */
export function buildLedger<T>(entries: readonly LedgerEntry<T>[], period: Period): Ledger<T> {
  const inside = entries.filter((e) => e.day >= period.start && e.day <= period.end);
  const out = inside.filter((e) => e.cents < 0);
  const inc = inside.filter((e) => e.cents > 0);
  const expense = out.reduce((n, e) => n + e.cents, 0);
  const income = inc.reduce((n, e) => n + e.cents, 0);
  return { period, expense, income, net: income + expense, count: inside.length, expenseGroups: groupBy(out), incomeGroups: groupBy(inc) };
}

/**
 * 挑这件任务归哪个类型：第一个收支类别（isMoneyCategory 认的），没有就第一个，都没有 null。
 * ids 是任务上的主类型（已经去掉置顶、收藏这些标记），按挂的先后。
 */
export function ledgerCategoryOf(ids: readonly string[], isMoneyCategory: (id: string) => boolean): string | null {
  return ids.find(isMoneyCategory) ?? ids[0] ?? null;
}
