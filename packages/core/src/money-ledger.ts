/**
 * 金钱和成本页的纯逻辑（Rei 2026-12-06，docs/MONEY.md）。
 *
 * - 任务上的金钱：task.money_cents，人民币，单位分；正 = 收入，负 = 支出，空 / 0 = 没记。只记人民币，不选币种。
 * - 输入：「35」「35.5」「+2000」「¥1,299.00」「1299元」都认，也能写加减算式「35.67+5.64-7.12」；算到分（四舍五入）。
 *   每个数自带符号：不带符号是负（支出），带 + 是正（收入），带 - 是负。算出来正的是收入，负的是支出，0 不让存。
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

/** parseMoneyInput 算出来的结果。 */
export interface ParsedMoney {
  /** 带正负号的分：正是收入，负是支出；算式算出 0 时是 0（不让存）。 */
  cents: number;
  /** 是不是算式（不止一个数）：是的话预览写成「= −¥328.20」。 */
  isExpression: boolean;
}

/** 一个数换成「10 的 scale 次方」为单位的整数（BigInt，不经过浮点）。 */
function toScaled(int: string, frac: string, scale: number): bigint {
  return BigInt((int || '0') + frac.padEnd(scale, '0'));
}

/**
 * 解析输入框里的金额，可以写加减算式（docs/MONEY.md「填金额」）。每个数自带符号：不带符号是负（支出），
 * 带 + 是正（收入），带 - 是负；加起来正的是收入，负的是支出。返回：
 * - ParsedMoney：「334.76+6.56」→ −¥328.20，「35.67+5.64-7.12」→ −¥37.15，「+100-20」→ +¥80，「+2000」→ +¥2,000；
 *   算式算出 0（「3-3」「+5-5」）cents 是 0，不让存；
 * - null：空的、只有一个符号、单独一个 0（清掉）；
 * - 'invalid'：认不出（「三十」「35元左右」「35+」「1e9」）。
 *
 * 只认 + 和 -，数可以带小数；空格、千分位逗号、全角＋－。、各种减号、每个数前面的 ¥ 和后面的「元」「块」「rmb」都认。
 * 用整数算（BigInt，按最长的小数位放大），最后四舍五入到分，不会有 0.1+0.2 那种浮点误差。
 */
export function parseMoneyInput(text: string): ParsedMoney | null | 'invalid' {
  let s = normalizeMoneyText(text);
  if (!s) return null;
  // 「¥+100」「¥-35」：¥ 写在符号前面也认
  s = s.replace(/^¥([+-])/, '$1¥');
  // 第一个数：不带符号是负（支出）
  let neg = true;
  if (s[0] === '+' || s[0] === '-') {
    neg = s[0] === '-';
    s = s.slice(1);
  }
  if (!s) return null;
  const termRe = /^¥?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:元|块|¥)?/;
  const terms: { neg: boolean; int: string; frac: string }[] = [];
  for (;;) {
    const m = termRe.exec(s);
    if (!m) return 'invalid';
    terms.push({ neg, int: m[1] ?? '', frac: m[2] ?? m[3] ?? '' });
    s = s.slice(m[0].length);
    if (!s) break;
    if (s[0] !== '+' && s[0] !== '-') return 'invalid';
    neg = s[0] === '-';
    s = s.slice(1);
    if (!s) return 'invalid';
  }
  const scale = Math.max(2, ...terms.map((t) => t.frac.length));
  let sum = 0n;
  for (const t of terms) sum += (t.neg ? -1n : 1n) * toScaled(t.int, t.frac, scale);
  // 四舍五入到分（0.5 分往远离 0 的方向进）
  const div = 10n ** BigInt(scale - 2);
  const absSum = sum < 0n ? -sum : sum;
  let absCents = (absSum + div / 2n) / div;
  const isExpression = terms.length > 1;
  if (absCents === 0n) return isExpression ? { cents: 0, isExpression } : null;
  if (absCents > BigInt(MONEY_MAX_CENTS)) absCents = BigInt(MONEY_MAX_CENTS);
  const abs = Number(absCents);
  return { cents: sum < 0n ? -abs : abs, isExpression };
}

/** 统一写法：去空格和千分位逗号，全角转半角，各种减号转「-」，rmb / cny 当 ¥。 */
function normalizeMoneyText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[，,]/g, '')
    .replace(/[。]/g, '.')
    .replace(/[−–—﹣]/g, '-')
    .replace(/(?:rmb|cny)/gi, '¥');
}

/** 输入框里显示的样子：支出不带符号（「35.50」），收入前面加 +（「+2000」）。不带 ¥。 */
export function moneyInputText(cents: number | null | undefined): string {
  if (!cents) return '';
  const abs = Math.abs(cents);
  const t = abs % 100 === 0 ? String(abs / 100) : (abs / 100).toFixed(2);
  return cents > 0 ? `+${t}` : t;
}

/**
 * 把每一项的符号翻过来（点另一个收支按钮时用），算出来的金额正负对调：
 * 第一项不带符号的加 +，带 + 的去掉符号，带 - 的改成 +；后面的 + 换成 -，- 换成 +。
 * 「334.76+6.56」→「+334.76-6.56」，「+100-20」→「100+20」，空的 →「+」，「+」→ 空的。
 */
export function flipMoneyInput(text: string): string {
  const m = /^(\s*¥?\s*)([+\-−–—＋－﹣]?)(\s*)/.exec(text)!;
  const sign = m[2] ?? '';
  const lead = /[+＋]/.test(sign) ? '' : '+';
  const rest = text.slice(m[0].length).replace(/[+\-−–—＋－﹣]/g, (c) => (/[+＋]/.test(c) ? '-' : '+'));
  return `${m[1] ?? ''}${lead}${rest}`;
}

/**
 * 输入框现在是哪个方向，跟着算出来的结果走：正的是收入，负的是支出。
 * 空的算支出，只写了一个 + 算收入；认不出或算出 0 是 null（界面沿用上一次的方向）。
 */
export function moneyDirectionOfInput(text: string): MoneyDirection | null {
  const s = normalizeMoneyText(text).replace(/^¥/, '');
  if (s === '+') return 'income';
  if (s === '' || s === '-') return 'expense';
  const r = parseMoneyInput(text);
  if (!r || r === 'invalid' || !r.cents) return null;
  return r.cents > 0 ? 'income' : 'expense';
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
