import { useLayoutEffect, useRef, useState } from 'react';
import { Button as RacButton } from 'react-aria-components';
import { Archive, ArchiveRestore, ChevronRight, CircleCheck } from 'lucide-react';
import { isFinished, groupColor, normalizeIconColor, weekStartsOn, type Group, type Task } from '@mindough/core';
import { useStore } from '../store/StoreProvider';
import { navigate } from '../lib/router';
import { Button, ChipPicker, Empty, MenuAt, NewButton, OverflowMenu, PopoverPanel, useContextMenuAt } from '../ui/primitives';
import { GroupIcon } from '../components/project/GroupIcon';
import { ProjectTitle, unarchiveProject, useProjectActions } from '../components/project/ProjectActions';
import { useUiStable } from '../lib/ui';
import { ProjectSheet } from '../components/project/ProjectSheet';
import { CategoryLabel, CategoryPicker, NO_CATEGORY } from '../components/CategoryPicker';
import { TaskRow } from '../components/TaskRow';
import { PageHeader } from '../components/PageHeader';
import { QuickAddBar, useStuck } from '../components/QuickAddBar';
import { draftKey } from '../lib/list-draft';
import { todayDefaults } from '../lib/quick-add';
import { ProjectBoard } from '../components/project/ProjectBoard';
import { ProjectTimeline } from '../components/project/ProjectTimeline';
import { ProjectChains } from '../components/project/ProjectChains';
import { SectionMenu, SortMenu, ViewMenu } from '../components/project/ProjectMenus';
import { SectionedList } from '../components/SectionedList';
import { categorySectionOrder, milestoneSectionOrder, sectionTasks } from '../lib/sections';
import { useSettings } from '../lib/settings';
import { useColorLevel } from '../lib/color-level';
import { PROJECT_SECTIONS, sortTasks, type ProjectViewPrefs } from '../lib/project-view';
import { useProjectPrefs } from '../lib/view-hooks';
import { PROJECTS_CATEGORY_PREF, projectsCategory } from '../lib/view-prefs';
import { DrawerButton } from '../components/DrawerButton';

import { dataLabel, tr, trc } from '../lib/i18n';

/**
 * 项目列表里的一张卡片：点了打开项目；右键 / 长按出菜单「在侧边栏显示 / 取消在侧边栏显示」（Rei 2026-10-28）。
 * 卡片是 react-aria 的按钮，右键和长按挂在外面一层（display: contents，不影响网格）。
 * 每张卡片一样高（Rei 2026-11-12 07:51「这个项目列表看上去好难看，不协调」）：第一行图标 + 名字（一行，长了省略），
 * 第二行一直有，灰色小字写还没做完的任务数，有卡住的再跟一段橙色「N 件还不能开始」，没任务写「没有任务」、都做完写「都做完了」；
 * 项目的类型也挪到第二行右边，灰色，不再用类型自己的颜色（图标块已经有颜色了，两种颜色打架）。
 */
function GroupCard({ group: g }: { group: Group }) {
  const store = useStore();
  const menu = useContextMenuAt();
  // 使用场景（Rei 2026-12-13）：只数场景里的任务（项目是因为类型命中才显示的，只数命中的那几件）
  const tasks = store.tasks().filter((t) => t.group_id === g.id && store.inScenario(t));
  const open = tasks.filter((t) => !isFinished(t.status)).length;
  const blocked = tasks.filter((t) => store.derived().get(t.id)?.state === '被阻塞').length;
  const c = store.category(g.category_id);
  const actions = useProjectActions(store, g);
  return (
    <div className="group-card-wrap" {...menu.props}>
      <RacButton
        className={`card group-card${g.archived_at ? ' is-archived' : ''}`}
        onPress={() => {
          if (menu.consumeLongPress()) return;
          navigate({ page: 'group', id: g.id });
        }}
      >
        <div className="group-card-head">
          <GroupIcon group={g} size={26} className="group-icon" />
          <span className="group-name">{g.name}</span>
        </div>
        {/* 不显示项目时间段（Rei 2026-11-10「项目列表中 不显示项目时间段」） */}
        {/* 卡片不显示进度（Rei 2026-11-04「项目列表中item紧凑一点，进度不显示」）：第二行只写还剩几件，不写完成比例 */}
        <div className="group-stats">
          <span className="group-count">
            {tasks.length === 0 ? (
              tr('没有任务')
            ) : open === 0 ? (
              tr('都做完了')
            ) : (
              <>
                <span className="group-open">{tr('{n} 件待办', { n: open })}</span>
                {blocked > 0 && (
                  <>
                    <span className="group-stats-sep" aria-hidden>
                      {' · '}
                    </span>
                    <span className="state-blocked group-blocked">{tr('{blocked} 件还不能开始', { blocked })}</span>
                  </>
                )}
              </>
            )}
          </span>
          {c && (
            <span className="group-cat">
              <CategoryLabel c={c} size={12} plain />
            </span>
          )}
        </div>
      </RacButton>
      <OverflowMenu label={tr('项目操作')} items={actions.items} className="group-card-more" />
      <MenuAt at={menu.at} label={tr('项目操作')} items={actions.items} onClose={menu.close} />
      {actions.dialogs}
    </div>
  );
}

export function GroupsPage() {
  const store = useStore();
  const [creating, setCreating] = useState(false);
  // 选的类型记在同步偏好里（Rei 2026-12-09，lib/view-prefs 的 projects.category），下次进来、换设备都还是它；类型没了退回「全部」
  const cat = projectsCategory(store.pref(PROJECTS_CATEGORY_PREF), (id) => store.category(id)?.id, NO_CATEGORY);
  const setCat = (id: string) => store.setPref(PROJECTS_CATEGORY_PREF, id);
  // 归档了的（Rei 2026-11-05「项目可以归档」）不在主列表，放在最下面折叠的「已归档（N）」一节，默认收起；筛选只管主列表
  const [archivedOpen, setArchivedOpen] = useState(false);
  // 使用场景（Rei 2026-12-13，core scenarioGroupIds）：只列场景选的项目、和有任务因类型命中的项目
  const shown = store.scenarioGroupIds();
  const archived = store.archivedGroups().filter((g) => !shown || shown.has(g.id));
  // 类型（Rei 2026-10-26，和任务、打卡共用一套）：筛选只列有项目挂着的类型，空的不显示
  const all = store.activeGroups().filter((g) => !shown || shown.has(g.id));
  const catOf = (g: Group) => store.category(g.category_id);
  // 选着的类型底下暂时没有项目，也留在筛选里，不然看不出现在筛的是谁
  const usedCats = store.categories(true).filter((c) => c.id === cat || all.some((g) => catOf(g)?.id === c.id));
  const hasNone = cat === NO_CATEGORY || all.some((g) => !catOf(g));
  const groups = all.filter((g) => cat === 'all' || (cat === NO_CATEGORY ? !catOf(g) : catOf(g)?.id === cat));
  return (
    <div className="page groups-page">
      {/* 页头去掉（Rei 2026-11-12 00:56「项目列表页去掉 header」）：原来页头只有标题「项目」、副标题和右边的「新建项目」，
          新建项目挪到类型筛选那行的右边，标题和副标题不再显示；手机上标题在顶栏（lib/mobile-topbar 的 HEADERLESS_PAGES），同打卡页。
          没有可见标题，读屏还是要有页面名 */}
      <h1 className="sr-only">{trc('导航', '项目')}</h1>
      {/* 一行：左边类型筛选胶囊，多了横着滑；右边「新建项目」图标按钮钉住不动。
          没有类型可筛（没项目、项目都没设类型）时这行只剩按钮，靠右，电脑和手机都一样，新建入口不会没了 */}
      <div className="filter-row groups-toolbar">
        {/* 手机：抽屉按钮在这一行最左边（Rei 2026-11-16 17:33） */}
        <DrawerButton className="is-inline" />
        <div className="groups-filter">
          {usedCats.length > 0 && (
            <ChipPicker
              label={tr('按类型筛选')}
              value={cat}
              onChange={setCat}
              options={[
                { id: 'all', label: tr('全部 {length}', { length: all.length }) },
                ...usedCats.map((c) => ({ id: c.id, label: <CategoryLabel c={c} plain />, color: c.color })),
                ...(hasNone ? [{ id: NO_CATEGORY, label: tr('没有类型') }] : []),
              ]}
            />
          )}
        </div>
        {/* 只放图标（Rei 2026-11-10「新建项目用icon btn」），和打卡、倒数日页同一个按钮；文字在悬停提示和读屏名里 */}
        <NewButton label={tr('新建项目')} className="groups-new" onPress={() => setCreating(true)} />
      </div>
      {groups.length === 0 ? (
        // 有项目、只是选着的类型下面没有（记住的类型暂时空了），不说「还没有项目」
        all.length || archived.length ? null : <Empty title={tr('还没有项目')} hint={tr('项目用来装一批相关任务，比如“搬家”“开发某个功能”')} />
      ) : (
        <div className="card-grid">
          {groups.map((g) => (
            <GroupCard key={g.id} group={g} />
          ))}
        </div>
      )}
      {archived.length > 0 && (
        <section className={`section group-archived${archivedOpen ? ' is-open' : ''}`}>
          <RacButton className="habit-archived-toggle" aria-expanded={archivedOpen} aria-controls="group-archived-list" onPress={() => setArchivedOpen((o) => !o)}>
            <ChevronRight size={15} className="habit-archived-chevron" aria-hidden />
            <Archive size={15} aria-hidden />
            <span className="section-title">{tr('已归档（{n}）', { n: archived.length })}</span>
          </RacButton>
          {archivedOpen && (
            <div id="group-archived-list" className="card-grid">
              {archived.map((g) => (
                <GroupCard key={g.id} group={g} />
              ))}
            </div>
          )}
        </section>
      )}
      {creating && <ProjectSheet store={store} onClose={() => setCreating(false)} />}
    </div>
  );
}

/**
 * 单个项目的任务页（Rei 2026-10-26：「每个项目的视图支持列表、看板、时间轴，排序支持创建时间、修改时间、开始时间、到期时间，正序、倒序。
 * 视图和排序放在右上角图标按钮，点击dropdown。新建任务也统一换成输入框。标题和图标左上角，小一点，和右侧图标对齐」；
 * 同日「关系图完全去掉」「添加另外一个视图：任务链」「把项目中的任务关系按照任务链排列」）。
 * 视图、排序、分区每个项目各记一份，跟着账户同步（Rei 2026-11-16 17:01，同步偏好 project_view.<id>.*，lib/view-prefs）；
 * 分区收起状态、「已结束」展开没有只在本机（settings.projectViews）。逻辑见 lib/project-view。
 */
export function GroupDetailPage({ id }: { id: string }) {
  const store = useStore();
  const [prefs, setPrefs] = useProjectPrefs(id);
  const g = store.get('group', id);
  if (!g) return <Empty title={tr('找不到这个项目')} hint={tr('可能已经删除了')} />;
  const tasks: Task[] = sortTasks(
    store.tasks().filter((t) => t.group_id === id && store.inScenario(t)),
    prefs.sort,
    prefs.dir,
  );
  // 回车建到本项目（带项目的默认类型），马上打开；看板里新任务是「待办」，自然在待办列
  // 项目开着「默认日期：今天」（Rei 2026-11-09）：日期填今天
  const create = (text: string) => store.createTask({ body_md: text, group_id: g.id, ...todayDefaults(g.default_date_today === true, store.today()) }).id;
  return <GroupDetail g={g} tasks={tasks} prefs={prefs} setPrefs={setPrefs} create={create} />;
}

/**
 * 手机上项目页的底色用项目图标的颜色，淡一点（Rei 2026-11-08 23:40「移动端的项目 任务列表背景颜色为图标背景颜色，但要淡一点」）。
 * 标准档只在手机布局、项目自己设了颜色（group.color）时；宽屏不变。多彩档宽屏也铺，素净档不铺（色彩设置，Rei 2026-11-09）。列表、看板、时间轴、任务链同一页，都跟着变。
 * 颜色挂在外层 .main 上（--project-tint + data-project-tint），混色在 app.css：亮色 10%、暗色 14% 混进皮肤原来的 --bg，
 * 页面里的 --bg 换成混好的颜色，所以固定的页头和添加框（用 var(--bg)）跟底色一样，不露缝。
 */
function useProjectTint(g: Pick<Group, 'id' | 'color'>) {
  const { layout } = useSettings();
  const level = useColorLevel();
  const ref = useRef<HTMLDivElement>(null);
  // 色彩设置（Rei 2026-11-09）：素净不铺；多彩宽屏也铺，没设颜色的项目用它图标的默认色；标准照旧只在手机、项目设了颜色时铺
  const color = normalizeIconColor(g.color);
  const tint = level === 'plain' ? null : level === 'vivid' ? groupColor(g) : layout === 'mobile' && color ? color : null;
  useLayoutEffect(() => {
    const main = ref.current?.closest<HTMLElement>('.main');
    if (!main || !tint) return;
    main.style.setProperty('--project-tint', tint);
    main.dataset.projectTint = '';
    return () => {
      main.style.removeProperty('--project-tint');
      delete main.dataset.projectTint;
    };
  }, [tint]);
  return ref;
}

function GroupDetail({
  g,
  tasks,
  prefs,
  setPrefs,
  create,
}: {
  g: Group;
  tasks: Task[];
  prefs: ProjectViewPrefs;
  setPrefs: (patch: Partial<ProjectViewPrefs>) => void;
  create: (text: string) => string;
}) {
  const store = useStore();
  const ui = useUiStable();
  const actions = useProjectActions(store, g);
  const head = useStuck();
  const c = store.category(g.category_id);
  const open = tasks.filter((t) => !isFinished(t.status));
  const ended = tasks.filter((t) => isFinished(t.status));
  // 分区只分没结束的；「已结束」那段照旧单独在下面（Rei 2026-11-08）
  const sections = prefs.view === 'list' ? sectionTasks(open, prefs.section, {
          now: store.now(),
          today: store.today(),
          weekStart: weekStartsOn(),
          ...(prefs.section === 'type' ? { categories: categorySectionOrder(store), categoryIdsOf: (t: Task) => store.categoryIdsOfTask(t) } : {}),
          // 按里程碑（Rei 2026-11-13）：没归档的按列表顺序，归档了还挂着任务的跟在后面
          ...(prefs.section === 'milestone' ? { milestones: milestoneSectionOrder(store, g.id), milestoneOf: (t: Task) => store.milestoneOf(t)?.id ?? null } : {}),
        }) : null;
  // 默认类型归档了照样生效、照常显示（Rei 2026-10-17）
  const defType = store.get('task_type', store.effectiveDefaultTypeId(g));
  const pageRef = useProjectTint(g);
  return (
    <div ref={pageRef} className={`page project-page is-${prefs.view}`}>
      {/* 页头、归档提示、添加框一起固定在顶上，只有下面的任务滚（Rei 2026-11-08） */}
      <div ref={head.sentinel} className="add-bar-sentinel" aria-hidden />
      <div className={`project-head-sticky${head.stuck ? ' is-stuck' : ''}`}>
      <PageHeader
        compact
        // 手机：项目名左边放抽屉按钮（Rei 2026-11-16 17:31「项目页也要添加侧边栏按钮」），电脑不画
        lead={<DrawerButton className="is-inline" />}
        title={g.name}
        titleNode={<ProjectTitle key={g.id} store={store} group={g} />}
        subtitle={
          <>
            {/* 顶上不写起止日期（Rei 2026-11-04「项目详情页，顶部不显示日期段」） */}
            <PopoverPanel
              label={trc('分类', '类型')}
              trigger={
                <RacButton className="link-btn project-cat-btn" aria-label={tr('改项目的类型')}>
                  {c ? <CategoryLabel c={c} size={12} /> : <span className="muted">{tr('设类型')}</span>}
                </RacButton>
              }
            >
              {(close) => (
                <div className="pop-section">
                  <CategoryPicker
                    store={store}
                    value={g.category_id}
                    label={false}
                    onChange={(cid) => {
                      store.update('group', g.id, { category_id: cid });
                      close();
                    }}
                  />
                </div>
              )}
            </PopoverPanel>
            {defType && <> {tr(' · 默认资料库：{name}', { name: dataLabel(defType.name) })}</>}
          </>
        }
        actions={
          <>
            <ViewMenu view={prefs.view} onChange={(view) => setPrefs({ view })} />
            <SortMenu field={prefs.sort} dir={prefs.dir} onChange={(sort, dir) => setPrefs({ sort, dir })} />
            {/* 分区（Rei 2026-11-08）：只管列表视图；看板按状态分列、时间轴按日期画、任务链按链排，都不用 */}
            {prefs.view === 'list' && <SectionMenu value={prefs.section} options={PROJECT_SECTIONS} onChange={(section) => setPrefs({ section })} />}
            <OverflowMenu label={tr('项目操作')} items={actions.items} />
          </>
        }
      />
      {g.archived_at && (
        <div className="banner project-archived-banner" role="status">
          <Archive size={18} aria-hidden />
          <span className="grow">
            <strong>{tr('这个项目已归档')}</strong>
            <span className="muted"> {tr('里面的任务不会进我的一天，也不在等待安排、过期积压、日历里。')}</span>
          </span>
          <Button variant="tonal" className="small" onPress={() => unarchiveProject(store, ui, g)}>
            <ArchiveRestore size={15} aria-hidden />
            {tr('取消归档')}
          </Button>
        </div>
      )}
      <QuickAddBar draftKey={draftKey('project', g.id)} label={tr('添加任务到这个项目')} placeholder={tr('这个项目里要做什么？按回车添加')} create={create} />
      </div>
      {prefs.view === 'board' ? (
        <ProjectBoard store={store} tasks={tasks} />
      ) : prefs.view === 'timeline' ? (
        <ProjectTimeline store={store} tasks={tasks} scale={prefs.scale} onScale={(scale) => setPrefs({ scale })} />
      ) : prefs.view === 'chain' ? (
        <ProjectChains store={store} groupId={g.id} tasks={tasks} />
      ) : (
        <>
          {sections ? (
            <SectionedList
              sections={sections}
              collapsed={prefs.collapsed}
              onCollapsedChange={(collapsed) => setPrefs({ collapsed })}
              idPrefix={`project-${g.id}`}
              renderList={(list) => (
                <div className="task-list plain">
                  {list.map((t) => (
                    <TaskRow key={t.id} store={store} task={t} showGroup={false} showDate showMilestone={prefs.section !== 'milestone'} />
                  ))}
                </div>
              )}
            />
          ) : (
            <div className="task-list plain">
              {open.map((t) => (
                <TaskRow key={t.id} store={store} task={t} showGroup={false} showDate showMilestone={prefs.section !== 'milestone'} />
              ))}
            </div>
          )}
          {!open.length && <Empty title={tr('项目里的任务都做完了')} />}
          {/* 已结束那段默认收起，点段标题展开（Rei 2026-11-08）；开关样式同我的一天「已完成」，每个项目各记一份（prefs.endedOpen） */}
          {ended.length > 0 && (
            <section className={`section project-ended${prefs.endedOpen ? ' is-open' : ''}`}>
              <RacButton className="habit-archived-toggle" aria-expanded={prefs.endedOpen} aria-controls={`project-ended-${g.id}`} onPress={() => setPrefs({ endedOpen: !prefs.endedOpen })}>
                <ChevronRight size={15} className="habit-archived-chevron" aria-hidden />
                <CircleCheck size={15} aria-hidden />
                <span className="section-title">
                  {tr('已结束')} <span className="count">{ended.length}</span>
                </span>
              </RacButton>
              {prefs.endedOpen && (
                <div id={`project-ended-${g.id}`} className="task-list plain">
                  {ended.map((t) => (
                    <TaskRow key={t.id} store={store} task={t} showGroup={false} showDate showMilestone={prefs.section !== 'milestone'} />
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
      {actions.dialogs}
    </div>
  );
}
