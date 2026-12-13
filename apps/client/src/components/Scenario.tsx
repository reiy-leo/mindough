/**
 * 使用场景的界面件（Rei 2026-12-13，docs/SCENARIOS.md；规则在 core scenarios.ts，本机状态在 lib/scenario.ts）：
 * - ScenarioBadge：侧栏最上面（搜索框上方，原来演示模式徽标的位置）、手机抽屉标题下面，写着现在的场景名；
 *   点了出菜单：全部、自建场景、演示，最后「管理使用场景…」。演示时还是警告黄底。
 * - ScenarioSwitchDialog：每次换场景（含进出演示）都先弹它确认。菜单、设置页共用。
 * - ScenariosSection：设置 → 使用场景。列出全部 / 自建 / 演示，能换、新建、改、删；演示的「重置演示数据」「清除旧演示数据」也在这里。
 * - 颜色和图标（Rei 2026-12-14「每个使用场景可以设置颜色和图标，像项目一样」）：自建场景在新建 / 编辑面板里选，
 *   用项目同一套 IconStylePicker；画出来都是 IconTile（彩色方块 + 白图标）。「全部」「演示」不能改：
 *   全部是蓝灰底 layers，演示是琥珀底 flask-conical；侧栏在演示时照旧黄底徽标、黄色烧瓶。
 */
import { useEffect, useMemo, useState } from 'react';
import { Button as RacButton, Menu, MenuItem, MenuTrigger, Popover, Separator } from 'react-aria-components';
import { Check, ChevronsUpDown, FlaskConical, Pencil, Plus, Settings2 } from 'lucide-react';
import {
  ALL_SCENARIO_ID,
  clearOldDemoRows,
  DEFAULT_SCENARIO_ICON,
  defaultIconColor,
  DEMO_SCENARIO_ID,
  DEMO_STAMP_META,
  demoBatchWrites,
  oldDemoRows,
  scenarioColor,
  type Scenario,
  type Store,
} from '@mindough/core';
import { Button, ConfirmDialog, Field, MultiSelect, Sheet, Switch, Tip } from '../ui/primitives';
import { IconTile } from './IconTile';
import { IconStylePicker } from './IconStylePicker';
import { isDemoMode } from '../lib/demo-mode';
import { currentScenarioId, listedScenarios, switchScenario, useCurrentScenarioId } from '../lib/scenario';
import { navigate } from '../lib/router';
import { useSyncView } from '../lib/sync';
import { useUi } from '../lib/ui';
import { isSettingsWindow } from '../lib/windows';
import { isTauri } from '../store/sqlite-tauri';
import { relay } from '../lib/window-relay';
import { dataLabel, tr } from '../lib/i18n';
import { useStore } from '../store/StoreProvider';

/** 场景 id → 显示的名字。 */
export function scenarioName(store: Store, id: string): string {
  if (id === DEMO_SCENARIO_ID) return tr('演示');
  if (id === ALL_SCENARIO_ID) return tr('全部');
  return listedScenarios(store).find((s) => s.id === id)?.name ?? tr('全部');
}

/** 「全部」「演示」固定的图标和颜色（不能改，代定）：蓝灰 slate、琥珀 amber，都在色板 ICON_COLORS 里。 */
const ALL_LOOK = { icon: 'layers', color: '#647386' };
const DEMO_LOOK = { icon: 'flask-conical', color: '#be7a0b' };

/** 场景 id → 图标和颜色（自建场景删了算「全部」）。 */
export function scenarioLook(store: Store, id: string): { icon: string; color: string } {
  if (id === DEMO_SCENARIO_ID) return DEMO_LOOK;
  if (id === ALL_SCENARIO_ID) return ALL_LOOK;
  const s = listedScenarios(store).find((x) => x.id === id);
  return s ? { icon: s.icon, color: s.color } : ALL_LOOK;
}

/** 换场景前的确认框。target 为 null 时不显示。 */
export function ScenarioSwitchDialog({ target, onClose, store }: { target: string | null; onClose: () => void; store: Store }) {
  const { toast } = useUi();
  const demo = isDemoMode();
  const name = target ? scenarioName(store, target) : '';
  const leavingDemo = demo && !!target && target !== DEMO_SCENARIO_ID;
  const title = leavingDemo ? tr('离开演示，切换到「{name}」？', { name }) : tr('切换到「{name}」？', { name });
  const message =
    target === DEMO_SCENARIO_ID
      ? tr('打开后换成一份演示数据，可以随便试。你自己的数据不受影响，演示数据也不会混进来。')
      : leavingDemo
        ? tr('回到你自己的数据。演示数据会留着，以后可以在 设置 → 使用场景 里再打开。')
        : target === ALL_SCENARIO_ID
          ? tr('不筛选，显示你所有的数据。')
          : tr('只显示这个场景里选的项目和类型。数据都还在，随时可以换回来。');
  return (
    <ConfirmDialog
      isOpen={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={title}
      message={message}
      confirmLabel={tr('切换')}
      onConfirm={() => {
        if (!target) return;
        const reloads = target === DEMO_SCENARIO_ID || demo;
        void switchScenario(store, target);
        if (!reloads) toast({ tone: 'success', message: tr('已切换到「{name}」', { name }) });
      }}
    />
  );
}

/** 去设置 → 使用场景（桌面 App 里 App.tsx 看到 #/settings 会开设置窗口）。 */
function openScenarioSettings() {
  navigate({ page: 'settings', section: 'scenarios' });
}

/** 侧栏 / 抽屉顶上的场景名。compact = 中等宽度的图标栏，只留图标。 */
export function ScenarioBadge({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  const store = useStore();
  const current = useCurrentScenarioId(store);
  const [target, setTarget] = useState<string | null>(null);
  const demo = current === DEMO_SCENARIO_ID;
  const name = scenarioName(store, current);
  const list = [{ id: ALL_SCENARIO_ID, name: tr('全部') }, ...listedScenarios(store), { id: DEMO_SCENARIO_ID, name: tr('演示') }];
  const tip = demo ? tr('演示模式下的数据只存在这台设备上，不会同步。点一下切换场景。') : tr('现在的场景：{name}。点一下切换。', { name });
  const look = scenarioLook(store, current);
  return (
    <>
      <MenuTrigger>
        <Tip content={tip} delay={300}>
          <RacButton
            className={`demo-badge scene-badge${demo ? ' is-demo' : ''}${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
            aria-label={tr('切换场景：{name}', { name })}
          >
            {demo ? <FlaskConical size={14} aria-hidden className="demo-badge-icon" /> : <IconTile icon={look.icon} color={look.color} size={18} className="scene-badge-tile" />}
            {!compact && <span className="demo-badge-text">{name}</span>}
            {!compact && <ChevronsUpDown size={14} aria-hidden className="scene-badge-chevron" />}
          </RacButton>
        </Tip>
        <Popover className="popover menu-popover scene-menu" placement="bottom start" offset={4}>
          <Menu
            className="menu"
            aria-label={tr('切换场景')}
            onAction={(k) => {
              const id = String(k);
              if (id === '__manage') return openScenarioSettings();
              if (id !== current) setTarget(id);
            }}
          >
            {list.map((s) => (
              <MenuItem key={s.id} id={s.id} className="menu-item menu-check" textValue={s.name}>
                <IconTile {...scenarioLook(store, s.id)} size={18} className="scene-menu-tile" />
                <span className="menu-check-text">{s.name}</span>
                <span className="menu-check-mark" aria-hidden>
                  {s.id === current && <Check size={15} />}
                </span>
              </MenuItem>
            ))}
            <Separator className="menu-sep" />
            <MenuItem id="__manage" className="menu-item" textValue={tr('管理使用场景…')}>
              <Settings2 size={15} aria-hidden />
              <span>{tr('管理使用场景…')}</span>
            </MenuItem>
          </Menu>
        </Popover>
      </MenuTrigger>
      <ScenarioSwitchDialog target={target} onClose={() => setTarget(null)} store={store} />
    </>
  );
}

/** 自建场景下面那行小字：选了几个项目、几个类型，带不带没项目的任务。 */
function scenarioSummary(s: Scenario): string {
  const parts: string[] = [];
  if (s.groups.length) parts.push(tr('{n} 个项目', { n: s.groups.length }));
  if (s.categories.length) parts.push(tr('{n} 个类型', { n: s.categories.length }));
  if (!parts.length) parts.push(tr('还没选项目和类型'));
  if (s.ungrouped) parts.push(tr('含没项目的任务'));
  return parts.join(' · ');
}

/** 设置 → 使用场景。 */
export function ScenariosSection() {
  const store = useStore();
  const current = useCurrentScenarioId(store);
  const demo = isDemoMode();
  const [target, setTarget] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // 自建场景：生产库读定义；演示里只有本机抄的名单（改不了，先离开演示）
  const own: Scenario[] = demo ? listedScenarios(store).map((s) => ({ id: s.id, name: s.name, groups: [], categories: [], ungrouped: true, color: s.color, icon: s.icon })) : store.scenarios();
  const row = (id: string, name: string, hint: string, look: { icon: string; color: string }, edit?: boolean) => (
    <div className="setting scene-row" key={id}>
      <div className="scene-row-main">
        <IconTile icon={look.icon} color={look.color} size={28} />
        <div className="setting-text">
          <div className="setting-name">
            {name}
            {id === current && <span className="scene-current">{tr('正在用')}</span>}
          </div>
          <div className="setting-hint">{hint}</div>
        </div>
      </div>
      <div className="scene-actions">
        {edit && (
          <Button variant="secondary" onPress={() => setEditing(id)} aria-label={tr('编辑「{name}」', { name })}>
            <Pencil size={15} aria-hidden />
          </Button>
        )}
        {id !== current && (
          <Button variant="secondary" onPress={() => setTarget(id)}>
            {tr('切换')}
          </Button>
        )}
      </div>
    </div>
  );
  return (
    <>
      <div className="card settings-card">
        {row(ALL_SCENARIO_ID, tr('全部'), tr('不筛选，显示你所有的数据。'), ALL_LOOK)}
        {own.map((s) => row(s.id, s.name, demo ? tr('离开演示后才能修改') : scenarioSummary(s), { icon: s.icon, color: scenarioColor(s) }, !demo))}
        {row(DEMO_SCENARIO_ID, tr('演示'), demo ? tr('现在看到的是演示数据，可以随便改。改动只存在这台设备的演示库里，不会同步。') : tr('打开后换成一份演示数据，可以随便试。你自己的数据不受影响，演示数据也不会混进来。'), DEMO_LOOK)}
        <DemoRows />
      </div>
      {!demo && (
        <div className="scene-foot">
          <Button variant="secondary" onPress={() => setCreating(true)}>
            <Plus size={15} aria-hidden /> {tr('新建场景')}
          </Button>
        </div>
      )}
      <ScenarioSwitchDialog target={target} onClose={() => setTarget(null)} store={store} />
      {(creating || editing) && (
        <ScenarioSheet
          id={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/** 新建 / 编辑一个场景（id 为 null 是新建）。点「完成」才存；删了正在用的，这台设备回到「全部」。 */
function ScenarioSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const store = useStore();
  const { toast } = useUi();
  const cur = id ? store.scenarioById(id) : null;
  const [name, setName] = useState(cur?.name ?? '');
  const [groups, setGroups] = useState<string[]>(cur?.groups ?? []);
  const [cats, setCats] = useState<string[]>(cur?.categories ?? []);
  const [ungrouped, setUngrouped] = useState(cur?.ungrouped ?? true);
  // 颜色、图标同项目（ProjectSheet）：编辑时没选过颜色就是空（显示按 id 挑的，不点就不写）；新建随机给一个色板里的颜色，建好就存下
  const [color, setColor] = useState<string | null>(cur ? cur.color : () => defaultIconColor(String(Math.random())));
  const [icon, setIcon] = useState(cur?.icon ?? DEFAULT_SCENARIO_ICON);
  const shownColor = color ?? scenarioColor(cur);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 选项：没归档的项目、显示着的类型；已经选了的归档项目 / 不显示的类型也列出来，免得看不见、取消不了
  const groupOptions = useMemo(
    () => store.list('group').filter((g) => !g.archived_at || groups.includes(g.id)).map((g) => ({ id: g.id, label: g.name })),
    [store, store.version, groups], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const catOptions = useMemo(
    () => store.categories(true).filter((c) => !c.hidden || cats.includes(c.id)).map((c) => ({ id: c.id, label: dataLabel(c.name) })),
    [store, store.version, cats], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ok = name.trim().length > 0;
  const save = () => {
    if (!ok) return;
    const patch = { name, groups, categories: cats, ungrouped, icon, ...(!cur || color !== cur.color ? { color } : {}) };
    if (id) store.updateScenario(id, patch);
    else {
      const s = store.createScenario(name, patch);
      if (s) toast({ tone: 'success', message: tr('已新建「{name}」', { name: s.name }) });
    }
    onClose();
  };
  return (
    <>
      <Sheet
        isOpen
        onOpenChange={(open) => !open && onClose()}
        title={id ? tr('编辑场景') : tr('新建场景')}
        className="scene-sheet"
        footer={
          <>
            {id && (
              <Button variant="danger" onPress={() => setConfirmDelete(true)}>
                {tr('删除')}
              </Button>
            )}
            <span className="grow" />
            <Button variant="primary" isDisabled={!ok} onPress={save}>
              {tr('完成')}
            </Button>
          </>
        }
      >
        <div className="scene-form">
          <div className="scene-form-head">
            <IconTile icon={icon} color={shownColor} size={40} className="scene-form-preview" />
            <Field label={tr('场景名称')} value={name} onChange={setName} autoFocus={!id} placeholder={tr('比如：工作')} className="scene-form-name" />
          </div>
          <IconStylePicker color={shownColor} icon={icon} onColor={setColor} onIcon={setIcon} className="project-edit-style scene-form-style" />
          <MultiSelect label={tr('要显示的项目')} value={groups} onChange={setGroups} options={groupOptions} />
          <MultiSelect label={tr('要显示的类型')} value={cats} onChange={setCats} options={catOptions} />
          <div className="setting scene-switch">
            <div className="setting-text">
              <div className="setting-name">{tr('显示没项目的任务')}</div>
              <div className="setting-hint">{tr('项目和类型任一对上就显示；没放进项目的任务看这个开关。')}</div>
            </div>
            <Switch label={tr('显示没项目的任务')} isSelected={ungrouped} onChange={setUngrouped} />
          </div>
        </div>
      </Sheet>
      <ConfirmDialog
        isOpen={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={tr('删除这个场景？')}
        message={tr('只删掉这个筛选，任务和项目都不动。正在用它的设备会回到「全部」。')}
        confirmLabel={tr('删除')}
        danger
        onConfirm={() => {
          if (!id) return;
          store.deleteScenario(id);
          if (currentScenarioId(store) === ALL_SCENARIO_ID) relay('scenario', ALL_SCENARIO_ID);
          onClose();
        }}
      />
    </>
  );
}

/**
 * 演示相关的两行（2026-12-13 从设置 → 数据挪过来，docs/DEMO-MODE.md）：
 * - 重置演示数据：只在演示里有，只清演示库、重新生成。
 * - 清除旧演示数据：只在生产库、而且查到以前混进来的演示数据时有（core demo-cleanup.ts），清完这一行就不见了。
 */
function DemoRows() {
  const store = useStore();
  const sync = useSyncView();
  const { toast } = useUi();
  const demo = isDemoMode();
  const [resetOpen, setResetOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [stamp, setStamp] = useState<string | null>(null);
  const [batch, setBatch] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (demo) return;
    void store.adapter.getMeta(DEMO_STAMP_META).then(async (v) => {
      setBatch(await demoBatchWrites(store, v));
      setStamp(v ?? '');
    });
  }, [store, demo]);
  const oldRows = useMemo(() => (demo || !stamp ? 0 : oldDemoRows(store, stamp, batch).length), [store, store.version, demo, stamp, batch]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {demo && (
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('重置演示数据')}</div>
            <div className="setting-hint">{tr('清空演示库，重新生成一份演示数据。你自己的数据不受影响。')}</div>
          </div>
          <Button variant="danger" onPress={() => setResetOpen(true)}>
            {tr('重置')}
          </Button>
        </div>
      )}
      {!demo && oldRows > 0 && (
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('清除旧演示数据')}</div>
            <div className="setting-hint">
              {tr('这台设备第一次打开时生成的演示数据还混在你的数据里，一共 {n} 条，改过的也算在内。', { n: oldRows })}
              {sync.enabled ? ` ${tr('已登录：删除会同步到你的其他设备。')}` : ''}
            </div>
          </div>
          <Button variant="danger" onPress={() => setClearOpen(true)}>
            {tr('清除')}
          </Button>
        </div>
      )}
      <ConfirmDialog
        isOpen={resetOpen}
        onOpenChange={setResetOpen}
        title={tr('重置演示数据？')}
        message={tr('演示库里的改动都会清掉，换成一份新的演示数据。')}
        confirmLabel={tr('重置')}
        danger
        onConfirm={async () => {
          await store.adapter.clear();
          await store.adapter.setMeta('demo_seeded', ''); // 空值 = 未生成，刷新后重新生成
          reloadAfterReset();
        }}
      />
      <ConfirmDialog
        isOpen={clearOpen}
        onOpenChange={setClearOpen}
        title={tr('清除旧演示数据？')}
        message={tr('删掉这 {n} 条旧演示数据，改过的也删。你自己建的不动。', { n: oldRows })}
        confirmLabel={tr('清除')}
        danger
        onConfirm={() => {
          const n = clearOldDemoRows(store, stamp, batch);
          toast({ tone: 'success', message: tr('已清除 {n} 条旧演示数据', { n }) });
        }}
      />
    </>
  );
}

/** 重置演示数据之后重新载入。设置窗口里点的：先让主窗口重新载入，等它生成好演示数据再载入自己，免得生成两份。 */
function reloadAfterReset() {
  if (isSettingsWindow() && isTauri()) {
    relay('reload');
    setTimeout(() => location.reload(), 1500);
  } else location.reload();
}
