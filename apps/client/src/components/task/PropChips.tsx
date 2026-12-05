/**
 * 任务详情的属性胶囊行（Rei 2026-10-25 选方案 A · 胶囊行）：
 * - 只显示设置过的单值属性（默认值 = 没设，见 lib/prop-chips.ts），一行胶囊、自动换行，顺序固定；
 * - 点胶囊打开这个属性原来的选择器（类型下拉、完成方式、日期面板、重复、提醒、组）；
 * - 类型能挂多个（Rei 2026-10-28）：胶囊写「游戏、运动」，点开是可搜索的多选下拉；
 * - 资料（含人物）不是胶囊，挂了就在胶囊下面按库分组（TaskDetail 的 RefsSection）；一条没挂时「+」菜单里有「资料」；
 * - 桌面悬停出现小 ×，点了清除回默认（胶囊消失，提示里可撤销）；触屏没有 ×，在选择器里选「无」那一项；
 * - 键盘：Tab 到胶囊，Enter / 空格打开，Backspace / Delete 清除；
 * - 行尾「+」：菜单列出没设的属性，选一项直接打开它的选择器；全都设了「+」隐藏；一个都没设时是「+ 添加属性」。
 * - 菜单里的「附件」（Rei 2026-10-25）：打开系统文件选择（可多选），加过附件也一直在，所以能加附件时「+」不藏。
 * - 里程碑（Rei 2026-11-13 09:19）：只有项目里的任务有，紧跟项目；点开是这个项目里程碑的可搜索下拉，能新建（MilestonePicker）。
 * - 菜单里的「打卡描述」（Rei 2026-11-13 07:25）：只有打卡、而且还没写时有；选了在胶囊行上面打开那个框、光标进去（框是 TaskDetail 的 CheckInNote）。
 * - 金钱（Rei 2026-12-06，docs/MONEY.md）：在心情后面；胶囊写「−¥35.50」「+¥2,000」，支出红、收入绿；点开是 MoneyEditor（支出 / 收入 + 金额）。
 * - 菜单分三组、组间分隔线（Rei 2026-11-11）：日期、完成方式、重复、提醒 ｜ 项目、资料、类型 ｜ 心情、金钱、打卡描述、附件、卡片颜色（lib/prop-chips PROP_SECTION；项目 2026-11-12 挪进第 2 组）；
 *   胶囊行按同一个 PROP_ORDER 排，不画分隔。
 * 资料行和任务字段（进度、看到哪…）不在这里，仍在原来的属性卡片里。
 */
import { useLocked } from '../../lib/strict';
import { useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Button as RacButton, Dialog, Menu, MenuItem, MenuTrigger, Popover, Separator } from 'react-aria-components';
import { Bell, CalendarDays, Library, Milestone as MilestoneIcon, NotebookText, Paintbrush, Paperclip, Plus, Repeat, Shapes, Smile, Tag, Wallet, X } from 'lucide-react';
import { MoodIcon } from '../journal/MoodIcon';
import { MoodGrid } from '../journal/MoodGrid';
import {
  checkInMode,
  describeCompletion,
  describeRecurrence,
  formatTaskTime,
  parseRecurrence,
  type Store,
  type Task,
  categoryIcon,
  cardColorOf,
  CARD_COLOR_VALUES,
  moodLabel,
  formatSignedCny,
} from '@mindough/core';
import { MoneyEditor } from './MoneyEditor';
import { CardColorPicker } from '../CardColorPicker';
import { cardColorLabel } from '../../lib/card-colors';
import { useSettings } from '../../lib/settings';
import { useUi } from '../../lib/ui';
import { useLunarUi } from '../../lib/lunar';
import { dataLabel, tr, trc } from '../../lib/i18n';
import { typeIcon } from '../../lib/icons';
import { addMenuSections, clearPatch, setProps, type AddMenuId, type PropId } from '../../lib/prop-chips';
import { CategoryList } from '../CategoryPicker';
import { RefPicker } from '../library/RefPicker';
import { CompletionChoice, CompletionSentence, GroupList, MODE_ICON, RepeatEditor, modeDefaults } from './pickers';
import { TaskDatePicker, dateChipState } from './TaskDatePicker';
import { TaskDateText } from '../TaskDateText';
import { useDateDisplay } from '../../lib/date-display';
import { formatRemindTime, RemindPanel } from './RemindPanel';
import { GroupIcon } from '../project/GroupIcon';
import { MilestoneList } from './MilestonePicker';

/** 属性名（胶囊的 aria-label、「+」菜单、弹层标题共用；叫法同原来的属性列表）。 */
export function propLabel(id: PropId): string {
  switch (id) {
    case 'refs':
      return tr('资料');
    case 'mode':
      return tr('完成方式');
    case 'date':
      return tr('日期');
    case 'repeat':
      return tr('重复');
    case 'category':
      return trc('分类', '类型');
    case 'remind':
      return tr('提醒');
    case 'group':
      return trc('属性', '项目');
    case 'milestone':
      return tr('里程碑');
    case 'mood':
      return tr('心情');
    case 'money':
      return tr('金钱');
    case 'color':
      return tr('卡片颜色');
  }
}

/** 弹层要宽一点的（里面是一段句子 / 列表）。 */
const WIDE: ReadonlySet<PropId> = new Set(['mode', 'repeat', 'category', 'refs', 'milestone']);
/** 手机上从底部出来的（下拉列表）。 */
const SHEET: ReadonlySet<PropId> = new Set(['category', 'refs', 'date', 'milestone']);

interface ChipView {
  icon: ReactNode;
  text: ReactNode;
  /** 读屏用的值 */
  aria: string;
  danger?: boolean;
  color?: string;
  /** 金钱：支出（红）还是收入（绿）。 */
  money?: 'in' | 'out';
}

export function PropChips({
  store,
  task,
  today,
  onAttach,
  onAddNote,
}: {
  store: Store;
  task: Task;
  today: string;
  /** 给了就在「+」菜单最后放「附件」，选好的文件交给它（走 addAttachments）。 */
  onAttach?: (files: File[]) => void;
  /** 给了就在「+」菜单第 3 组放「打卡描述」（打卡、还没写时由 TaskDetail 给），选了调它打开那个框。 */
  onAddNote?: () => void;
}) {
  const ui = useUi();
  const { theme } = useSettings();
  // 严格模式下完成 / 关闭的任务（Rei 2026-11-08）：胶囊只显示、点不开，没有 × 和「+」
  const locked = useLocked(task);
  const lunarUi = useLunarUi();
  const dateMode = useDateDisplay();
  const [open, setOpen] = useState<{ id: PropId; via: 'chip' | 'add' } | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const chipRefs = useRef(new Map<PropId, HTMLElement>());
  const rowRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cats = store.categoriesOfTask(task);
  const refGroups = store.taskRefs(task.id);
  const milestone = store.milestoneOf(task);
  const counts = { categories: cats.length, refs: refGroups.reduce((n, g) => n + g.entries.length, 0), milestone: !!milestone };
  const shown = setProps(task, counts);
  const addSections = addMenuSections(task, counts, !!onAttach, !!onAddNote);
  const addItems = addSections.flat();
  const patch = (p: Partial<Task>) => store.updateTask(task.id, p);
  const group = store.get('group', task.group_id);
  const cat = cats[0];

  const view = (id: PropId): ChipView => {
    switch (id) {
      case 'refs':
        return { icon: <Library size={14} />, text: '', aria: '' };
      case 'mode': {
        const Icon = MODE_ICON[checkInMode(task)];
        const s = describeCompletion({ ...task, completion_mode: checkInMode(task) }, today, dateMode);
        return { icon: <Icon size={14} />, text: s, aria: s };
      }
      case 'date': {
        const st = dateChipState(store, task, today, dateMode);
        return {
          icon: <CalendarDays size={14} />,
          text: task.scheduled_date ? <TaskDateText task={task} today={today} /> : '',
          aria: st.text,
          danger: st.danger,
        };
      }
      case 'repeat': {
        const s = describeRecurrence(parseRecurrence(task.recurrence), { lunar: lunarUi, today });
        return { icon: <Repeat size={14} />, text: s, aria: s };
      }
      case 'category': {
        const s = cats.map((c) => dataLabel(c.name)).join(tr('、'));
        const Icon = cat ? typeIcon(categoryIcon(cat)) : Tag;
        return { icon: <Icon size={14} />, text: s, aria: s, ...(cat?.color ? { color: cat.color } : {}) };
      }
      case 'remind': {
        const s = task.remind_time ? formatTaskTime(task.remind_time, { mode: dateMode, date: task.scheduled_date, timeZone: task.time_zone }) : formatRemindTime(task.remind_time);
        return { icon: <Bell size={14} />, text: s, aria: s };
      }
      case 'group': {
        const s = group?.name ?? '';
        return { icon: group ? <GroupIcon group={group} size={16} /> : <Shapes size={14} />, text: s, aria: s };
      }
      case 'milestone': {
        const s = milestone?.name ?? '';
        return { icon: <MilestoneIcon size={14} />, text: s, aria: s };
      }
      case 'mood': {
        const s = moodLabel(task.mood);
        return { icon: <MoodIcon mood={task.mood ?? ''} size={16} />, text: s, aria: s };
      }
      case 'money': {
        const cents = task.money_cents ?? 0;
        const s = formatSignedCny(cents);
        return { icon: <Wallet size={14} />, text: s, aria: cents < 0 ? tr('支出 {amount}', { amount: s }) : tr('收入 {amount}', { amount: s }), money: cents < 0 ? 'out' : 'in' };
      }
      case 'color': {
        const c = cardColorOf(task);
        const s = cardColorLabel(c);
        return {
          icon: <span className="pchip-swatch" style={c ? ({ '--cd-swatch': CARD_COLOR_VALUES[c][theme] } as CSSProperties) : undefined} />,
          text: s,
          aria: s,
        };
      }
    }
  };

  /** 清除回默认（提示里可撤销）；焦点交给下一个胶囊或「+」。 */
  const clear = (id: PropId) => {
    let undo: () => void;
    if (id === 'category') {
      const ids = cats.map((c) => c.id);
      store.setTaskCategories(task.id, []);
      undo = () => store.setTaskCategories(task.id, ids);
    } else if (id === 'refs') {
      return;
    } else {
      const p = clearPatch(id)!;
      const snap = Object.fromEntries(Object.keys(p).map((k) => [k, task[k as keyof Task]])) as Partial<Task>;
      patch(p);
      undo = () => patch(snap);
    }
    ui.toast({ message: tr('已清除「{label}」', { label: propLabel(id) }), actions: [{ label: tr('撤销'), onPress: undo }] });
    const i = shown.indexOf(id);
    const next = shown[i + 1] ?? shown[i - 1];
    requestAnimationFrame(() => {
      const el = (next && next !== id ? chipRefs.current.get(next) : null) ?? addRef.current ?? rowRef.current?.querySelector<HTMLElement>('.pchip-add');
      el?.focus();
    });
  };

  const openFor = (id: PropId, via: 'chip' | 'add', el: HTMLElement | null) => {
    anchor.current = el;
    setOpen({ id, via });
  };

  const close = () => setOpen(null);

  const picker = (id: PropId): ReactNode => {
    switch (id) {
      case 'refs':
        return (
          <RefPicker
            store={store}
            selected={new Set(refGroups.flatMap((g) => g.entries.map((e) => e.id)))}
            defaultLibrary={store.get('task_type', task.type_id)?.id ?? null}
            onToggle={(k, on) => store.toggleTaskRef(task.id, k, on)}
          />
        );
      case 'mode':
        return (
          <div className="pop-section">
            {/* 目标 1 的计数打卡当勾选完成显示（core checkInMode，Rei 2026-11-09） */}
            <CompletionChoice compact locked recurring={!!task.recurrence} value={checkInMode(task)} onChange={(m) => patch(modeDefaults(m, { ...task, completion_mode: checkInMode(task) }))} />
            <CompletionSentence value={task} today={today} onChange={(p) => patch(p)} />
          </div>
        );
      case 'date':
        return <TaskDatePicker store={store} task={task} today={today} onDone={close} />;
      case 'repeat':
        return (
          <div className="pop-section">
            <RepeatEditor value={task.recurrence} today={today} countdownAnchor={task.completion_mode === 'countdown' ? (task.target_date ?? null) : undefined} onChange={(r) => patch({ recurrence: r })} />
          </div>
        );
      case 'category':
        return <CategoryList store={store} value={cats.map((c) => c.id)} onChange={(ids) => store.setTaskCategories(task.id, ids)} onDone={close} />;
      case 'remind':
        return (
          <RemindPanel
            value={task.remind_time}
            task={task}
            onChange={(v) => {
              patch({ remind_time: v });
              close();
            }}
          />
        );
      case 'mood':
        return (
          <div className="pop-section">
            <MoodGrid
              value={task.mood}
              onPick={(m) => {
                patch({ mood: m });
                close();
              }}
            />
          </div>
        );
      case 'money':
        return <MoneyEditor value={task.money_cents} onChange={(c) => store.setTaskMoney(task.id, c)} onDone={close} />;
      case 'color':
        return (
          <div className="pop-section">
            <CardColorPicker store={store} task={task} onDone={close} />
          </div>
        );
      case 'milestone':
        return task.group_id ? (
          <MilestoneList store={store} groupId={task.group_id} value={milestone?.id ?? null} onChange={(id) => store.setTaskMilestone(task.id, id)} onDone={close} />
        ) : null;
      case 'group':
        return (
          <GroupList
            store={store}
            value={task.group_id}
            onChange={(gid) => {
              patch({ group_id: gid });
              close();
            }}
          />
        );
    }
  };

  const empty = shown.length === 0;
  // 从「+」打开最后一项时先别藏「+」（弹层还挂在它上面）
  const showAdd = addItems.length > 0 || open?.via === 'add';

  return (
    <div ref={rowRef} className={`pchips${empty ? ' is-empty' : ''}`} role="group" aria-label={tr('属性')}>
      {shown.map((id) => {
        const v = view(id);
        const label = propLabel(id);
        return (
          <span key={id} className={`pchip-wrap${v.danger ? ' is-danger' : ''}${v.color ? ' has-color' : ''}${v.money ? ` is-money-${v.money}` : ''}`} style={v.color ? ({ '--chip-color': v.color } as CSSProperties) : undefined}>
            <RacButton
              ref={(el: HTMLButtonElement | null) => {
                if (el) chipRefs.current.set(id, el);
                else chipRefs.current.delete(id);
              }}
              className={`pchip pchip-${id}`}
              aria-label={tr('{label}：{value}', { label, value: v.aria })}
              aria-haspopup="dialog"
              aria-expanded={open?.id === id}
              isDisabled={locked}
              onPress={(e) => openFor(id, 'chip', e.target as HTMLElement)}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' || e.key === 'Delete') {
                  e.preventDefault();
                  clear(id);
                } else e.continuePropagation();
              }}
            >
              <span className="pchip-icon" aria-hidden>
                {v.icon}
              </span>
              <span className="pchip-text">{v.text}</span>
            </RacButton>
            {!locked && <RacButton className="pchip-x" excludeFromTabOrder aria-label={tr('清除{label}', { label })} onPress={() => clear(id)}>
              <X size={10} strokeWidth={3} aria-hidden />
            </RacButton>}
          </span>
        );
      })}
      {showAdd && !locked && (
        <MenuTrigger>
          <RacButton ref={addRef} className={`pchip pchip-add${empty ? ' has-label' : ''}`} aria-label={tr('添加属性')}>
            <Plus size={14} aria-hidden />
            {empty && <span className="pchip-text">{tr('添加属性')}</span>}
          </RacButton>
          <Popover className="popover menu-popover" placement="bottom start" offset={4}>
            <Menu
              className="menu"
              aria-label={tr('添加属性')}
              onAction={(k) => {
                const id = k as AddMenuId;
                // 附件：直接在这次点击里打开系统文件选择（放进 setTimeout，Safari 会当成不是用户点的）
                if (id === 'attachment') {
                  fileRef.current?.click();
                  return;
                }
                // 打卡描述：等菜单收起、焦点回到「+」后再打开框、把光标放进去
                if (id === 'checkin_note') {
                  window.setTimeout(() => onAddNote?.(), 0);
                  return;
                }
                // 等菜单收起、焦点回到「+」后再打开那项的选择器
                window.setTimeout(() => openFor(id, 'add', addRef.current), 0);
              }}
            >
              {addSections.flatMap((ids, n) => [
                ...(n > 0 ? [<Separator key={`sep-${n}`} className="menu-sep" />] : []),
                ...ids.map((id) => {
                  const label = id === 'attachment' ? trc('属性', '附件') : id === 'checkin_note' ? tr('打卡描述') : propLabel(id);
                  return (
                    <MenuItem key={id} id={id} className="menu-item" textValue={label}>
                      {id === 'attachment' ? <Paperclip size={16} /> : id === 'checkin_note' ? <NotebookText size={16} /> : addIcon(id, task)}
                      <span>{label}</span>
                    </MenuItem>
                  );
                }),
              ])}
            </Menu>
          </Popover>
        </MenuTrigger>
      )}
      {onAttach && (
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = '';
            if (files.length) onAttach(files);
          }}
        />
      )}
      {open && (
        <Popover
          triggerRef={anchor as RefObject<HTMLElement>}
          isOpen
          onOpenChange={(o) => !o && close()}
          className={`popover popover-panel${WIDE.has(open.id) ? ' is-wide' : ''}${SHEET.has(open.id) ? ' is-sheet' : ''}`}
          placement="bottom start"
          offset={6}
        >
          <Dialog className="popover-dialog" aria-label={propLabel(open.id)}>
            {picker(open.id)}
          </Dialog>
        </Popover>
      )}
    </div>
  );
}

/** 「+」菜单里每项的图标（同胶囊）。 */
function addIcon(id: PropId, task: Task): ReactNode {
  switch (id) {
    case 'refs':
      return <Library size={16} />;
    case 'mode': {
      const Icon = MODE_ICON[checkInMode(task)];
      return <Icon size={16} />;
    }
    case 'date':
      return <CalendarDays size={16} />;
    case 'repeat':
      return <Repeat size={16} />;
    case 'category':
      return <Tag size={16} />;
    case 'remind':
      return <Bell size={16} />;
    case 'group':
      return <Shapes size={16} />;
    case 'milestone':
      return <MilestoneIcon size={16} />;
    case 'mood':
      return <Smile size={16} />;
    case 'money':
      return <Wallet size={16} />;
    case 'color':
      return <Paintbrush size={16} />;
  }
}
