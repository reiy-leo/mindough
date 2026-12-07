/**
 * 金钱与成本页（Rei 2026-12-06，docs/MONEY.md）：task.money_cents（人民币分，正收入负支出）、输入解析、显示、
 * 归哪天、日 / 周 / 月 / 年时段、按收支类别汇总；收支类别种子（每台设备补一次、同名不补、墓碑不复活）；
 * 迁移 v26、老客户端推上来的行不冲掉金额、两台设备同步、导出导入。
 */
import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { SqlAdapter, migrate } from '../src/storage/sql';
import { SCHEMA_VERSION } from '../src/storage/schema';
import { SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { exportArchive, planImport, applyImport } from '../src/archive';
import { setLocale } from '../src/i18n';
import {
  buildLedger,
  countsInLedger,
  formatSignedCny,
  ledgerCategoryOf,
  moneyDay,
  moneyInputText,
  moneyDirectionOfInput,
  flipMoneyInput,
  normalizeMoneyCents,
  parseMoneyInput,
  periodLabel,
  periodOf,
  stepPeriod,
  switchPeriodKind,
  MONEY_MAX_CENTS,
  type LedgerEntry,
} from '../src/money-ledger';
import { MONEY_CATEGORIES, MONEY_CATEGORY_IDS } from '../src/seed/money-categories';
import { PIN_CATEGORY_ID } from '../src/seed/builtin-checkin-categories';
import { seedDemo } from '../src/seed/demo';
import { local, mkTask } from './helpers';
import { NodeSqliteDriver } from './sql-drivers';

async function open(adapter: MemoryAdapter | SqlAdapter = new MemoryAdapter(), deviceId = 'dev1') {
  let t = local(2026, 12, 6, 9).getTime();
  return Store.open(adapter, { deviceId, now: () => new Date((t += 10)) });
}

describe('输入和显示', () => {
  it('认数字、小数、¥ 和「元」，四舍五入到分；不加符号是支出，开头写 + 是收入', () => {
    const v = (t: string) => {
      const r = parseMoneyInput(t);
      return r && typeof r === 'object' ? r.cents : r;
    };
    expect(parseMoneyInput('35')).toEqual({ cents: -3500, isExpression: false });
    expect(parseMoneyInput('+2000')).toEqual({ cents: 200000, isExpression: false });
    expect(parseMoneyInput('-35')).toEqual({ cents: -3500, isExpression: false });
    expect(v('35.5')).toBe(-3550);
    expect(v('-12.345')).toBe(-1235);
    expect(v('+12.344')).toBe(1234);
    expect(v('−8')).toBe(-800);
    expect(v('¥1,299.00')).toBe(-129900);
    expect(v('¥+100')).toBe(10000);
    expect(v('+¥100')).toBe(10000);
    expect(v('１２元')).toBe(-1200);
    expect(v('＋１２')).toBe(1200);
    expect(v('35rmb')).toBe(-3500);
    expect(v('.5')).toBe(-50);
    expect(v('5.')).toBe(-500);
    expect(parseMoneyInput('')).toBeNull();
    expect(parseMoneyInput('  ')).toBeNull();
    expect(parseMoneyInput('0')).toBeNull();
    expect(parseMoneyInput('+')).toBeNull();
    expect(parseMoneyInput('-')).toBeNull();
    expect(parseMoneyInput('0.001')).toBeNull();
    expect(parseMoneyInput('三十')).toBe('invalid');
    expect(parseMoneyInput('35元左右')).toBe('invalid');
    expect(parseMoneyInput('1e9')).toBe('invalid');
    expect(parseMoneyInput('++5')).toBe('invalid');
    expect(parseMoneyInput('5*3')).toBe('invalid');
    expect(v('9999999999999999')).toBe(-MONEY_MAX_CENTS);
  });

  it('加减算式：每个数自带符号，不带符号是负，带 + 是正；结果的正负定收支，整数算不出浮点误差', () => {
    expect(parseMoneyInput('334.76+6.56')).toEqual({ cents: -32820, isExpression: true });
    expect(parseMoneyInput('35.67+5.64-7.12')).toEqual({ cents: -3715, isExpression: true });
    expect(parseMoneyInput('+100-20')).toEqual({ cents: 8000, isExpression: true });
    expect(parseMoneyInput('-100-20')).toEqual({ cents: -12000, isExpression: true });
    const v = (t: string) => {
      const r = parseMoneyInput(t);
      return r && typeof r === 'object' ? r.cents : r;
    };
    // 结果的正负定收支：支出抵掉收入还有剩，就是收入
    expect(v('5+10')).toBe(500);
    expect(v('+5-10')).toBe(-500);
    expect(v('0.1+0.2')).toBe(10);
    expect(v('+0.1+0.2')).toBe(30);
    expect(v('-0.1-0.2')).toBe(-30);
    expect(v(' 35.67 + 5.64 - 7.12 ')).toBe(-3715);
    expect(v('35.67＋5.64－7.12')).toBe(-3715);
    expect(v('35。67+5。64')).toBe(-3003);
    expect(v('35.67+5.64−7.12')).toBe(-3715);
    expect(v('¥10-¥5元')).toBe(-1500);
    expect(v('¥+10+¥5元')).toBe(1500);
    expect(v('1,000-2,000.5')).toBe(-300050);
    // 先加起来再四舍五入：1.005 + 1.005 = 2.01，不是 1.01 + 1.01
    expect(v('+1.005+1.005')).toBe(201);
    expect(v('-1.005-1.005')).toBe(-201);
    expect(v('-0.004-0.004')).toBe(-1);
    expect(v('+0.123456789+0.876543211')).toBe(100);
    expect(v('-9999999999999999-1')).toBe(-MONEY_MAX_CENTS);
    // 算出 0：cents 是 0，界面不让存
    expect(parseMoneyInput('3+3')).toEqual({ cents: 0, isExpression: true });
    expect(parseMoneyInput('+5-5')).toEqual({ cents: 0, isExpression: true });
    expect(parseMoneyInput('0+0')).toEqual({ cents: 0, isExpression: true });
    // 写到一半
    expect(parseMoneyInput('35+')).toBe('invalid');
    expect(parseMoneyInput('334.76+6.56-')).toBe('invalid');
    expect(parseMoneyInput('35+-5')).toBe('invalid');
    expect(parseMoneyInput('35++5')).toBe('invalid');
  });

  it('切换支出 / 收入把每一项的符号翻过来；按钮跟着结果走', () => {
    expect(flipMoneyInput('334.76+6.56')).toBe('+334.76-6.56');
    expect(flipMoneyInput('+334.76-6.56')).toBe('334.76+6.56');
    expect(flipMoneyInput('35.67+5.64-7.12')).toBe('+35.67-5.64+7.12');
    expect(flipMoneyInput('+100-20')).toBe('100+20');
    expect(flipMoneyInput('-35')).toBe('+35');
    expect(flipMoneyInput('＋35')).toBe('35');
    expect(flipMoneyInput('¥+100')).toBe('¥100');
    expect(flipMoneyInput('35 − 5')).toBe('+35 + 5');
    expect(flipMoneyInput('')).toBe('+');
    expect(flipMoneyInput('+')).toBe('');
    for (const t of ['334.76+6.56', '35.67+5.64-7.12', '+100-20', '-35', '1,000-2,000.5']) {
      const a = parseMoneyInput(t) as { cents: number };
      expect((parseMoneyInput(flipMoneyInput(t)) as { cents: number }).cents).toBe(-a.cents);
    }
    expect(moneyDirectionOfInput('+3')).toBe('income');
    expect(moneyDirectionOfInput('＋3')).toBe('income');
    expect(moneyDirectionOfInput('3+5')).toBe('income');
    expect(moneyDirectionOfInput('334.76+6.56')).toBe('expense');
    expect(moneyDirectionOfInput('-3')).toBe('expense');
    expect(moneyDirectionOfInput('')).toBe('expense');
    expect(moneyDirectionOfInput('+')).toBe('income');
    expect(moneyDirectionOfInput('35+')).toBeNull();
    expect(moneyDirectionOfInput('3+3')).toBeNull();
  });

  it('存的样子：非零整数分，截到上限', () => {
    expect(normalizeMoneyCents(0)).toBeNull();
    expect(normalizeMoneyCents(null)).toBeNull();
    expect(normalizeMoneyCents('12')).toBeNull();
    expect(normalizeMoneyCents(12.4)).toBe(12);
    expect(normalizeMoneyCents(-MONEY_MAX_CENTS * 10)).toBe(-MONEY_MAX_CENTS);
  });

  it('显示：收入带加号、支出带减号；输入框里收入带 +，支出不带符号', () => {
    setLocale('zh');
    expect(formatSignedCny(200000)).toBe('+¥2,000');
    expect(formatSignedCny(-3550)).toBe('−¥35.50');
    expect(moneyInputText(-3550)).toBe('35.50');
    expect(moneyInputText(200000)).toBe('+2000');
    expect(parseMoneyInput(moneyInputText(200000))).toMatchObject({ cents: 200000 });
    expect(parseMoneyInput(moneyInputText(-3550))).toMatchObject({ cents: -3550 });
    expect(moneyInputText(null)).toBe('');
  });
});

describe('归哪天、算不算', () => {
  it('有日期看日期；没日期做完了看做完那天；都没有看建的那天', () => {
    const base = { status: '待办' as const, time_zone: null, done_at: null, created_at: local(2026, 12, 3, 10).toISOString() };
    expect(moneyDay({ ...base, scheduled_date: '2026-12-01' })).toBe('2026-12-01');
    expect(moneyDay({ ...base, scheduled_date: null, status: '完成', done_at: local(2026, 12, 5, 21).toISOString() })).toBe('2026-12-05');
    expect(moneyDay({ ...base, scheduled_date: null })).toBe('2026-12-03');
  });

  it('删掉的、关闭的、没记的不算', () => {
    expect(countsInLedger(mkTask('a', { money_cents: -100 }))).toBe(true);
    expect(countsInLedger(mkTask('a', { money_cents: -100, status: '完成' }))).toBe(true);
    expect(countsInLedger(mkTask('a', { money_cents: -100, status: '关闭' }))).toBe(false);
    expect(countsInLedger(mkTask('a', { money_cents: -100, deleted: true }))).toBe(false);
    expect(countsInLedger(mkTask('a', { money_cents: null }))).toBe(false);
  });
});

describe('时段', () => {
  it('日 / 周（周一或周日开始）/ 月 / 年，翻页跨月跨年', () => {
    expect(periodOf('week', '2026-12-06', 1)).toMatchObject({ start: '2026-11-30', end: '2026-12-06' });
    expect(periodOf('week', '2026-12-06', 0)).toMatchObject({ start: '2026-12-06', end: '2026-12-12' });
    expect(periodOf('month', '2026-02-10')).toMatchObject({ start: '2026-02-01', end: '2026-02-28' });
    expect(periodOf('year', '2026-02-10')).toMatchObject({ start: '2026-01-01', end: '2026-12-31' });
    expect(stepPeriod(periodOf('month', '2026-01-15'), -1)).toMatchObject({ start: '2025-12-01', end: '2025-12-31' });
    expect(stepPeriod(periodOf('month', '2026-12-15'), 1)).toMatchObject({ start: '2027-01-01' });
    expect(stepPeriod(periodOf('day', '2026-03-01'), -1).start).toBe('2026-02-28');
    expect(stepPeriod(periodOf('week', '2026-12-06', 1), -1, 1)).toMatchObject({ start: '2026-11-23', end: '2026-11-29' });
    expect(stepPeriod(periodOf('year', '2026-05-01'), -2).start).toBe('2024-01-01');
  });

  it('换时段：今天在原来那段里用今天，否则用那段第一天', () => {
    const today = '2026-12-06';
    expect(switchPeriodKind(periodOf('month', today), 'day', today).start).toBe(today);
    expect(switchPeriodKind(periodOf('month', '2026-10-20'), 'week', today, 1)).toMatchObject({ start: '2026-09-28' });
  });

  it('标题：中文写法，别的年份带年', () => {
    setLocale('zh');
    const today = '2026-12-06';
    expect(periodLabel(periodOf('month', today), today)).toBe('2026年12月');
    expect(periodLabel(periodOf('year', today), today)).toBe('2026年');
    expect(periodLabel(periodOf('day', today), today)).toBe('12月6日 周日');
    expect(periodLabel(periodOf('day', '2025-12-06'), today)).toContain('2025年');
    setLocale('en');
    expect(periodLabel(periodOf('month', today), today)).toBe('December 2026');
    setLocale('zh');
  });
});

describe('汇总', () => {
  const e = (id: string, cents: number, day: string, categoryId: string | null): LedgerEntry<{ id: string }> => ({ task: { id }, cents, day, categoryId });
  it('只算落在时段里的；支出、收入分开按类型分组，金额大的在前；结余 = 收入 + 支出', () => {
    const entries = [e('a', -3000, '2026-12-01', 'food'), e('b', -5000, '2026-12-02', 'food'), e('c', -12000, '2026-12-03', 'home'), e('d', 100000, '2026-12-05', 'salary'), e('x', -999, '2026-11-30', 'food'), e('n', -100, '2026-12-04', null), e('g', 2000, '2026-12-04', 'food')];
    const l = buildLedger(entries, periodOf('month', '2026-12-06'));
    expect(l).toMatchObject({ expense: -20100, income: 102000, net: 81900, count: 6 });
    expect(l.expenseGroups.map((g) => [g.categoryId, g.cents])).toEqual([['home', -12000], ['food', -8000], [null, -100]]);
    expect(l.expenseGroups[1]!.entries.map((x) => x.task.id)).toEqual(['b', 'a']);
    expect(l.incomeGroups.map((g) => [g.categoryId, g.cents])).toEqual([['salary', 100000], ['food', 2000]]);
  });

  it('挂了几个类型：先挑收支类别，没有就第一个，都没有是未分类', () => {
    const money = new Set(['food']);
    expect(ledgerCategoryOf(['watch', 'food'], (c) => money.has(c))).toBe('food');
    expect(ledgerCategoryOf(['watch', 'game'], (c) => money.has(c))).toBe('watch');
    expect(ledgerCategoryOf([], (c) => money.has(c))).toBeNull();
  });
});

describe('Store', () => {
  it('记金额、清掉；重复、倒数日记不上；成本按第一个收支类别，置顶不算', async () => {
    const s = await open();
    await s.seedMoneyCategoriesOnce('local');
    const t = s.createTask({ body_md: '午饭', scheduled_date: '2026-12-06' });
    s.setTaskMoney(t.id, -3550);
    expect(s.get('task', t.id)!.money_cents).toBe(-3550);
    s.setTaskCategories(t.id, [PIN_CATEGORY_ID, MONEY_CATEGORY_IDS.food]);
    const l = s.ledger(periodOf('day', '2026-12-06'));
    expect(l.expense).toBe(-3550);
    expect(l.expenseGroups[0]!.categoryId).toBe(MONEY_CATEGORY_IDS.food);
    s.setTaskMoney(t.id, 0);
    expect(s.get('task', t.id)!.money_cents).toBeNull();
    const habit = s.createTask({ body_md: '跑步', recurrence: 'FREQ=DAILY' });
    s.setTaskMoney(habit.id, -100);
    expect(s.get('task', habit.id)!.money_cents).toBeNull();
    // 关闭了不算
    s.setTaskMoney(t.id, -100);
    s.updateTask(t.id, { status: '关闭' });
    expect(s.ledger(periodOf('day', '2026-12-06')).count).toBe(0);
  });

  it('换进「支出」组的自建类型也算收支类别', async () => {
    const s = await open();
    const c = s.createCategory('猫粮', 'cat', '#888888');
    const other = s.createCategory('宠物', 'paw-print', '#888888');
    const t = s.createTask({ body_md: '买猫粮', money_cents: -9900, scheduled_date: '2026-12-06' });
    s.setTaskCategories(t.id, [other.id, c.id]);
    expect(s.ledgerCategoryOf(s.get('task', t.id)!)).toBe(other.id);
    s.setCategoryGroup(c.id, 'expense');
    expect(s.isMoneyCategory(c.id)).toBe(true);
    expect(s.ledgerCategoryOf(s.get('task', t.id)!)).toBe(c.id);
  });
});

describe('收支类别种子', () => {
  it('新空库打开先不补，没登录时补一次；默认在「支出」「收入」两组；只补一次', async () => {
    const adapter = new MemoryAdapter();
    const s = await open(adapter);
    expect(s.get('category', MONEY_CATEGORY_IDS.food)).toBeUndefined();
    expect(await s.seedMoneyCategoriesOnce('local')).toBe(MONEY_CATEGORIES.length);
    expect(s.categoryGroup(MONEY_CATEGORY_IDS.food)).toBe('expense');
    expect(s.categoryGroup(MONEY_CATEGORY_IDS.salary)).toBe('income');
    expect(s.get('category', MONEY_CATEGORY_IDS.food)).toMatchObject({ name: '餐饮', builtin: false, hidden: false });
    // 不锁定：能改名、能设成不显示；设了不显示的不会被重新补成显示
    expect(s.isCategoryLocked(MONEY_CATEGORY_IDS.food)).toBe(false);
    s.updateCategory(MONEY_CATEGORY_IDS.food, { name: '吃饭' });
    s.setCategoryState(MONEY_CATEGORY_IDS.bonus, 'hidden');
    expect(await s.seedMoneyCategoriesOnce('local')).toBe(0);
    await s.flush();
    const again = await open(adapter);
    expect(await again.seedMoneyCategoriesOnce('local')).toBe(0);
    expect(again.get('category', MONEY_CATEGORY_IDS.food)?.name).toBe('吃饭');
    expect(again.get('category', MONEY_CATEGORY_IDS.bonus)?.hidden).toBe(true);
    expect(again.categories(true).filter((c) => c.name === '餐饮')).toHaveLength(0);
  });

  it('老库打开就补；已有同名类型的不补那一个', async () => {
    const adapter = new MemoryAdapter();
    const s = await open(adapter);
    s.createCategory('交通', 'car', '#123456');
    await s.flush();
    const s2 = await open(adapter);
    expect(s2.get('category', MONEY_CATEGORY_IDS.food)?.name).toBe('餐饮');
    expect(s2.get('category', MONEY_CATEGORY_IDS.transport)).toBeUndefined();
    expect(s2.categories().filter((c) => c.name === '交通')).toHaveLength(1);
  });

  it('两台设备：A 补了又改名，新设备 B 第一次同步后看到改过的名字，不重复建', async () => {
    const remote = new MemoryRemote();
    const dev = async (id: string) => {
      const store = await open(new MemoryAdapter(), id);
      const engine = new SyncEngine(store, remote.transport(), { account: 'rei@example.com', now: () => store.now(), timers: { set: () => 0, clear: () => {} } });
      return { store, sync: () => engine.syncNow() };
    };
    const A = await dev('devA');
    await A.sync();
    expect(A.store.get('category', MONEY_CATEGORY_IDS.food)?.name).toBe('餐饮');
    A.store.updateCategory(MONEY_CATEGORY_IDS.food, { name: '吃饭' });
    const t = A.store.createTask({ body_md: '午饭', money_cents: -2800 });
    await A.sync();
    const B = await dev('devB');
    await B.sync();
    expect(B.store.get('category', MONEY_CATEGORY_IDS.food)?.name).toBe('吃饭');
    expect(B.store.categories().filter((c) => c.name === '餐饮')).toHaveLength(0);
    expect(B.store.get('task', t.id)!.money_cents).toBe(-2800);
  });

  it('演示数据带收支类别和几笔钱', async () => {
    const s = await open();
    seedDemo(s);
    expect(s.get('category', MONEY_CATEGORY_IDS.salary)).toBeDefined();
    const l = s.ledger(periodOf('year', s.today()));
    expect(l.income).toBeGreaterThan(0);
    expect(l.expense).toBeLessThan(0);
  });
});

describe('存储、同步、导出', () => {
  it('迁移 v26：SQLite 有 money_cents 列，重开读回', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(26);
    const driver = new NodeSqliteDriver();
    await migrate(driver);
    const s = await open(new SqlAdapter(driver));
    const t = s.createTask({ body_md: '工资', money_cents: 1580000 });
    await s.flush();
    const again = await open(new SqlAdapter(driver));
    expect(again.get('task', t.id)!.money_cents).toBe(1580000);
  });

  it('老客户端推上来的任务行没有这一列：沿用本机的金额', async () => {
    const s = await open();
    const t = s.createTask({ body_md: '房租', money_cents: -300000 });
    const { money_cents: _drop, ...old } = s.get('task', t.id)!;
    s.applyRemote([{ table: 'task', row: { ...old, body_md: '房租（改）', updated_at: '9999999999999-0000-old' } as never }]);
    expect(s.get('task', t.id)).toMatchObject({ body_md: '房租（改）', money_cents: -300000 });
  });

  it('导出写成元，导入换回分', async () => {
    const s = await open();
    const t = s.createTask({ body_md: '奖金', money_cents: 123456 });
    const { files } = exportArchive(s);
    const md = files.find((f) => f.path.endsWith('.md') && new TextDecoder().decode(f.data).includes('奖金'))!;
    expect(new TextDecoder().decode(md.data)).toContain('money: 1234.56');
    const dst = await open(new MemoryAdapter(), 'dev2');
    applyImport(dst, planImport(dst, files));
    expect(dst.get('task', t.id)!.money_cents).toBe(123456);
  });
});
