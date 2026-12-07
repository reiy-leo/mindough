import { useState } from 'react';
import { Button as RacButton } from 'react-aria-components';
import { ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Wallet } from 'lucide-react';
import {
  categoryIcon,
  formatCny,
  formatSignedCny,
  isCurrentPeriod,
  isPeriodKind,
  periodLabel,
  periodOf,
  stepPeriod,
  switchPeriodKind,
  type LedgerGroup,
  type Period,
  type PeriodKind,
  type Store,
  type Task,
} from '@mindough/core';
import { useStore } from '../store/StoreProvider';
import { Empty, IconButton, Section, Segmented } from '../ui/primitives';
import { TaskRow } from '../components/TaskRow';
import { dataLabel, tr, trc } from '../lib/i18n';
import { typeIcon } from '../lib/icons';

/**
 * 成本（侧栏「持续 → 成本」，#/cost；Rei 2026-12-06「在侧边栏持续添加一个"成本"，每个月、每天、每周的总支出、总收入，
 * 过去的月份或年份也可以查看。按照类别分类」，docs/MONEY.md）。
 * - 上面切日 / 周 / 月 / 年，左右箭头翻到前一段、后一段；不在当前这段时多一个「今天 / 本周 / 本月 / 今年」回来。
 * - 三格：总支出、总收入、结余。
 * - 下面支出、收入各一段，按类型分组（core money-ledger.ts：任务的第一个类型，不看分组，Rei 2026-12-07；没有类型是「未分类」），
 *   花得多 / 挣得多的在前；每组一行，带占比条，点开列出这组的任务（TaskRow，点行在右列看详情）。
 * - 选的是日 / 周 / 月 / 年只存本机（localStorage），每次打开都从包含今天的那一段开始。
 * - 归档项目里的任务也算（钱是真花了），删掉的、关闭的不算。
 */
const KIND_KEY = 'mindough:cost.kind';

function savedKind(): PeriodKind {
  try {
    const v = localStorage.getItem(KIND_KEY);
    return isPeriodKind(v) ? v : 'month';
  } catch {
    return 'month';
  }
}

const KIND_LABEL: Record<PeriodKind, () => string> = {
  day: () => tr('日'),
  week: () => tr('周'),
  month: () => tr('月'),
  year: () => tr('年'),
};

const CURRENT_LABEL: Record<PeriodKind, () => string> = {
  day: () => tr('今天'),
  week: () => tr('本周'),
  month: () => tr('本月'),
  year: () => tr('今年'),
};

export function CostPage() {
  const store = useStore();
  const today = store.today();
  const [period, setPeriod] = useState<Period>(() => periodOf(savedKind(), today));
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const ledger = store.ledger(period);
  const current = isCurrentPeriod(period, today);
  const setKind = (k: PeriodKind) => {
    try {
      localStorage.setItem(KIND_KEY, k);
    } catch {
      /* 存不了就算了 */
    }
    setPeriod(switchPeriodKind(period, k, today));
  };
  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const label = periodLabel(period, today);

  return (
    <div className="page cost-page">
      <h1 className="sr-only">{trc('导航', '成本')}</h1>
      <div className="cost-bar">
        <Segmented<PeriodKind> label={tr('按什么时段看')} value={period.kind} onChange={setKind} options={(['day', 'week', 'month', 'year'] as const).map((k) => ({ id: k, label: KIND_LABEL[k]() }))} />
        <div className="cost-nav" role="group" aria-label={tr('翻页')}>
          <IconButton label={tr('上一段')} onPress={() => setPeriod(stepPeriod(period, -1))}>
            <ChevronLeft size={18} aria-hidden />
          </IconButton>
          <span className="cost-period" aria-live="polite">
            {label}
          </span>
          <IconButton label={tr('下一段')} onPress={() => setPeriod(stepPeriod(period, 1))}>
            <ChevronRight size={18} aria-hidden />
          </IconButton>
          {!current && (
            <RacButton className="cost-today" onPress={() => setPeriod(periodOf(period.kind, today))}>
              {CURRENT_LABEL[period.kind]()}
            </RacButton>
          )}
        </div>
      </div>

      <div className="cost-summary" role="group" aria-label={tr('{period}的收支', { period: label })}>
        <div className="cost-tile">
          <span className="cost-tile-label">{tr('支出')}</span>
          <span className="cost-tile-value money-out">{formatCny(ledger.expense)}</span>
        </div>
        <div className="cost-tile">
          <span className="cost-tile-label">{tr('收入')}</span>
          <span className="cost-tile-value money-in">{formatCny(ledger.income)}</span>
        </div>
        <div className="cost-tile">
          <span className="cost-tile-label">{tr('结余')}</span>
          <span className={`cost-tile-value${ledger.net < 0 ? ' money-out' : ledger.net > 0 ? ' money-in' : ''}`}>{ledger.net ? formatSignedCny(ledger.net) : formatCny(0)}</span>
        </div>
      </div>

      {ledger.count === 0 ? (
        <Empty icon={<Wallet size={28} />} title={tr('这段时间没有收支')} hint={tr('在任务详情的「+」里选「金钱」，记下花了多少、挣了多少。')} />
      ) : (
        <>
          {ledger.expenseGroups.length > 0 && (
            <Section title={tr('支出')} extra={<span className="muted small">{tr('{length} 笔', { length: ledger.expenseGroups.reduce((n, g) => n + g.entries.length, 0) })}</span>}>
              <GroupList store={store} groups={ledger.expenseGroups} total={ledger.expense} dir="out" open={open} onToggle={toggle} showDate={period.kind !== 'day'} />
            </Section>
          )}
          {ledger.incomeGroups.length > 0 && (
            <Section title={tr('收入')} extra={<span className="muted small">{tr('{length} 笔', { length: ledger.incomeGroups.reduce((n, g) => n + g.entries.length, 0) })}</span>}>
              <GroupList store={store} groups={ledger.incomeGroups} total={ledger.income} dir="in" open={open} onToggle={toggle} showDate={period.kind !== 'day'} />
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function GroupList({
  store,
  groups,
  total,
  dir,
  open,
  onToggle,
  showDate,
}: {
  store: Store;
  groups: readonly LedgerGroup<Task>[];
  total: number;
  dir: 'in' | 'out';
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
  showDate: boolean;
}) {
  return (
    <ul className="cost-groups">
      {groups.map((g) => {
        const key = `${dir}:${g.categoryId ?? ''}`;
        const cat = g.categoryId ? store.category(g.categoryId) : undefined;
        const name = cat ? dataLabel(cat.name) : tr('未分类');
        const Icon = cat ? typeIcon(categoryIcon(cat)) : CircleHelp;
        const share = total ? Math.abs(g.cents) / Math.abs(total) : 0;
        const pct = Math.round(share * 100);
        const expanded = open.has(key);
        const listId = `cost-list-${dir}-${g.categoryId ?? 'none'}`;
        return (
          <li key={key} className={`cost-group${expanded ? ' is-open' : ''}`}>
            <RacButton className="cost-group-head" aria-expanded={expanded} aria-controls={listId} onPress={() => onToggle(key)}>
              <span className="cost-cat-icon" style={cat?.color ? { color: cat.color } : undefined} aria-hidden>
                <Icon size={16} />
              </span>
              <span className="cost-group-main">
                <span className="cost-group-line">
                  <span className="cost-group-name">{name}</span>
                  <span className="cost-group-count muted small">{tr('{length} 笔', { length: g.entries.length })}</span>
                  <span className={`cost-group-amount money-${dir}`}>{formatCny(g.cents)}</span>
                </span>
                <span className="cost-share" aria-label={tr('占 {pct}%', { pct })}>
                  <span className="cost-share-fill" style={{ width: `${Math.max(2, pct)}%`, ...(cat?.color ? { background: cat.color } : {}) }} />
                </span>
              </span>
              <ChevronDown size={16} className="cost-chevron" aria-hidden />
            </RacButton>
            {expanded && (
              <div id={listId} className="task-list plain cost-tasks">
                {g.entries.map((e) => (
                  <TaskRow key={e.task.id} store={store} task={e.task} showDate={showDate} showMyDay={false} showCheckIn={false} trailing={<span className={`cost-task-amount money-${dir}`}>{formatSignedCny(e.cents)}</span>} />
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
