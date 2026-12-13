/**
 * Store：内存快照 + 领域操作。读是同步的（UI 直接读），写先改内存、通知订阅者，
 * 再异步落到 StorageAdapter（并进 outbox）。UI 永不等待存储或网络。
 */
import { isStrictLocked, StrictModeError, violatesStrict } from './strict';
import { HlcClock } from './hlc';
import { uuidv7 } from './uuid';
import { ALL_SCENARIO_ID, normalizeScenarioName, parseScenario, SCENARIO_ID_PREFIX, SCENARIO_PREF_PREFIX, scenarioIncludes, scenarioNewTaskCategory, scenarioNewTaskGroup, scenariosOf, scenarioValue, type Scenario, type ScenarioPatch } from './scenarios';
import { normalizeIconColor } from './icon-color';
import { normalizeRange } from './date-range';
import { backlogTasks } from './backlog';
import { overdueBacklogTasks } from './overdue-backlog';
import { AUTO_MY_DAY_HLC, type PinOf, autoAddedAt, autoMyDayTasks, autoSort, groupAutoMyDay, inMutedGroup, isAutoEntry, isVirtualCheckInToday, isVirtualMakeupToday, keepsMyDayAfterDate, myDayEntryId, recentlyUnlocked, topSort } from './myday';
import { taskToday } from './timezone';
import { makeupNode as makeupNodeOf } from './makeup';
import { countdownRecordDepId, countdownRecordId, bodyFirstLine, fillCountdownTarget, isAutoRecordDoneAt, isCountdownRecordEdge, normalizeCountdownRepeat, planCountdownRoll, recordDoneAt } from './countdown-repeat';
import { CycleError, assertCanAddEdge, deriveAll, findCycleEdges, unlockedSuccessors, type DerivedStatus, type Edge } from './dag';
import { canSkipPeriod, capCheckIn, CheckInMetError, computeProgress, habitRule, isHabit, periodKeyForTask, periodSkipped, type Progress } from './checkin';
import { periodKeyFor } from './recurrence';
import { addDays } from './dates';
import { MAX_ARCHIVES_PER_NODE, archiveBody, checkInArchiveDepId, checkInArchiveId, restoreCheckInBody, splitCheckInBody } from './checkin-archive';
import { LinkedByDependencyError, SelfLinkError, canonicalPair, hasDependencyBetween, prefId, relatedIdsOf, taskLinkId, visibleLinks } from './related';
import { BUILTIN_TASK_TYPES, BUILTIN_TYPE_IDS, BUILTIN_TYPES_REVISION, PLAIN_TYPE_ID, isBuiltinStamp, withNewBuiltinFields } from './seed/builtin-types';
import {
  entryOfItem,
  entryOfPerson,
  findSameName,
  hasLibrary,
  LIBRARY_SIDEBAR_PREF,
  GROUP_SIDEBAR_PREF,
  GROUP_SIDEBAR_ORDER_PREF,
  LIBRARY_SIDEBAR_ORDER_PREF,
  orderBySidebar,
  nextSidebarOrder,
  sidebarLibraryIds,
  withSidebarLibrary,
  isPersonLibrary,
  isArchivedType,
  isPickableType,
  itemData,
  mergedData,
  planLibraryMigration,
  planFieldMigration,
  splitTypeData,
  type LibraryEntry,
} from './library';
import { LEGACY_BUILTIN_FIELDS, TypeDeleteError, addField, cleanOptions, isEditableType, isTypeContentEmpty, orderTypes, typeDeleteBlock, updateField, type NewFieldInput, type TypeContent, type TypeDeleteBlock } from './typedef';
import { BUILTIN_CATEGORIES, PIN_CATEGORY_ID, exclusiveMarks, formerBuiltinCategory, type TitleMark } from './seed/builtin-checkin-categories';
import { BUILTIN_CATEGORY_GROUP_ZH, CATEGORY_FREQUENT_PREF, CATEGORY_GROUP_PREF, CATEGORY_GROUP_ZH, CATEGORY_GROUPS, CUSTOM_GROUP_ID_PREFIX, CUSTOM_GROUP_OF_PREF, CUSTOM_GROUP_PREF_PREFIX, categoryGroupOf, categoryGroupOrder, categoryGroupOverrides, categoryLastUsed, categoryStateOf, customCategoryGroups, customGroupAssignments, frequentCategoryIds, isBuiltinCategoryGroup, isCategoryGroup, normGroupName, orderPickerCategories, withCategoryGroup, withCategoryState, withCustomGroupAssignment, type CategoryGroupId, type CategoryState, type CustomCategoryGroup } from './category-prefs';
import { CategoryDeleteError, builtinCategoryDrifted, canonicalBuiltinCategory, isBuiltinCategory, isMarkerCategory, titleMarkOf, categoryFromCheckin, categoryNameTaken, fillCategory, planCategoryMerges, resolveCategoryId, sortCategories, DEFAULT_CATEGORY_COLOR, DEFAULT_CATEGORY_ICON } from './categories';
import { isMirrored, legacyRefPlan, mirrorSaysPinned, refsMirrorOf, sortLinks, taskCategoryId, taskItemId } from './task-refs';
import { seasonHostOfItem, seasonItemsOf } from './douban-seasons';
import { mergeCycleSurvivors, planItemMerge, planPersonMerge, resolveMerged, duplicateGroups, type DuplicateGroup, type MergeChoices } from './merge';
import { isCardColor } from './card-color';
import { TABLES, isFinished, normalizeStatus, type BaseRow, type Category, type CheckInCategory, type DateKey, type CheckInKind, type FieldDef, type FieldValue, type LibraryItem, type LibraryLink, type NewRow, type Person, type TableMap, type TableName, type Task, type TaskCategory, type TaskItem, type TaskPerson, type TaskStatus } from './types';
import type { Change, StorageAdapter } from './storage/adapter';

import { dataLabel, tr } from './i18n';
import { blankTitleLabel, fieldText, firstLine, hasBlankTitleLine, itemTitleOf, needsTitleLine, untitledLabel, withTitleLine } from './preview';
import { parseHlc } from './hlc';
import { AutoDependencyError, isAutoDependency, reverseCycle } from './dep-reverse';
import { FutureJournalError, JOURNAL_PREFS, JournalPostLockedError, canWriteJournal, isDateKey, journalEntryId, journalToday, type MoodId } from './journal';
import { DAY_START_PREF, bindDayStart, dayOf, logicalToday, normalizeDayStart } from './day-start';
import type { Attachment, AttachmentOwnerType, Group, JournalEntry, JournalPost } from './types';
import { groupIconFromPicker, isGroupArchived, normalizeGroupName, type GroupRemovalResult, type GroupRemovalUndo } from './group';
import { canSendPost, entryIdOfPost, planJournalMigration, sortPosts } from './journal-feed';
import { renamedFileName, safeFileName, sortAttachments } from './attachments';
import { LIB_OPT_OUT, groupLibraryId, manualVia, placeTask, type LibLinkTarget, type LinkOf } from './project-libraries';
import type { GroupLibrary, Milestone } from './types';
import type { Asset } from './types';
import { collectDataImages, replaceDataUrl, replaceInValue, type DataImageRef } from './data-images';
import { cleanMilestoneName, milestoneNameKey, sortMilestones } from './milestone';
import { cleanRole, libraryLinkId, sortCredits, sortFilmography } from './library-link';
import { buildLedger, countsInLedger, ledgerCategoryOf, moneyDay, normalizeMoneyCents, type Ledger, type LedgerEntry, type Period } from './money-ledger';
import { MONEY_CATEGORIES, MONEY_KEPT_CATEGORIES, RETIRED_MONEY_CATEGORY_IDS, RETIRED_MONEY_CATEGORY_NAMES } from './seed/money-categories';
import { RETIRED_FORMER_CATEGORY_IDS } from './seed/category-overlap';
import { planOverlapMerges } from './category-overlap';
import { normalizeCategoryNote } from './category-notes';
export interface StoreOptions {
  deviceId?: string;
  now?: () => Date;
  onError?: (err: unknown) => void;
}

export interface CompleteResult {
  task: Task;
  /** 因本次完成而解锁（被阻塞 → 可开始）的后续任务。 */
  unlocked: Task[];
}

export interface CheckInResult {
  progress: Progress;
  /** 非重复的打卡任务达标后会自动完成，并可能解锁后续。 */
  completed: CompleteResult | null;
  /** 这次记下的事件（撤销用 store.undoCheckIn(event.id)）。 */
  event: TableMap['check_in'];
  /** 打卡这次达标、正文标题下面有内容时，内容存成的那条已完成任务（Rei 2026-11-13，见 checkin-archive.ts）；没有是 null。 */
  archived: Task | null;
}

type Tables = { [K in TableName]: Map<string, TableMap[K]> };

/** 同步合并后绕成环的前后关系：不生效（不阻塞、不进图的排布），界面提示用户去掉其一。 */
export interface ConflictEdge extends Edge {
  /** 这一对的依赖行 id（可能不止一行：两台设备各连了一次）。 */
  ids: string[];
}

/**
 * 一次合并的撤销记录（合并后提示里的「撤销」用）：合并前的目标、来源，和改指过的任务 / 人物关联。
 */
export type MergeUndo =
  | { kind: 'item'; target: LibraryItem; sources: LibraryItem[]; tasks: Array<{ id: string; library_item_id: string | null }> }
  | {
      kind: 'person';
      target: Person;
      sources: Person[];
      /** 改过的人物关联（合并前的样子：person_id、deleted）。 */
      links: TaskPerson[];
      /** type_data 里写着人物的任务（合并前的 type_data）。 */
      tasks: Array<{ id: string; type_data: Record<string, FieldValue> }>;
    };

export interface MergeResult {
  /** 留下的那条（合并后的样子）。 */
  targetId: string;
  /** 并进去了几条。 */
  merged: number;
  /** 改指了几件任务。 */
  movedTasks: number;
  undo: MergeUndo;
}

/** 资料合并的错误（界面直接显示 message）。 */
export class MergeError extends Error {
  override name = 'MergeError';
}

/** 打卡正文一次性补存做过了（本机 meta，不同步）。 */
export const CHECKIN_BACKFILL_META = 'checkin_backfill_v1';
/** 收支类别补过了（本机标记，见 Store.seedMoneyCategoriesOnce）。 */
export const MONEY_CATEGORIES_META = 'money_categories_seeded';
/** 合并重叠类型做过了（本机标记，见 Store.mergeOverlappingCategoriesOnce，2026-12-07）。 */
export const CATEGORY_OVERLAP_META = 'category_overlap_v1';

/** 老版本自动标成完成的重复倒数日记录，一次性改回待办做过了（本机 meta，不同步；Rei 2026-11-13 08:38）。 */
export const COUNTDOWN_RECORD_UNDONE_META = 'countdown_record_undone_v1';

export type NewTaskInput = Partial<Omit<Task, 'id' | 'updated_at' | 'deleted'>> & { id?: string };

/** 用户点过「不是同一个」的重复组（pref，值是组签名数组）。 */
export const NOT_DUPLICATES_PREF = 'library.not_duplicates';

function normalizeRangeFields(start: DateKey | null, end: DateKey | null): { scheduled_date: DateKey | null; end_date: DateKey | null } {
  const r = normalizeRange(start, end);
  return { scheduled_date: r.start, end_date: r.end };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 同一行写了多次只留最后一次。 */
function dedupeRows(rows: Array<{ table: TableName; row: BaseRow }>) {
  const m = new Map<string, { table: TableName; row: BaseRow }>();
  for (const r of rows) m.set(`${r.table}:${r.row.id}`, r);
  return [...m.values()];
}

/** 改了这些表，项目关联资料库可能要挪任务。 */
const LIB_TABLES = new Set<TableName>(['task', 'task_item', 'task_person', 'group_library', 'group', 'task_type', 'library_item', 'person']);

type LibScope = Set<string> | 'all';
function mergeScope(a: LibScope | null, b: LibScope): LibScope {
  if (!a) return b;
  if (a === 'all' || b === 'all') return 'all';
  return new Set([...a, ...b]);
}

export class Store {
  private tables: Tables;
  private listeners = new Set<() => void>();
  private pending: Promise<void> = Promise.resolve();
  private _version = 0;
  private batchBuffer: Change[] | null = null;
  /**
   * 草稿任务（Rei 2026-11-12 06:52 日历「+」）：只在内存里、还没落盘也没进 outbox 的新任务。
   * createDraftTask 建；第一次有写入碰到它（改正文、改属性、挂类型…）就先把它落盘并进 outbox，之后就是普通任务；
   * discardDraftTask 直接从内存拿掉，什么都不写。刷新页面就没了（本来就没存过）。
   */
  private drafts = new Set<string>();
  /** createDraftTask 期间：write 只改内存、通知界面，不落盘、不进 outbox，行收在这里。 */
  private draftCapture: Change[] | null = null;
  private derivedCache: { version: number; value: Map<string, DerivedStatus> } | null = null;
  private relatedCache: { version: number; value: Map<string, string[]> } | null = null;
  private commentedCache: { version: number; value: Set<string> } | null = null;
  private untitledCache: { version: number; value: Map<string, number> } | null = null;
  private edgeCache: { version: number; accepted: Edge[]; conflicts: ConflictEdge[] } | null = null;
  private localWriteListeners = new Set<(changes: readonly Change[]) => void>();
  /** 项目关联资料库：打开完成后才在本机写入时整理；整理自己写的时候不再触发；batch 里攒着；拉下来的行等拉完再整理。 */
  private libsReady = false;
  private libSettling = false;
  private libPending: LibScope | null = null;
  private libsRemoteDirty = false;
  readonly clock: HlcClock;
  readonly now: () => Date;

  private constructor(
    readonly adapter: StorageAdapter,
    readonly deviceId: string,
    private readonly opts: StoreOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.clock = new HlcClock(deviceId, () => this.now().getTime());
    this.tables = Object.fromEntries(TABLES.map((t) => [t, new Map()])) as unknown as Tables;
  }

  /** 打开存储：读入全部数据，补齐内置类型。 */
  static async open(adapter: StorageAdapter, opts: StoreOptions = {}): Promise<Store> {
    let deviceId = opts.deviceId ?? (await adapter.getMeta('device_id'));
    if (!deviceId) {
      deviceId = uuidv7().slice(-12);
      await adapter.setMeta('device_id', deviceId);
    }
    const store = new Store(adapter, deviceId, opts);
    // 「一天从几点开始」全局生效（Rei 2026-11-13）：纯函数（打卡、补打卡、我的一天…）的「今天」都从这里取
    bindDayStart(() => store.dayStart());
    const snap = await adapter.loadAll();
    for (const t of TABLES) {
      const map = store.tables[t] as Map<string, BaseRow>;
      for (const row of snap[t] as BaseRow[]) {
        // M0 旧任务没有 checkin_category_id：只在内存补 null，不改写（无语义变化，不必同步）
        if (t === 'task' && (row as Task).checkin_category_id === undefined) (row as Task).checkin_category_id = null;
        // v11 之前没有 category_id（类型）：用旧的打卡分类，只在内存补（SQLite 端迁移已抄过）
        if (t === 'task' && (row as Task).category_id === undefined) (row as Task).category_id = (row as Task).checkin_category_id ?? null;
        // v11 之前的项目分类没有图标、顺序…：只在内存补默认
        if (t === 'category') Object.assign(row, fillCategory(row as Category));
        // 资料库之前的任务没有 library_item_id：同上，只在内存补 null
        if (t === 'task' && (row as Task).library_item_id === undefined) (row as Task).library_item_id = null;
        // v4 之前没有 remind_time：同上
        if (t === 'task' && (row as Task).remind_time === undefined) (row as Task).remind_time = null;
        // v8 之前没有 time_zone（空 = 跟着设备）：同上
        if (t === 'task' && (row as Task).time_zone === undefined) (row as Task).time_zone = null;
        // v10 之前没有 end_date（空 = 单日）：同上
        if (t === 'task' && (row as Task).end_date === undefined) (row as Task).end_date = null;
        // v12 之前没有 refs_mirror（多类型与多资料）：同上；null = 当成旧客户端写的，打开时把单值补进多值
        if (t === 'task' && (row as Task).refs_mirror === undefined) (row as Task).refs_mirror = null;
        // v21 之前没有 lib_via（项目关联资料库）：同上，空 = 手动放的
        if (t === 'task' && (row as Task).lib_via === undefined) (row as Task).lib_via = null;
        // v24 之前没有 milestone_id（里程碑）：同上，空 = 没设
        if (t === 'task' && (row as Task).milestone_id === undefined) (row as Task).milestone_id = null;
        // v26 之前没有 money_cents（金钱）：同上，空 = 没记
        if (t === 'task' && (row as Task).money_cents === undefined) (row as Task).money_cents = null;
        // v9 之前没有 count_config（空 = 步长 1）：同上
        if (t === 'task' && !isPlainObject((row as Task).count_config)) (row as Task).count_config = {};
        // v5 之前没有 merged_into：同上
        if ((t === 'library_item' || t === 'person') && (row as LibraryItem).merged_into === undefined) (row as LibraryItem).merged_into = null;
        map.set(row.id, row);
        // 本地时钟不落后于已存数据
        if (row.updated_at && /^\d{13}-/.test(row.updated_at)) store.clock.receive(row.updated_at);
      }
    }
    store.ensureBuiltinTypes();
    store.adoptCheckinCategories();
    store.ensureBuiltinCategories();
    store.migrateLegacyStatuses();
    store.migrateToLibrary();
    store.migrateFieldKinds();
    store.migratePersonTypeTasks();
    store.reviveReferencedTypes();
    store.settleMerges();
    store.settleCategories();
    store.backfillRefs();
    store.migrateTitleLines();
    store.adoptJournalEntries([...store.tables.journal_entry.values()]);
    // 打开时的整理写入不触发项目关联资料库的整理（本机数据可能是同步到一半的样子）；之后本机写入才触发
    store.libsReady = true;
    await store.flush();
    // 打卡正文一次性补存（Rei 2026-11-13 05:30）：本机还没做过、而且已经有打卡时做；新设备空库等第一次同步拉完再做（SyncEngine）
    await store.backfillCheckInArchivesOnce('open');
    // 老版本自动标成完成的重复倒数日记录改回待办（Rei 2026-11-13 08:38），同样只做一次；新设备空库等第一次同步拉完
    await store.restoreAutoDoneCountdownRecordsOnce('open');
    // 收支类别（Rei 2026-12-06）：老用户打开就补；新设备空库等第一次同步拉完，或客户端在没登录时补（'local'）
    await store.seedMoneyCategoriesOnce('open');
    // 合并重叠类型（Rei 2026-12-07）：同上，老用户打开就并；新设备空库等第一次同步拉完
    await store.mergeOverlappingCategoriesOnce('open');
    return store;
  }

  // ───────────── 读取 ─────────────

  get version(): number {
    return this._version;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 未删除的行。 */
  list<K extends TableName>(table: K): TableMap[K][] {
    const out: TableMap[K][] = [];
    for (const r of this.tables[table].values()) if (!r.deleted) out.push(r);
    return out;
  }

  /** 含墓碑的全部行（同步 / 调试用）。 */
  listAll<K extends TableName>(table: K): TableMap[K][] {
    return [...this.tables[table].values()];
  }

  /** 含墓碑的一行（同步推送用）。 */
  raw<K extends TableName>(table: K, id: string): TableMap[K] | undefined {
    return this.tables[table]?.get(id);
  }

  get<K extends TableName>(table: K, id: string | null | undefined): TableMap[K] | undefined {
    if (!id) return undefined;
    const r = this.tables[table].get(id);
    return r && !r.deleted ? r : undefined;
  }

  tasks(): Task[] {
    return this.list('task').sort((a, b) => a.sort - b.sort || (a.created_at < b.created_at ? -1 : 1));
  }

  /**
   * 生效的前后关系（去重、无环）。依赖行按 updated_at（HLC，含设备 id，各端顺序一致）依次加入，
   * 同一对只算一次；加入后会成环的记为冲突（conflictEdges），不生效。本机加边时已过环检测，
   * 只有两台设备各加一条、合并后才会出现冲突。按版本缓存。
   */
  edges(): Edge[] {
    return this.edgeState().accepted;
  }

  /** 同步合并后成环、暂不生效的前后关系（“后到的那条”）。 */
  conflictEdges(): ConflictEdge[] {
    return this.edgeState().conflicts;
  }

  private edgeState() {
    if (this.edgeCache?.version === this._version) return this.edgeCache;
    const deps = this.list('dependency').sort((a, b) => (a.updated_at < b.updated_at ? -1 : a.updated_at > b.updated_at ? 1 : a.id < b.id ? -1 : 1));
    const byPair = new Map<string, { edge: Edge; ids: string[] }>();
    for (const d of deps) {
      const key = `${d.pred_id}>${d.succ_id}`;
      const cur = byPair.get(key);
      if (cur) cur.ids.push(d.id);
      else byPair.set(key, { edge: { pred_id: d.pred_id, succ_id: d.succ_id }, ids: [d.id] });
    }
    const ordered = [...byPair.values()];
    const bad = new Set(findCycleEdges(ordered.map((x) => x.edge)));
    const accepted: Edge[] = [];
    const conflicts: ConflictEdge[] = [];
    for (const x of ordered) {
      if (bad.has(x.edge)) conflicts.push({ ...x.edge, ids: x.ids });
      else accepted.push(x.edge);
    }
    this.edgeCache = { version: this._version, accepted, conflicts };
    return this.edgeCache;
  }

  /**
   * 挡后续的前后关系：生效的前后关系去掉「重复倒数日那次的记录 → 重复倒数日」（isCountdownRecordEdge）。
   * 记录是待办（Rei 2026-11-13 08:38 错过的倒数日不自动完成），这种关系照样显示在「先做完这些」、任务链里，
   * 但不让重复倒数日「被阻塞」，点完记录也不算「刚解锁」。派生状态、解锁提示、刚解锁都用它。按版本缓存。
   */
  blockingEdges(): Edge[] {
    if (this.blockingCache?.version === this._version) return this.blockingCache.value;
    const value = this.edges().filter((e) => !isCountdownRecordEdge(e, this.tables.task.get(e.pred_id)));
    this.blockingCache = { version: this._version, value };
    return value;
  }

  private blockingCache: { version: number; value: Edge[] } | null = null;

  /** 全部任务的派生状态（可开始 / 被阻塞 …），按版本缓存。 */
  derived(): Map<string, DerivedStatus> {
    if (this.derivedCache?.version !== this._version) {
      this.derivedCache = { version: this._version, value: deriveAll(this.list('task'), this.blockingEdges()) };
    }
    return this.derivedCache.value;
  }

  checkInsOf(taskId: string): TableMap['check_in'][] {
    return this.list('check_in').filter((c) => c.task_id === taskId);
  }

  progress(taskId: string, date: string = this.today()): Progress | null {
    const task = this.get('task', taskId);
    if (!task) return null;
    const key = periodKeyForTask(task, date);
    return computeProgress(
      task,
      this.checkInsOf(taskId).filter((c) => c.period_key === key),
      this.now(),
    );
  }

  // ───────────── 写入底层 ─────────────

  /**
   * 严格模式（Rei 2026-11-08）：开着时完成和关闭的任务不能改，写入碰到就抛 StrictModeError（见 strict.ts）。
   * 开关存在客户端本机设置里，客户端打开和改开关时设这里；默认关。
   */
  strictDone = false;

  /** 这件任务现在锁住了吗（严格模式开着、状态是完成或关闭）。界面用它决定只读。 */
  isLocked(taskOrId: string | Task | null | undefined): boolean {
    const t = typeof taskOrId === 'string' ? this.tables.task.get(taskOrId) : taskOrId;
    return isStrictLocked(this.strictDone, t);
  }

  /** 写一批行：补 updated_at，改内存，通知，再异步落盘。 */
  write(changes: Array<{ table: TableName; row: BaseRow }>): void {
    if (!changes.length) return;
    // 碰到草稿任务的写入：先把草稿落盘（进 outbox），再照常写这一批
    if (this.drafts.size && !this.draftCapture) this.materializeDrafts(changes);
    // 严格模式（Rei 2026-11-08）：完成和关闭的任务不能改，整批不写（见 strict.ts）
    if (this.strictDone && violatesStrict(changes, (id) => isStrictLocked(true, this.tables.task.get(id)))) throw new StrictModeError();
    // 日记的条目发了就不能改（Rei 2026-10-28）：只许打墓碑、撤销删除
    for (const c of changes) if (c.table === 'journal_post') this.assertPostUnchanged(c.row as JournalPost);
    // 写之前的任务（看用户是不是手动改了项目，项目关联资料库用）
    const prevTasks = new Map<string, Task | undefined>();
    if (!this.libSettling) for (const c of changes) if (c.table === 'task' && !prevTasks.has(c.row.id)) prevTasks.set(c.row.id, this.tables.task.get(c.row.id));
    const stampOne = (c: { table: TableName; row: BaseRow }): Change => {
      const row = { ...c.row, updated_at: this.clock.tick() };
      // 内置类型（置顶、收藏、紧急、重要）锁定（Rei 2026-11-12 04:20 / 04:41）：不管哪条路径写它，名字、图标、颜色、不显示都按内置定义写
      if (c.table === 'category' && isBuiltinCategory(row.id)) Object.assign(row, canonicalBuiltinCategory(row as Category));
      // 类型的注释（v27）：空也写上，和重开后读回的样子一致
      if (c.table === 'category' && typeof (row as Category).note !== 'string') (row as Category).note = '';
      // 类型：旧客户端只认 checkin_category_id，写任务时抄一份过去
      if (c.table === 'task' && (row as Task).category_id !== undefined) (row as Task).checkin_category_id = (row as Task).category_id;
      // 多类型与多资料：任务行总带着单值的签名（见 task-refs.ts）
      if (c.table === 'task') (row as Task).refs_mirror = refsMirrorOf(row as Task);
      // 项目关联资料库：任务行总带着 lib_via（空也写上），老客户端推上来的行没有这个键，靠它认出来
      if (c.table === 'task' && (row as Task).lib_via === undefined) (row as Task).lib_via = null;
      // 打卡描述（v23）同理，空也写上，和重开后读回的样子一致
      if (c.table === 'task' && (row as Task).checkin_note === undefined) (row as Task).checkin_note = null;
      // 金钱（v26）同理；只存非零整数分，别的当没记
      if (c.table === 'task') (row as Task).money_cents = normalizeMoneyCents((row as Task).money_cents);
      // 里程碑（v24，milestone.ts）：空也写上；里程碑只能是任务现在这个项目的——移出项目、换了项目就清掉（不跨项目保留）
      if (c.table === 'task') (row as Task).milestone_id = this.validMilestoneId(row as Task);
      // 资料 / 人物总带着 merged_into（没合并过 = null），和重开后读回的样子一致
      if ((c.table === 'library_item' || c.table === 'person') && (row as LibraryItem).merged_into === undefined) (row as LibraryItem).merged_into = null;
      (this.tables[c.table] as Map<string, BaseRow>).set(row.id, row);
      return { table: c.table, row } as Change;
    };
    // 写之前的置顶时间：这批直接改了 pinned_at 的（导入、老代码路径），按它挂上 / 摘掉「置顶」类型（syncRefs）
    const prevPin = new Map<string, string | null>();
    for (const c of changes) if (c.table === 'task' && !prevPin.has(c.row.id)) prevPin.set(c.row.id, this.tables.task.get(c.row.id)?.pinned_at ?? null);
    let stamped: Change[] = changes.map(stampOne);
    // 指着原来内置的类型、本机却没有那一行的（新库不再预置它们）：按原定义补回那一行
    this.reviveFormerCategories(stamped);
    // 单值和多值对齐（双写）：写了单值的补进多值，多值变了的把第一个抄回单值
    const extra = this.syncRefs(stamped, prevPin);
    if (extra.length) stamped = dedupeRows([...stamped, ...extra.map(stampOne)]) as Change[];
    // 用户手动改了任务的项目：记下是交回资料库管、还是手动挪出（见 project-libraries.ts manualVia）
    if (prevTasks.size) {
      const via = this.manualLibViaRows(stamped, prevTasks);
      if (via.length) stamped = dedupeRows([...stamped, ...via.map(stampOne)]) as Change[];
    }
    if (this.draftCapture) {
      // 建草稿：只改内存、通知界面
      this.draftCapture.push(...stamped);
      this._version++;
      for (const fn of this.listeners) fn();
    } else if (this.batchBuffer) {
      this.batchBuffer.push(...stamped);
      this._version++;
    } else this.commit(stamped);
    // 本机写了旧表（导入旧格式的日记）、给旧日记加了附件：同样转成条目
    const entries = this.touchedEntries(stamped);
    if (entries.length) this.adoptJournalEntries(entries);
    // 项目关联资料库：挂上 / 去掉资料、改了关联、项目删了等，跟着把任务挪进挪出
    if (this.libsReady && !this.libSettling) {
      const scope = this.libScope(stamped);
      if (scope) {
        if (this.batchBuffer) this.libPending = mergeScope(this.libPending, scope);
        else this.settleProjectLibraries(scope === 'all' ? undefined : scope);
      }
    }
  }

  /** 把 fn 里的所有写入合并成一次通知 + 一次落盘（导入、演示数据用）。 */
  batch<T>(fn: () => T): T {
    if (this.batchBuffer) return fn();
    this.batchBuffer = [];
    try {
      const out = fn();
      // 这一批里攒下的项目关联资料库整理，在提交前一起做（写入还进这一批）
      const pending = this.libPending;
      this.libPending = null;
      if (pending) this.settleProjectLibraries(pending === 'all' ? undefined : pending);
      return out;
    } finally {
      this.libPending = null;
      const buf = this.batchBuffer;
      this.batchBuffer = null;
      if (buf.length) this.commit(buf);
    }
  }

  private commit(stamped: Change[]): void {
    this._version++;
    for (const fn of this.listeners) fn();
    for (const fn of this.localWriteListeners) fn(stamped);
    this.pending = this.pending
      .then(() => this.adapter.applyChanges(stamped))
      .catch((err) => this.opts.onError?.(err));
  }

  /** 本机写入（不含同步拉下来的）之后回调，同步引擎用它安排推送。 */
  onLocalWrite(fn: (changes: readonly Change[]) => void): () => void {
    this.localWriteListeners.add(fn);
    return () => this.localWriteListeners.delete(fn);
  }

  /**
   * 合并从云端拉下来的行：行级 LWW（updated_at 大者胜；HLC 末尾是设备 id，相等即同一次写入，保留已有）。
   * 墓碑也只是一次写入，按同样规则比较。胜出的行改内存、通知订阅者，落盘但不进 outbox。
   * 未知表（更新版本的 app 加的）忽略。返回实际改动的行数。
   */
  applyRemote(changes: readonly Change[]): number {
    const applied: Change[] = [];
    for (const c of changes) {
      const table = this.tables[c.table] as Map<string, BaseRow> | undefined;
      if (!table || !c.row?.id || typeof c.row.updated_at !== 'string') continue;
      const cur = table.get(c.row.id);
      if (/^\d{13}-/.test(c.row.updated_at)) this.clock.receive(c.row.updated_at);
      if (c.table === 'checkin_category') {
        // 旧客户端写来的打卡分类：表照存，同时按同一个 id 映射进 category（见 categories.ts）
        const mapped = this.mapRemoteCheckinCategory(c.row as CheckInCategory);
        if (mapped) applied.push({ table: 'category', row: mapped } as Change);
      }
      if (cur && !(c.row.updated_at > cur.updated_at)) continue;
      const row = { ...c.row } as BaseRow;
      // 旧客户端写来的项目分类没有新列：从本机那行补，别把图标、不显示、顺序冲掉
      if (c.table === 'category') Object.assign(row, fillCategory(row as Category, cur as Category | undefined));
      // 旧的一天一篇（旧客户端还在写）：照存，下面再转成 Feed 的条目。
      // 同步保护（输家收进折叠块）是写的那台设备做的；这版只读不写旧表，不再合并（2026-10-28 改版）。
      if (c.table === 'journal_entry') {
        const j = row as JournalEntry;
        if (j.mood === undefined) j.mood = null;
        if (j.base_at === undefined) j.base_at = null;
        if (typeof j.body_md !== 'string') j.body_md = '';
      }
      if (c.table === 'journal_post') {
        const p = row as JournalPost;
        if (p.mood === undefined) p.mood = null;
        if (typeof p.body_md !== 'string') p.body_md = '';
        // 任务评论（v28）：老客户端推上来的行没有这一列（它只会删、撤销删），沿用本机的值，评论别变回日记
        if (p.task_id === undefined) p.task_id = (cur as JournalPost | undefined)?.task_id ?? null;
      }
      if (c.table === 'task') {
        const t = row as Task;
        if (t.checkin_category_id === undefined) t.checkin_category_id = null;
        // 旧客户端写来的任务没有 category_id：用它的打卡分类
        if (t.category_id === undefined) t.category_id = t.checkin_category_id;
        if (t.library_item_id === undefined) t.library_item_id = null;
        if (t.remind_time === undefined) t.remind_time = null;
        if (t.time_zone === undefined) t.time_zone = null;
        if (t.refs_mirror === undefined) t.refs_mirror = null;
        if (t.archived_at === undefined) t.archived_at = null;
        if (t.card_color === undefined) t.card_color = null;
        // 老客户端写来的任务没有置顶时间（v18）：当成没置顶
        if (t.pinned_at === undefined) t.pinned_at = null;
        // 心情（v19）同理：老客户端的行当没记
        if (t.mood === undefined) t.mood = null;
        // 打卡描述（v23）：老客户端推上来的行没有这一列，沿用本机的值，别冲掉
        if (t.checkin_note === undefined) t.checkin_note = (cur as Task | undefined)?.checkin_note ?? null;
        // 金钱（v26）：老客户端推上来的行没有这一列，沿用本机的值，别冲掉
        if (t.money_cents === undefined) t.money_cents = (cur as Task | undefined)?.money_cents ?? null;
        // 里程碑（v24）：老客户端推上来的行没有这一列。项目没变就沿用本机的值；项目变了（它挪了项目）当成清掉，里程碑不跨项目
        if (t.milestone_id === undefined) {
          const old = cur as Task | undefined;
          t.milestone_id = old && (old.group_id ?? null) === (t.group_id ?? null) ? (old.milestone_id ?? null) : null;
        }
        if (!isPlainObject(t.count_config)) t.count_config = {};
        // 老客户端推上来的任务没有 lib_via（v21）：项目没变就沿用本机的；项目变了按手动挪动算（各设备算的一样，不进 outbox）
        if (t.lib_via === undefined) {
          const old = cur as Task | undefined;
          if (old && !old.deleted && (old.group_id ?? null) !== (t.group_id ?? null)) t.lib_via = manualVia(this.liveGroupId(t.group_id), this.taskLibIds(t, true), this.libLinkOf());
          else t.lib_via = old?.lib_via ?? null;
        }
      }
      if (c.table === 'attachment') {
        const a = row as Attachment;
        for (const k of ['r2_key', 'thumb_key', 'width', 'height'] as const) if (a[k] === undefined) a[k] = null;
        if (typeof a.file_name !== 'string') a.file_name = 'file';
        if (typeof a.mime !== 'string') a.mime = 'application/octet-stream';
        if (typeof a.size !== 'number') a.size = 0;
      }
      if ((c.table === 'library_item' || c.table === 'person') && (row as LibraryItem).merged_into === undefined) (row as LibraryItem).merged_into = null;
      // 老客户端写来的项目没有「出现在我的一天」：当成开（默认值）
      if (c.table === 'group' && typeof (row as Group).my_day_auto !== 'boolean') (row as Group).my_day_auto = true;
      // 老客户端写来的项目没有颜色（v16）：当成空，界面按 id 挑默认色
      if (c.table === 'group' && (row as Group).color === undefined) (row as Group).color = null;
      // 老客户端写来的项目没有归档时间（v17）：当成没归档
      if (c.table === 'group' && (row as Group).archived_at === undefined) (row as Group).archived_at = null;
      // 老客户端写来的项目没有「默认日期：今天」（v20）：当成关
      if (c.table === 'group' && typeof (row as Group).default_date_today !== 'boolean') (row as Group).default_date_today = false;
      table.set(row.id, row);
      applied.push({ table: c.table, row } as Change);
    }
    if (!applied.length) return 0;
    // 项目关联资料库：拉完一轮再整理（Store.settleAfterSync，同步引擎在拉完以后调），别在拉到一半时挪任务
    if (applied.some((c) => LIB_TABLES.has(c.table))) this.libsRemoteDirty = true;
    // 旧客户端改了单值（任务行没有签名或对不上）：补进多值，只加不删；同样不进 outbox（各设备各补一遍结果一样）
    const legacy: Change[] = [];
    for (const c of applied) if (c.table === 'task' && !c.row.deleted) legacy.push(...this.legacyLinks(c.row as Task));
    applied.push(...legacy);
    // 旧客户端写来的一天一篇：转成 Feed 的条目（不进 outbox，各设备各转一遍结果一样）
    const entries = this.touchedEntries(applied);
    if (entries.length) applied.push(...this.journalMigrationRows(entries));
    this._version++;
    for (const fn of this.listeners) fn();
    this.pending = this.pending
      .then(() => this.adapter.applyRemoteChanges(applied))
      .catch((err) => this.opts.onError?.(err));
    // 拉下来的有合并（来源墓碑）或指向已合并资料的任务：解开成环的合并，把指着旧 id 的改写到目标
    if (applied.some((c) => c.table === 'library_item' || c.table === 'person' || c.table === 'task' || c.table === 'task_person')) this.settleMerges();
    // 类型：拉下来的有同名的就并、指着被并掉的改指留下的
    if (applied.some((c) => c.table === 'category' || c.table === 'task' || c.table === 'group')) this.settleCategories();
    // 旧客户端写来的挂资料任务（正文以 `## 想看理由` 开头或空着）：资料名补成第一行（见 migrateTitleLines）
    if (applied.some((c) => c.table === 'task' || c.table === 'task_item' || c.table === 'library_item')) this.migrateTitleLines();
    return applied.length;
  }

  /** 等待所有写入落盘。 */
  flush(): Promise<void> {
    return this.pending;
  }

  insert<K extends TableName>(table: K, data: NewRow<TableMap[K]>): TableMap[K] {
    const row = { ...data, id: data.id ?? uuidv7(this.now().getTime()), deleted: false, updated_at: '' } as unknown as TableMap[K];
    // 项目颜色（v16）可以不传：存成空（界面按 id 挑默认色），别留 undefined，重开读回来才一样
    if (table === 'group') {
      (row as Group).color = normalizeIconColor((row as Group).color);
      // 归档时间（v17）同理：不传就是没归档
      (row as Group).archived_at = (row as Group).archived_at ?? null;
      // 「默认日期：今天」（v20）同理：不传就是关
      (row as Group).default_date_today = (row as Group).default_date_today === true;
    }
    this.write([{ table, row }]);
    return this.tables[table].get(row.id)!;
  }

  update<K extends TableName>(table: K, id: string, patch: Partial<Omit<TableMap[K], 'id' | 'updated_at'>>): TableMap[K] {
    const cur = this.tables[table].get(id);
    if (!cur) throw new Error(tr('找不到记录：{table}/{id}', { table, id }));
    this.write([{ table, row: { ...cur, ...patch } as BaseRow }]);
    return this.tables[table].get(id)!;
  }

  /** 墓碑删除。 */
  remove(table: TableName, id: string): void {
    if (table === 'category' || table === 'checkin_category') throw new CategoryDeleteError();
    const cur = (this.tables[table] as Map<string, BaseRow>).get(id);
    if (cur && !cur.deleted) this.write([{ table, row: { ...cur, deleted: true } }]);
  }

  /** M0 旧数据里的“取消”→“关闭”（改写一次并进 outbox，其他设备同步后一致）。 */
  private migrateLegacyStatuses() {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const t of this.tables.task.values()) {
      const s = normalizeStatus(t.status);
      if (s !== t.status) rows.push({ table: 'task', row: { ...t, status: s } as BaseRow });
    }
    this.write(rows);
  }

  /**
   * 「人物」类型不再能选（Rei 2026-10-16：和任务自带的「人物」重复）。还挂着这个类型的任务改成普通任务：
   * 那个人改用任务的人物关联（确定的 id，两台设备各迁一遍也只有一条），「事由」接到正文末尾。
   */
  private migratePersonTypeTasks() {
    for (const t of [...this.tables.task.values()]) {
      if (t.deleted || t.type_id !== BUILTIN_TYPE_IDS.person) continue;
      const pid = typeof t.type_data?.person === 'string' ? t.type_data.person : null;
      const reason = typeof t.type_data?.reason === 'string' ? t.type_data.reason.trim() : '';
      if (pid && this.get('person', pid) && !this.list('task_person').some((x) => x.task_id === t.id && x.person_id === pid))
        this.insert('task_person', { id: `${t.id}-person-${pid}`, task_id: t.id, person_id: pid });
      const body = reason && !t.body_md.includes(reason) ? `${t.body_md.replace(/\s+$/, '')}\n\n${reason}\n` : t.body_md;
      this.update('task', t.id, { type_id: null, type_data: {}, body_md: body });
    }
  }

  /**
   * 补齐内置类型（固定 id）。2026-11-12 起只有置顶、收藏、紧急、重要（Rei 04:20「限制只有置顶是内置类型」、04:41 加了后三个）：新的空库只预置它们，
   * 原来内置的 27 个不再预置，只在有任务 / 项目指着时补回（reviveFormerCategories）。
   */
  private ensureBuiltinCategories() {
    const missing = BUILTIN_CATEGORIES.filter((c) => !this.tables.category.has(c.id));
    if (missing.length) {
      for (const c of missing) this.tables.category.set(c.id, { ...c });
      this._version++;
      this.pending = this.pending.then(() => this.adapter.applyChanges(missing.map((row) => ({ table: 'category', row }))));
    }
    this.reviveFormerCategories();
    this.settlePinCategory();
  }

  /**
   * 原来内置的类型（27 个，固定 id）新库不再预置。老数据、演示数据、同步过来的任务 / 项目 / 打卡还指着它们，而本机没有那一行时，
   * 按原定义补回（时间戳是内置戳，云端或别的设备上任何真改动都比它新，拉下来就盖掉它）。
   * 给了 changes 只看这批行指着的，否则看全部。补回的行进 outbox，和以前预置时一样。
   */
  private reviveFormerCategories(changes?: readonly Change[]): void {
    const want = new Set<string>();
    const add = (id: unknown) => {
      if (typeof id === 'string' && !this.tables.category.has(id) && (formerBuiltinCategory(id) || RETIRED_MONEY_CATEGORY_IDS[id])) want.add(id);
    };
    const scan = (table: TableName, row: BaseRow) => {
      if (row.deleted) return;
      if (table === 'task') {
        add((row as Task).category_id);
        add((row as Task).checkin_category_id);
      } else if (table === 'task_category' || table === 'group') add((row as TaskCategory | Group).category_id);
    };
    if (changes) for (const c of changes) scan(c.table, c.row);
    else {
      for (const t of this.tables.task.values()) scan('task', t);
      for (const l of this.tables.task_category.values()) scan('task_category', l);
      for (const g of this.tables.group.values()) scan('group', g);
    }
    if (!want.size) return;
    // 并掉的（采购、餐饮、娱乐、医疗、教育、理财收益，2026-12-07）补成并进留下那个的墓碑，留下的那个本机没有就一起补上
    const retiredTo = (id: string) => RETIRED_FORMER_CATEGORY_IDS[id] ?? RETIRED_MONEY_CATEGORY_IDS[id];
    for (const id of [...want]) {
      const to = retiredTo(id);
      if (to && !this.tables.category.has(to)) want.add(to);
    }
    const defOf = (id: string): Category | undefined => formerBuiltinCategory(id) ?? MONEY_CATEGORIES.find((c) => c.id === id);
    const rows = [...want].flatMap((id): Category[] => {
      const to = retiredTo(id);
      if (to) return [{ ...(defOf(id) ?? { ...defOf(to)!, id, name: RETIRED_MONEY_CATEGORY_NAMES[id] ?? '' }), deleted: true, merged_into: to }];
      const d = defOf(id);
      return d ? [{ ...d }] : [];
    });
    if (!rows.length) return;
    for (const r of rows) this.tables.category.set(r.id, r);
    this._version++;
    this.pending = this.pending.then(() => this.adapter.applyChanges(rows.map((row) => ({ table: 'category' as const, row })))).catch((err) => this.opts.onError?.(err));
  }

  /**
   * 内置类型（置顶、收藏、紧急、重要）的行和内置定义不一样（老客户端改过名、换过图标颜色、设过不显示，或者被同名合并掉了）：改回内置定义，
   * 用新的时间戳写（进 outbox），老客户端拉到后也看到原样（Rei 2026-11-12 04:20：内置类型不能编辑）。
   */
  private settlePinCategory(): void {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const def of BUILTIN_CATEGORIES) {
      const cur = this.tables.category.get(def.id);
      if (cur && builtinCategoryDrifted(cur)) rows.push({ table: 'category', row: canonicalBuiltinCategory(cur) });
    }
    this.write(rows);
  }

  /**
   * 打卡分类按原 id 拷进 category（v11 合并的不看名字那半；SQLite 端迁移已经拷过，这里管 localStorage / 内存
   * 和迁移之后才拉到的旧行）。保留原时间戳，落盘不进 outbox（各设备各拷一遍结果一样）。
   */
  private adoptCheckinCategories() {
    const rows: Category[] = [];
    for (const c of this.tables.checkin_category.values()) {
      const mapped = this.mapRemoteCheckinCategory(c);
      if (mapped) rows.push(mapped);
    }
    if (!rows.length) return;
    this._version++;
    this.pending = this.pending.then(() => this.adapter.applyRemoteChanges(rows.map((row) => ({ table: 'category' as const, row }))));
  }

  /**
   * 一行旧打卡分类 → 要写进 category 的行；category 里已经有一样新或更新的就返回 undefined。
   * 已经并进别的类型的，保持墓碑和 merged_into（旧客户端改了名也不复活）。改的是内存，调用方负责落盘。
   */
  private mapRemoteCheckinCategory(c: CheckInCategory): Category | undefined {
    if (!c?.id || typeof c.updated_at !== 'string') return undefined;
    const cur = this.tables.category.get(c.id);
    if (cur && !(c.updated_at > cur.updated_at)) return undefined;
    const row = categoryFromCheckin(c);
    if (cur?.merged_into) Object.assign(row, { deleted: true, merged_into: cur.merged_into });
    this.tables.category.set(row.id, row);
    return row;
  }

  /**
   * 类型的同名合并和引用改写（Store 打开、拉到类型 / 任务 / 项目之后都跑一遍）：
   * 同名（去首尾空格、不分大小写）的并成一个，被并的打墓碑记 merged_into；任务和项目上指着被并掉的改指留下的。
   * 挑谁留下只看行本身（categories.ts survivorOrder），两台设备各跑一遍结果一样。只写真变了的行。
   */
  settleCategories(): void {
    this.reviveFormerCategories();
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const m of planCategoryMerges([...this.tables.category.values()])) {
      if (m.survivorChanged) rows.push({ table: 'category', row: m.survivor });
      for (const l of m.losers) rows.push({ table: 'category', row: { ...l, deleted: true, merged_into: m.survivor.id } as BaseRow });
    }
    this.write(rows);
    const resolve = (id: string | null) => resolveCategoryId((x) => this.tables.category.get(x), id);
    const refs: Array<{ table: TableName; row: BaseRow }> = [];
    for (const t of this.tables.task.values()) {
      if (t.deleted || !t.category_id) continue;
      const to = resolve(t.category_id);
      if (to !== t.category_id) refs.push({ table: 'task', row: { ...t, category_id: to } as BaseRow });
    }
    for (const g of this.tables.group.values()) {
      if (g.deleted || !g.category_id) continue;
      const to = resolve(g.category_id);
      if (to !== g.category_id) refs.push({ table: 'group', row: { ...g, category_id: to } as BaseRow });
    }
    this.write(refs);
    this.settlePinCategory();
  }

  /**
   * 补齐内置类型；存着的内置类型若是更早的内置版本（用户没改过，updated_at 仍是内置戳），换成新定义。
   * 用户改过的（真实 HLC）不覆盖，只在内存里补上新定义里各字段的 scope（资料 / 任务），不改写。
   */
  private ensureBuiltinTypes() {
    const missing = BUILTIN_TASK_TYPES.filter((t) => {
      const cur = this.tables.task_type.get(t.id);
      if (!cur) return true;
      if (cur.updated_at < BUILTIN_TYPES_REVISION) return true;
      if (isBuiltinStamp(cur.updated_at)) return false;
      // 用户改过的内置类型：不覆盖，只在内存里补上新定义里各字段的 scope，并补上新定义新增、它还没有的字段
      // （如 r2 的 IMDb / 豆瓣 / 更多链接），插在新定义里前一个字段之后。不改写、不进 outbox。
      if (cur.builtin) cur.fields = withNewBuiltinFields(cur.fields, t.fields);
      for (const f of cur.fields) {
        const def = t.fields.find((x) => x.key === f.key);
        if (def?.scope && f.scope === undefined) f.scope = def.scope;
      }
      return false;
    });
    if (!missing.length) return;
    for (const t of missing) this.tables.task_type.set(t.id, t);
    this._version++;
    this.pending = this.pending.then(() => this.adapter.applyChanges(missing.map((row) => ({ table: 'task_type', row }))));
  }

  /**
   * 资料库迁移：资料直接写在 type_data 里的旧任务 → 资料库条目（按类型 + 规范化名字去重）+ library_item_id。
   * 资料用确定的 id，两台设备各自迁移会得到同一条。见 library.ts 的 planLibraryMigration。
   */
  /** 字段种类改了（文字 → 多选、数字 → 金额）后，把资料里的旧值迁成新形状（见 library.ts 的 planFieldMigration）。 */
  migrateFieldKinds(): number {
    const plan = planFieldMigration(this.list('library_item'), this.list('task_type'));
    if (!plan.length) return 0;
    this.write(plan.map((p) => ({ table: 'library_item' as TableName, row: { ...this.tables.library_item.get(p.id)!, fields: p.fields, note_md: p.note_md } as BaseRow })));
    return plan.length;
  }

  migrateToLibrary(): number {
    const plan = planLibraryMigration(this.list('task'), this.list('task_type'), this.list('library_item'));
    if (!plan.tasks.length) return 0;
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    // 迁移出的确定 id 已经被合并掉了（别的设备迁移后又合并）：不复活那条墓碑，直接挂到合并后的那条
    const redirect = new Map<string, string>();
    for (const it of plan.items) {
      const old = this.tables.library_item.get(it.id);
      const to = old?.deleted && old.merged_into ? this.resolveItemId(it.id) : undefined;
      if (to) redirect.set(it.id, to);
      else rows.push({ table: 'library_item', row: { ...it, merged_into: null, deleted: false, updated_at: '' } as BaseRow });
    }
    for (const p of plan.tasks) {
      const t = this.tables.task.get(p.id)!;
      rows.push({ table: 'task', row: { ...t, library_item_id: redirect.get(p.library_item_id) ?? p.library_item_id, type_data: p.type_data } as BaseRow });
    }
    this.write(rows);
    return plan.tasks.length;
  }

  /** 2026-11-03 之前这件任务的标题来源：类型主字段的值（资料名）。没有就是 ''。 */
  private itemTitle(t: Task): string {
    return itemTitleOf({ type_data: this.taskData(t) }, this.get('task_type', t.type_id), (def, v) =>
      def.kind === 'person' && typeof v === 'string' ? (this.get('person', v)?.name ?? '') : fieldText(v),
    );
  }

  /**
   * 标题改成正文第一行（Rei 2026-11-03）后的迁移：标题原来是资料名、正文又缺标题行的任务
   * （空正文，或旧客户端写的 `## 想看理由` / 列表 / 带格式开头），把资料名按纯文字转义插到正文最前面。
   * - 幂等：插完第一行就是纯文字，下次不再动；结果只看正文和资料名，两台设备各迁一遍得到同一段。
   * - 每次打开、拉到任务 / 资料、挂上资料、新建时都跑；没有要改的就是空操作。
   * - 改了的正文进 outbox，同步给别的设备（行级 LWW）。
   * ids 给了就只看这几件。返回改了几件。
   */
  migrateTitleLines(ids?: Iterable<string>): number {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    const pick = ids ? [...ids].map((id) => this.tables.task.get(id)).filter((t): t is Task => !!t) : [...this.tables.task.values()];
    for (const t of pick) {
      if (t.deleted || !needsTitleLine(t.body_md)) continue;
      const name = this.itemTitle(t);
      if (!name) continue;
      const body = withTitleLine(t.body_md, name);
      if (body !== t.body_md) rows.push({ table: 'task', row: { ...t, body_md: body } as BaseRow });
    }
    if (rows.length) this.write(rows);
    return rows.length;
  }

  // ───────────── 资料库 ─────────────

  /** 任务挂着的资料（未删除）。 */
  itemOf(task: Pick<Task, 'library_item_id'> | null | undefined): LibraryItem | undefined {
    return resolveMerged((id) => this.tables.library_item.get(id), task?.library_item_id ?? null);
  }

  /** 资料 id → 现在该用的那条（合并过就顺着 merged_into 找到留下的；没了 = undefined）。 */
  resolveItemId(id: string | null | undefined): string | undefined {
    return resolveMerged((x) => this.tables.library_item.get(x), id)?.id;
  }

  /** 人物 id → 现在该用的那个人（合并过就顺着 merged_into 找到留下的）。 */
  resolvePersonId(id: string | null | undefined): string | undefined {
    return resolveMerged((x) => this.tables.person.get(x), id)?.id;
  }

  /** 任务显示用的完整字段：资料 + 任务自己的字段。 */
  taskData(task: Task): Record<string, FieldValue> {
    return mergedData(this.get('task_type', task.type_id), task, this.itemOf(task));
  }

  libraryItems(typeId?: string): LibraryItem[] {
    return this.list('library_item').filter((i) => !typeId || i.type_id === typeId);
  }

  /** 用到这条资料的任务（人物库：和这个人有关的任务）。 */
  tasksOfItem(itemId: string): Task[] {
    const ids = new Set<string>();
    for (const l of this.list('task_item')) if ((this.resolveItemId(l.item_id) ?? l.item_id) === itemId) ids.add(l.task_id);
    return this.tasks().filter((t) => ids.has(t.id) || (t.library_item_id && (t.library_item_id === itemId || this.resolveItemId(t.library_item_id) === itemId)));
  }

  /** 一个库的全部条目（人物类型就是人物列表），带“最近用到”和用到次数，给选择框 / 资料库页用。 */
  libraryEntries(typeId: string): LibraryEntry[] {
    const type = this.get('task_type', typeId);
    if (!hasLibrary(type)) return [];
    const ms = (iso: string) => Date.parse(iso) || 0;
    if (isPersonLibrary(type)) {
      const last = new Map<string, number>();
      const uses = new Map<string, number>();
      const key = type.fields.find((f) => f.primary)!.key;
      for (const t of this.list('task')) {
        const ids = new Set(this.list('task_person').filter((x) => x.task_id === t.id).map((x) => this.resolvePersonId(x.person_id) ?? x.person_id));
        const v = t.type_data[key];
        if (typeof v === 'string') ids.add(this.resolvePersonId(v) ?? v);
        for (const id of ids) {
          last.set(id, Math.max(last.get(id) ?? 0, ms(t.created_at)));
          uses.set(id, (uses.get(id) ?? 0) + 1);
        }
      }
      return this.list('person').map((p) => entryOfPerson(typeId, p, last.get(p.id) ?? 0, uses.get(p.id) ?? 0));
    }
    const last = new Map<string, number>();
    const uses = new Map<string, number>();
    for (const t of this.list('task')) {
      // 一件任务能挂几条资料（Rei 2026-10-28）：每条都算用到
      const iids = new Set(this.itemIdsOfTask(t));
      for (const iid of iids) {
        last.set(iid, Math.max(last.get(iid) ?? 0, ms(t.created_at)));
        uses.set(iid, (uses.get(iid) ?? 0) + 1);
      }
    }
    return this.libraryItems(typeId).map((i) => entryOfItem(type, i, Math.max(last.get(i.id) ?? 0, ms(i.created_at)), uses.get(i.id) ?? 0));
  }

  createLibraryItem(typeId: string, data: { name: string; image?: string | null; fields?: Record<string, FieldValue>; note_md?: string }): LibraryItem {
    return this.insert('library_item', {
      type_id: typeId,
      name: data.name.trim(),
      image: data.image ?? null,
      fields: data.fields ?? {},
      note_md: data.note_md ?? '',
      created_at: this.now().toISOString(),
      merged_into: null,
    });
  }

  /** 找同名资料（规范化后），没有就新建。 */
  findOrCreateLibraryItem(typeId: string, data: { name: string; image?: string | null; fields?: Record<string, FieldValue>; note_md?: string }): LibraryItem {
    const hit = findSameName(this.libraryEntries(typeId), data.name);
    return (hit && this.get('library_item', hit.id)) || this.createLibraryItem(typeId, data);
  }

  /** 改资料：所有用到它的任务一起变。 */
  updateLibraryItem(id: string, patch: Partial<Pick<LibraryItem, 'name' | 'image' | 'fields' | 'note_md'>>): LibraryItem {
    return this.update('library_item', id, patch);
  }

  /**
   * 删一条资料：用到它的任务不跟着删，把资料抄回各自的 type_data 再解开引用，卡片照样显示。
   */
  deleteLibraryItem(id: string): void {
    const item = this.tables.library_item.get(id);
    if (!item || item.deleted) return;
    const type = this.get('task_type', item.type_id);
    const rows: Array<{ table: TableName; row: BaseRow }> = [{ table: 'library_item', row: { ...item, deleted: true } }];
    const linked = new Set<string>();
    for (const l of this.list('task_item'))
      if ((this.resolveItemId(l.item_id) ?? l.item_id) === id) {
        linked.add(l.task_id);
        rows.push({ table: 'task_item', row: { ...l, deleted: true } });
      }
    // 影人 ↔ 影片的关联（Rei 2026-11-14）：一端删了，这条关联也断开
    for (const r of this.libraryLinks()) if (r.from === id || r.to === id) rows.push({ table: 'library_link', row: { ...r.link, deleted: true } });
    for (const t of this.list('task')) {
      if (!(t.library_item_id && this.resolveItemId(t.library_item_id) === id) && !linked.has(t.id)) continue;
      // 只剩这一条资料时把资料抄回任务，卡片照样显示；还有别的资料就只解开这条
      const others = this.itemIdsOfTask(t).filter((x) => x !== id);
      rows.push({ table: 'task', row: (others.length ? { ...t, library_item_id: null } : { ...t, library_item_id: null, type_data: { ...itemData(type, item), ...t.type_data } }) as BaseRow });
    }
    this.write(rows);
  }

  /** 任务的 type_data 里写着资料（有主字段名字）却没挂资料：找同名或新建一条挂上，type_data 只留任务字段。 */
  private attachLibrary(t: Task): Task {
    const type = this.get('task_type', t.type_id);
    if (t.library_item_id || !hasLibrary(type) || isPersonLibrary(type)) return t;
    const split = splitTypeData(type, t.type_data);
    if (!split.name) return t;
    const item = this.findOrCreateLibraryItem(type.id, { name: split.name, image: split.image, fields: split.fields });
    return this.updateTask(t.id, { library_item_id: item.id, type_data: split.task });
  }

  // ───────────── 多类型与多资料（Rei 2026-10-28，task-refs.ts / docs/MULTI-TYPE.md） ─────────────

  private refIndexCache: { version: number; cats: Map<string, TaskCategory[]>; items: Map<string, TaskItem[]> } | null = null;

  /** 每件任务生效的关联行（按 sort），按版本缓存。 */
  private refIndex() {
    if (this.refIndexCache?.version === this._version) return this.refIndexCache;
    const cats = new Map<string, TaskCategory[]>();
    const items = new Map<string, TaskItem[]>();
    for (const r of this.tables.task_category.values()) if (!r.deleted) (cats.get(r.task_id) ?? cats.set(r.task_id, []).get(r.task_id)!).push(r);
    for (const r of this.tables.task_item.values()) if (!r.deleted) (items.get(r.task_id) ?? items.set(r.task_id, []).get(r.task_id)!).push(r);
    for (const [k, v] of cats) cats.set(k, sortLinks(v));
    for (const [k, v] of items) items.set(k, sortLinks(v));
    this.refIndexCache = { version: this._version, cats, items };
    return this.refIndexCache;
  }

  private resolveCat = (id: string | null | undefined): string | null => resolveCategoryId((x) => this.tables.category.get(x), id ?? null);

  /** 任务挂的类型 id（顺着合并找到留下的、去重，按顺序）。没有关联行时退回单值（还没补过的旧数据）。 */
  categoryIdsOfTask(task: Pick<Task, 'id' | 'category_id'> | string): string[] {
    const t = typeof task === 'string' ? this.get('task', task) : task;
    if (!t) return [];
    const links = this.refIndex().cats.get(t.id);
    const raw = links?.length ? links.map((l) => l.category_id) : t.category_id ? [t.category_id] : [];
    const out: string[] = [];
    for (const id of raw) {
      const r = this.resolveCat(id);
      if (r && !out.includes(r) && this.get('category', r)) out.push(r);
    }
    return out;
  }

  /** 任务挂的类型（按顺序）。 */
  categoriesOfTask(task: Pick<Task, 'id' | 'category_id'> | string): Category[] {
    return this.categoryIdsOfTask(task).map((id) => this.get('category', id)!);
  }

  /** 任务挂的资料 id（顺着合并找到留下的、去重、只要还在的，按顺序）。没有关联行时退回单值。不含人物。 */
  itemIdsOfTask(task: Pick<Task, 'id' | 'library_item_id'> | string): string[] {
    const t = typeof task === 'string' ? this.get('task', task) : task;
    if (!t) return [];
    const links = this.refIndex().items.get(t.id);
    const raw = links?.length ? links.map((l) => l.item_id) : t.library_item_id ? [t.library_item_id] : [];
    const out: string[] = [];
    for (const id of raw) {
      const r = this.resolveItemId(id);
      if (r && !out.includes(r)) out.push(r);
    }
    return out;
  }

  /** 任务挂的资料（按顺序，不含人物）。 */
  itemsOfTask(task: Pick<Task, 'id' | 'library_item_id'> | string): LibraryItem[] {
    return this.itemIdsOfTask(task).map((id) => this.get('library_item', id)!);
  }

  /** 和这件任务有关的人（人物库的资料）：人物关联，去重、顺着合并。 */
  personIdsOfTask(taskId: string): string[] {
    return [...new Set(this.list('task_person').filter((x) => x.task_id === taskId).map((x) => this.resolvePersonId(x.person_id) ?? x.person_id))].filter((id) => !!this.get('person', id));
  }

  /**
   * 任务挂的类型，不含内置的标记类型（置顶、收藏、紧急、重要）。列表行的类型小字、打卡卡片颜色用：
   * 置顶有自己的红色图钉，收藏 / 紧急 / 重要让标题变色（Rei 2026-11-12），都不当主类型。
   */
  categoriesOfTaskNoPin(task: Pick<Task, 'id' | 'category_id'> | string): Category[] {
    return this.categoriesOfTask(task).filter((c) => !isMarkerCategory(c));
  }

  /** 标题该用哪种颜色（挂了紧急 / 重要 / 收藏，紧急 > 重要 > 收藏，Rei 2026-11-12 04:41）；都没挂返回 null。 */
  titleMark(task: Pick<Task, 'id' | 'category_id'> | string): TitleMark | null {
    return titleMarkOf(this.categoryIdsOfTask(task));
  }

  /** 挂了这个类型的任务（顺着合并算）。 */
  tasksOfCategory(categoryId: string): Task[] {
    const target = this.resolveCat(categoryId);
    return this.tasks().filter((t) => !!target && this.categoryIdsOfTask(t).includes(target));
  }

  /** 资料能从哪些库里挑（Rei 2026-10-28：资料库和类型平级，任何库都行）：没归档、有库的，含人物库，按资料库顺序。 */
  refLibraries(): TableMap['task_type'][] {
    return this.orderedTypes().filter((t) => hasLibrary(t));
  }

  /**
   * 任务挂的资料，按库分组（详情「资料」、新建面板用）：库按第一条资料出现的先后，人物库放最后。
   * 归档的库里的资料照常列出。
   */
  taskRefs(taskId: string): Array<{ type: TableMap['task_type']; entries: LibraryEntry[] }> {
    const t = this.get('task', taskId);
    if (!t) return [];
    const groups = new Map<string, string[]>();
    for (const it of this.itemsOfTask(t)) groups.set(it.type_id, [...(groups.get(it.type_id) ?? []), it.id]);
    const people = this.personIdsOfTask(taskId);
    const personLib = this.list('task_type').find((x) => isPersonLibrary(x));
    if (people.length && personLib) groups.set(personLib.id, people);
    const out: Array<{ type: TableMap['task_type']; entries: LibraryEntry[] }> = [];
    for (const [typeId, ids] of groups) {
      const type = this.get('task_type', typeId);
      if (!type || !hasLibrary(type)) continue;
      const byId = new Map(this.libraryEntries(typeId).map((e) => [e.id, e]));
      const entries = ids.map((id) => byId.get(id)).filter((e): e is LibraryEntry => !!e);
      if (entries.length) out.push({ type, entries });
    }
    return out;
  }

  /** 挂上 / 去掉一条资料（人物走人物关联，其余走 task_item）。 */
  toggleTaskRef(taskId: string, entry: Pick<LibraryEntry, 'kind' | 'id'>, on: boolean): void {
    if (entry.kind === 'person') {
      if (on) this.linkPerson(taskId, entry.id);
      else this.unlinkPerson(taskId, entry.id);
    } else if (on) this.addTaskItem(taskId, entry.id);
    else this.removeTaskItem(taskId, entry.id);
  }

  /** 改任务的类型（整组，按给的顺序；第一个写进单值）。收藏 / 紧急 / 重要三选一，留最后一个（exclusiveMarks）。 */
  setTaskCategories(taskId: string, ids: readonly string[]): void {
    const want = exclusiveMarks([...new Set(ids.map((id) => this.resolveCat(id)).filter((x): x is string => !!x))]);
    const now = this.now().toISOString();
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const l of this.list('task_category')) {
      if (l.task_id !== taskId) continue;
      const r = this.resolveCat(l.category_id);
      const k = r ? want.indexOf(r) : -1;
      // 合并掉的那个还挂着、留下的也在列表里：去掉旧行，下面按留下的 id 建
      if (k < 0 || l.category_id !== r) rows.push({ table: 'task_category', row: { ...l, deleted: true } });
    }
    want.forEach((cid, k) => {
      const id = taskCategoryId(taskId, cid);
      const cur = this.tables.task_category.get(id);
      if (cur && !cur.deleted && cur.sort === k) return;
      rows.push({ table: 'task_category', row: { ...(cur ?? { created_at: now }), id, task_id: taskId, category_id: cid, sort: k, deleted: false, updated_at: '' } as unknown as BaseRow });
    });
    this.write(dedupeRows(rows));
  }

  addTaskCategory(taskId: string, categoryId: string): void {
    const cur = this.categoryIdsOfTask(taskId);
    const r = this.resolveCat(categoryId);
    if (r && !cur.includes(r)) this.setTaskCategories(taskId, [...cur, r]);
  }

  removeTaskCategory(taskId: string, categoryId: string): void {
    const r = this.resolveCat(categoryId);
    this.setTaskCategories(taskId, this.categoryIdsOfTask(taskId).filter((x) => x !== r));
  }

  /** 改任务的资料（整组，按给的顺序；第一条写进单值，它的库写进 type_id）。去掉的只解开关联，资料留在库里。 */
  setTaskItems(taskId: string, ids: readonly string[]): void {
    const want = [...new Set(ids.map((id) => this.resolveItemId(id)).filter((x): x is string => !!x))];
    const now = this.now().toISOString();
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const l of this.list('task_item')) {
      if (l.task_id !== taskId) continue;
      const r = this.resolveItemId(l.item_id);
      const k = r ? want.indexOf(r) : -1;
      if (k < 0 || l.item_id !== r) rows.push({ table: 'task_item', row: { ...l, deleted: true } });
    }
    want.forEach((iid, k) => {
      const id = taskItemId(taskId, iid);
      const cur = this.tables.task_item.get(id);
      if (cur && !cur.deleted && cur.sort === k) return;
      rows.push({ table: 'task_item', row: { ...(cur ?? { created_at: now }), id, task_id: taskId, item_id: iid, sort: k, deleted: false, updated_at: '' } as unknown as BaseRow });
    });
    const t = this.get('task', taskId);
    // 单值里的那条也要去掉（它可能还没补进多值）：不然下面对齐时又会被补回来
    if (t && t.library_item_id && !want.includes(this.resolveItemId(t.library_item_id) ?? t.library_item_id)) rows.push({ table: 'task', row: { ...t, library_item_id: null } as BaseRow });
    this.write(dedupeRows(rows));
    // 挂上了资料、正文还没写标题：资料名当第一行
    if (want.length) this.migrateTitleLines([taskId]);
  }

  addTaskItem(taskId: string, itemId: string): void {
    const cur = this.itemIdsOfTask(taskId);
    const r = this.resolveItemId(itemId);
    if (r && !cur.includes(r)) this.setTaskItems(taskId, [...cur, r]);
  }

  removeTaskItem(taskId: string, itemId: string): void {
    const r = this.resolveItemId(itemId) ?? itemId;
    this.setTaskItems(taskId, this.itemIdsOfTask(taskId).filter((x) => x !== r));
  }

  /**
   * write() 里调用：这批写入之后，把单值和多值对齐。
   * - 这批里写了任务行、单值不在多值里（导入、旧代码路径直接写了 category_id / library_item_id）：补一行关联，排第一。
   * - 多值的第一个和单值不一样：把第一个抄回单值（library_item_id 的库也写进 type_id）。
   * 返回要再写的行（调用方打时间戳）。
   */
  private syncRefs(stamped: readonly Change[], prevPin: ReadonlyMap<string, string | null> = new Map()): Array<{ table: TableName; row: BaseRow }> {
    const touched = new Set<string>();
    const wroteTask = new Set<string>();
    for (const c of stamped) {
      if (c.table === 'task') {
        touched.add(c.row.id);
        wroteTask.add(c.row.id);
      } else if (c.table === 'task_category' || c.table === 'task_item') touched.add((c.row as TaskCategory).task_id);
    }
    if (!touched.size) return [];
    const out: Array<{ table: TableName; row: BaseRow }> = [];
    const now = this.now().toISOString();
    for (const id of touched) {
      const t = this.tables.task.get(id);
      if (!t || t.deleted) continue;
      const idx = this.refIndexFresh(id);
      let cats = idx.cats;
      let items = idx.items;
      if (wroteTask.has(id)) {
        const rc = this.resolveCat(t.category_id);
        if (rc && !cats.some((l) => this.resolveCat(l.category_id) === rc)) {
          const lid = taskCategoryId(id, rc);
          const row = { ...(this.tables.task_category.get(lid) ?? { created_at: now }), id: lid, task_id: id, category_id: rc, sort: (cats[0]?.sort ?? 1) - 1, deleted: false, updated_at: '' } as TaskCategory;
          out.push({ table: 'task_category', row });
          cats = [row, ...cats];
        }
        const ri = this.resolveItemId(t.library_item_id);
        if (ri && !items.some((l) => this.resolveItemId(l.item_id) === ri)) {
          const lid = taskItemId(id, ri);
          const row = { ...(this.tables.task_item.get(lid) ?? { created_at: now }), id: lid, task_id: id, item_id: ri, sort: (items[0]?.sort ?? 1) - 1, deleted: false, updated_at: '' } as TaskItem;
          out.push({ table: 'task_item', row });
          items = [row, ...items];
        }
      }
      // 置顶 = 挂了「置顶」类型（Rei 2026-11-12）。这批直接改了 pinned_at 的（导入、老代码路径）按 pinned_at 挂 / 摘；
      // 其余按类型把 pinned_at 写回去（置顶时间是排序键，老客户端也靠它显示置顶）
      const pinLinkId = taskCategoryId(id, PIN_CATEGORY_ID);
      const hasPin = cats.some((l) => this.resolveCat(l.category_id) === PIN_CATEGORY_ID);
      let pinnedAt = t.pinned_at ?? null;
      if (wroteTask.has(id) && prevPin.has(id) && !!prevPin.get(id) !== !!pinnedAt && hasPin !== !!pinnedAt) {
        const cur = this.tables.task_category.get(pinLinkId);
        if (pinnedAt) {
          const row = { ...(cur ?? { created_at: now }), id: pinLinkId, task_id: id, category_id: PIN_CATEGORY_ID, sort: cats.reduce((m, l) => Math.max(m, l.sort), -1) + 1, deleted: false, updated_at: '' } as TaskCategory;
          out.push({ table: 'task_category', row });
          cats = [...cats, row];
        } else {
          for (const l of cats) if (this.resolveCat(l.category_id) === PIN_CATEGORY_ID) out.push({ table: 'task_category', row: { ...l, deleted: true } as BaseRow });
          cats = cats.filter((l) => this.resolveCat(l.category_id) !== PIN_CATEGORY_ID);
        }
      } else if (hasPin && !pinnedAt) pinnedAt = now;
      else if (!hasPin && pinnedAt) pinnedAt = null;
      // 单值不放「置顶」：它不当任务的主类型（按类型分区、老客户端显示的类型都看单值）
      const firstCat = cats.map((l) => this.resolveCat(l.category_id)).find((x): x is string => !!x && !isMarkerCategory(x) && !!this.get('category', x)) ?? null;
      const firstItemId = items.map((l) => this.resolveItemId(l.item_id)).find((x): x is string => !!x) ?? null;
      const firstItem = this.get('library_item', firstItemId);
      const next: Task = { ...t, category_id: firstCat, library_item_id: firstItemId, pinned_at: pinnedAt };
      // 资料所在的库 = 任务的「主库」（版式、任务字段、旧客户端的显示）；一条资料都没有时 type_id 不动（老任务只选了库没选资料）
      if (firstItem) next.type_id = firstItem.type_id;
      if (next.category_id !== t.category_id || next.library_item_id !== t.library_item_id || next.type_id !== t.type_id || (next.pinned_at ?? null) !== (t.pinned_at ?? null) || t.refs_mirror !== refsMirrorOf(next)) out.push({ table: 'task', row: next as BaseRow });
    }
    return out;
  }

  /** 一件任务现在生效的关联（不走版本缓存：write 里表刚改过）。 */
  private refIndexFresh(taskId: string): { cats: TaskCategory[]; items: TaskItem[] } {
    const cats: TaskCategory[] = [];
    const items: TaskItem[] = [];
    for (const r of this.tables.task_category.values()) if (!r.deleted && r.task_id === taskId) cats.push(r);
    for (const r of this.tables.task_item.values()) if (!r.deleted && r.task_id === taskId) items.push(r);
    return { cats: sortLinks(cats), items: sortLinks(items) };
  }

  /**
   * 旧客户端写的任务（没有签名或对不上）：单值不在多值里就补一行关联（task-refs.ts legacyRefPlan，只加不删）。
   * 改的是内存，返回要落盘的行（不进 outbox；updated_at 用任务行的，各设备各补一遍结果一样）。
   */
  private legacyLinks(t: Task): Change[] {
    if (t.deleted || isMirrored(t)) return [];
    const out: Change[] = [];
    const allCats = [...this.tables.task_category.values()].filter((l) => l.task_id === t.id).map((l) => ({ ...l, ref: l.category_id }));
    const allItems = [...this.tables.task_item.values()].filter((l) => l.task_id === t.id).map((l) => ({ ...l, ref: l.item_id }));
    const rc = this.resolveCat(t.category_id);
    if (rc) {
      const lid = taskCategoryId(t.id, rc);
      const plan = legacyRefPlan(t, rc, (x) => this.resolveCat(x) ?? x, allCats, allCats.find((l) => l.id === lid));
      if (plan) {
        const row: TaskCategory = { id: lid, updated_at: t.updated_at, deleted: false, task_id: t.id, category_id: rc, sort: plan.sort, created_at: t.created_at };
        this.tables.task_category.set(lid, row);
        out.push({ table: 'task_category', row });
      }
    }
    out.push(...this.legacyPinLink(t, allCats));
    const ri = t.library_item_id ? (this.resolveItemId(t.library_item_id) ?? t.library_item_id) : null;
    if (ri) {
      const lid = taskItemId(t.id, ri);
      const plan = legacyRefPlan(t, ri, (x) => this.resolveItemId(x) ?? x, allItems, allItems.find((l) => l.id === lid));
      if (plan) {
        const row: TaskItem = { id: lid, updated_at: t.updated_at, deleted: false, task_id: t.id, item_id: ri, sort: plan.sort, created_at: t.created_at };
        this.tables.task_item.set(lid, row);
        out.push({ table: 'task_item', row });
      }
    }
    return out;
  }

  /**
   * 只认 pinned_at 的客户端（2026-11-12 之前的）写的置顶 → 「置顶」类型（Rei 2026-11-12「有置顶类型就置顶」）：
   * - pinned_at 有值、没挂「置顶」：挂上，排在最后（老数据迁移也走这里，打开时 backfillRefs 跑一遍）。
   * - pinned_at 空、签名里记着上次是置顶的（旧客户端取消了置顶）、还挂着：摘掉。
   * - 这一对的关联行比任务行新（新客户端后来改过）就不动。
   * 行 id 由任务 + 类型算出、updated_at 用任务行的，几台设备各补一遍得到同一行（同 legacyRefPlan）。改内存，返回要落盘的行。
   */
  private legacyPinLink(t: Task, allCats: ReadonlyArray<TaskCategory>): Change[] {
    const lid = taskCategoryId(t.id, PIN_CATEGORY_ID);
    const live = allCats.filter((l) => !l.deleted && this.resolveCat(l.category_id) === PIN_CATEGORY_ID);
    const existing = this.tables.task_category.get(lid);
    if (existing && existing.updated_at >= t.updated_at) return [];
    if (t.pinned_at && !live.length) {
      const sort = allCats.filter((l) => !l.deleted).reduce((m, l) => Math.max(m, l.sort), -1) + 1;
      const row: TaskCategory = { id: lid, updated_at: t.updated_at, deleted: false, task_id: t.id, category_id: PIN_CATEGORY_ID, sort, created_at: t.created_at };
      this.tables.task_category.set(lid, row);
      return [{ table: 'task_category', row }];
    }
    if (!t.pinned_at && mirrorSaysPinned(t) && live.length) {
      const out: Change[] = [];
      for (const l of live) {
        if (l.updated_at >= t.updated_at) continue;
        const row: TaskCategory = { ...l, deleted: true, updated_at: t.updated_at };
        this.tables.task_category.set(l.id, row);
        out.push({ table: 'task_category', row });
      }
      return out;
    }
    return [];
  }

  /** 打开时：老数据（v12 之前、旧客户端写的）的单值搬进多值表。不进 outbox。 */
  private backfillRefs() {
    const rows: Change[] = [];
    for (const t of this.tables.task.values()) rows.push(...this.legacyLinks(t));
    if (!rows.length) return;
    this._version++;
    this.pending = this.pending.then(() => this.adapter.applyRemoteChanges(rows));
  }

  // ───────────── 合并 ─────────────

  /**
   * 把几条资料并进一条（Rei M4：「两条其实是同一部片」）。同类型才能合并。
   * 默认目标的非空值优先、空的用来源补；choices 选冲突字段用谁的值；备注拼接（不重复）；
   * 用到来源的任务全部改指目标；来源打墓碑并记 merged_into = 目标。一次写入，返回撤销记录。
   */
  mergeLibraryItems(targetId: string, sourceIds: readonly string[], choices: MergeChoices = {}): MergeResult {
    const target = this.get('library_item', targetId);
    if (!target) throw new MergeError(tr('要留下的那条资料不在了'));
    const ids = [...new Set(sourceIds)].filter((id) => id !== targetId);
    if (!ids.length) throw new MergeError(tr('至少选两条才能合并'));
    const sources = ids.map((id) => {
      const s = this.get('library_item', id);
      if (!s) throw new MergeError(tr('有一条资料已经不在了'));
      if (s.type_id !== target.type_id) throw new MergeError(tr('只有同一类的资料才能合并'));
      return s;
    });
    const plan = planItemMerge(this.get('task_type', target.type_id), target, sources, choices);
    const merging = new Set(ids);
    const rows: Array<{ table: TableName; row: BaseRow }> = [
      { table: 'library_item', row: { ...target, name: plan.name, image: plan.image, fields: plan.fields, note_md: plan.note_md, deleted: false, merged_into: null } as BaseRow },
    ];
    for (const s of sources) rows.push({ table: 'library_item', row: { ...s, deleted: true, merged_into: targetId } as BaseRow });
    const moved: Array<{ id: string; library_item_id: string | null }> = [];
    for (const t of this.list('task')) {
      const r = t.library_item_id ? this.resolveItemId(t.library_item_id) : undefined;
      if (!r || !merging.has(r)) continue;
      moved.push({ id: t.id, library_item_id: t.library_item_id });
      rows.push({ table: 'task', row: { ...t, library_item_id: targetId } as BaseRow });
    }
    this.write(rows);
    return { targetId, merged: sources.length, movedTasks: moved.length, undo: { kind: 'item', target: { ...target }, sources: sources.map((s) => ({ ...s })), tasks: moved } };
  }

  /**
   * 人物合并：同上，人物关联（task_person）改指留下的人；同一件任务已经关联了留下的人，就去掉重复的那条；
   * 任务字段里写着来源的人（旧的人物类型）也改过来。
   */
  mergePeople(targetId: string, sourceIds: readonly string[], choices: MergeChoices = {}): MergeResult {
    const target = this.get('person', targetId);
    if (!target) throw new MergeError(tr('要留下的那个人不在了'));
    const ids = [...new Set(sourceIds)].filter((id) => id !== targetId);
    if (!ids.length) throw new MergeError(tr('至少选两条才能合并'));
    const sources = ids.map((id) => {
      const s = this.get('person', id);
      if (!s) throw new MergeError(tr('有一个人已经不在了'));
      return s;
    });
    const plan = planPersonMerge(target, sources, choices);
    const merging = new Set(ids);
    const rows: Array<{ table: TableName; row: BaseRow }> = [{ table: 'person', row: { ...target, ...plan.patch, deleted: false, merged_into: null } as BaseRow }];
    for (const s of sources) rows.push({ table: 'person', row: { ...s, deleted: true, merged_into: targetId } as BaseRow });
    const { links, tasks, rows: more, movedTasks } = this.repointPeople(merging, targetId);
    rows.push(...more);
    this.write(rows);
    return { targetId, merged: sources.length, movedTasks, undo: { kind: 'person', target: { ...target }, sources: sources.map((s) => ({ ...s })), links, tasks } };
  }

  /** 把指着 from 里那些人的人物关联 / 任务字段改到 to（去重）；返回要写的行和改之前的样子。 */
  private repointPeople(from: ReadonlySet<string>, to: string) {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    const links: TaskPerson[] = [];
    const tasks: Array<{ id: string; type_data: Record<string, FieldValue> }> = [];
    const touched = new Set<string>();
    const resolved = (pid: string) => this.resolvePersonId(pid) ?? pid;
    const live = this.list('task_person');
    const hasTarget = new Set(live.filter((x) => x.person_id === to).map((x) => x.task_id));
    for (const x of live) {
      if (x.person_id === to || !(from.has(x.person_id) || from.has(resolved(x.person_id)))) continue;
      links.push({ ...x });
      touched.add(x.task_id);
      if (hasTarget.has(x.task_id)) rows.push({ table: 'task_person', row: { ...x, deleted: true } });
      else {
        hasTarget.add(x.task_id);
        rows.push({ table: 'task_person', row: { ...x, person_id: to } as BaseRow });
      }
    }
    for (const t of this.list('task')) {
      const type = this.get('task_type', t.type_id);
      let td: Record<string, FieldValue> | null = null;
      for (const f of type?.fields ?? []) {
        const v = t.type_data[f.key];
        if (f.kind !== 'person' || typeof v !== 'string' || v === to || !(from.has(v) || from.has(resolved(v)))) continue;
        td ??= { ...t.type_data };
        td[f.key] = to;
      }
      if (td) {
        tasks.push({ id: t.id, type_data: t.type_data });
        touched.add(t.id);
        rows.push({ table: 'task', row: { ...t, type_data: td } as BaseRow });
      }
    }
    return { rows, links, tasks, movedTasks: touched.size };
  }

  /** 撤销一次合并：目标回到合并前，来源翻回来（不再指向目标），改指过、现在还指着目标的任务改回去。 */
  undoMerge(undo: MergeUndo): void {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    if (undo.kind === 'item') {
      const cur = this.tables.library_item.get(undo.target.id);
      if (cur) rows.push({ table: 'library_item', row: { ...cur, name: undo.target.name, image: undo.target.image, fields: undo.target.fields, note_md: undo.target.note_md } as BaseRow });
      for (const s of undo.sources) {
        const c = this.tables.library_item.get(s.id);
        if (c) rows.push({ table: 'library_item', row: { ...c, name: s.name, image: s.image, fields: s.fields, note_md: s.note_md, deleted: false, merged_into: null } as BaseRow });
      }
      for (const m of undo.tasks) {
        const t = this.get('task', m.id);
        if (t && t.library_item_id === undo.target.id) rows.push({ table: 'task', row: { ...t, library_item_id: m.library_item_id } as BaseRow });
      }
    } else {
      const cur = this.tables.person.get(undo.target.id);
      const { id: _i, updated_at: _u, deleted: _d, merged_into: _m, ...prev } = undo.target;
      if (cur) rows.push({ table: 'person', row: { ...cur, ...prev } as BaseRow });
      for (const s of undo.sources) {
        const c = this.tables.person.get(s.id);
        if (c) rows.push({ table: 'person', row: { ...c, name: s.name, avatar_asset_id: s.avatar_asset_id, relation: s.relation, birthday: s.birthday, note_md: s.note_md, deleted: false, merged_into: null } as BaseRow });
      }
      for (const l of undo.links) {
        const c = this.tables.task_person.get(l.id);
        if (c) rows.push({ table: 'task_person', row: { ...c, person_id: l.person_id, deleted: l.deleted } as BaseRow });
      }
      for (const m of undo.tasks) {
        const t = this.get('task', m.id);
        if (t) rows.push({ table: 'task', row: { ...t, type_data: m.type_data } as BaseRow });
      }
    }
    this.write(rows);
  }

  /**
   * 合并之后的收尾（打开时、拉下来新行后各跑一次，没事可做就不写）：
   * 1. 两台设备同时把 A 并进 B、B 并进 A：成环的墓碑留 id 最小的那条翻回来（各端一样）；
   * 2. 任务 / 人物关联还指着已经并掉的旧 id（别的设备离线时新建的）：改写到留下的那条。
   */
  settleMerges(): void {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const table of ['library_item', 'person'] as const) {
      const map = this.tables[table] as Map<string, LibraryItem | Person>;
      for (const id of mergeCycleSurvivors(map.values(), (x) => map.get(x))) {
        const r = map.get(id)!;
        const row = { ...r, deleted: false, merged_into: null } as unknown as BaseRow;
        map.set(id, row as LibraryItem & Person);
        rows.push({ table, row });
      }
    }
    for (const t of this.tables.task.values()) {
      if (t.deleted || !t.library_item_id) continue;
      const raw = this.tables.library_item.get(t.library_item_id);
      if (!raw?.deleted || !raw.merged_into) continue;
      const to = this.resolveItemId(t.library_item_id);
      if (to && to !== t.library_item_id) rows.push({ table: 'task', row: { ...t, library_item_id: to } as BaseRow });
    }
    // 先写这一批（人物那边可能也要改同一件任务，得在新行上改）
    this.write(dedupeRows(rows));
    rows.length = 0;
    const merged = new Map<string, string>();
    for (const p of this.tables.person.values()) {
      if (!p.deleted || !p.merged_into) continue;
      const to = this.resolvePersonId(p.id);
      if (to) merged.set(p.id, to);
    }
    const byTarget = new Map<string, Set<string>>();
    for (const [, to] of merged) if (!byTarget.has(to)) byTarget.set(to, new Set());
    for (const [from, to] of merged) byTarget.get(to)!.add(from);
    for (const [to, from] of byTarget) this.write(this.repointPeople(from, to).rows);
  }

  /** 资料库里可能重复的几组（同名 / 同一个站点编号），不含点过「不是同一个」的；人物库按名字。 */
  duplicateGroups(typeId: string): DuplicateGroup[] {
    const type = this.get('task_type', typeId);
    if (!hasLibrary(type)) return [];
    const dismissed = new Set(Array.isArray(this.pref(NOT_DUPLICATES_PREF)) ? (this.pref(NOT_DUPLICATES_PREF) as string[]) : []);
    const uses = new Map(this.libraryEntries(typeId).map((e) => [e.id, e.uses]));
    if (isPersonLibrary(type)) return duplicateGroups(null, this.list('person').map((p) => ({ id: p.id, name: p.name })), { uses, dismissed });
    const items = this.libraryItems(typeId);
    // 豆瓣单季 ↔ 整部剧（Rei 2026-11-21）：名字不一样（「星期三 第二季」/「星期三」），单独配
    const pairs: Array<[string, string, string]> = [];
    const first = new Set<string>();
    for (const it of items) {
      const h = seasonHostOfItem(items, type, it);
      if (!h) continue;
      pairs.push([h.id, it.id, tr('豆瓣单季')]);
      first.add(h.id);
    }
    return duplicateGroups(type, items, { uses, dismissed, pairs, first });
  }

  /**
   * 选了 TMDB 剧集后（Rei 2026-11-21）：库里属于这部剧的豆瓣单季条目并进来——走资料合并（任务改指剧集、单季打墓碑、
   * 豆瓣编号记到对应季上），返回合并结果（可撤销）；没有要并的返回 null。
   */
  absorbDoubanSeasons(hostId: string): MergeResult | null {
    const host = this.get('library_item', hostId);
    if (!host || host.deleted) return null;
    const type = this.get('task_type', host.type_id);
    const found = seasonItemsOf(this.libraryItems(host.type_id), type, hostId);
    if (!found.length) return null;
    return this.mergeLibraryItems(hostId, found.map((f) => f.id));
  }

  /** 「不是同一个」：这一组以后不再提示（跟着账户同步）。 */
  dismissDuplicateGroup(key: string): void {
    const cur = this.pref(NOT_DUPLICATES_PREF);
    const list = Array.isArray(cur) ? (cur as string[]) : [];
    if (!list.includes(key)) this.setPref(NOT_DUPLICATES_PREF, [...list, key]);
  }

  // ───────────── 任务 ─────────────

  /**
   * 新建任务。日期是今天（或日期段含今天）的会自动放进今天的我的一天（Rei 2026-11-08，见 joinMyDayOnToday）；
   * opts.joinMyDay = false 不放（演示数据自己排我的一天）。
   */
  createTask(input: NewTaskInput = {}, opts: { joinMyDay?: boolean } = {}): Task {
    const now = this.now();
    // 倒数日只认目标日：只给了日期（scheduled_date）就挪成目标日（Rei 2026-11-12 07:57，countdown-repeat.ts fillCountdownTarget）
    if (input.completion_mode === 'countdown') input = { ...input, ...fillCountdownTarget(null, input) };
    // 重复的倒数日（Rei 2026-11-12）：规则落到目标日上，目标日是过去的就换成规则的下一次（countdown-repeat.ts）
    if (input.completion_mode === 'countdown' && input.recurrence && input.target_date) {
      const today = taskToday({ time_zone: input.time_zone ?? null }, now, this.today(now));
      input = { ...input, ...normalizeCountdownRepeat({ completion_mode: 'countdown', recurrence: input.recurrence, target_date: null }, { target_date: input.target_date }, today) };
    }
    const type = this.get('task_type', input.type_id ?? null);
    const group = this.get('group', input.group_id ?? null);
    // 组的默认类型归档了：不生效，退回普通
    const typeId = input.type_id !== undefined ? input.type_id : this.effectiveDefaultTypeId(group);
    const resolvedType = type ?? this.get('task_type', typeId);
    const maxSort = this.list('task').reduce((m, t) => Math.max(m, t.sort), 0);
    const created = this.insert('task', {
      body_md: input.body_md ?? dataLabel(resolvedType?.body_template ?? ''),
      status: input.status ?? '待办',
      group_id: input.group_id ?? null,
      ...normalizeRangeFields(input.scheduled_date ?? null, input.end_date ?? null),
      type_id: typeId === PLAIN_TYPE_ID ? null : typeId,
      type_data: input.type_data ?? {},
      completion_mode: input.completion_mode ?? resolvedType?.default_completion_mode ?? 'once',
      target_value: input.target_value ?? null,
      unit: input.unit ?? null,
      count_config: input.count_config ?? {},
      target_date: input.target_date ?? null,
      recurrence: input.recurrence ?? null,
      category_id: input.category_id ?? input.checkin_category_id ?? null,
      checkin_category_id: input.category_id ?? input.checkin_category_id ?? null,
      library_item_id: input.library_item_id ?? null,
      remind_time: input.remind_time ?? null,
      time_zone: input.time_zone ?? null,
      refs_mirror: null,
      done_at: input.done_at ?? null,
      archived_at: input.archived_at ?? null,
      card_color: input.card_color ?? null,
      pinned_at: input.pinned_at ?? null,
      mood: input.mood ?? null,
      checkin_note: input.checkin_note ?? null,
      milestone_id: input.milestone_id ?? null,
      money_cents: normalizeMoneyCents(input.money_cents),
      sort: input.sort ?? maxSort + 1,
      created_at: input.created_at ?? now.toISOString(),
      ...(input.id ? { id: input.id } : {}),
    });
    // type_data 里直接写了资料（片名…）：挂到资料库（同名复用）
    const attached = this.attachLibrary(created);
    // 挂了资料、正文没写标题（空着或只有正文模板）：资料名当第一行（Rei 2026-11-03）
    this.migrateTitleLines([attached.id]);
    const task = this.tables.task.get(attached.id)!;
    if (opts.joinMyDay !== false) this.joinMyDayOnToday(task, null);
    return task;
  }

  updateTask(id: string, patch: Partial<Omit<Task, 'id' | 'updated_at'>>): Task {
    // 倒数日只认目标日：有日期的任务改成倒数日（或倒数日只有日期、没有目标日），日期挪成目标日（Rei 2026-11-12 07:57）
    {
      const cur = this.tables.task.get(id);
      if (cur) patch = { ...patch, ...fillCountdownTarget(cur, patch) };
    }
    // 改了开始或结束：结束日只能晚于开始日，否则回到单日（date-range.ts normalizeRange）
    if ('scheduled_date' in patch || 'end_date' in patch) {
      const cur = this.tables.task.get(id);
      const start = 'scheduled_date' in patch ? (patch.scheduled_date ?? null) : (cur?.scheduled_date ?? null);
      const end = 'end_date' in patch ? (patch.end_date ?? null) : (cur?.end_date ?? null);
      patch = { ...patch, ...normalizeRangeFields(start, end) };
    }
    // 重复的倒数日（Rei 2026-11-12）：改了目标日，规则跟着落到那天；改了规则或选了过去的日子，目标日换成规则的下一次
    if ('target_date' in patch || 'recurrence' in patch || 'completion_mode' in patch) {
      const cur = this.tables.task.get(id);
      if (cur) patch = { ...patch, ...normalizeCountdownRepeat(cur, patch, taskToday(cur, this.now(), this.today())) };
    }
    // 用户把日期改成不是今天：从今天的我的一天移出（Rei 2026-11-08）。墓碑让自动加当天不再加回来。
    // 只在这里（本机写入）判断；同步拉下来的走 applyRemote，不经过这里，别的设备不会再移一次。
    const before = this.tables.task.get(id);
    const was = before ? `${before.scheduled_date ?? ''}|${before.end_date ?? ''}` : null;
    const task = this.update('task', id, patch);
    const dateChanged = was !== null && 'scheduled_date' in patch && was !== `${task.scheduled_date ?? ''}|${task.end_date ?? ''}`;
    if (dateChanged && task.scheduled_date) {
      const deviceToday = this.today();
      if (this.isInMyDay(id, deviceToday) && !keepsMyDayAfterDate(task.scheduled_date, task.end_date ?? null, [deviceToday, taskToday(task, this.now(), deviceToday)])) this.removeFromMyDay(id, deviceToday);
    }
    // 反过来：日期改成今天（或日期段变成含今天），放进今天的我的一天（Rei 2026-11-08「如果日期设置的今天，自动添加到我的一天」）
    if (dateChanged) this.joinMyDayOnToday(task, before ?? null);
    return task;
  }

  /**
   * 日期设成今天就放进今天的我的一天，排「未完成」最上面（addToMyDay → topSort）。
   * 2026-11-22 起行写成系统加的样子（isAutoEntry），项目关了「出现在我的一天」时不加、已加的藏起来。
   * 只在本机写入（createTask / updateTask）时调；applyRemote 不经过这里，别的设备只收到这一行。
   * - 新的日期（段）要含设备的今天或任务时区的今天；改之前已经含今天的不算（只改了结束日、换了时区），不再加。
   * - 不处理：没日期、重复（打卡）、完成 / 关闭、置顶（本来就在）、打卡归档、归档项目里的、已经在今天的。
   * - 当天手动移出过（有墓碑）的照样加回来：这次是用户自己改的日期。addToMyDay 用同一个行 id，把墓碑翻回来。
   */
  private joinMyDayOnToday(task: Task, before: Task | null): void {
    if (task.deleted || !task.scheduled_date || task.recurrence) return;
    if (isFinished(task.status) || this.pinnedAt(task) || task.archived_at || this.inArchivedGroup(task)) return;
    // 项目关了「出现在我的一天」：日期设成今天也不自己进去，到了那天在建议里（Rei 2026-11-22）
    if (this.inMutedGroup(task)) return;
    const now = this.now();
    const deviceToday = this.today(now);
    const covers = (t: Task) => !!t.scheduled_date && keepsMyDayAfterDate(t.scheduled_date, t.end_date ?? null, [deviceToday, taskToday(t, now, deviceToday)]);
    if (!covers(task) || (before && covers(before))) return;
    if (this.isInMyDay(task.id, deviceToday)) return;
    // 写成系统加的样子（added_at 那天 00:00Z，isAutoEntry）：之后项目关了开关就藏起来、再打开回来（Rei 2026-11-22）。排序照旧在最上面
    this.addToMyDay(task.id, deviceToday, { auto: true });
  }

  /**
   * 重复的倒数日过了目标日就滚到下一次（Rei 2026-11-12 03:21，countdown-repeat.ts）：
   * 每过去一次生成一条不重复的倒数日记录（确定 id，已经有这一行——包括删掉的墓碑——就不再写），连成它的前置。
   * 不滚：删了的、完成 / 关闭的、归档的、归档项目里的。严格模式开着时只滚目标日，不生成记录。
   * 客户端在打开时、换天时、数据变了（含同步拉下来）以后调；没有要滚的什么都不写。返回滚了几件。
   */
  rollRecurringCountdowns(): number {
    this.repairCountdownDates();
    const now = this.now();
    const deviceToday = this.today(now);
    const plans: Array<{ task: Task; past: DateKey[]; next: DateKey }> = [];
    for (const t of this.tables.task.values()) {
      if (t.deleted || t.completion_mode !== 'countdown' || !t.recurrence || !t.target_date) continue;
      if (isFinished(t.status) || t.archived_at || this.inArchivedGroup(t)) continue;
      const plan = planCountdownRoll(t, taskToday(t, now, deviceToday));
      if (plan) plans.push({ task: t, ...plan });
    }
    if (!plans.length) return 0;
    this.batch(() => {
      for (const { task, past, next } of plans) {
        if (!this.strictDone) for (const date of past) this.writeCountdownRecord(task, date);
        this.update('task', task.id, { target_date: next });
      }
    });
    return plans.length;
  }

  /**
   * 修旧数据（Rei 2026-11-12 07:57「我新建了一个前天的倒数日，添加了每年重复，这个倒数日不见了」）：
   * 修好以前，有日期的任务改成倒数日时日期留在 scheduled_date、target_date 空着，倒数日页、日历都不列它。
   * 只挑这种行：没删、没完成 / 关闭的倒数日，target_date 空、scheduled_date 有。走 updateTask：日期挪成目标日，
   * 重复的话规则落到这天、过去的日子换成下一次（不补记录）。别的行一律不碰。返回修了几件。
   * rollRecurringCountdowns 开头调（打开、换天、数据变了以后；同步拉下来老客户端写的这种行也会修）。
   */
  repairCountdownDates(): number {
    const ids: string[] = [];
    for (const t of this.tables.task.values()) {
      if (t.deleted || t.completion_mode !== 'countdown' || t.target_date || !t.scheduled_date || isFinished(t.status)) continue;
      if (this.drafts.has(t.id)) continue;
      ids.push(t.id);
    }
    if (!ids.length) return 0;
    this.batch(() => {
      for (const id of ids) this.updateTask(id, {});
    });
    return ids.length;
  }

  /**
   * 老版本自动标成完成的重复倒数日记录改回待办（Rei 2026-11-13 08:38「错过的倒数日不要直接设置成"已完成"」）。
   * 只认得出是自动完成的才改，三条都要对上：
   * 1. 任务 id = countdownRecordId(某件任务, 它自己的目标日)，那件任务和它之间有过前后关系（删掉的关系也算）——是滚动生成的记录；
   * 2. 状态「完成」、没删、还是倒数日、不重复；
   * 3. 完成时间是老版本写的「那天本机中午」（isAutoRecordDoneAt）。用户手动完成的是点的那一刻，对不上就不动。
   * 改成待办、清掉完成时间（直接写行，不走 setStatus，不弹解锁）。返回改了几条。
   */
  restoreAutoDoneCountdownRecords(): number {
    const succOf = new Map<string, string[]>();
    for (const d of this.tables.dependency.values()) {
      const list = succOf.get(d.pred_id);
      if (list) list.push(d.succ_id);
      else succOf.set(d.pred_id, [d.succ_id]);
    }
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const t of this.tables.task.values()) {
      if (t.deleted || t.status !== '完成' || t.completion_mode !== 'countdown' || t.recurrence || !t.target_date) continue;
      const date = t.target_date;
      if (!(succOf.get(t.id) ?? []).some((succ) => t.id === countdownRecordId(succ, date))) continue;
      if (!isAutoRecordDoneAt(t.done_at, date)) continue;
      rows.push({ table: 'task', row: { ...t, status: '待办', done_at: null } as BaseRow });
    }
    if (rows.length) this.write(rows);
    return rows.length;
  }

  /**
   * 上一条只做一次（本机标记 meta `countdown_record_undone_v1`）。trigger = 'open'：本机还没有倒数日（新设备空库）就先不做、不记标记，
   * 等 'sync'：第一次同步拉完（SyncEngine 调）再做。做完记标记；改回的行照常同步出去，别的设备也跟着变回待办。
   * 严格模式开着也改：改回待办就是「重新打开」，严格模式本来放行。出错不挡打开 / 同步，不记标记，下次再试。
   */
  async restoreAutoDoneCountdownRecordsOnce(trigger: 'open' | 'sync'): Promise<number> {
    if (await this.adapter.getMeta(COUNTDOWN_RECORD_UNDONE_META)) return 0;
    const hasCountdown = [...this.tables.task.values()].some((t) => !t.deleted && t.completion_mode === 'countdown');
    if (trigger === 'open' && !hasCountdown) return 0;
    let n = 0;
    try {
      n = this.restoreAutoDoneCountdownRecords();
    } catch {
      return 0;
    }
    await this.adapter.setMeta(COUNTDOWN_RECORD_UNDONE_META, new Date().toISOString());
    await this.flush();
    return n;
  }

  /** 写一条那次的记录和它到重复倒数日的前后关系（两行都是确定 id；已经有了就不动）。 */
  private writeCountdownRecord(task: Task, date: DateKey): void {
    const id = countdownRecordId(task.id, date);
    if (!this.tables.task.has(id)) {
      this.createTask(
        {
          id,
          body_md: bodyFirstLine(task.body_md),
          // 错过的那次是待办，用户自己点完成（Rei 2026-11-13 08:38「错过的倒数日不要直接设置成"已完成"」）
          status: '待办',
          done_at: null,
          group_id: task.group_id,
          type_id: task.type_id,
          completion_mode: 'countdown',
          target_date: date,
          recurrence: null,
          category_id: task.category_id,
          time_zone: task.time_zone,
          card_color: task.card_color ?? null,
        },
        { joinMyDay: false },
      );
      // 「置顶」不抄：那次的记录不该跟着置顶
      const cats = this.categoryIdsOfTask(task.id).filter((c) => !isMarkerCategory(c));
      if (cats.length) this.setTaskCategories(id, cats);
    }
    const depId = countdownRecordDepId(task.id, date);
    if (!this.tables.dependency.has(depId) && this.tables.task.get(id) && !this.tables.task.get(id)!.deleted) {
      this.insert('dependency', { id: depId, pred_id: id, succ_id: task.id, type: 'FS', lag: 0 });
    }
  }

  /**
   * 没标题的任务在同一类（倒数日 / 别的任务）里的序号（1 起），按创建时间、再按 id 排；删掉的不算。有标题的返回 0。
   * 只用来显示占位「未命名倒数日2」「未提供描述3」（Rei 2026-11-12 09:33 / 09:34），不写进数据。
   */
  untitledOrdinal(id: string): number {
    if (this.untitledCache?.version !== this._version) {
      const value = new Map<string, number>();
      const pools: [Task[], Task[]] = [[], []];
      for (const t of this.tables.task.values()) if (!t.deleted && !hasBlankTitleLine(t.body_md) && !firstLine(t.body_md)) pools[t.completion_mode === 'countdown' ? 0 : 1].push(t);
      for (const pool of pools) {
        pool.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        pool.forEach((t, i) => value.set(t.id, i + 1));
      }
      this.untitledCache = { version: this._version, value };
    }
    return this.untitledCache.value.get(id) ?? 0;
  }

  /**
   * 界面上的任务标题：第一行空着、下面有内容 →「未命名标题 + 创建时间」（blankTitleLabel，Rei 2026-11-22 18:26）；
   * 否则正文第一行；没有就是带编号的占位（untitledLabel）。
   */
  titleOfTask(task: Task): string {
    if (hasBlankTitleLine(task.body_md)) return blankTitleLabel(task.created_at);
    return firstLine(task.body_md) || untitledLabel(task.completion_mode === 'countdown', this.untitledOrdinal(task.id));
  }

  /** 删除任务：任务与它的依赖边、相关任务、我的一天条目、人物关联一起打墓碑。草稿任务直接丢掉，不写墓碑。 */
  deleteTask(id: string): void {
    if (this.discardDraftTask(id)) return;
    this.write(this.taskTombstoneRows(id));
  }

  /**
   * 建一条草稿任务（Rei 2026-11-12 06:52 日历「+」：先开详情，正文空着关掉就不留）：和 createTask 一样建在内存里、界面看得见，
   * 但不落盘、不进 outbox。之后第一次有写入碰到它就转成普通任务落盘（日期是今天的那时才放进我的一天）；
   * 没碰过就关掉的，discardDraftTask 拿掉，云端和别的设备都不知道有过它。
   * 顺带写的别的行（不是这件任务本身的）照常落盘。
   */
  createDraftTask(input: NewTaskInput = {}): Task {
    if (this.draftCapture || this.batchBuffer) return this.createTask(input);
    const captured: Change[] = [];
    this.draftCapture = captured;
    let task: Task;
    try {
      task = this.createTask(input, { joinMyDay: false });
    } finally {
      this.draftCapture = null;
    }
    const others = captured.filter((c) => !(c.table === 'task' && c.row.id === task.id));
    if (others.length) this.commit(others);
    this.drafts.add(task.id);
    return this.tables.task.get(task.id) ?? task;
  }

  /** replaceDataImage 正在换的那张图（日记条目只许这样改正文）。 */
  private imageRewrite: { from: string; to: string } | null = null;

  /** 库里还有哪些 data: 图片（同一张只算一次；草稿任务、墓碑不算）。见 data-images.ts。 */
  dataImages(): DataImageRef[] {
    return collectDataImages((t) => this.tables[t].values() as Iterable<BaseRow>, (t, id) => t === 'task' && this.drafts.has(id));
  }

  /**
   * 把一张 data: 图片在所有行里换成 R2 地址（Rei 2026-11-21 旧图搬到 R2）。每行都按现在内存里最新的那版换，
   * 只换这一段地址，别的字一个不动；照常盖时间戳进 outbox（LWW 同步到别的设备）。asset 行整个地址就是这张图的，
   * 顺带填上 r2_key / sha256 / mime（宽高不动）。
   * 这是系统换地址、不是用户改内容：严格模式锁住的任务、发出去不能改的日记条目也照换。返回改了几行。
   */
  replaceDataImage(from: string, up: { url: string; r2_key: string; sha256: string; mime: string }): number {
    if (!from || !up.url || from === up.url) return 0;
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const table of TABLES) {
      for (const row of (this.tables[table] as Map<string, BaseRow>).values()) {
        if (row.deleted || (table === 'task' && this.drafts.has(row.id))) continue;
        let next: Record<string, unknown> | null = null;
        for (const [k, v] of Object.entries(row as unknown as Record<string, unknown>)) {
          if (k === 'id' || k === 'updated_at' || k === 'deleted') continue;
          const nv = replaceInValue(v, from, up.url);
          if (nv !== v) (next ??= { ...row })[k] = nv;
        }
        if (!next) continue;
        if (table === 'asset' && (row as Asset).url === from) Object.assign(next, { r2_key: up.r2_key, sha256: up.sha256, mime: up.mime });
        rows.push({ table, row: next as unknown as BaseRow });
      }
    }
    if (!rows.length) return 0;
    const strict = this.strictDone;
    this.imageRewrite = { from, to: up.url };
    this.strictDone = false;
    try {
      this.write(rows);
    } finally {
      this.strictDone = strict;
      this.imageRewrite = null;
    }
    return rows.length;
  }

  /** 这件任务还是草稿（只在内存里）吗。 */
  isDraftTask(id: string): boolean {
    return this.drafts.has(id);
  }

  /** 丢掉草稿任务：从内存拿掉、通知界面，什么都不写。不是草稿（已经落盘了）返回 false、不动。 */
  discardDraftTask(id: string): boolean {
    if (!this.drafts.delete(id)) return false;
    this.tables.task.delete(id);
    this._version++;
    for (const fn of this.listeners) fn();
    return true;
  }

  /** 这批写入里有碰到草稿任务的（任务本身，或别的行里指着它的 id）：草稿先落盘，再按新建时的规则放进我的一天。 */
  private materializeDrafts(changes: ReadonlyArray<{ table: TableName; row: BaseRow }>): void {
    const hit = [...this.drafts].filter((id) => changes.some((c) => c.row.id === id || Object.values(c.row as unknown as Record<string, unknown>).includes(id)));
    for (const id of hit) {
      this.drafts.delete(id);
      const row = this.tables.task.get(id);
      if (!row) continue;
      const change = { table: 'task', row } as Change;
      if (this.batchBuffer) this.batchBuffer.push(change);
      else this.commit([change]);
      this.joinMyDayOnToday(row, null);
    }
  }

  /** 删一件任务要打墓碑的所有行（任务本身 + 依赖边、相关任务、我的一天、人物 / 类型 / 资料关联、附件）。 */
  private taskTombstoneRows(id: string): Array<{ table: TableName; row: BaseRow }> {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    const t = this.tables.task.get(id);
    if (!t || t.deleted) return rows;
    rows.push({ table: 'task', row: { ...t, deleted: true } });
    for (const d of this.list('dependency'))
      if (d.pred_id === id || d.succ_id === id) rows.push({ table: 'dependency', row: { ...d, deleted: true } });
    for (const m of this.list('my_day')) if (m.task_id === id) rows.push({ table: 'my_day', row: { ...m, deleted: true } });
    for (const p of this.list('task_person')) if (p.task_id === id) rows.push({ table: 'task_person', row: { ...p, deleted: true } });
    for (const x of this.list('task_category')) if (x.task_id === id) rows.push({ table: 'task_category', row: { ...x, deleted: true } });
    for (const x of this.list('task_item')) if (x.task_id === id) rows.push({ table: 'task_item', row: { ...x, deleted: true } });
    for (const l of this.list('task_link')) if (l.a_task_id === id || l.b_task_id === id) rows.push({ table: 'task_link', row: { ...l, deleted: true } });
    for (const a of this.list('attachment')) if (a.owner_type === 'task' && a.owner_id === id) rows.push({ table: 'attachment', row: { ...a, deleted: true } });
    // 任务评论（docs/JOURNAL.md「任务评论」）：评论和评论上的图片一起删
    for (const p of this.list('journal_post')) {
      if (p.task_id !== id) continue;
      rows.push({ table: 'journal_post', row: { ...p, deleted: true } });
      for (const a of this.attachmentsOf('journal', p.id)) rows.push({ table: 'attachment', row: { ...a, deleted: true } });
    }
    return rows;
  }

  // ───────────── 项目（group）：改名、换图标、解散、删除（Rei 2026-11-01） ─────────────

  /** 项目里还在的任务（不含删掉的）。 */
  groupTasks(id: string): Task[] {
    return this.tasks().filter((t) => t.group_id === id);
  }

  /**
   * 改项目的名字 / 图标。名字去掉首尾空白，改成空的不算（留原名）；图标传选择器的值（emoji 或 lucide 名，见 group.ts）。
   * 没变就不写（不进 outbox）。
   */
  updateGroup(id: string, patch: { name?: string; icon?: string; my_day_auto?: boolean; color?: string | null; default_date_today?: boolean }): Group | undefined {
    const g = this.get('group', id);
    if (!g) return undefined;
    const next: Partial<Group> = {};
    if (patch.name !== undefined) {
      const n = normalizeGroupName(patch.name);
      if (n && n !== g.name) next.name = n;
    }
    if (patch.icon !== undefined) {
      const icon = groupIconFromPicker(patch.icon);
      if (icon !== g.icon) next.icon = icon;
    }
    if (patch.my_day_auto !== undefined && patch.my_day_auto !== groupAutoMyDay(g)) next.my_day_auto = patch.my_day_auto;
    if (patch.default_date_today !== undefined && patch.default_date_today !== (g.default_date_today === true)) next.default_date_today = patch.default_date_today;
    if (patch.color !== undefined) {
      // 认不出来的颜色当成空（= 默认色）
      const color = normalizeIconColor(patch.color);
      if (color !== (g.color ?? null)) next.color = color;
    }
    if (!Object.keys(next).length) return g;
    return this.update('group', id, next);
  }

  /**
   * 归档项目（Rei 2026-11-05「项目可以归档」）：记下归档时间，项目和任务都不动。
   * 归档了的不在项目列表主列表和侧栏里，任务不自动进我的一天、不出现在待安排 / 积压 / 时间轴等列表和项目选择器里；全局搜索（⌘F）还能搜到。
   * 已经归档的不再写。
   */
  archiveGroup(id: string): Group | undefined {
    const g = this.get('group', id);
    if (!g || isGroupArchived(g)) return g;
    return this.update('group', id, { archived_at: this.now().toISOString() });
  }

  /** 取消归档：一切照旧（今天该做的照常自动进我的一天）。没归档的不写。 */
  unarchiveGroup(id: string): Group | undefined {
    const g = this.get('group', id);
    if (!g || !isGroupArchived(g)) return g;
    return this.update('group', id, { archived_at: null });
  }

  /** 没归档的项目（项目列表主列表、项目选择器用）。 */
  activeGroups(): Group[] {
    return this.list('group').filter((g) => !isGroupArchived(g));
  }

  /** 归档了的项目，最近归档的在前（项目列表底部「已归档」一节）。 */
  archivedGroups(): Group[] {
    return this.list('group')
      .filter((g) => isGroupArchived(g))
      .sort((a, b) => (a.archived_at! < b.archived_at! ? 1 : a.archived_at! > b.archived_at! ? -1 : 0));
  }

  /** 任务在归档了的项目里吗。 */
  inArchivedGroup(task: Pick<Task, 'group_id'>): boolean {
    return isGroupArchived(this.get('group', task.group_id));
  }

  /**
   * 不在归档项目里的任务（顺序同 tasks()）。待安排、积压、时间轴、打卡、倒数日这些跨项目的列表用它；
   * ⌘K 搜索、项目页自己还用 tasks()。
   */
  activeTasks(): Task[] {
    const archived = new Set(this.list('group').filter((g) => isGroupArchived(g)).map((g) => g.id));
    const all = this.tasks();
    return archived.size ? all.filter((t) => !t.group_id || !archived.has(t.group_id)) : all;
  }

  /** 解散项目：项目打墓碑，里面的任务留着、移出项目（没日期的回到待安排，有日期的照旧在那天）。 */
  dissolveGroup(id: string): GroupRemovalResult | null {
    const g = this.get('group', id);
    if (!g) return null;
    const tasks = this.groupTasks(id);
    const rows: Array<{ table: TableName; row: BaseRow }> = [{ table: 'group', row: { ...g, deleted: true } }];
    for (const t of tasks) rows.push({ table: 'task', row: { ...t, group_id: null } as BaseRow });
    this.write(rows);
    return { tasks: tasks.length, undo: { kind: 'dissolve', groupId: id, tasks: tasks.map((t) => ({ id: t.id, group_id: id, ...(t.milestone_id ? { milestone_id: t.milestone_id } : {}) })) } };
  }

  /** 删除项目：项目和里面的任务一起打墓碑（任务连同前后关系、我的一天、附件，和 deleteTask 一样）。 */
  deleteGroup(id: string): GroupRemovalResult | null {
    const g = this.get('group', id);
    if (!g) return null;
    const tasks = this.groupTasks(id);
    const rows = dedupeRows([{ table: 'group' as TableName, row: { ...g, deleted: true } as BaseRow }, ...tasks.flatMap((t) => this.taskTombstoneRows(t.id))]);
    this.write(rows);
    return { tasks: tasks.length, undo: { kind: 'delete', groupId: id, rows: rows.map((r) => ({ table: r.table, id: r.row.id })) } };
  }

  /** 撤销解散 / 删除：项目和打过墓碑的行恢复，解散时移出去的任务放回来（期间又放进别的项目的不动）。 */
  undoGroupRemoval(undo: GroupRemovalUndo): void {
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    if (undo.kind === 'dissolve') {
      const g = this.tables.group.get(undo.groupId);
      if (g?.deleted) rows.push({ table: 'group', row: { ...g, deleted: false } });
      for (const m of undo.tasks) {
        const t = this.tables.task.get(m.id);
        // 解散时清掉的里程碑一起放回（里程碑那行没动过，还属于这个项目）
        if (t && !t.deleted && t.group_id === null) rows.push({ table: 'task', row: { ...t, group_id: m.group_id, ...(m.milestone_id ? { milestone_id: m.milestone_id } : {}) } as BaseRow });
      }
    } else {
      for (const r of undo.rows) {
        const cur = (this.tables[r.table as TableName] as Map<string, BaseRow> | undefined)?.get(r.id);
        if (cur?.deleted) rows.push({ table: r.table as TableName, row: { ...cur, deleted: false } });
      }
    }
    this.write(rows);
  }

  // ───────────── 项目里程碑（Rei 2026-11-13，milestone.ts） ─────────────

  /**
   * 写任务时它的里程碑该是什么：没设、不在项目里 → null；里程碑那行在本机、却不是这个项目的（或删了）→ null；
   * 本机还没有那一行（理论上只有同步顺序问题）→ 留着，显示时 milestoneOf 再核对。
   */
  private validMilestoneId(t: Task): string | null {
    const id = t.milestone_id ?? null;
    if (!id) return null;
    if (!t.group_id) return null;
    const m = this.tables.milestone.get(id);
    if (m && (m.deleted || m.group_id !== t.group_id)) return null;
    return id;
  }

  /** 项目的里程碑列表（按 sort）。archived = true 时连归档的一起。 */
  milestones(groupId: string | null | undefined, archived = false): Milestone[] {
    if (!groupId) return [];
    return sortMilestones([...this.tables.milestone.values()].filter((m) => !m.deleted && m.group_id === groupId && (archived || !m.archived_at)));
  }

  /** 任务挂的里程碑：要还在、而且属于任务现在的项目，否则当没有。 */
  milestoneOf(task: Pick<Task, 'group_id' | 'milestone_id'> | null | undefined): Milestone | undefined {
    if (!task?.milestone_id || !task.group_id) return undefined;
    const m = this.tables.milestone.get(task.milestone_id);
    return m && !m.deleted && m.group_id === task.group_id ? m : undefined;
  }

  /** 项目里同名（忽略大小写、首尾空白）的里程碑，归档的也算。 */
  findMilestone(groupId: string, name: string): Milestone | undefined {
    const key = milestoneNameKey(name);
    if (!key) return undefined;
    return sortMilestones([...this.tables.milestone.values()].filter((m) => !m.deleted && m.group_id === groupId && milestoneNameKey(m.name) === key))[0];
  }

  /**
   * 新建里程碑，排在这个项目列表最后。名字空的不建（返回 undefined）；项目不在也不建。
   * 已经有同名的（忽略大小写）不新建，返回那一个；它归档了就取消归档。
   */
  createMilestone(groupId: string, name: string): Milestone | undefined {
    const n = cleanMilestoneName(name);
    if (!n || !this.get('group', groupId)) return undefined;
    const dup = this.findMilestone(groupId, n);
    if (dup) return dup.archived_at ? this.update('milestone', dup.id, { archived_at: null }) : dup;
    const maxSort = [...this.tables.milestone.values()].filter((m) => !m.deleted && m.group_id === groupId).reduce((x, m) => Math.max(x, m.sort), 0);
    return this.insert('milestone', { group_id: groupId, name: n, sort: maxSort + 1, archived_at: null, created_at: this.now().toISOString() });
  }

  /** 改里程碑名字。空的、和同项目别的里程碑重名的不改，分别返回 'empty' / 'duplicate'；没变也算 'ok'。 */
  renameMilestone(id: string, name: string): 'ok' | 'empty' | 'duplicate' | 'missing' {
    const m = this.get('milestone', id);
    if (!m) return 'missing';
    const n = cleanMilestoneName(name);
    if (!n) return 'empty';
    const dup = this.findMilestone(m.group_id, n);
    if (dup && dup.id !== id) return 'duplicate';
    if (n !== m.name) this.update('milestone', id, { name: n });
    return 'ok';
  }

  /** 归档 / 取消归档里程碑。任务上挂着的不动（照常显示），只是选择器里不再列。 */
  setMilestoneArchived(id: string, archived: boolean): Milestone | undefined {
    const m = this.get('milestone', id);
    if (!m || !!m.archived_at === archived) return m;
    return this.update('milestone', id, { archived_at: archived ? this.now().toISOString() : null });
  }

  /** 给任务设里程碑（null = 清掉）。任务不在项目里、里程碑不是这个项目的：不写，返回 false。 */
  setTaskMilestone(taskId: string, milestoneId: string | null): boolean {
    const t = this.get('task', taskId);
    if (!t) return false;
    if (milestoneId) {
      const m = this.get('milestone', milestoneId);
      if (!t.group_id || !m || m.group_id !== t.group_id) return false;
    }
    if ((t.milestone_id ?? null) === milestoneId) return true;
    this.updateTask(taskId, { milestone_id: milestoneId });
    return true;
  }

  // ───────────── 资料之间的关联（影人 ↔ 影片，Rei 2026-11-14，library-link.ts） ─────────────

  /**
   * 还生效的关联：没删、两端资料都还在（合并过的顺着 merged_into 找到留下的那条），自己连自己的不算；
   * 合并后同一对出现好几行时只留最新那行。from / to 是解析后的资料 id。
   */
  libraryLinks(): Array<{ link: LibraryLink; from: string; to: string }> {
    const best = new Map<string, { link: LibraryLink; from: string; to: string }>();
    for (const l of this.tables.library_link.values()) {
      if (l.deleted) continue;
      const from = this.resolveItemId(l.from_item);
      const to = this.resolveItemId(l.to_item);
      if (!from || !to || from === to) continue;
      const k = `${from}|${to}`;
      const cur = best.get(k);
      if (!cur || l.updated_at > cur.link.updated_at) best.set(k, { link: l, from, to });
    }
    return [...best.values()];
  }

  /** 从这条资料连出去的（影人 → 影片）：另一端的资料 + 关联行，按影片年份新的在前。 */
  linksFromItem(itemId: string): Array<{ link: LibraryLink; item: LibraryItem }> {
    const id = this.resolveItemId(itemId) ?? itemId;
    const rows: Array<{ link: LibraryLink; item: LibraryItem }> = [];
    for (const r of this.libraryLinks()) if (r.from === id) rows.push({ link: r.link, item: this.get('library_item', r.to)! });
    return sortFilmography(rows);
  }

  /** 连到这条资料的（影片 ← 影人）：另一端的资料 + 关联行，按连上的先后。 */
  linksToItem(itemId: string): Array<{ link: LibraryLink; item: LibraryItem }> {
    const id = this.resolveItemId(itemId) ?? itemId;
    const rows: Array<{ link: LibraryLink; item: LibraryItem }> = [];
    for (const r of this.libraryLinks()) if (r.to === id) rows.push({ link: r.link, item: this.get('library_item', r.from)! });
    return sortCredits(rows);
  }

  /**
   * 连上两条资料（from → to），带一句角色。已经连着：只改角色（role 给了且不一样时）。断开过：同一行翻回来，角色换成这次的。
   * 两端是同一条、有一端不在了：不写，返回 null。
   */
  linkLibraryItems(fromItem: string, toItem: string, role = ''): LibraryLink | null {
    const from = this.resolveItemId(fromItem);
    const to = this.resolveItemId(toItem);
    if (!from || !to || from === to) return null;
    const r = cleanRole(role);
    const live = this.libraryLinks().find((x) => x.from === from && x.to === to);
    if (live) {
      if (r && r !== live.link.role) return this.update('library_link', live.link.id, { role: r });
      return live.link;
    }
    const id = libraryLinkId(from, to);
    const maxSort = this.libraryLinks().filter((x) => x.to === to).reduce((m, x) => Math.max(m, x.link.sort), 0);
    const old = this.tables.library_link.get(id);
    if (old) {
      this.write([{ table: 'library_link', row: { ...old, from_item: from, to_item: to, role: r, sort: maxSort + 1, deleted: false } as BaseRow }]);
      return this.tables.library_link.get(id)!;
    }
    return this.insert('library_link', { id, from_item: from, to_item: to, role: r, sort: maxSort + 1, created_at: this.now().toISOString() });
  }

  /** 改关联的角色（空 = 不写角色）。 */
  setLibraryLinkRole(linkId: string, role: string): LibraryLink | undefined {
    const l = this.get('library_link', linkId);
    if (!l) return undefined;
    const r = cleanRole(role);
    return r === l.role ? l : this.update('library_link', linkId, { role: r });
  }

  /** 断开（打墓碑）。返回断开前那一行，撤销时交给 restoreLibraryLink。 */
  unlinkLibraryItems(linkId: string): LibraryLink | undefined {
    const l = this.get('library_link', linkId);
    if (!l) return undefined;
    const before = { ...l };
    this.remove('library_link', linkId);
    return before;
  }

  /** 撤销断开：那一行翻回来，角色、顺序照旧。 */
  restoreLibraryLink(before: LibraryLink): void {
    const cur = this.tables.library_link.get(before.id);
    if (!cur || !cur.deleted) return;
    this.write([{ table: 'library_link', row: { ...cur, role: before.role, sort: before.sort, deleted: false } as BaseRow }]);
  }

  // ───────────── 项目关联资料库（Rei 2026-11-10，project-libraries.ts） ─────────────

  /** 资料库 → 它现在关联的项目（只算生效的：关联行没删、库和项目都还在）。 */
  libLinkOf(): LinkOf {
    const m = new Map<string, LibLinkTarget>();
    for (const l of this.tables.group_library.values()) {
      if (l.deleted) continue;
      const g = this.get('group', l.group_id);
      if (!g || !this.get('task_type', l.type_id)) continue;
      m.set(l.type_id, { groupId: g.id, archived: isGroupArchived(g) });
    }
    return (typeId) => m.get(typeId);
  }

  /** 这个资料库关联着哪个项目（没关联、项目删了 = undefined）。 */
  libraryGroupId(typeId: string): string | undefined {
    return this.libLinkOf()(typeId)?.groupId;
  }

  /** 项目关联的资料库 id（按资料库顺序）。 */
  groupLibraryIds(groupId: string): string[] {
    const linkOf = this.libLinkOf();
    return this.orderedTypes()
      .filter((t) => linkOf(t.id)?.groupId === groupId)
      .map((t) => t.id);
  }

  /** 项目还在就返回它的 id，删了 / 空 = null。 */
  private liveGroupId(id: string | null | undefined): string | null {
    return id && this.get('group', id) ? id : null;
  }

  private personLibId(): string | undefined {
    return this.list('task_type').find((x) => isPersonLibrary(x))?.id;
  }

  /**
   * 任务在哪些资料库里：挂的资料所在的库（按资料顺序、去重），关联了人就再加人物库（排最后）。
   * fresh = 不用版本缓存（write 里表刚改过、版本还没变）。
   */
  taskLibIds(task: Pick<Task, 'id' | 'library_item_id'>, fresh = false): string[] {
    const links = fresh ? this.refIndexFresh(task.id).items : (this.refIndex().items.get(task.id) ?? []);
    const raw = links.length ? links.map((l) => l.item_id) : task.library_item_id ? [task.library_item_id] : [];
    const out: string[] = [];
    for (const id of raw) {
      const item = this.get('library_item', this.resolveItemId(id) ?? id);
      if (item && !out.includes(item.type_id)) out.push(item.type_id);
    }
    const personLib = this.personLibId();
    if (personLib && !out.includes(personLib)) {
      for (const p of this.tables.task_person.values())
        if (!p.deleted && p.task_id === task.id && this.get('person', this.resolvePersonId(p.person_id) ?? p.person_id)) {
          out.push(personLib);
          break;
        }
    }
    return out;
  }

  /** 资料库里的任务（没删的；完成、关闭、归档的也算）。 */
  libraryTasks(typeId: string): Task[] {
    return this.tasks().filter((t) => this.taskLibIds(t).includes(typeId));
  }

  /**
   * 设项目关联的资料库（保存项目时调，整组）：
   * - 新关联的库：库里所有的任务都挪进来（原来在别的项目里的也挪；以前手动挪出去过的也算），记下是因为哪个库进来的；
   *   这个库原来关联着别的项目的，改关联过来（因它进那个项目的任务一起过来）。
   * - 去掉的库：因为它进来的任务移出项目（到无项目，不回原来的项目）；手动放进来的不动。
   * 严格模式下锁住的（完成 / 关闭的）任务不动。返回挪了几件任务。
   */
  setGroupLibraries(groupId: string, typeIds: readonly string[]): number {
    const g = this.get('group', groupId);
    if (!g) return 0;
    const want = [...new Set(typeIds)].filter((id) => hasLibrary(this.get('task_type', id)));
    const linkOf = this.libLinkOf();
    const now = this.now().toISOString();
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const l of this.tables.group_library.values())
      if (!l.deleted && l.group_id === groupId && !want.includes(l.type_id)) rows.push({ table: 'group_library', row: { ...l, deleted: true } });
    const fresh: string[] = [];
    for (const typeId of want) {
      if (linkOf(typeId)?.groupId === groupId) continue;
      fresh.push(typeId);
      const id = groupLibraryId(typeId);
      const cur = this.tables.group_library.get(id);
      rows.push({ table: 'group_library', row: { ...(cur ?? { created_at: now }), id, type_id: typeId, group_id: groupId, deleted: false, updated_at: '' } as unknown as BaseRow });
    }
    if (!rows.length) return 0;
    let moved = 0;
    this.batch(() => {
      this.libSettling = true;
      try {
        const taskRows: Array<{ table: TableName; row: BaseRow }> = [];
        if (fresh.length)
          for (const t of this.list('task')) {
            if (this.isLocked(t)) continue;
            const lib = this.taskLibIds(t).find((l) => fresh.includes(l));
            if (!lib || (t.group_id === groupId && t.lib_via === lib)) continue;
            taskRows.push({ table: 'task', row: { ...t, group_id: groupId, lib_via: lib } as BaseRow });
            if (t.group_id !== groupId) moved++;
          }
        this.write([...rows, ...taskRows]);
      } finally {
        this.libSettling = false;
      }
      moved += this.settleProjectLibraries();
    });
    return moved;
  }

  /** 新关联这些资料库，会有几件任务挪进这个项目（新建 / 编辑面板的提示用；groupId 空 = 新建）。 */
  libraryJoinCount(groupId: string | null, typeIds: readonly string[]): number {
    const linkOf = this.libLinkOf();
    const fresh = typeIds.filter((id) => !groupId || linkOf(id)?.groupId !== groupId);
    if (!fresh.length) return 0;
    let n = 0;
    for (const t of this.list('task')) {
      if (this.isLocked(t) || (groupId && t.group_id === groupId)) continue;
      if (this.taskLibIds(t).some((l) => fresh.includes(l))) n++;
    }
    return n;
  }

  /**
   * 按关联规则把任务挪到该在的项目（project-libraries.ts placeTask）。taskIds 空 = 全部任务。
   * 本机写入后自动调（只看这批碰到的任务，改了关联 / 项目时看全部）；同步拉完一轮后由 settleAfterSync 调。返回挪了几件。
   */
  settleProjectLibraries(taskIds?: Iterable<string>): number {
    const linkOf = this.libLinkOf();
    const alive = (id: string) => !!this.get('group', id);
    const ids = taskIds ? [...taskIds] : null;
    const tasks = ids ? ids.map((id) => this.get('task', id)).filter((t): t is Task => !!t) : this.list('task');
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const t of tasks) {
      if (this.isLocked(t)) continue;
      const libs = this.taskLibIds(t);
      if (!libs.length && (!t.lib_via || t.lib_via === LIB_OPT_OUT)) continue;
      const next = placeTask({ group_id: t.group_id, lib_via: t.lib_via ?? null }, libs, linkOf, alive);
      if (next) rows.push({ table: 'task', row: { ...t, group_id: next.group_id, lib_via: next.lib_via } as BaseRow });
    }
    if (!rows.length) return 0;
    this.libSettling = true;
    try {
      this.write(rows);
    } finally {
      this.libSettling = false;
    }
    return rows.length;
  }

  /** 同步拉完一轮后调：这轮拉到了相关的行就整理一遍全部任务（别的设备、老客户端改的）。 */
  settleAfterSync(): number {
    if (!this.libsRemoteDirty) return 0;
    this.libsRemoteDirty = false;
    return this.settleProjectLibraries();
  }

  /** 这批写入要整理哪些任务；null = 不用整理。 */
  private libScope(stamped: readonly Change[]): LibScope | null {
    let ids: Set<string> | null = null;
    for (const c of stamped) {
      if (c.table === 'group_library' || c.table === 'group' || c.table === 'task_type') return 'all';
      const id = c.table === 'task' ? c.row.id : c.table === 'task_item' || c.table === 'task_person' ? (c.row as TaskItem).task_id : null;
      if (id) (ids ??= new Set()).add(id);
    }
    return ids;
  }

  /** 这批里用户手动改了项目的任务（lib_via 没跟着写）：补写 lib_via。 */
  private manualLibViaRows(stamped: readonly Change[], prev: Map<string, Task | undefined>): Array<{ table: TableName; row: BaseRow }> {
    const out: Array<{ table: TableName; row: BaseRow }> = [];
    let linkOf: LinkOf | null = null;
    for (const c of stamped) {
      if (c.table !== 'task' || !prev.has(c.row.id)) continue;
      const before = prev.get(c.row.id);
      const t = c.row as Task;
      if (!before || before.deleted || t.deleted) continue;
      if ((before.group_id ?? null) === (t.group_id ?? null) || (t.lib_via ?? null) !== (before.lib_via ?? null)) continue;
      linkOf ??= this.libLinkOf();
      const via = manualVia(this.liveGroupId(t.group_id), this.taskLibIds(t, true), linkOf);
      if (via !== (t.lib_via ?? null)) out.push({ table: 'task', row: { ...t, lib_via: via } as BaseRow });
    }
    return out;
  }

  setStatus(id: string, status: TaskStatus): CompleteResult {
    const before = this.list('task');
    const edges = this.blockingEdges();
    // done_at = 结束时间（完成或关闭都记），重新打开时清空
    const task = this.updateTask(id, { status, done_at: isFinished(status) ? this.now().toISOString() : null });
    const unlocked =
      isFinished(status)
        ? unlockedSuccessors(id, before, edges)
            .map((s) => this.get('task', s))
            .filter((x): x is Task => !!x)
        : [];
    return { task, unlocked };
  }

  completeTask(id: string): CompleteResult {
    return this.setStatus(id, '完成');
  }

  /** 关闭：不做了也算结束，同样解锁后续，但不算成就。 */
  closeTask(id: string): CompleteResult {
    return this.setStatus(id, '关闭');
  }

  /**
   * 打卡归档（Rei 2026-11-02「打卡任务可以归档」）：先收起来，以后可能再打。状态不变，不解锁后续；
   * 从今天起不算应打卡日、不提醒、不进我的一天（今天已经在我的一天里的顺手移出），以前的打卡记录都留着。
   */
  archiveTask(id: string): Task | undefined {
    const t = this.get('task', id);
    if (!t || t.archived_at) return t;
    const today = this.today();
    const inDay = this.list('my_day').some((e) => e.task_id === id && e.date === today);
    const task = this.updateTask(id, { archived_at: this.now().toISOString() });
    if (inDay) this.removeFromMyDay(id, today);
    return task;
  }

  /** 取消归档：回到打卡页主列表，照常要打卡、提醒。 */
  unarchiveTask(id: string): Task | undefined {
    const t = this.get('task', id);
    if (!t || !t.archived_at) return t;
    return this.updateTask(id, { archived_at: null });
  }

  /**
   * 置顶（Rei 2026-11-08「任务支持置顶，置顶的任务在我的一天中永远显示，直到用户手动关闭」）：记下置顶时间。
   * 置顶的任务每天都在我的一天「未完成」段最上面，不靠我的一天的行（见 myday.ts pinnedDayItems），所以不写 my_day。已经置顶的不再写。
   */
  pinTask(id: string): Task | undefined {
    const t = this.get('task', id);
    if (!t || this.hasPinCategory(t)) return t;
    // 2026-11-12 起置顶 = 挂上「置顶」类型（排在最后，不当主类型）；pinned_at 由 syncRefs 跟着写成现在
    this.addTaskCategory(id, PIN_CATEGORY_ID);
    return this.get('task', id);
  }

  /** 取消置顶：摘掉「置顶」类型，回到普通任务，今天的我的一天里有它的行就照常显示，没有就不显示了。没置顶的不写。 */
  unpinTask(id: string): Task | undefined {
    const t = this.get('task', id);
    if (!t || !this.hasPinCategory(t)) return t;
    this.removeTaskCategory(id, PIN_CATEGORY_ID);
    return this.get('task', id);
  }

  /** 挂没挂「置顶」类型（不看它是不是设成了不显示）。 */
  hasPinCategory(task: Pick<Task, 'id' | 'category_id'> | string): boolean {
    return this.categoryIdsOfTask(task).includes(PIN_CATEGORY_ID);
  }

  /**
   * 「置顶」类型还管用吗。2026-11-12 04:20 起它是锁定的内置类型，不能设成不显示，所以总是管用（行一定在，打开时补齐）。
   * 以前「设成不显示 = 没有置顶功能」那条作废了；留着这个方法给界面菜单用。
   */
  pinEnabled(): boolean {
    return true;
  }

  /**
   * 任务的置顶时间（排序键，后置顶的在上）；没置顶 = null。
   * 置顶 = 挂着「置顶」类型、而且这个类型没设成不显示（Rei 2026-11-12 03:46「有置顶类型就置顶。没就不置顶」）。
   * 时间用 task.pinned_at（挂类型时写）；同步过来只有类型、没有 pinned_at 的，用关联行的时间，再不行用任务的更新时间。
   * 箭头函数：直接传给 myday.ts 的纯函数当 pinOf。
   */
  pinnedAt: PinOf = (task) => {
    if (!task || task.deleted || !this.pinEnabled()) return null;
    const link = this.refIndex().cats.get(task.id)?.find((l) => this.resolveCat(l.category_id) === PIN_CATEGORY_ID);
    if (!link) return null;
    return task.pinned_at || hlcIso(link.updated_at) || hlcIso(task.updated_at) || task.created_at || new Date(0).toISOString();
  };

  /** 任务置顶了吗（见 pinnedAt）。 */
  isPinned = (task: Task | string | null | undefined): boolean => {
    const t = typeof task === 'string' ? this.get('task', task) : task;
    return !!t && !!this.pinnedAt(t);
  };

  /**
   * 打卡描述（Rei 2026-11-13 05:09）：只给打卡（重复、不是倒数日），别的任务不写。去掉首尾空白，空 = null；没变不写。
   */
  setCheckInNote(id: string, note: string | null): Task | undefined {
    const t = this.get('task', id);
    if (!t || !isHabit(t)) return t;
    const next = (note ?? '').trim() || null;
    if ((t.checkin_note ?? null) === next) return t;
    return this.updateTask(id, { checkin_note: next });
  }

  /**
   * 金钱（Rei 2026-12-06，docs/MONEY.md）：人民币，单位分；正 = 收入，负 = 支出，null / 0 = 清掉。没变不写。
   * 只给普通任务（同心情）；已经记过的照样能改、能清。
   */
  setTaskMoney(id: string, cents: number | null): Task | undefined {
    const t = this.get('task', id);
    if (!t) return undefined;
    const next = normalizeMoneyCents(cents);
    if ((t.money_cents ?? null) === next) return t;
    if (next !== null && (t.recurrence || t.completion_mode === 'countdown') && !t.money_cents) return t;
    return this.updateTask(id, { money_cents: next });
  }

  /** 这个类型是不是收支类别：分组是「支出」或「收入」（收支类别默认在这两组，自己建的换进来也算）。 */
  isMoneyCategory(id: string): boolean {
    const g = this.categoryGroup(id);
    return g === 'expense' || g === 'income';
  }

  /** 成本页这件任务归哪个类型（money-ledger.ts ledgerCategoryOf，2026-12-07 起）：第一个类型（不算置顶、收藏这些标记），没有 null。不看分组。 */
  ledgerCategoryOf(task: Pick<Task, 'id' | 'category_id'>): string | null {
    return ledgerCategoryOf(this.categoryIdsOfTask(task).filter((c) => !isMarkerCategory(c)));
  }

  /** 记了钱、算进成本的全部任务（含归档项目里的），每件一笔。 */
  ledgerEntries(): LedgerEntry<Task>[] {
    const out: LedgerEntry<Task>[] = [];
    for (const t of this.tables.task.values()) {
      if (!countsInLedger(t)) continue;
      // 使用场景（Rei 2026-12-13）：成本页只算场景里的任务
      if (!this.inScenario(t)) continue;
      out.push({ task: t, cents: normalizeMoneyCents(t.money_cents)!, day: moneyDay(t), categoryId: this.ledgerCategoryOf(t) });
    }
    return out;
  }

  /** 一个时段的收支汇总（成本页）。 */
  ledger(period: Period): Ledger<Task> {
    return buildLedger(this.ledgerEntries(), period);
  }

  /** 倒数日卡片的背景色（Rei 2026-11-02）：预设色的名字，null = 默认。名字不认识的当默认存成 null。 */
  setCardColor(id: string, color: string | null): Task | undefined {
    const t = this.get('task', id);
    if (!t) return t;
    const next = color && isCardColor(color) ? color : null;
    if ((t.card_color ?? null) === next) return t;
    return this.updateTask(id, { card_color: next });
  }

  /** 重新打开：改回待办。 */
  reopenTask(id: string): Task {
    return this.setStatus(id, '待办').task;
  }

  /** “然后呢？”：新建一个后续任务并连上 FS 依赖。 */
  createSuccessor(predId: string, input: NewTaskInput = {}): Task {
    const pred = this.get('task', predId);
    const t = this.createTask({ group_id: pred?.group_id ?? null, ...input });
    this.addDependency(predId, t.id);
    return t;
  }

  // ───────────── 依赖 ─────────────

  /** 加 FS 依赖；成环 / 自环 / 重复时抛错（CycleError 等），不写入。 */
  addDependency(predId: string, succId: string): TableMap['dependency'] {
    assertCanAddEdge(this.edges(), predId, succId);
    return this.insert('dependency', { pred_id: predId, succ_id: succId, type: 'FS', lag: 0 });
  }

  removeDependency(predId: string, succId: string): void {
    for (const d of this.list('dependency')) if (d.pred_id === predId && d.succ_id === succId) this.remove('dependency', d.id);
  }

  /**
   * 这条前后关系是不是系统自动连的（core dep-reverse isAutoDependency）：打卡达标存正文生成的那条、循环倒数日每次的记录那条。
   * 这种不能换方向（Rei 2026-11-18 拖动换方向）。
   */
  isAutoDependency(predId: string, succId: string): boolean {
    const pred = this.tables.task.get(predId);
    return this.list('dependency').some((d) => d.pred_id === predId && d.succ_id === succId && isAutoDependency(d, pred));
  }

  /**
   * 前后关系换方向（Rei 2026-11-18「前置任务和后置任务可以拖拽更换」）：predId → succId 换成 succId → predId。
   * 一批写入：这一对的旧行都打墓碑，再连一条反方向的（反方向已经有一条没删的行——同步冲突时——就不再加）。
   * 自动连上的抛 AutoDependencyError；换了会绕成圈抛 CycleError（path 从 predId 出发回到 predId）；都不写。
   * 严格模式下碰到锁住的任务，write 照常抛 StrictModeError。
   */
  reverseDependency(predId: string, succId: string): TableMap['dependency'] {
    const rows = this.list('dependency').filter((d) => d.pred_id === predId && d.succ_id === succId);
    if (!rows.length) throw new Error(tr('找不到记录：{table}/{id}', { table: 'dependency', id: `${predId} → ${succId}` }));
    if (this.isAutoDependency(predId, succId)) throw new AutoDependencyError();
    const cycle = reverseCycle(this.edges(), predId, succId);
    if (cycle) throw new CycleError(cycle);
    const back = this.list('dependency').find((d) => d.pred_id === succId && d.succ_id === predId);
    const fresh = back ? null : ({ id: uuidv7(this.now().getTime()), pred_id: succId, succ_id: predId, type: 'FS', lag: 0, deleted: false, updated_at: '' } as BaseRow);
    this.write([...rows.map((d) => ({ table: 'dependency' as const, row: { ...d, deleted: true } as BaseRow })), ...(fresh ? [{ table: 'dependency' as const, row: fresh }] : [])]);
    return this.tables.dependency.get(fresh?.id ?? back!.id)!;
  }

  // ───────────── 相关任务（无方向、不阻塞） ─────────────

  /**
   * 把两件任务连成「相关」：自己和自己、已经有前后关系的两件会抛错；已经相关就原样返回（幂等）。
   * 去掉过再连上：同一行（确定 id）的墓碑翻回来。
   */
  linkTasks(x: string, y: string): TableMap['task_link'] {
    if (x === y) throw new SelfLinkError();
    if (!this.get('task', x) || !this.get('task', y)) throw new Error(tr('任务不存在'));
    if (hasDependencyBetween(this.edges(), x, y)) throw new LinkedByDependencyError();
    const id = taskLinkId(x, y);
    const cur = this.tables.task_link.get(id);
    if (cur && !cur.deleted) return cur;
    const [a, b] = canonicalPair(x, y);
    if (cur) return this.update('task_link', id, { deleted: false, created_at: this.now().toISOString() });
    return this.insert('task_link', { id, a_task_id: a, b_task_id: b, note: '', created_at: this.now().toISOString() });
  }

  unlinkTasks(x: string, y: string): void {
    // 确定 id 那行之外，同步进来的旧行（别的写法）也一起去掉
    const key = canonicalPair(x, y).join('|');
    for (const l of this.list('task_link')) if (canonicalPair(l.a_task_id, l.b_task_id).join('|') === key) this.remove('task_link', l.id);
  }

  /** 显示用的相关行：两端都还在、且没有前后关系（前后关系优先）。 */
  taskLinks(): TableMap['task_link'][] {
    return visibleLinks(this.list('task_link'), this.edges()).filter((l) => this.get('task', l.a_task_id) && this.get('task', l.b_task_id));
  }

  /** 和这件任务相关的任务（按连上的先后，去重）。列表里每行都要用，按版本缓存。 */
  relatedTasks(taskId: string): Task[] {
    if (this.relatedCache?.version !== this._version) {
      const links = this.taskLinks();
      const index = new Map<string, string[]>();
      for (const id of new Set(links.flatMap((l) => [l.a_task_id, l.b_task_id]))) index.set(id, [...new Set(relatedIdsOf(links, id))]);
      this.relatedCache = { version: this._version, value: index };
    }
    return (this.relatedCache.value.get(taskId) ?? []).map((id) => this.get('task', id)).filter((t): t is Task => !!t);
  }

  isRelated(x: string, y: string): boolean {
    return this.relatedTasks(x).some((t) => t.id === y);
  }

  // ───────────── 我的一天 ─────────────

  /**
   * 加进那天的我的一天（排最上面）。行 id 由任务 + 日期算（myDayEntryId），移出过的把墓碑翻回来。
   * opts.auto：系统替用户加的（日期设成今天），added_at 写那天 00:00Z（isAutoEntry）；不给就是用户手动加的，写真实时刻。
   * 手动加时已经有一条系统加的行：改成手动的（Rei 2026-11-22）——项目关了开关、藏起来的那条翻出来排最上面，看得见的那条位置不动。
   */
  addToMyDay(taskId: string, date: string = this.today(), opts: { auto?: boolean } = {}): TableMap['my_day'] {
    // 这一次跳过了的打卡（Rei 2026-12-13）：自己放回我的一天 = 不跳过了
    if (!opts.auto && this.isCheckInSkipped(taskId, date)) this.unskipCheckIn(taskId, date);
    const existing = this.list('my_day').find((e) => e.task_id === taskId && e.date === date);
    if (existing) {
      if (opts.auto || !isAutoEntry(existing)) return existing;
      const muted = this.isMutedEntry(existing);
      const sort = muted ? topSort(this.tables.my_day.values(), date, this.now().getTime()) : existing.sort;
      this.write([{ table: 'my_day', row: { ...existing, sort, added_at: this.now().toISOString() } as BaseRow }]);
      return this.tables.my_day.get(existing.id)!;
    }
    // 新加的排最上面（Rei 2026-11-08，见 myday.ts topSort）
    const id = myDayEntryId(taskId, date);
    const row: TableMap['my_day'] = { id, updated_at: '', deleted: false, task_id: taskId, date, sort: topSort(this.tables.my_day.values(), date, this.now().getTime()), added_at: opts.auto ? autoAddedAt(date) : this.now().toISOString() };
    this.write([{ table: 'my_day', row }]);
    return this.tables.my_day.get(id)!;
  }

  /**
   * 移出那天的我的一天。除了给活着的行打墓碑，算出来的那一行（myDayEntryId）没有的话也写一条墓碑：
   * 这样别的设备离线时自动加的那行（时间戳最早，见 AUTO_MY_DAY_HLC）同步后会被它盖掉，当天不会再冒出来。
   */
  removeFromMyDay(taskId: string, date: string = this.today()): void {
    const id = myDayEntryId(taskId, date);
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const e of this.list('my_day')) if (e.task_id === taskId && e.date === date) rows.push({ table: 'my_day', row: { ...e, deleted: true } });
    if (!this.tables.my_day.has(id)) {
      const tomb: TableMap['my_day'] = { id, updated_at: '', deleted: true, task_id: taskId, date, sort: 0, added_at: this.now().toISOString() };
      rows.push({ table: 'my_day', row: tomb });
    }
    this.write(rows);
  }

  /**
   * 项目里今天该做的任务，自动放进今天的我的一天（Rei 2026-11-02「直接出现在我的一天，而不是出现在的建议里」）。
   * 只加项目开着「出现在我的一天」（group.my_day_auto，默认开）的；这一天已经有过行的（在里面的、移出过的）不再加。
   * 加的行：id = myDayEntryId，updated_at = AUTO_MY_DAY_HLC（最早），sort 见 autoSort（2026-11-08 前是 0）、added_at 那天 00:00，各设备从同样的数据写出来一样，
   * 进 outbox 推上去，别的设备同一行不会重复；用户移出的墓碑总比它新。不看「显示建议」开关。
   * 重复调用没有副作用（没东西要加就不写）。返回加了几件。
   */
  syncAutoMyDay(today: string = this.today()): number {
    const now = this.now();
    const tasks = this.list('task');
    const seen = new Set<string>();
    for (const e of this.tables.my_day.values()) if (e.date === today) seen.add(e.task_id);
    const derived = this.derived();
    const unlocked = recentlyUnlocked(tasks, this.blockingEdges(), derived, new Date(now.getTime() - 24 * 3600_000).toISOString());
    const picks = autoMyDayTasks({ tasks, checkIns: this.list('check_in'), derived, recentlyUnlocked: unlocked, today, now, groups: this.list('group'), seen });
    if (!picks.length) return 0;
    const stamped: Change[] = [];
    const edges = this.edges();
    for (const { task } of picks) {
      const id = myDayEntryId(task.id, today);
      if (this.tables.my_day.has(id)) continue;
      // 排在上面：按它变成今天该做的时刻（任务和前置最晚的 updated_at），见 myday.ts autoSort
      const stamps = [task.updated_at, ...edges.filter((e) => e.succ_id === task.id).map((e) => this.tables.task.get(e.pred_id)?.updated_at ?? '')];
      const row: TableMap['my_day'] = { id, updated_at: AUTO_MY_DAY_HLC, deleted: false, task_id: task.id, date: today, sort: autoSort(today, stamps), added_at: `${today}T00:00:00.000Z` };
      this.tables.my_day.set(id, row);
      stamped.push({ table: 'my_day', row } as Change);
    }
    if (!stamped.length) return 0;
    // 不走 write（write 会盖上现在的时间戳）；直接提交，照样落盘、进 outbox
    if (this.batchBuffer) {
      this.batchBuffer.push(...stamped);
      this._version++;
    } else this.commit(stamped);
    return stamped.length;
  }

  /** 任务在关了「出现在我的一天」的项目里吗（Rei 2026-11-22，myday.ts inMutedGroup）。 */
  inMutedGroup(task: Pick<Task, 'group_id'>): boolean {
    const g = task.group_id ? this.tables.group.get(task.group_id) : undefined;
    return !!g && inMutedGroup(task, new Map([[g.id, g]]));
  }

  /**
   * 这件任务整个不在我的一天吗（Rei 2026-12-11）：所在项目关了「出现在我的一天」。
   * 界面上的「加入我的一天」入口（太阳按钮、菜单、搜索结果）看它藏起来；没这件任务算 false。
   */
  myDayOff(taskId: string): boolean {
    const t = this.tables.task.get(taskId);
    return !!t && !t.deleted && this.inMutedGroup(t);
  }

  /**
   * 任务所在项目关了「出现在我的一天」：这一行藏起来，不算在我的一天里（myday.ts isMutedDayEntry）。
   * 2026-11-22 起只藏系统加的行；2026-12-11 起手动加的也藏（Rei「turn off 出现在我的一天 后所有今天的和手动标记为我的一天的任务从我的一天中消失」），行不删，打开开关就回来。
   */
  isMutedEntry(e: Pick<TableMap['my_day'], 'task_id' | 'added_at' | 'date'>): boolean {
    const t = this.tables.task.get(e.task_id);
    return !!t && !t.deleted && this.inMutedGroup(t);
  }

  /** 那天我的一天里看得见的行（活的、去掉 isMutedEntry 藏起来的）。 */
  visibleMyDayRows(date?: string): TableMap['my_day'][] {
    return this.list('my_day').filter((e) => (date === undefined || e.date === date) && !this.isMutedEntry(e));
  }

  isInMyDay(taskId: string, date: string = this.today()): boolean {
    // 项目关了「出现在我的一天」：一律不算（Rei 2026-12-11）
    const own = this.tables.task.get(taskId);
    if (own && !own.deleted && this.inMutedGroup(own)) return false;
    // 这一次跳过了的打卡不在我的一天（Rei 2026-12-13，myday.ts withoutSkipped）
    if (this.isCheckInSkipped(taskId, date)) return false;
    if (this.list('my_day').some((e) => e.task_id === taskId && e.date === date && !this.isMutedEntry(e))) return true;
    // 今天要打的打卡是虚拟行（Rei 2026-11-09，myday.ts checkInDayItems）：没移出过就算在
    const t = this.get('task', taskId);
    if (!t) return false;
    const gm = new Map(this.list('group').map((g) => [g.id, g]));
    // 补打卡还在补的也是虚拟行（Rei 2026-11-09 01:52，myday.ts makeupDayItems）
    return isVirtualCheckInToday(t, gm, this.tables.my_day.values(), date, this.pinnedAt) || isVirtualMakeupToday(t, gm, this.tables.my_day.values(), this.list('check_in'), date, this.now(), this.pinnedAt);
  }

  /** 这件打卡今天能补哪个节点（Rei 2026-11-09 01:52，见 makeup.ts makeupNode）；不能补 null。严格模式不管这里，界面上不给按钮。 */
  makeupNode(taskId: string, date: string = this.today()): string | null {
    const t = this.get('task', taskId);
    return t ? makeupNodeOf(t, this.checkInsOf(taskId), date, this.now()) : null;
  }

  /**
   * 点补打卡：放进今天的我的一天（真行，排最上面）。之后在我的一天里打卡，Store.checkIn 按今天算出的周期键就是被补的节点。
   * 没东西可补时什么都不做，返回 null；否则返回被补的节点。
   */
  startMakeup(taskId: string, date: string = this.today()): string | null {
    const node = this.makeupNode(taskId, date);
    if (!node) return null;
    this.addToMyDay(taskId, date);
    return node;
  }

  /** 按给定顺序重排当天清单。 */
  reorderMyDay(date: string, taskIds: string[]): void {
    const entries = this.list('my_day').filter((e) => e.date === date);
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    taskIds.forEach((tid, i) => {
      const e = entries.find((x) => x.task_id === tid);
      if (e && e.sort !== i + 1) rows.push({ table: 'my_day', row: { ...e, sort: i + 1 } as BaseRow });
      // 今天要打卡的虚拟行（Rei 2026-11-09）拖过就落成真行，记住位置
      else if (!e) {
        const t = this.get('task', tid);
        const gm = new Map(this.list('group').map((g) => [g.id, g]));
        if (t && (isVirtualCheckInToday(t, gm, this.tables.my_day.values(), date, this.pinnedAt) || isVirtualMakeupToday(t, gm, this.tables.my_day.values(), this.list('check_in'), date, this.now(), this.pinnedAt)))
          // 落成的行还是系统加的样子（isAutoEntry）：项目关了「出现在我的一天」照样藏起来（Rei 2026-11-22）
          rows.push({ table: 'my_day', row: { id: myDayEntryId(tid, date), updated_at: '', deleted: false, task_id: tid, date, sort: i + 1, added_at: autoAddedAt(date) } as BaseRow });
      }
    });
    this.write(rows);
  }

  // ───────────── 待安排 ─────────────

  /** 待安排：没结束、只做一次、没日期、今天的我的一天里没有的任务（见 backlog.ts）。 */
  backlog(today: string = this.today()): Task[] {
    // 归档了的项目里的任务不进待安排（Rei 2026-11-05）
    // 置顶的任务每天都在我的一天里，不进待安排（Rei 2026-11-08）
    // 藏起来的自动行（项目关了「出现在我的一天」，Rei 2026-11-22）不算在今天里，任务回到待安排
    // 置顶的、但项目关了「出现在我的一天」的（Rei 2026-12-11）：不在我的一天，照普通任务算
    return backlogTasks(this.scopedTasks().filter((t) => !this.pinnedAt(t) || this.inMutedGroup(t)), this.visibleMyDayRows(today), today);
  }

  /** 过期积压：定了日期、没做完、已经过期的任务，最近过期在上；没到期的不放（见 overdue-backlog.ts，Rei 2026-11-11）。 */
  overdueBacklog(now: Date = this.now(), deviceToday: string = this.today(now)): Task[] {
    // 归档了的项目里的任务不算（Rei 2026-11-05）
    return overdueBacklogTasks(this.scopedTasks(), now, deviceToday);
  }

  /** 待安排里拖动排序：这几件按新顺序重新占用它们原来的那些 sort 值（不影响别的任务的相对顺序）。 */
  reorderBacklog(taskIds: string[]): void {
    const tasks = taskIds.map((id) => this.get('task', id)).filter((t): t is Task => !!t);
    const slots = tasks.map((t) => t.sort).sort((a, b) => a - b);
    // 有重复的 sort 时拉开一点，保证新顺序严格递增
    for (let i = 1; i < slots.length; i++) if (slots[i]! <= slots[i - 1]!) slots[i] = slots[i - 1]! + 1e-6;
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    tasks.forEach((t, i) => {
      if (t.sort !== slots[i]) rows.push({ table: 'task', row: { ...t, sort: slots[i]! } as BaseRow });
    });
    this.write(rows);
  }

  // ───────────── 打卡 ─────────────

  /**
   * 记一条打卡事件。周期键按任务的重复规则从 date 算出。
   * 非重复任务达标后自动标“完成”（并解锁后续）；重复任务只记录周期进度。
   */
  checkIn(taskId: string, kind: CheckInKind, amount = 0, date: string = this.today()): CheckInResult {
    this.beforeCheckIn?.(taskId);
    const task = this.get('task', taskId);
    if (!task) throw new Error(tr('任务不存在'));
    const period_key = periodKeyForTask(task, date);
    const before = this.progress(taskId, date);
    // 达标了不能再加，计数最多加到目标（Rei 2026-11-09，见 checkin.ts capCheckIn）
    const cap = capCheckIn(task.completion_mode, before, kind, amount);
    if (cap.blocked) throw new CheckInMetError();
    amount = cap.amount;
    const event = this.insert('check_in', { task_id: taskId, period_key, kind, amount, at: this.now().toISOString() });
    const progress = this.progress(taskId, date)!;
    let completed: CompleteResult | null = null;
    if (!task.recurrence && progress.met && !before?.met && task.status !== '完成') completed = this.completeTask(taskId);
    else if (!task.recurrence && kind === 'start' && task.status === '待办') this.updateTask(taskId, { status: '进行中' });
    // 打卡这个节点刚达标：正文标题下面的内容存成一条已完成的前置任务（Rei 2026-11-13 05:01）；改小数值退回没达标：撤回刚生成、没动过的那条
    let archived: Task | null = null;
    if (isHabit(task) && progress.met && !before?.met) archived = this.archiveCheckInBody(taskId, period_key);
    else if (isHabit(task) && before?.met && !progress.met) this.retractCheckInArchive(taskId, period_key);
    return { progress, completed, event, archived };
  }

  /**
   * 打卡、撤销打卡之前调（客户端设：把详情里还没存的正文先存下来，免得存档拿到的是旧正文、编辑器之后又把旧正文写回去）。
   */
  beforeCheckIn: ((taskId: string) => void) | null = null;

  /** 本机这次打开后刚生成的存档任务 → 生成完时任务行的 updated_at（撤回只认没被改过的）。 */
  private freshArchives = new Map<string, string>();

  /**
   * 打卡正文存档（Rei 2026-11-13 05:01，checkin-archive.ts）：打卡 taskId 的节点 node 刚达标时调。
   * 正文标题下面有内容（空行、空段落不算）或挂着附件：新建一条普通任务，状态「完成」、完成时间是现在，
   * 正文 = 「标题 · 节点日期」+ 原来标题下面的内容，附件跟着挪过去；项目、类型（内置的置顶 / 收藏 / 紧急 / 重要不抄）、心情照抄；
   * 用 FS 前后关系挂成打卡的前置（前置已完成，打卡照常可开始）。打卡正文只留标题行。没内容什么都不做，返回 null。
   * 日期填今天（逻辑今天，Rei 2026-12-04「打卡有内容达成目标后新建的任务目标日期设为今天」）；一次性补存不填。
   * id 由「打卡 + 节点 + 序号」算（两台设备各自生成也是同一行）；严格模式下打卡锁着就不动。
   */
  private archiveCheckInBody(taskId: string, node: string, opts: { doneAt?: string; firstOnly?: boolean } = {}): Task | null {
    const task = this.get('task', taskId);
    if (!task || this.isLocked(task)) return null;
    const { title, rest } = splitCheckInBody(task.body_md);
    const atts = this.attachmentsOf('task', task.id);
    if (!rest && !atts.length) return null;
    let id = '';
    // 补存只用第 1 条：这个节点已经有过存档（含删掉的墓碑）就不补
    if (opts.firstOnly) {
      const first = checkInArchiveId(task.id, node, 1);
      if (this.tables.task.has(first)) return null;
      id = first;
    }
    for (let n = 1; !id && n <= MAX_ARCHIVES_PER_NODE; n++) {
      const cand = checkInArchiveId(task.id, node, n);
      const cur = this.tables.task.get(cand);
      if (!cur || cur.deleted) {
        id = cand;
        break;
      }
    }
    if (!id) return null;
    const doneAt = opts.doneAt ?? this.now().toISOString();
    this.batch(() => {
      // 先建成待办：严格模式下完成的任务不能再挂类型、前后关系、附件，最后一步才标完成
      this.createTask(
        { id, body_md: archiveBody(title, node, rest), status: '待办', group_id: task.group_id, scheduled_date: opts.firstOnly ? null : this.today(), milestone_id: task.milestone_id ?? null, type_id: null, completion_mode: 'once', mood: task.mood ?? null, created_at: doneAt },
        { joinMyDay: false },
      );
      const cats = this.categoryIdsOfTask(task.id).filter((c) => !isMarkerCategory(c));
      this.setTaskCategories(id, cats);
      const depId = checkInArchiveDepId(id);
      const dep = this.tables.dependency.get(depId);
      this.write([{ table: 'dependency', row: { ...(dep ?? {}), id: depId, pred_id: id, succ_id: task.id, type: 'FS', lag: 0, deleted: false, updated_at: '' } as BaseRow }]);
      if (atts.length) this.write(atts.map((a) => ({ table: 'attachment' as const, row: { ...a, owner_id: id } as BaseRow })));
      this.updateTask(task.id, { body_md: title });
      this.updateTask(id, { status: '完成', done_at: doneAt });
    });
    const out = this.tables.task.get(id) ?? null;
    if (out && !opts.firstOnly) this.freshArchives.set(id, out.updated_at);
    return out;
  }

  /**
   * 打卡正文一次性补存（Rei 2026-11-13 05:30「做一次性补存迁移」）：存档功能上线前，打卡正文里攒着的内容按同样规则补存一次。
   * 每件打卡（没删、没「不再打卡」/ 完成；归档的也算）：最近的节点（今天所在的周期）达标了就存到它，
   * 没达标就看上一个节点（例：每周五打卡，今天周五还没打，上周五打了，就存成上周五那条），达标了存到上一个节点；都没达标不动，等下次达标再搬。
   * 完成时间 = 那个节点达标那一刻（按打卡记录重放），算不出来用节点那天中午。打卡正文清到只剩标题；打卡描述不动。
   * 存档 id 用这个节点的第 1 条（确定 id）：这个节点已经有存档（含删掉的）就不补，多台设备各补一次也是同一行。补的不算「刚生成」，撤销打卡不会撤回它。
   * 返回补出来的任务。只该跑一次：见 backfillCheckInArchivesOnce。
   */
  backfillCheckInArchives(): Task[] {
    const out: Task[] = [];
    const today = this.today();
    const now = this.now();
    this.batch(() => {
      for (const t of [...this.tables.task.values()]) {
        if (t.deleted || !isHabit(t) || isFinished(t.status) || this.drafts.has(t.id)) continue;
        const r = habitRule(t);
        if (!r) continue;
        const { rest } = splitCheckInBody(t.body_md);
        if (!rest && !this.attachmentsOf('task', t.id).length) continue;
        const events = this.checkInsOf(t.id);
        const cur = periodKeyForTask(t, today);
        const prev = periodKeyFor(r, addDays(cur, -1));
        const nodes = prev && prev !== cur ? [cur, prev] : [cur];
        for (const node of nodes) {
          const evs = events.filter((e) => e.period_key === node).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
          if (!evs.length || !computeProgress(t, evs, now).met) continue;
          // 达标那一刻：重放到第几条时第一次达标
          let metAt: string | null = null;
          for (let i = 0; i < evs.length && !metAt; i++) if (computeProgress(t, evs.slice(0, i + 1), new Date(evs[i]!.at)).met) metAt = evs[i]!.at;
          const a = this.archiveCheckInBody(t.id, node, { doneAt: metAt ?? recordDoneAt(node), firstOnly: true });
          if (a) out.push(a);
          break;
        }
      }
    });
    return out;
  }

  /**
   * 补存只做一次（本机标记 meta `checkin_backfill_v1`）。trigger = 'open'：打开时，本机一件打卡都没有（新设备空库）就先不做、不记标记，
   * 等 'sync'：同步拉完一轮后（SyncEngine 调）再做。做完记下标记，以后都不再做（之后打卡正文里写的是下一个节点的内容）。
   */
  async backfillCheckInArchivesOnce(trigger: 'open' | 'sync'): Promise<number> {
    if (await this.adapter.getMeta(CHECKIN_BACKFILL_META)) return 0;
    const hasHabit = [...this.tables.task.values()].some((t) => !t.deleted && isHabit(t));
    if (trigger === 'open' && !hasHabit) return 0;
    let n = 0;
    try {
      n = this.backfillCheckInArchives().length;
    } catch {
      // 补存失败（严格模式等）不挡打开 / 同步；不记标记，下次再试
      return 0;
    }
    await this.adapter.setMeta(CHECKIN_BACKFILL_META, new Date().toISOString());
    await this.flush();
    return n;
  }

  /**
   * 把还没有的收支类别补进来（同步写内存、异步落盘、进 outbox），返回补了的行。已有这个 id 的行（包括墓碑）、库里已有同名的都跳过。
   * 一般走 seedMoneyCategoriesOnce；演示数据直接调它。
   */
  ensureMoneyCategories(): Category[] {
    const add: Category[] = [];
    // 2026-12-07 起：库里已有同名的也补（不再跳过），补完由同名合并把自己建的那个并进固定 id 这行（survivorOrder），
    // 不然像「购物」那样被跳过，收支类别里就缺一个。指向原内置类型的（饮食、玩乐、健康、学习、理财）本机没有那一行也补上。
    for (const def of [...MONEY_CATEGORIES, ...MONEY_KEPT_CATEGORIES]) {
      if (this.tables.category.has(def.id)) continue;
      add.push({ ...def });
    }
    if (!add.length) return add;
    for (const r of add) this.tables.category.set(r.id, r);
    this._version++;
    for (const fn of this.listeners) fn();
    this.pending = this.pending.then(() => this.adapter.applyChanges(add.map((row) => ({ table: 'category' as const, row })))).catch((err) => this.opts.onError?.(err));
    return add;
  }

  /**
   * 收支类别（seed/money-categories.ts）每台设备补一次（Rei 2026-12-06「补充现在的类型，添加收支类别」）：
   * - 'open'：本机已经有自己的数据（任务或自己建的类型）才补；新设备空库先等第一次同步拉完（'sync'），免得拉下来的同名类型被并掉。
   * - 'sync'：SyncEngine 第一次拉完后调；'local'：没登录（不同步）时客户端调。
   * 已有这个 id 的行（包括删掉的墓碑）不补；库里已有同名类型不补那一个。补出来的行用内置戳，任何真改动都比它新。
   * 返回补了几个。
   */
  async seedMoneyCategoriesOnce(trigger: 'open' | 'sync' | 'local'): Promise<number> {
    if (await this.adapter.getMeta(MONEY_CATEGORIES_META)) return 0;
    if (trigger === 'open') {
      const hasData = [...this.tables.task.values()].some((t) => !t.deleted) || [...this.tables.category.values()].some((c) => !c.deleted && !isBuiltinCategory(c.id));
      if (!hasData) return 0;
    }
    const n = this.ensureMoneyCategories().length;
    // 补出来的和库里自己建的同名类型并成一个（固定 id 留下）
    if (n) this.settleCategories();
    await this.adapter.setMeta(MONEY_CATEGORIES_META, new Date().toISOString());
    await this.flush();
    return n;
  }

  /**
   * 合并意思重叠的类型（Rei 2026-12-07 同意，category-overlap.ts / seed/category-overlap.ts）：餐饮 → 饮食、采购 → 购物、娱乐 → 玩乐、
   * 医疗 → 健康、教育 → 学习、理财收益 → 理财、读书 → 书籍、观影 → 影视。先按 id 补齐收支类别（以前因为同名被跳过的这次补上），
   * 再按规则并，最后跑一遍同名合并和引用改写（settleCategories）。被并的打墓碑记 merged_into，任务、项目跟着搬到留下的。
   * 返回并掉了几行。重放安全：再跑一遍是空操作。
   */
  mergeOverlappingCategories(): number {
    this.ensureMoneyCategories();
    const defOf = (id: string): Category | undefined => {
      const d = formerBuiltinCategory(id) ?? MONEY_CATEGORIES.find((c) => c.id === id);
      return d ? { ...d } : undefined;
    };
    const plan = planOverlapMerges([...this.tables.category.values()], defOf);
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    let n = 0;
    for (const m of plan) {
      if (m.survivorChanged) rows.push({ table: 'category', row: m.survivor as BaseRow });
      for (const l of m.losers) rows.push({ table: 'category', row: { ...l, deleted: true, merged_into: m.survivor.id } as BaseRow });
      n += m.losers.length;
    }
    if (rows.length) this.write(rows);
    this.settleCategories();
    return n;
  }

  /**
   * 合并重叠类型每台设备做一次（本机标记 category_overlap_v1）。时机同 seedMoneyCategoriesOnce：
   * 'open' 本机已有自己的数据才做；新设备空库等第一次同步拉完（'sync'）；没登录时客户端调（'local'）。
   */
  async mergeOverlappingCategoriesOnce(trigger: 'open' | 'sync' | 'local'): Promise<number> {
    if (await this.adapter.getMeta(CATEGORY_OVERLAP_META)) return 0;
    if (trigger === 'open') {
      const hasData = [...this.tables.task.values()].some((t) => !t.deleted) || [...this.tables.category.values()].some((c) => !c.deleted && !isBuiltinCategory(c.id));
      if (!hasData) return 0;
    }
    const n = this.mergeOverlappingCategories();
    await this.adapter.setMeta(CATEGORY_OVERLAP_META, new Date().toISOString());
    await this.flush();
    return n;
  }

  /**
   * 节点达标被撤销（撤销上一次、改小数值）时调：这个节点最后生成的那条存档，要是本机刚生成、之后没被改过，
   * 就撤回——内容接回打卡正文末尾、附件挪回去、那条任务和前后关系删掉。改过的、别的设备生成的、重新打开过的都不动。
   */
  private retractCheckInArchive(taskId: string, node: string): void {
    let last: Task | undefined;
    for (let n = 1; n <= MAX_ARCHIVES_PER_NODE; n++) {
      const cur = this.tables.task.get(checkInArchiveId(taskId, node, n));
      if (!cur) break;
      if (!cur.deleted) last = cur;
    }
    if (!last || this.freshArchives.get(last.id) !== last.updated_at) return;
    const archive = last;
    const task = this.get('task', taskId);
    if (!task || this.isLocked(task)) return;
    const { rest } = splitCheckInBody(archive.body_md);
    this.batch(() => {
      // 任务行的墓碑先写：严格模式下它是完成的（锁着），删掉以后挂在它身上的行才能动
      this.remove('task', archive.id);
      this.remove('dependency', checkInArchiveDepId(archive.id));
      this.setTaskCategories(archive.id, []);
      const atts = this.attachmentsOf('task', archive.id);
      if (atts.length) this.write(atts.map((a) => ({ table: 'attachment' as const, row: { ...a, owner_id: taskId } as BaseRow })));
      const cur = this.get('task', taskId)!;
      const body = restoreCheckInBody(cur.body_md, rest);
      if (body !== cur.body_md) this.updateTask(taskId, { body_md: body });
    });
    this.freshArchives.delete(archive.id);
  }

  /**
   * 计数里最后一次加量（这个周期、没撤销过的 add 事件）；没有是 undefined。
   * 「撤销上一次」用它。
   */
  lastCountAdd(taskId: string, date: string = this.today()): TableMap['check_in'] | undefined {
    const task = this.get('task', taskId);
    if (!task) return undefined;
    const key = periodKeyForTask(task, date);
    let last: TableMap['check_in'] | undefined;
    for (const e of this.list('check_in')) {
      if (e.task_id !== taskId || e.period_key !== key || e.kind !== 'add') continue;
      if (!last || e.at > last.at || (e.at === last.at && e.id > last.id)) last = e;
    }
    return last;
  }

  /**
   * 撤销一条打卡事件（打墓碑，同步到别的设备也撤销）。
   * 只做一次的任务：因为这条才完成的，撤销后不再达标就改回待办。返回撤销后的进度。
   */
  undoCheckIn(eventId: string): Progress | null {
    const e = this.get('check_in', eventId);
    if (!e) return null;
    this.beforeCheckIn?.(e.task_id);
    const task = this.get('task', e.task_id);
    const of = () => this.list('check_in').filter((x) => x.task_id === e.task_id && x.period_key === e.period_key);
    const wasMet = task ? computeProgress(task, of(), this.now()).met : false;
    this.remove('check_in', eventId);
    if (!task) return null;
    const progress = computeProgress(task, of(), this.now());
    if (!task.recurrence && task.status === '完成' && !progress.met) this.reopenTask(task.id);
    // 打卡退回没达标：刚生成、没动过的正文存档撤回（Rei 2026-11-13，见 retractCheckInArchive）
    if (isHabit(task) && wasMet && !progress.met) this.retractCheckInArchive(task.id, e.period_key);
    return progress;
  }

  // ───────────── 跳过这一次 ─────────────

  /** 打卡 date 所在的这一次跳过了吗（Rei 2026-12-13，规则见 checkin.ts periodSkipped）。不是打卡就是 false。 */
  isCheckInSkipped(taskId: string, date: string = this.today()): boolean {
    const t = this.tables.task.get(taskId);
    if (!t || t.deleted || !isHabit(t)) return false;
    const key = periodKeyForTask(t, date);
    const evs = this.checkInsOf(taskId).filter((c) => c.period_key === key);
    return evs.some((c) => c.kind === 'skip') && periodSkipped(t, evs, this.now());
  }

  /** 能跳过 date 所在的这一次吗（checkin.ts canSkipPeriod：打卡、没结束、没归档、没达标、没跳过、计时没在走）。 */
  canSkipCheckIn(taskId: string, date: string = this.today()): boolean {
    const t = this.tables.task.get(taskId);
    return !!t && canSkipPeriod(t, this.checkInsOf(taskId), date, this.now());
  }

  /**
   * 跳过 date 所在的这一次（Rei 2026-12-13「打卡重复任务可以跳过这次打卡」）：追加一条 kind = 'skip' 的打卡事件。
   * 这一次不算完成也不算漏打（连续次数不断），从我的一天消失；下一次照常。之后又打卡，跳过自动作废。
   * 不能跳过时什么都不写，返回 null；否则返回那条事件（撤销用 unskipCheckIn）。
   */
  skipCheckIn(taskId: string, date: string = this.today()): TableMap['check_in'] | null {
    const t = this.tables.task.get(taskId);
    if (!t || !this.canSkipCheckIn(taskId, date)) return null;
    return this.insert('check_in', { task_id: taskId, period_key: periodKeyForTask(t, date), kind: 'skip', amount: 0, at: this.now().toISOString() });
  }

  /** 撤销跳过：这一次的 skip 事件都打墓碑（同步到别的设备也撤销）。返回打了几条。 */
  unskipCheckIn(taskId: string, date: string = this.today()): number {
    const t = this.tables.task.get(taskId);
    if (!t) return 0;
    const key = periodKeyForTask(t, date);
    const rows = this.checkInsOf(taskId)
      .filter((c) => c.period_key === key && c.kind === 'skip')
      .map((c) => ({ table: 'check_in' as TableName, row: { ...c, deleted: true } as BaseRow }));
    this.write(rows);
    return rows.length;
  }

  // ───────────── 人物 ─────────────

  linkPerson(taskId: string, personId: string): void {
    personId = this.resolvePersonId(personId) ?? personId;
    if (this.list('task_person').some((x) => x.task_id === taskId && (this.resolvePersonId(x.person_id) ?? x.person_id) === personId)) return;
    this.insert('task_person', { task_id: taskId, person_id: personId });
  }

  unlinkPerson(taskId: string, personId: string): void {
    for (const x of this.list('task_person')) if (x.task_id === taskId && (x.person_id === personId || this.resolvePersonId(x.person_id) === personId)) this.remove('task_person', x.id);
  }

  peopleOf(taskId: string): TableMap['person'][] {
    const ids = new Set(this.list('task_person').filter((x) => x.task_id === taskId).map((x) => this.resolvePersonId(x.person_id) ?? x.person_id));
    // “人物”类型的人物字段也算关联
    const task = this.get('task', taskId);
    const type = this.get('task_type', task?.type_id);
    for (const f of type?.fields ?? []) {
      const v = task?.type_data[f.key];
      if (f.kind === 'person' && typeof v === 'string') ids.add(this.resolvePersonId(v) ?? v);
    }
    return [...ids].map((id) => this.get('person', id)).filter((p): p is TableMap['person'] => !!p);
  }

  tasksOfPerson(personId: string): Task[] {
    return this.tasks().filter((t) => this.peopleOf(t.id).some((p) => p.id === personId));
  }

  // ───────────── 偏好（同步） ─────────────

  /** 同步的偏好值（没设过是 undefined）。 */
  pref(key: string): FieldValue | undefined {
    const row = this.get('pref', prefId(key));
    return row ? row.value : undefined;
  }

  /** 设偏好（同一个 key 各设备同一行，LWW）；值没变不写。 */
  setPref(key: string, value: FieldValue): void {
    const id = prefId(key);
    const cur = this.get('pref', id);
    if (cur && JSON.stringify(cur.value) === JSON.stringify(value)) return;
    if (this.raw('pref', id)) this.update('pref', id, { value, deleted: false });
    else this.insert('pref', { id, key, value });
  }

  // ───────────── 使用场景（Rei 2026-12-13，scenarios.ts / docs/SCENARIOS.md） ─────────────

  /** 这台设备现在用的场景 id（null = 全部，不筛选）。只在内存，界面启动时从本机设置给进来。 */
  private scenarioId: string | null = null;
  private scenarioCache: { version: number; id: string | null; scenario: Scenario | null } | null = null;

  /** 自建场景，按建的先后。 */
  scenarios(): Scenario[] {
    return scenariosOf(this.list('pref'));
  }

  scenarioById(id: string | null | undefined): Scenario | null {
    if (!id) return null;
    const row = this.get('pref', prefId(SCENARIO_PREF_PREFIX + id));
    return row ? parseScenario(row.key, row.value) : null;
  }

  /** 新建场景，返回它（名字空返回 null）。默认什么都不选、显示没项目的任务；颜色不给就按 id 挑，图标默认 folder。 */
  createScenario(name: string, init: ScenarioPatch = {}): Scenario | null {
    const n = normalizeScenarioName(name);
    if (!n) return null;
    const id = SCENARIO_ID_PREFIX + uuidv7();
    this.setPref(SCENARIO_PREF_PREFIX + id, scenarioValue({ groups: [], categories: [], ungrouped: true, ...init, name: n }));
    return this.scenarioById(id);
  }

  /** 改场景（名字、项目、类型、开关、颜色、图标）；名字改成空的不改名。 */
  updateScenario(id: string, patch: ScenarioPatch): Scenario | null {
    const cur = this.scenarioById(id);
    if (!cur) return null;
    const name = patch.name !== undefined ? normalizeScenarioName(patch.name) || cur.name : cur.name;
    this.setPref(SCENARIO_PREF_PREFIX + id, scenarioValue({ ...cur, ...patch, name }));
    return this.scenarioById(id);
  }

  /** 删场景：偏好行打墓碑（照常同步）。正在用它的设备退回「全部」。 */
  deleteScenario(id: string): void {
    const pid = prefId(SCENARIO_PREF_PREFIX + id);
    if (this.get('pref', pid)) this.remove('pref', pid);
  }

  /** 换场景（null / 'all' = 全部）。不写库，只换筛选；界面跟着刷新。 */
  setScenario(id: string | null): void {
    const next = id && id !== ALL_SCENARIO_ID ? id : null;
    if (next === this.scenarioId) return;
    this.scenarioId = next;
    this._version++;
    for (const fn of this.listeners) fn();
  }

  /** 现在用的场景；没设、是「全部」、或场景已经删了，都是 null（不筛选）。 */
  currentScenario(): Scenario | null {
    const c = this.scenarioCache;
    if (c && c.version === this._version && c.id === this.scenarioId) return c.scenario;
    const scenario = this.scenarioById(this.scenarioId);
    this.scenarioCache = { version: this._version, id: this.scenarioId, scenario };
    return scenario;
  }

  /** 任务在现在的场景里吗（规则见 scenarios.ts scenarioIncludes）。没在筛选时都算。 */
  inScenario(task: Pick<Task, 'id' | 'group_id' | 'category_id'>): boolean {
    const s = this.currentScenario();
    if (!s) return true;
    return scenarioIncludes(s, { group_id: task.group_id ?? null, categoryIds: s.categories.length ? this.categoryIdsOfTask(task) : [] }, this.resolveCat);
  }

  /** activeTasks() 再按现在的场景筛一遍。等待安排、积压、日历、打卡、倒数日、已完成这些列表用它；提醒照旧用 activeTasks()。 */
  scopedTasks(): Task[] {
    const all = this.activeTasks();
    return this.currentScenario() ? all.filter((t) => this.inScenario(t)) : all;
  }

  /**
   * 场景里能看见的项目 id（null = 不筛选，全都看得见）：场景选中的，加上有任务因为类型命中而显示的项目。
   * 项目列表、侧栏置顶的项目、搜索里的项目用它。
   */
  scenarioGroupIds(): Set<string> | null {
    const s = this.currentScenario();
    if (!s) return null;
    const out = new Set(s.groups);
    if (s.categories.length) for (const t of this.list('task')) if (t.group_id && !out.has(t.group_id) && this.inScenario(t)) out.add(t.group_id);
    return out;
  }

  /** 场景里新建任务、又没说放哪儿时带上的项目或类型（代定，scenarios.ts scenarioNewTaskGroup）。没在筛选、或开着「显示没项目的任务」时是空的。 */
  scenarioNewTaskDefaults(): { group_id?: string; category_id?: string } {
    const s = this.currentScenario();
    const alive = (id: string) => {
      const g = this.get('group', id);
      return !!g && !isGroupArchived(g);
    };
    const g = scenarioNewTaskGroup(s, alive);
    if (g) return { group_id: g };
    const c = scenarioNewTaskCategory(s, alive, (id) => {
      const r = this.resolveCat(id);
      return !!r && !!this.get('category', r);
    });
    const rc = c ? this.resolveCat(c) : null;
    return rc ? { category_id: rc } : {};
  }

  // ───────────── 一天从几点开始 ─────────────

  /** 「一天从几点开始」（同步的偏好 journal.day_start，默认 5 点；Rei 2026-11-13 起全局生效）。 */
  dayStart(): number {
    return normalizeDayStart(this.pref(DAY_START_PREF));
  }

  /** 逻辑今天：还没到开始时间就算前一天。我的一天、过期、日历、项目、打卡、倒数日、日记都用它。 */
  today(now: Date = this.now()): string {
    return logicalToday(now, null, this.dayStart());
  }

  /** 某个时刻算哪一天（按开始时间）。 */
  dayOf(at: Date | number | string): string {
    return dayOf(at, null, this.dayStart());
  }

  // ───────────── 日记 ─────────────

  /** 「一天从几点开始」（旧名，同 dayStart）。 */
  journalDayStart(): number {
    return this.dayStart();
  }

  /** 「今天的日记」是哪天（按「一天从几点开始」）。 */
  journalToday(now: Date = this.now()): string {
    return journalToday(now, this.journalDayStart());
  }

  /** 那天的日记（没写过 / 删了是 undefined）。 */
  journalOf(date: string): JournalEntry | undefined {
    return isDateKey(date) ? this.get('journal_entry', journalEntryId(date)) : undefined;
  }

  /**
   * 写那天的日记（正文和 / 或心情）。没有就建（同一天总是同一行，删过的墓碑翻回来）；将来的日子抛 FutureJournalError。
   * 什么都没变不写；新的一天正文空、没心情也不建。base_at：上一版是别的设备写的就记它，自己写的沿用它的 base_at。
   */
  setJournal(date: string, patch: { body_md?: string; mood?: MoodId | string | null }): JournalEntry | undefined {
    if (!isDateKey(date)) throw new Error(tr('没有这一天'));
    if (!canWriteJournal(date, this.journalToday())) throw new FutureJournalError();
    const id = journalEntryId(date);
    const cur = this.tables.journal_entry.get(id);
    const alive = cur && !cur.deleted ? cur : undefined;
    const body = patch.body_md ?? alive?.body_md ?? '';
    const mood = patch.mood !== undefined ? patch.mood : (alive?.mood ?? null);
    if (alive && alive.body_md === body && alive.mood === mood) return alive;
    if (!alive && !body.trim() && !mood) return undefined;
    const base = this.journalBaseOf(id);
    const row: JournalEntry = {
      id,
      updated_at: '',
      deleted: false,
      date,
      body_md: body,
      mood,
      base_at: base ?? null,
      created_at: alive?.created_at ?? this.now().toISOString(),
    };
    this.write([{ table: 'journal_entry', row }]);
    return this.tables.journal_entry.get(id);
  }

  /** 确保那天有一行日记（加附件时用：附件挂在日记 id 上，导出要靠这一行认出日期）。将来的日子抛 FutureJournalError。 */
  ensureJournal(date: string): JournalEntry {
    if (!isDateKey(date)) throw new Error(tr('没有这一天'));
    const cur = this.journalOf(date);
    if (cur) return cur;
    if (!canWriteJournal(date, this.journalToday())) throw new FutureJournalError();
    const id = journalEntryId(date);
    const row: JournalEntry = { id, updated_at: '', deleted: false, date, body_md: '', mood: null, base_at: this.journalBaseOf(id), created_at: this.now().toISOString() };
    this.write([{ table: 'journal_entry', row }]);
    return this.tables.journal_entry.get(id)!;
  }

  /** 改这一行日记时该记的 base_at：上一版是别的设备写的就是它，自己写的沿用它的 base_at，没有就是 null。 */
  journalBaseOf(id: string): string | null {
    const cur = this.tables.journal_entry.get(id);
    if (!cur) return null;
    return parseHlc(cur.updated_at).deviceId === this.deviceId ? (cur.base_at ?? null) : cur.updated_at;
  }

  /** 删掉那天的日记（墓碑），连同挂在上面的附件。 */
  deleteJournal(date: string): void {
    if (!isDateKey(date)) return;
    const id = journalEntryId(date);
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    const cur = this.tables.journal_entry.get(id);
    if (cur && !cur.deleted) rows.push({ table: 'journal_entry', row: { ...cur, deleted: true } });
    for (const a of this.list('attachment')) if (a.owner_type === 'journal' && a.owner_id === id) rows.push({ table: 'attachment', row: { ...a, deleted: true } });
    if (rows.length) this.write(rows);
  }

  // ───────────── 日记 Feed 流（Rei 2026-10-28） ─────────────

  /** 全部日记条目（没删的、不是任务评论的），新的在前。 */
  journalPosts(): JournalPost[] {
    return sortPosts(this.diaryPosts());
  }

  /** 日记页、日记搜索、导出用的条目：去掉任务评论（task_id 有值的），不排序。 */
  diaryPosts(): JournalPost[] {
    return this.list('journal_post').filter((p) => !p.task_id);
  }

  /** 这件任务的评论（没删的），新的在前（docs/JOURNAL.md「任务评论」）。 */
  taskComments(taskId: string): JournalPost[] {
    return sortPosts(this.list('journal_post').filter((p) => p.task_id === taskId));
  }

  /**
   * 有没删评论的任务 id。按版本缓存；内容没变就还是同一个 Set，
   * 列表（React Aria GridList 的 dependencies）拿它当依赖，评论增删时行才重画，别的改动不连带。
   */
  commentedTaskIds(): ReadonlySet<string> {
    if (this.commentedCache?.version !== this._version) {
      const ids = new Set<string>();
      for (const p of this.list('journal_post')) if (p.task_id) ids.add(p.task_id);
      const old = this.commentedCache?.value;
      const same = !!old && old.size === ids.size && [...ids].every((id) => old.has(id));
      this.commentedCache = { version: this._version, value: same ? old! : ids };
    }
    return this.commentedCache.value;
  }

  /** 这件任务有没有没删的评论（列表每行都问，走 commentedTaskIds 的缓存）。 */
  hasTaskComments(taskId: string): boolean {
    return this.commentedTaskIds().has(taskId);
  }

  /** 全部任务评论（没删的），搜索用。 */
  allTaskComments(): JournalPost[] {
    return this.list('journal_post').filter((p) => !!p.task_id);
  }

  /**
   * 发一条：算在「今天」（按「一天从几点开始」），id 随机。正文、心情、图片都没有就不发（返回 undefined）；
   * images 是跟着这条要挂的图片张数（附件在发出去以后再挂到 post.id 上）。
   * 发了就不能改正文和心情（write 里拦着），只能 deleteJournalPost。
   */
  addJournalPost(input: { body_md: string; mood?: MoodId | string | null; images?: number; /** 挂到这件任务上，发的是评论 */ task_id?: string | null }): JournalPost | undefined {
    const body = input.body_md.replace(/\s+$/, '');
    const mood = input.mood || null;
    if (!canSendPost(body, mood, input.images ?? 0)) return undefined;
    const now = this.now();
    const taskId = input.task_id ?? null;
    // 评论只能挂在还在的任务上
    if (taskId && !this.get('task', taskId)) return undefined;
    const row: JournalPost = { id: uuidv7(now.getTime()), updated_at: '', deleted: false, day: this.journalToday(now), body_md: body, mood, created_at: now.toISOString(), task_id: taskId };
    this.write([{ table: 'journal_post', row }]);
    return this.tables.journal_post.get(row.id);
  }

  /** 删一条（墓碑，会同步）。返回删之前那条，撤销时交给 restoreJournalPost。 */
  deleteJournalPost(id: string): JournalPost | undefined {
    const cur = this.get('journal_post', id);
    if (!cur) return undefined;
    this.write([{ table: 'journal_post', row: { ...cur, deleted: true } }]);
    return cur;
  }

  /** 撤销删除：墓碑翻回来（新的 HLC，比墓碑新，别的设备也跟着恢复）。 */
  restoreJournalPost(id: string): JournalPost | undefined {
    const cur = this.tables.journal_post.get(id);
    if (!cur || !cur.deleted) return cur && !cur.deleted ? cur : undefined;
    this.write([{ table: 'journal_post', row: { ...cur, deleted: false } }]);
    return this.tables.journal_post.get(id);
  }

  /**
   * 这条日记的附件。新发的条目（Rei 2026-10-29 日记也能加图片附件）挂在条目自己的 id 上（owner_type 'journal'，owner_id = post.id）；
   * 旧日记转来的条目，旧日记上的附件跟着它显示（只看第 0 条：正文那条）。
   */
  attachmentsOfPost(post: Pick<JournalPost, 'id'>): Attachment[] {
    const own = this.attachmentsOf('journal', post.id);
    const entryId = entryIdOfPost(post.id);
    if (!entryId || !post.id.endsWith('-000000000000')) return own;
    return [...this.attachmentsOf('journal', entryId), ...own];
  }

  /** 这条日记的附件挂在哪个 id 上：旧日记转来、带着旧附件的那条用旧日记的 id，其余用条目自己的 id。 */
  postAttachmentOwnerId(post: Pick<JournalPost, 'id'>): string {
    const entryId = entryIdOfPost(post.id);
    if (entryId && post.id.endsWith('-000000000000') && this.attachmentsOf('journal', entryId).length) return entryId;
    return post.id;
  }

  private assertPostUnchanged(next: JournalPost) {
    const cur = this.tables.journal_post.get(next.id);
    if (!cur) return;
    // 旧 data: 图片搬到 R2（replaceDataImage）：正文只是把那段地址换掉，别的一个字没动，放行
    const rw = this.imageRewrite;
    if (rw && next.body_md === replaceDataUrl(cur.body_md, rw.from, rw.to) && (cur.mood ?? null) === (next.mood ?? null) && cur.day === next.day && cur.created_at === next.created_at) return;
    if (cur.body_md !== next.body_md || (cur.mood ?? null) !== (next.mood ?? null) || cur.day !== next.day || cur.created_at !== next.created_at || (cur.task_id ?? null) !== (next.task_id ?? null)) throw new JournalPostLockedError();
  }

  /** 这批改动碰到的旧日记：旧表的行本身，或挂在旧日记上的附件。 */
  private touchedEntries(changes: readonly Change[]): JournalEntry[] {
    const out = new Map<string, JournalEntry>();
    for (const c of changes) {
      if (c.table === 'journal_entry') out.set(c.row.id, c.row as JournalEntry);
      else if (c.table === 'attachment' && (c.row as Attachment).owner_type === 'journal') {
        const e = this.tables.journal_entry.get((c.row as Attachment).owner_id);
        if (e) out.set(e.id, e);
      }
    }
    return [...out.values()];
  }

  /** 旧的一天一篇要写进 journal_post 的行（直接改内存，调用方落盘）。 */
  private journalMigrationRows(entries: readonly JournalEntry[]): Change[] {
    const attached = new Set<string>();
    for (const a of this.tables.attachment.values()) if (!a.deleted && a.owner_type === 'journal') attached.add(a.owner_id);
    const out: Change[] = [];
    for (const e of entries) {
      for (const row of planJournalMigration(e, (id) => this.tables.journal_post.get(id), attached.has(e.id))) {
        this.tables.journal_post.set(row.id, row);
        out.push({ table: 'journal_post', row });
      }
    }
    return out;
  }

  /** 旧日记转成条目并落盘（不进 outbox）。打开时、本机写了旧表时用。 */
  private adoptJournalEntries(entries: readonly JournalEntry[]) {
    const rows = this.journalMigrationRows(entries);
    if (!rows.length) return;
    this._version++;
    for (const fn of this.listeners) fn();
    this.pending = this.pending.then(() => this.adapter.applyRemoteChanges(rows)).catch((err) => this.opts.onError?.(err));
  }

  // ───────────── 附件 ─────────────

  /** 挂在这件任务 / 这篇日记上的附件（按添加时间）。旧日记的 owner_id 是 journalEntryId(date)，新日记条目是 post.id。 */
  attachmentsOf(ownerType: AttachmentOwnerType, ownerId: string): Attachment[] {
    return sortAttachments(this.list('attachment').filter((a) => a.owner_type === ownerType && a.owner_id === ownerId));
  }

  /** 加一个附件（文件还没传上去时 r2_key / thumb_key 为 null，传好后用 setAttachmentFile 填上）。 */
  addAttachment(input: {
    owner_type: AttachmentOwnerType;
    owner_id: string;
    file_name: string;
    mime: string;
    size: number;
    width?: number | null;
    height?: number | null;
    r2_key?: string | null;
    thumb_key?: string | null;
    id?: string;
  }): Attachment {
    return this.insert('attachment', {
      ...(input.id ? { id: input.id } : {}),
      owner_type: input.owner_type,
      owner_id: input.owner_id,
      file_name: safeFileName(input.file_name),
      mime: input.mime || 'application/octet-stream',
      size: Math.max(0, Math.round(input.size)),
      r2_key: input.r2_key ?? null,
      thumb_key: input.thumb_key ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      created_at: this.now().toISOString(),
    });
  }

  /** 上传好了：记下 R2 的 key（附件已删就不动）。 */
  setAttachmentFile(id: string, keys: { r2_key: string; thumb_key?: string | null }): Attachment | undefined {
    const cur = this.get('attachment', id);
    if (!cur) return undefined;
    // thumb_key 不传 = 不动；传 null = 去掉缩略图（云端缩略图清掉了、本机又生成不出来，网格退回用原图）
    return this.update('attachment', id, { r2_key: keys.r2_key, thumb_key: keys.thumb_key === undefined ? cur.thumb_key : keys.thumb_key });
  }

  /** 改名（没写扩展名时补回原来的）；空名字不改，返回 undefined。 */
  renameAttachment(id: string, name: string): Attachment | undefined {
    const cur = this.get('attachment', id);
    if (!cur) return undefined;
    const next = renamedFileName(cur.file_name, name);
    if (!next) return undefined;
    if (next === cur.file_name) return cur;
    return this.update('attachment', id, { file_name: next });
  }

  /** 删附件（墓碑；提示里的「撤销」用 restoreAttachment）。 */
  removeAttachment(id: string): void {
    this.remove('attachment', id);
  }

  /** 撤销删除。 */
  restoreAttachment(id: string): Attachment | undefined {
    const cur = this.raw('attachment', id);
    if (!cur) return undefined;
    if (!cur.deleted) return cur;
    this.write([{ table: 'attachment', row: { ...cur, deleted: false } }]);
    return this.get('attachment', id);
  }

  // ───────────── 类型（统一的分类，见 categories.ts） ─────────────

  /** 类型按显示顺序；默认不含「不显示」的。并掉的（墓碑）不在里面。 */
  categories(includeHidden = false): Category[] {
    return sortCategories(this.list('category').filter((c) => !c.merged_into && (includeHidden || !c.hidden)));
  }

  /** 一个类型（顺着合并找到留下的那个；不显示的也返回，挂着的照常显示）。 */
  category(id: string | null | undefined): Category | undefined {
    const rid = resolveCategoryId((x) => this.tables.category.get(x), id);
    return this.get('category', rid);
  }

  /** 任务挂的类型。 */
  categoryOf(task: Pick<Task, 'category_id'> | null | undefined): Category | undefined {
    return this.category(task?.category_id);
  }

  /**
   * 选择器第一屏（方案 C，Rei 2026-10-28）：常用的全放上，不足 n 个时按 pickerCategories 的顺序（最近用过的在前）补齐。
   * 不显示的不在里面。
   */
  frequentCategories(n = 6): Category[] {
    const all = this.pickerCategories();
    const pinned = this.frequentCategoryIds().filter((id) => all.some((c) => c.id === id)).length;
    return all.slice(0, Math.max(n, pinned));
  }

  /** 选择器里全部能选的类型，按顺序：常用的在前，其余按最近用过，没用过的按默认组（category-prefs.ts orderPickerCategories）。 */
  pickerCategories(): Category[] {
    return orderPickerCategories(this.categories(), this.frequentCategoryIds(), this.categoryLastUsed(), this.categoryGroupOverrides());
  }

  /** 每个类型最近一次用到的时间（任务创建、打卡记录里最晚的；顺着合并算到留下的那个）。 */
  categoryLastUsed(): Map<string, string> {
    return categoryLastUsed(
      this.list('task').map((t) => ({ id: t.id, categories: this.categoryIdsOfTask(t), created_at: t.created_at })),
      this.list('check_in'),
    );
  }

  /** 标成「常用」的类型 id（同步偏好 category.frequent，按设成常用的先后）。内置类型不算（老客户端设过也不算）。 */
  frequentCategoryIds(): string[] {
    // 并掉的类型顺着 merged_into 算到留下的那个（合并重叠类型后，常用的「餐饮」就是常用的「饮食」）
    const ids = frequentCategoryIds(this.pref(CATEGORY_FREQUENT_PREF)).map((id) => this.resolveCat(id) ?? id);
    return [...new Set(ids)].filter((id) => !isBuiltinCategory(id));
  }

  /** 常用 / 普通 / 不显示。内置类型永远是普通。 */
  categoryState(id: string): CategoryState {
    const c = this.category(id);
    if (!c || isBuiltinCategory(c)) return 'normal';
    return categoryStateOf(c, this.frequentCategoryIds());
  }

  /** 内置类型（置顶、收藏、紧急、重要）锁定，什么都不能改（Rei 2026-11-12 04:20 / 04:41）。界面用它决定只读。 */
  isCategoryLocked(id: string | null | undefined): boolean {
    return isBuiltinCategory(this.category(id)?.id ?? id ?? null);
  }

  /**
   * 改档：常用（显示 + 进常用列表）、普通（显示、出常用列表）、不显示（hidden = true、出常用列表）。返回改之前的档（撤销用）。
   * 内置类型不改，原样返回它的档。
   */
  setCategoryState(id: string, state: CategoryState): CategoryState {
    const prev = this.categoryState(id);
    const c = this.get('category', id);
    if (!c || isBuiltinCategory(c)) return prev;
    const hidden = state === 'hidden';
    if (c.hidden !== hidden) this.update('category', id, { hidden });
    const ids = this.frequentCategoryIds();
    const next = withCategoryState(ids, id, state);
    if (next.join() !== ids.join()) this.setPref(CATEGORY_FREQUENT_PREF, next);
    return prev;
  }

  /**
   * 每个类型改过的分组（没改过的不在里面，按默认组）：内置组来自偏好 category.groups，
   * 自建组来自 category.custom_group_of（只认还在的自建组，优先于前者）。
   */
  categoryGroupOverrides(): Map<string, CategoryGroupId> {
    const m: Map<string, CategoryGroupId> = categoryGroupOverrides(this.pref(CATEGORY_GROUP_PREF));
    const alive = new Set(this.customCategoryGroups().map((g) => g.id));
    for (const [id, gid] of customGroupAssignments(this.pref(CUSTOM_GROUP_OF_PREF))) if (alive.has(gid)) m.set(id, gid);
    // 内置类型固定在「内置」组（Rei 2026-11-12 07:20；老客户端给它换过组也不算，见 categoryGroupOf）
    for (const c of BUILTIN_CATEGORIES) m.delete(c.id);
    return m;
  }

  /** 类型在哪个分组（内置类型固定「内置」组；原来内置的默认见 seed，自定义的默认「其他」）。 */
  categoryGroup(id: string): CategoryGroupId {
    return categoryGroupOf(id, this.categoryGroupOverrides());
  }

  /** 换分组：内置组存偏好 category.groups，自建组存 category.custom_group_of（两边只留一处）。内置类型不能换，别的类型也换不进「内置」组。 */
  setCategoryGroup(id: string, group: CategoryGroupId): void {
    if (isBuiltinCategory(id) || isBuiltinCategoryGroup(group)) return;
    if (isCategoryGroup(group)) {
      this.setPref(CATEGORY_GROUP_PREF, withCategoryGroup(this.pref(CATEGORY_GROUP_PREF), id, group));
      const cur = this.pref(CUSTOM_GROUP_OF_PREF);
      if (customGroupAssignments(cur).has(id)) this.setPref(CUSTOM_GROUP_OF_PREF, withCustomGroupAssignment(cur, id, null));
      return;
    }
    if (!this.customCategoryGroups().some((g) => g.id === group)) return;
    this.setPref(CUSTOM_GROUP_OF_PREF, withCustomGroupAssignment(this.pref(CUSTOM_GROUP_OF_PREF), id, group));
  }

  /** 自己建的分组，按建的先后（每组一行偏好 category.custom_group.<组 id>）。 */
  customCategoryGroups(): CustomCategoryGroup[] {
    return customCategoryGroups(this.list('pref'));
  }

  /** 全部分组的 id，按显示顺序：内置前七组、自建组、「其他」、「内置」（固定组，只放内置类型；选分组的下拉里不出它）。 */
  categoryGroupIds(): CategoryGroupId[] {
    return categoryGroupOrder(this.customCategoryGroups());
  }

  /** 自建分组的名字（内置组、不认识的 id 返回 undefined，界面自己翻译内置组）。 */
  customCategoryGroupName(gid: string): string | undefined {
    return this.customCategoryGroups().find((g) => g.id === gid)?.name;
  }

  /**
   * 新建分组，返回组 id。名字和已有分组（内置组中文名、自建组）一样时不新建，返回那一组的 id；名字空返回 null。
   * 界面要先按当前语言的名字判断同名（groupCreateName），这里只兜底。
   */
  createCategoryGroup(name: string): CategoryGroupId | null {
    const n = name.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!n) return null;
    const key = normGroupName(n);
    // 「内置」是固定组的名字，不能自己建同名的（也不能借这个名字把类型换进内置组）
    if (key === normGroupName(BUILTIN_CATEGORY_GROUP_ZH)) return null;
    const builtin = CATEGORY_GROUPS.find((g) => normGroupName(CATEGORY_GROUP_ZH[g]) === key);
    if (builtin) return builtin;
    const same = this.customCategoryGroups().find((g) => normGroupName(g.name) === key);
    if (same) return same.id;
    const gid = CUSTOM_GROUP_ID_PREFIX + uuidv7();
    this.setPref(CUSTOM_GROUP_PREF_PREFIX + gid, n);
    return gid;
  }

  /** 类型上移 / 下移一位（含不显示的一起排）；只改 sort，id 不变。 */
  moveCategory(id: string, delta: -1 | 1): void {
    const all = this.categories(true);
    const i = all.findIndex((c) => c.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= all.length) return;
    const order = all.map((c) => c.id);
    [order[i], order[j]] = [order[j]!, order[i]!];
    this.reorderCategories(order);
  }

  /** 按给的顺序重新编号 1..n（拖动排序用）；只写顺序真变了的行。 */
  reorderCategories(order: readonly string[]): void {
    const rows = order
      .map((cid, k) => ({ cur: this.get('category', cid), sort: k + 1 }))
      .filter((x): x is { cur: Category; sort: number } => !!x.cur && x.cur.sort !== x.sort && !isBuiltinCategory(x.cur))
      .map(({ cur, sort }) => ({ table: 'category' as const, row: { ...cur, sort } as BaseRow }));
    this.write(rows);
  }

  /** 名字被别的类型占了没有（改名 / 新建前查，同名不让建第二个）。 */
  categoryNameTaken(name: string, exceptId?: string): Category | undefined {
    return categoryNameTaken(this.list('category'), name, exceptId);
  }

  /** 新建类型；同名的已经有了就用那个（不显示的会重新显示）。 */
  createCategory(name: string, icon = DEFAULT_CATEGORY_ICON, color = DEFAULT_CATEGORY_COLOR): Category {
    const n = name.trim();
    const taken = this.categoryNameTaken(n);
    if (taken) return taken.hidden ? this.update('category', taken.id, { hidden: false }) : taken;
    const sort = this.list('category').reduce((m, c) => Math.max(m, c.sort), 0) + 1;
    return this.insert('category', { name: n, icon, color, builtin: false, hidden: false, sort, merged_into: null, note: '' });
  }

  /** 改名 / 颜色 / 图标 / 不显示。改成别的类型已经用的名字时不改名，返回 false。内置类型（置顶、收藏、紧急、重要）不能改，返回 false。 */
  updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'hidden' | 'note'>>): boolean {
    const cur = this.get('category', id);
    if (!cur || isBuiltinCategory(cur)) return false;
    const next = { ...patch };
    // 注释（v27）：统一成顿号连起来的场景（category-notes.ts）
    if (next.note !== undefined) next.note = normalizeCategoryNote(next.note);
    if (next.name !== undefined) {
      next.name = next.name.trim();
      if (!next.name || this.categoryNameTaken(next.name, id)) return false;
    }
    this.update('category', id, next);
    return true;
  }

  /** @deprecated 旧名字，等同 categories()。 */
  checkInCategories(includeHidden = false): Category[] {
    return this.categories(includeHidden);
  }

  /** @deprecated 旧名字，等同 createCategory()。 */
  createCheckInCategory(name: string, icon = DEFAULT_CATEGORY_ICON, color = DEFAULT_CATEGORY_COLOR): Category {
    return this.createCategory(name, icon, color);
  }

  // ───────────── 类型（M4 类型编辑器，纯逻辑见 typedef.ts） ─────────────

  /** 全部类型（含归档的）按顺序（同步的偏好 type_order，没排过的按 sort 接后面）。只给排序 / 写顺序偏好用。 */
  private allOrderedTypes(): TableMap['task_type'][] {
    const order = this.pref(TYPE_ORDER_PREF);
    return orderTypes(this.list('task_type'), Array.isArray(order) ? (order as unknown[]).filter((x): x is string => typeof x === 'string') : null);
  }

  /** 类型按选择器里的顺序，不含归档的（资料库标签条等用）。 */
  orderedTypes(): TableMap['task_type'][] {
    return this.allOrderedTypes().filter((t) => !isArchivedType(t));
  }

  /** 新建 / 改类型 / 组默认类型时能选的类型（不含归档的、人物），按顺序。 */
  pickableTypes(): TableMap['task_type'][] {
    return this.orderedTypes().filter(isPickableType);
  }

  /** 类型编辑器主列表里的类型（不含归档的、普通、人物），按顺序。 */
  editableTypes(): TableMap['task_type'][] {
    return this.orderedTypes().filter(isEditableType);
  }

  /** 归档了的类型（类型编辑器底部「已归档 N 个」，可取消归档），按顺序。不含普通、人物。 */
  archivedTypes(): TableMap['task_type'][] {
    return this.allOrderedTypes().filter((t) => isArchivedType(t) && isEditableType(t));
  }

  /**
   * 组的默认类型里真正生效的那个。归档的类型照样生效（Rei 2026-10-17：「组的类型被归档后不退回」——
   * 归档只是不让后续任务在选择器里选到它）：在组里新建任务仍用它，组页副标题照常显示。
   * 只有类型行不在了（以前版本删掉、没被找回的墓碑）才退回普通。
   */
  effectiveDefaultTypeId(group: Pick<TableMap['group'], 'default_type_id'> | null | undefined): string | null {
    return this.get('task_type', group?.default_type_id ?? null)?.id ?? null;
  }

  /** 用到这个类型的任务、资料各几条（未删除的）。 */
  typeUsage(typeId: string): { tasks: number; items: number } {
    let tasks = 0;
    let items = 0;
    for (const t of this.tables.task.values()) if (!t.deleted && t.type_id === typeId) tasks++;
    for (const i of this.tables.library_item.values()) if (!i.deleted && i.type_id === typeId) items++;
    return { tasks, items };
  }

  /**
   * 资料库里有什么（判空用，见 typedef.ts TypeContent）：没删掉的任务（任何状态）、资料、默认资料库是它的项目（含归档的）。
   * 删掉的任务不算：任务删了就不会回来（没有回收站），以前的墓碑也不挡删资料库。
   */
  typeContent(typeId: string): TypeContent {
    let tasks = 0;
    let items = 0;
    let groups = 0;
    for (const t of this.tables.task.values()) if (!t.deleted && t.type_id === typeId) tasks++;
    for (const i of this.tables.library_item.values()) if (!i.deleted && i.type_id === typeId) items++;
    for (const g of this.tables.group.values()) if (!g.deleted && g.default_type_id === typeId) groups++;
    return { tasks, items, groups };
  }

  /** 空的资料库（没有任务、资料、项目引用它）。 */
  isTypeEmpty(typeId: string): boolean {
    return isTypeContentEmpty(this.typeContent(typeId));
  }

  /** 为什么不能删这个资料库；能删返回 null，资料库不在返回 'fixed'。 */
  typeDeleteBlock(typeId: string): TypeDeleteBlock | null {
    const t = this.get('task_type', typeId);
    if (!t) return 'fixed';
    return typeDeleteBlock(t, this.typeContent(typeId));
  }

  canDeleteType(typeId: string): boolean {
    return this.typeDeleteBlock(typeId) === null;
  }

  /**
   * 删资料库（Rei 2026-11-10「空资料库可以删，有内容的不可以」）：只删空的自定义资料库，别的抛 TypeDeleteError。
   * task_type 行打墓碑（deleted，整行 LWW 同步，和删任务一样）；归档的也能删。顺序、侧边栏偏好里顺手去掉它。
   * 墓碑不会被补回：内置补齐只管种子 id（内置的不给删），reviveReferencedTypes 只找回还有任务 / 资料在用的
   * （别的设备同时往里加了东西时，它回来、是归档状态，东西不丢）。
   */
  deleteType(typeId: string): void {
    const block = this.typeDeleteBlock(typeId);
    if (block) throw new TypeDeleteError(block);
    const cur = this.tables.task_type.get(typeId)!;
    const link = this.tables.group_library.get(groupLibraryId(typeId));
    this.write([{ table: 'task_type', row: { ...cur, deleted: true } as BaseRow }, ...(link && !link.deleted ? [{ table: 'group_library' as TableName, row: { ...link, deleted: true } as BaseRow }] : [])]);
    const order = this.pref(TYPE_ORDER_PREF);
    const ids = Array.isArray(order) ? (order as unknown[]).filter((x): x is string => typeof x === 'string') : [];
    if (ids.includes(typeId)) this.setPref(TYPE_ORDER_PREF, ids.filter((x) => x !== typeId));
    if (this.isLibraryInSidebar(typeId)) this.setLibraryInSidebar(typeId, false);
  }

  /** 新建自定义类型：自带「名字」主字段和「图片」字段（固定，不能删），排在最后。 */
  createType(input: Partial<Pick<TableMap['task_type'], 'name' | 'icon' | 'color' | 'layout' | 'default_completion_mode' | 'body_template'>> = {}): TableMap['task_type'] {
    const sort = this.list('task_type').reduce((m, t) => Math.max(m, t.sort), 0) + 1;
    const t = this.insert('task_type', {
      name: input.name?.trim() || tr('新资料库'),
      icon: input.icon ?? 'star',
      color: input.color ?? '#5e5ce6',
      layout: input.layout ?? 'icon_name',
      fields: [
        { key: 'name', label: tr('名字'), kind: 'text', primary: true },
        { key: 'image', label: tr('图片'), kind: 'image', media: true },
      ],
      body_template: input.body_template ?? '',
      builtin: false,
      hidden: false,
      default_completion_mode: input.default_completion_mode ?? 'once',
      sort,
    });
    const order = this.allOrderedTypes().map((x) => x.id);
    this.setPref(TYPE_ORDER_PREF, order);
    return t;
  }

  /**
   * 改类型的名字、图标、颜色、版式、默认完成方式、正文模板（归档用 archiveType / unarchiveType）。
   * 内置类型改过之后 updated_at 是真实 HLC，以后内置升级不再整体替换它（只补新字段，见 ensureBuiltinTypes）。
   */
  updateType(id: string, patch: Partial<Pick<TableMap['task_type'], 'name' | 'icon' | 'color' | 'layout' | 'default_completion_mode' | 'body_template'>>): TableMap['task_type'] {
    const cur = this.get('task_type', id);
    if (!cur) throw new Error(tr('资料库不存在'));
    // 归档只走 archiveType / unarchiveType；旧调用方传来的 hidden 忽略
    const { hidden: _hidden, ...p } = patch as typeof patch & { hidden?: unknown };
    if (p.name !== undefined && !p.name.trim()) delete p.name;
    else if (p.name !== undefined) p.name = p.name.trim();
    const changed = (Object.keys(p) as Array<keyof typeof p>).some((k) => JSON.stringify(cur[k]) !== JSON.stringify(p[k]));
    return changed ? this.update('task_type', id, p) : cur;
  }

  /** 换一个类型的整张字段表（字段纯函数见 typedef.ts：addField / updateField / removeField / reorderFields）。 */
  setTypeFields(id: string, fields: FieldDef[]): TableMap['task_type'] {
    const cur = this.get('task_type', id);
    if (!cur) throw new Error(tr('资料库不存在'));
    if (JSON.stringify(cur.fields) === JSON.stringify(fields)) return cur;
    return this.update('task_type', id, { fields });
  }

  /** 加字段（同名同种类的删掉的字段会翻回来，旧值又能看到），返回 key。 */
  addTypeField(id: string, input: NewFieldInput): string {
    const cur = this.get('task_type', id);
    if (!cur) throw new Error(tr('资料库不存在'));
    const legacy = LEGACY_BUILTIN_FIELDS[id];
    const r = addField(cur.fields, input, legacy ? { legacy } : {});
    this.setTypeFields(id, r.fields);
    return r.key;
  }

  /** 这个字段在资料或任务里有没有值（有值时不让改种类、改资料 / 任务归属，免得旧值对不上）。 */
  fieldHasData(typeId: string, key: string): boolean {
    const has = (v: FieldValue | undefined) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
    for (const i of this.tables.library_item.values()) if (!i.deleted && i.type_id === typeId && has(i.fields[key])) return true;
    for (const t of this.tables.task.values()) if (!t.deleted && t.type_id === typeId && has(t.type_data[key])) return true;
    return false;
  }

  /**
   * 单选 / 多选的选项改名：字段定义和所有资料、任务里存的旧选项一起改（值存的是选项文字）。
   */
  renameFieldOption(typeId: string, key: string, from: string, to: string): void {
    const type = this.get('task_type', typeId);
    const def = type?.fields.find((f) => f.key === key);
    const next = to.trim();
    if (!type || !def?.options || !next || from === next || !def.options.includes(from)) return;
    const fields = updateField(type.fields, key, { options: def.options.map((o) => (o === from ? next : o)) });
    const swap = (v: FieldValue | undefined): FieldValue | undefined => {
      if (v === from) return next;
      if (Array.isArray(v) && (v as unknown[]).includes(from)) return cleanOptions((v as string[]).map((x) => (x === from ? next : x)));
      return undefined;
    };
    const rows: Array<{ table: TableName; row: BaseRow }> = [{ table: 'task_type', row: { ...type, fields } as BaseRow }];
    for (const i of this.list('library_item')) {
      const v = i.type_id === typeId ? swap(i.fields[key]) : undefined;
      if (v !== undefined) rows.push({ table: 'library_item', row: { ...i, fields: { ...i.fields, [key]: v } } as BaseRow });
    }
    for (const t of this.list('task')) {
      const v = t.type_id === typeId ? swap(t.type_data[key]) : undefined;
      if (v !== undefined) rows.push({ table: 'task', row: { ...t, type_data: { ...t.type_data, [key]: v } } as BaseRow });
    }
    this.write(rows);
  }

  /** 选择器里的顺序：按给定 id 顺序存进同步偏好 type_order（不改类型行）。 */
  reorderTypes(ids: readonly string[]): void {
    const all = this.allOrderedTypes().map((t) => t.id);
    const picked = ids.filter((id) => all.includes(id));
    const rest = all.filter((id) => !picked.includes(id));
    // 没列到的（普通、人物…）保持原来的相对位置：普通在最前，其余接在后面
    const head = rest.filter((id) => id === PLAIN_TYPE_ID);
    this.setPref(TYPE_ORDER_PREF, [...head, ...picked, ...rest.filter((id) => id !== PLAIN_TYPE_ID)]);
  }

  /** 放进侧边栏的资料库：按资料库顺序，不含归档的、没有资料库的（见 library.ts LIBRARY_SIDEBAR_PREF）。 */
  sidebarLibraries(): TableMap['task_type'][] {
    const ids = sidebarLibraryIds(this.pref(LIBRARY_SIDEBAR_PREF));
    return orderBySidebar(this.orderedTypes().filter((t) => hasLibrary(t) && ids.includes(t.id)), this.pref(LIBRARY_SIDEBAR_ORDER_PREF), ids);
  }

  /** 侧边栏里拖完资料库：ids 是侧边栏里看得见的新顺序（同步偏好 library.sidebar_order，见 library.ts）。 */
  reorderSidebarLibraries(ids: readonly string[]): void {
    const on = new Set(sidebarLibraryIds(this.pref(LIBRARY_SIDEBAR_PREF)));
    this.setPref(LIBRARY_SIDEBAR_ORDER_PREF, nextSidebarOrder(ids.filter((id) => on.has(id)), this.pref(LIBRARY_SIDEBAR_ORDER_PREF)).filter((id) => on.has(id)));
  }

  /** 这个资料库在不在侧边栏（归档的也照偏好回答，侧边栏里只是不显示）。 */
  isLibraryInSidebar(id: string): boolean {
    return sidebarLibraryIds(this.pref(LIBRARY_SIDEBAR_PREF)).includes(id);
  }

  /** 在侧边栏显示 / 取消在侧边栏显示（同步偏好，LWW）。 */
  setLibraryInSidebar(id: string, on: boolean): void {
    const ids = sidebarLibraryIds(this.pref(LIBRARY_SIDEBAR_PREF));
    if (ids.includes(id) === on) return;
    if (on) this.freezeSidebarOrder(LIBRARY_SIDEBAR_ORDER_PREF, this.orderedTypes().map((t) => t.id).filter((x) => ids.includes(x)));
    this.setPref(LIBRARY_SIDEBAR_PREF, withSidebarLibrary(ids, id, on));
    this.dropFromSidebarOrder(LIBRARY_SIDEBAR_ORDER_PREF, id);
  }

  /** 放进 / 拿出侧边栏时从排序偏好里去掉它：新放进来的排最后（以前放过、排过也一样）。 */
  private dropFromSidebarOrder(key: string, id: string): void {
    const order = sidebarLibraryIds(this.pref(key));
    if (order.includes(id)) this.setPref(key, order.filter((x) => x !== id));
  }

  /**
   * 还没排过、侧边栏里已经有别的置顶项时，先把眼下的顺序（项目页 / 资料库顺序）记成排序偏好，
   * 这样新放进来的接在最后，原来的几个位置不动（Rei 2026-11-10：新置顶的排最后）。
   */
  private freezeSidebarOrder(key: string, current: string[]): void {
    if (current.length && !sidebarLibraryIds(this.pref(key)).length) this.setPref(key, current);
  }

  /** 放进侧边栏的项目：没排过跟项目页一样，排过按 group.sidebar_order（新放进来的排最后），删掉的、归档了的不出现（见 library.ts GROUP_SIDEBAR_PREF；归档的取消归档后回来）。 */
  sidebarGroups(): TableMap['group'][] {
    const ids = sidebarLibraryIds(this.pref(GROUP_SIDEBAR_PREF));
    return orderBySidebar(this.list('group').filter((g) => ids.includes(g.id) && !isGroupArchived(g)), this.pref(GROUP_SIDEBAR_ORDER_PREF), ids);
  }

  /** 侧边栏里拖完项目：ids 是侧边栏里看得见的新顺序（同步偏好 group.sidebar_order，见 library.ts）。归档着的置顶项目留在顺序后面。 */
  reorderSidebarGroups(ids: readonly string[]): void {
    const on = new Set(sidebarLibraryIds(this.pref(GROUP_SIDEBAR_PREF)));
    this.setPref(GROUP_SIDEBAR_ORDER_PREF, nextSidebarOrder(ids.filter((id) => on.has(id)), this.pref(GROUP_SIDEBAR_ORDER_PREF)).filter((id) => on.has(id)));
  }

  /** 这个项目在不在侧边栏。 */
  isGroupInSidebar(id: string): boolean {
    return sidebarLibraryIds(this.pref(GROUP_SIDEBAR_PREF)).includes(id);
  }

  /** 项目「在侧边栏显示 / 取消在侧边栏显示」（同步偏好，LWW）。 */
  setGroupInSidebar(id: string, on: boolean): void {
    const ids = sidebarLibraryIds(this.pref(GROUP_SIDEBAR_PREF));
    if (ids.includes(id) === on) return;
    if (on) this.freezeSidebarOrder(GROUP_SIDEBAR_ORDER_PREF, this.list('group').map((g) => g.id).filter((x) => ids.includes(x)));
    this.setPref(GROUP_SIDEBAR_PREF, withSidebarLibrary(ids, id, on));
    this.dropFromSidebarOrder(GROUP_SIDEBAR_ORDER_PREF, id);
  }

  /** 编辑器列表里上移 / 下移一位。 */
  moveType(id: string, delta: -1 | 1): void {
    const ids = this.editableTypes().map((t) => t.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    this.reorderTypes(ids);
  }

  /**
   * 归档类型（Rei 2026-10-17：类型创建后只能改和归档；2026-11-10 起空的自定义资料库可以删，见 deleteType）。
   * 归档后不出现在选择器（新建 / 改类型 / 组默认类型）、资料库标签条、类型编辑器主列表；引用它的任务和资料照常显示、能编辑字段值，
   * ⌘K 照常搜得到它的资料，以它为默认类型的组照常用它（Rei 2026-10-17 纠正）。存在 hidden 列（整行 LWW 同步）。
   */
  archiveType(id: string): TableMap['task_type'] | undefined {
    const t = this.get('task_type', id);
    if (!t || !isEditableType(t) || t.hidden) return t;
    return this.update('task_type', id, { hidden: true });
  }

  /** 取消归档：回到原来的顺序位置（顺序偏好里一直留着它）。 */
  unarchiveType(id: string): TableMap['task_type'] | undefined {
    const t = this.get('task_type', id);
    if (!t || !t.hidden) return t;
    return this.update('task_type', id, { hidden: false });
  }

  /**
   * 删掉的类型还有任务或资料在用：把它找回来、归档着，任务和资料照常显示。
   * 兜的是以前版本留下的类型墓碑、旧客户端同步过来的删除，和 deleteType 删空库时别的设备正好往里加了任务 / 资料。
   * 每次打开都跑；无事可做是空操作。两台设备各找回一次，内容一样，LWW 后一致。
   */
  private reviveReferencedTypes() {
    const used = new Set<string>();
    for (const t of this.tables.task.values()) if (!t.deleted && t.type_id) used.add(t.type_id);
    for (const i of this.tables.library_item.values()) if (!i.deleted) used.add(i.type_id);
    const rows: Array<{ table: TableName; row: BaseRow }> = [];
    for (const id of used) {
      const t = this.tables.task_type.get(id);
      if (t?.deleted) rows.push({ table: 'task_type', row: { ...t, deleted: false, hidden: true } as BaseRow });
    }
    this.write(rows);
  }

  /** 复制一个类型（内置类型也可复制后修改）。 */
  duplicateType(typeId: string, name?: string): TableMap['task_type'] {
    const src = this.get('task_type', typeId);
    if (!src) throw new Error(tr('资料库不存在'));
    const { id: _id, updated_at: _u, deleted: _d, ...rest } = src;
    return this.insert('task_type', { ...rest, name: name ?? tr('{name} 副本', { name: src.name }), builtin: false, sort: this.list('task_type').length });
  }
}

/** 类型顺序的同步偏好 key。 */
export const TYPE_ORDER_PREF = 'type_order';

/** HLC 时间戳 → ISO 时间（置顶时间兜底用）；不是 HLC（内置行、空串）返回 null。 */
function hlcIso(hlc: string | null | undefined): string | null {
  if (!hlc || !/^\d{13}-/.test(hlc)) return null;
  const ms = parseHlc(hlc).ms;
  return ms > 0 ? new Date(ms).toISOString() : null;
}
