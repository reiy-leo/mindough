import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Radio, RadioGroup } from 'react-aria-components';
import { AlertCircle, ArrowLeftRight, Bell, Calendar as CalendarIcon, CalendarCheck2, ChevronLeft, ChevronRight, CircleUser, Clock, CloudCheck, CloudOff, Database, Info, Laptop, NotebookPen, ListTodo, LogIn, LogOut, MonitorCog, MonitorSmartphone, Palette, RefreshCw, Settings as SettingsIcon, ShieldCheck, type LucideIcon } from 'lucide-react';
import { href, isSettingsSection, navigate, useRoute, type SettingsSection } from '../lib/router';
import { focusMainWindow, isSettingsWindow, SETTINGS_NAV_EVENT } from '../lib/windows';
import { relay } from '../lib/window-relay';
import { IMPORT_DIDA, MENU_EVENT } from '../lib/app-menu';
import { loginUrl, logout, useAccount } from '../lib/account';
import { syncNow, useSyncView, type SyncView } from '../lib/sync';
import { cloudStorageName, useCloudStorage, type CloudStorage } from '../lib/cloud';
import { startNativeLogin } from '../lib/native-login';
import { isTauri } from '../store/sqlite-tauri';
import { useUi } from '../lib/ui';
import { autostartEnabled, autostartSupported, minimizeOnAutostart, setAutostart, setMinimizeOnAutostart } from '../lib/autostart';
import { rememberWindow, setRememberWindow, windowStateSupported } from '../lib/window-state';
import { normalizeStartPage, START_PAGES, type StartPage } from '../lib/start-page';
import { normalizeToastPosition, TOAST_POSITIONS, type ToastPosition } from '../lib/toast-position';
import { addDays, clearOldDemoRows, DATE_DISPLAYS, demoBatchWrites, DEMO_STAMP_META, formatTaskDate, isChineseLocale, oldDemoRows, syncedAgo, toDateKey, type DateDisplay } from '@mindough/core';
import { Button, ConfirmDialog, Section, Segmented, Select, Switch } from '../ui/primitives';
import { DemoOffDialog } from '../components/DemoMode';
import { isDemoMode, switchDemoMode } from '../lib/demo-mode';
import { DATE_MENTION_DISPLAY_PREF, DAY_START_PREF, JOURNAL_PREFS, normalizeDateMentionDisplay, type DateMentionDisplay, JOURNAL_REMIND_TIME_DEFAULT, normalizeRemindTime } from '@mindough/core';
import { formatRemindTime } from '../components/task/RemindPanel';
import { notifyPermission, onReminderSettings, remindersEnabled, requestNotifyPermission, setRemindersEnabled, type NotifyPermission } from '../lib/reminders';
import { PageHeader } from '../components/PageHeader';
import { CalendarSettings } from '../components/CalendarSettings';
import { normalizeColorLevel, useSettings, type Settings } from '../lib/settings';
import { suggestionsOn } from '../lib/myday-suggest';
import { NEW_TASK_FOCUS, NEW_TASK_FOCUS_PREF, normalizeNewTaskFocus, type NewTaskFocus } from '../lib/quick-add';
import { detectPlatform, PLATFORM_LABEL, SKIN_LABEL, skinForPlatform, type Platform } from '../skin/platform';
import { storageInfo, useNow, useStore } from '../store/StoreProvider';

import { appName, getLocale, LOCALE_NAMES, LOCALES, tr, trc } from '../lib/i18n';
import { THIRD_PARTY } from '../lib/third-party';
import tmdbLogo from '../assets/tmdb-logo.svg';
import { versionLabel } from '../lib/version';
import { scrollPageToTop } from '../lib/root-scroll';
import { useLocalePref } from '../lib/locale';
import { exportToZip } from '../lib/archive';

const ArchiveImportSheet = lazy(() => import('../components/ArchiveImport').then((m) => ({ default: m.ArchiveImportSheet })));
import type { LocalePref } from '../lib/i18n';

/**
 * 设置分成十一项（Rei 2026-10-26「设置在桌面端做成一个单独的窗口，设置窗口侧边栏：账户、外观」，补充「数据、提醒、任务」，
 * 又说「农历、类型、日记这三个可以放在一个」；同一天又说「这个页面的底部的关于念头团的说明，可以放在一个单独的选项卡：关于」「设置中日记单独一个tab」）：
 * - 账户：登录、同步状态、数据怎么走
 * - 外观：皮肤、语言、明暗、色彩、布局、热力图每月 1 号标记
 * - 数据：本机存储、导出、导入、从滴答清单导入、演示模式（开关、重置演示数据、清除旧演示数据）
 * - 提醒：提醒通知开关（这台设备）、什么时候提醒、通知位置（app 里的提示放哪儿，只存本机，Rei 2026-11-13）
 * - 时间：一天从几点开始（Rei 2026-11-13 01:16 从「日记」挪过来，全局生效：我的一天、过期积压、日历、项目、打卡、倒数日、日记的「今天」都按它算）
 * - 系统：开机时启动、开机自启时最小化应用（这两项只在 macOS / Windows 桌面 App 有）、记住窗口大小和位置（桌面 App 三个平台）、启动时打开哪一页（都只记在本机）
 * - 任务：我的一天（显示建议、默认日期：今天）、新建任务（新建后光标）、严格模式、日期显示（资料库入口 2026-11-09 删了，从侧栏「管理」进）
 * - 日历：节假日（显示开关 + 节假日订阅）、农历开关、日历订阅（Rei 2026-11-10，农历从「任务」挪过来，docs/CALENDAR.md）
 * - 打卡：在打卡页顶部显示活动图（Rei 2026-11-10 加）
 * - 日记：每天提醒写日记
 * - 关于：图标、名字、版本号、一句说明、第三方数据署名（TMDB）
 * 桌面 app（Tauri）里设置是单独的窗口（SettingsWindow，?window=settings）；Web 和手机是页面：
 * 宽屏左边一列十一项、右边内容；窄屏先列出十一项，点进去整页推入，左上角返回。
 */
type SettingsItem = { id: SettingsSection; icon: LucideIcon; label: () => string; hint: () => string };

export const SETTINGS_ITEMS: SettingsItem[] = [
  { id: 'account', icon: CircleUser, label: () => tr('账户'), hint: () => tr('登录与同步') },
  { id: 'appearance', icon: Palette, label: () => tr('外观'), hint: () => tr('皮肤、语言、明暗、色彩、布局') },
  { id: 'data', icon: Database, label: () => tr('数据'), hint: () => tr('导入导出、本机存储') },
  { id: 'reminders', icon: Bell, label: () => trc('设置分区', '提醒'), hint: () => tr('任务提醒的通知、通知位置') },
  { id: 'time', icon: Clock, label: () => trc('设置分区', '时间'), hint: () => tr('一天从几点开始，「今天」都按它算') },
  { id: 'system', icon: MonitorCog, label: () => trc('设置分区', '系统'), hint: () => (autostartSupported(currentPlatform()) ? tr('开机时启动、窗口大小、启动时打开哪一页') : windowStateSupported(currentPlatform()) ? tr('窗口大小、启动时打开哪一页') : tr('启动时打开哪一页')) },
  { id: 'tasks', icon: ListTodo, label: () => trc('设置分区', '任务'), hint: () => tr('我的一天、新建任务、严格模式、日期显示') },
  { id: 'calendar', icon: CalendarIcon, label: () => trc('设置分区', '日历'), hint: () => (isChineseLocale() ? tr('节假日、农历、日历订阅') : tr('节假日、日历订阅')) },
  { id: 'checkin', icon: CalendarCheck2, label: () => trc('导航', '打卡'), hint: () => tr('打卡页顶部的活动图') },
  { id: 'journal', icon: NotebookPen, label: () => tr('日记'), hint: () => tr('每天提醒写日记') },
  { id: 'about', icon: Info, label: () => tr('关于'), hint: () => tr('版本、数据来源') },
];

const itemOf = (id: SettingsSection) => SETTINGS_ITEMS.find((i) => i.id === id)!;

/** 上次看的那项：只记在本机。 */
const LAST_KEY = 'mindough:settings-section';
function lastSection(): SettingsSection {
  try {
    const v = localStorage.getItem(LAST_KEY);
    return isSettingsSection(v) ? v : 'account';
  } catch {
    return 'account';
  }
}
function useRememberSection(sec: SettingsSection | undefined) {
  useEffect(() => {
    if (sec) localStorage.setItem(LAST_KEY, sec);
  }, [sec]);
}

/**
 * 进设置、换一项、从子页返回都从顶部开始（Rei 2026-11-14 06:09「手机端的设置页现在默认是滚动到底部的，设置成顶部」）。
 * 滚的那层（.main 等）换页不重建，不归零就停在上一页滚到的位置；在页面画出来之前归零，不闪。
 */
function useScrollTopOn(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scrollPageToTop(ref.current);
  }, [key]);
  return ref;
}

function SectionBody({ id }: { id: SettingsSection }) {
  switch (id) {
    case 'account':
      return <AccountSection />;
    case 'appearance':
      return <AppearanceSection />;
    case 'data':
      return <DataSection />;
    case 'reminders':
      return <ReminderSection />;
    case 'time':
      return <TimeSection />;
    case 'system':
      return <SystemSection />;
    case 'tasks':
      return (
        <>
          <MyDaySection />
          <NewTaskSection />
          <StrictSection />
          <DateDisplaySection />
        </>
      );
    case 'calendar':
      return <CalendarSettings />;
    case 'checkin':
      return <CheckInSection />;
    case 'journal':
      return <JournalSection />;
    case 'about':
      return <AboutSection />;
  }
}

/** 左边那一列（宽屏页面和设置窗口共用）：↑ ↓ 在十一项之间换。名字太长就截断加省略号，整列不左右滚（Rei 2026-10-26「设置的侧边栏禁止左右滚动」）。 */
function SettingsNav({ current }: { current: SettingsSection }) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const i = SETTINGS_ITEMS.findIndex((x) => x.id === current);
    const n = SETTINGS_ITEMS.length;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    e.preventDefault();
    const nav = e.currentTarget;
    const next = SETTINGS_ITEMS[j]!.id;
    navigate({ page: 'settings', section: next });
    requestAnimationFrame(() => (nav.querySelector(`[data-section="${next}"]`) as HTMLElement | null)?.focus());
  };
  return (
    <nav className="settings-nav" aria-label={tr('设置分区')} onKeyDown={onKeyDown}>
      {SETTINGS_ITEMS.map((it) => {
        const Icon = it.icon;
        const active = it.id === current;
        return (
          <a
            key={it.id}
            data-section={it.id}
            href={href({ page: 'settings', section: it.id })}
            className={`nav-item settings-nav-item${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <span className="nav-icon">
              <Icon size={18} />
            </span>
            <span className="nav-label settings-nav-label">{it.label()}</span>
          </a>
        );
      })}
    </nav>
  );
}

/**
 * 设置底部那行小字版本号（Rei 2026-11-03：macOS app 要分得出第几个 alpha）：「版本 v0.1.0-alpha.13」，网页版和非标签构建是「v0.1.0-dev+短哈希」。
 * 点一下复制完整版本（报问题时好贴）。桌面设置窗口在侧栏最下面，Web 宽屏在左边一列下面，手机在十一项列表下面。
 */
function VersionFooter() {
  const { toast } = useUi();
  const version = versionLabel();
  if (!version) return null;
  const copy = async () => {
    try {
      await copyText(version);
      toast({ message: tr('已复制版本号') });
    } catch {
      toast({ tone: 'error', message: tr('没能复制版本号') });
    }
  };
  return (
    <div className="settings-version">
      <button type="button" className="settings-version-btn" onClick={() => void copy()} title={tr('点一下复制版本号')} aria-label={tr('版本 {version}，点一下复制', { version })}>
        {tr('版本 {version}', { version })}
      </button>
    </div>
  );
}

/** 先用浏览器的剪贴板；桌面 app 里不行就走 clipboard-manager 插件。 */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    if (!isTauri()) throw e;
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(text);
  }
}

/** Web 与手机的设置页。section 省略：宽屏显示上次那项，窄屏列出十一项。 */
export function SettingsPage({ section }: { section?: SettingsSection }) {
  const { layout } = useSettings();
  const narrow = layout === 'mobile';
  useRememberSection(section);
  const top = useScrollTopOn(`${narrow ? 'm' : 'w'}:${section ?? ''}`);

  if (narrow && !section) {
    return (
      <div className="page settings-page" ref={top}>
        <PageHeader title={tr('设置')} icon={<SettingsIcon size={22} />} />
        <nav className="card more-list settings-list" aria-label={tr('设置分区')}>
          {SETTINGS_ITEMS.map((it) => {
            const Icon = it.icon;
            return (
              <a key={it.id} className="more-item settings-list-item" href={href({ page: 'settings', section: it.id })}>
                <span className="more-icon">
                  <Icon size={20} />
                </span>
                <span className="grow settings-list-text">
                  <span className="settings-list-name">{it.label()}</span>
                  <span className="settings-list-hint">{it.hint()}</span>
                </span>
                <ChevronRight size={16} className="muted" aria-hidden />
              </a>
            );
          })}
        </nav>
        <VersionFooter />
      </div>
    );
  }

  if (narrow && section) {
    return (
      <div className="page settings-page settings-push" key={section} ref={top}>
        <header className="settings-push-head">
          <a className="settings-back" href={href({ page: 'settings' })}>
            <ChevronLeft size={20} aria-hidden />
            <span>{tr('设置')}</span>
          </a>
          {/* 手机不放大标题（Rei 2026-11-12 09:41「页面都不用header」），只留「‹ 设置」返回，读屏留 h1 */}
          <h1 className="sr-only">{itemOf(section).label()}</h1>
        </header>
        <div className="settings-pane">
          <SectionBody id={section} />
        </div>
      </div>
    );
  }

  const sec = section ?? lastSection();
  return (
    <div className="page settings-page" ref={top}>
      <PageHeader title={tr('设置')} icon={<SettingsIcon size={22} />} />
      <div className="settings-layout">
        <div className="settings-layout-side">
          <SettingsNav current={sec} />
          <VersionFooter />
        </div>
        <section className="settings-pane" aria-labelledby="settings-pane-title">
          <h2 id="settings-pane-title" className="settings-pane-title">
            {itemOf(sec).label()}
          </h2>
          <SectionBody id={sec} />
        </section>
      </div>
    </div>
  );
}

/**
 * 桌面 app 的设置窗口（Tauri label settings，像 macOS 的系统设置）：左边侧栏图标 + 名字，右边内容。
 * macOS 隐藏标题栏，红绿灯浮在侧栏上方（styles/settings.css 给它让位）。主窗口按 ⌘, / 菜单「设置…」/ 深链 view/settings 打开或叫到前面。
 */
export function SettingsWindow() {
  const route = useRoute();
  const sec = (route.page === 'settings' && route.section) || lastSection();
  useRememberSection(sec);
  const top = useScrollTopOn(sec);
  // 主窗口要换到某一项（已经开着时）
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | null = null;
    let dead = false;
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const un = await listen<string>(SETTINGS_NAV_EVENT, (e) => {
        if (isSettingsSection(e.payload)) navigate({ page: 'settings', section: e.payload });
      });
      if (dead) un();
      else off = un;
    });
    return () => {
      dead = true;
      off?.();
    };
  }, []);
  // 窗口标题跟着界面语言（换语言整棵重挂，这里会再跑）
  useEffect(() => {
    document.title = tr('设置');
    if (!isTauri()) return;
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTitle(tr('设置'))).catch(() => {});
  }, []);
  return (
    <div className="settings-window">
      <aside className="settings-side">
        <div className="settings-titlebar" data-tauri-drag-region aria-hidden />
        <SettingsNav current={sec} />
        <VersionFooter />
      </aside>
      <main className="settings-main" aria-labelledby="settings-window-title">
        <header className="settings-main-head" data-tauri-drag-region>
          <h1 id="settings-window-title" className="settings-main-title" data-tauri-drag-region>
            {itemOf(sec).label()}
          </h1>
        </header>
        <div className="settings-main-scroll">
          <div className="settings-pane" ref={top}>
            <SectionBody id={sec} />
          </div>
        </div>
      </main>
    </div>
  );
}

/** 外观：皮肤、语言、明暗、色彩（素净 / 标准 / 多彩）、布局、热力图每月 1 号标记（都是本机设置，语言除外：语言跟着账户同步）。 */
function AppearanceSection() {
  const { settings, set, platform, skin } = useSettings();
  const [localePref, setLocalePref] = useLocalePref();
  return (
    <div className="card settings-card">
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('皮肤')}</div>
          <div className="setting-hint">
            {tr('自动：检测到 {p}，使用 {p2}。当前：{p3}', { p: PLATFORM_LABEL[platform], p2: SKIN_LABEL[skinForPlatform(platform)], p3: SKIN_LABEL[skin] })}
          </div>
        </div>
        <Segmented<Settings['skin']>
          label={tr('皮肤')}
          value={settings.skin}
          onChange={(v) => set('skin', v)}
          options={[
            { id: 'auto', label: tr('自动') },
            { id: 'apple', label: 'Apple' },
            { id: 'winui', label: 'Windows' },
            { id: 'material', label: 'Material' },
          ]}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('语言')}</div>
          <div className="setting-hint">{tr('跟随系统时按系统语言显示，系统语言不在这几种里就用英文；会同步到你的其他设备')}</div>
        </div>
        <Select
          label={tr('语言')}
          className="setting-select"
          value={localePref}
          onChange={(v) => setLocalePref(v as LocalePref)}
          options={[{ id: 'system', label: tr('跟随系统') }, ...LOCALES.map((l) => ({ id: l, label: LOCALE_NAMES[l] }))]}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('明暗')}</div>
          <div className="setting-hint">{tr('默认跟随系统')}</div>
        </div>
        <Segmented<Settings['theme']>
          label={tr('明暗')}
          value={settings.theme}
          onChange={(v) => set('theme', v)}
          options={[
            { id: 'system', label: tr('跟随系统') },
            { id: 'light', label: tr('浅色') },
            { id: 'dark', label: tr('深色') },
          ]}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('色彩')}</div>
          <div className="setting-hint">{tr('素净只用黑白灰；多彩把项目和类型的颜色铺开。只在这台设备上')}</div>
        </div>
        <Segmented<Settings['colorLevel']>
          label={tr('色彩')}
          value={normalizeColorLevel(settings.colorLevel)}
          onChange={(v) => set('colorLevel', v)}
          options={[
            { id: 'plain', label: tr('素净') },
            { id: 'standard', label: tr('标准') },
            { id: 'vivid', label: tr('多彩') },
          ]}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('布局')}</div>
          <div className="setting-hint">{tr('自动：窗口变窄时改用底部标签栏')}</div>
        </div>
        <Segmented<Settings['layout']>
          label={tr('布局')}
          value={settings.layout}
          onChange={(v) => set('layout', v)}
          options={[
            { id: 'auto', label: tr('自动') },
            { id: 'desktop', label: tr('桌面') },
            { id: 'mobile', label: tr('手机') },
          ]}
        />
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('热力图每月 1 号标记')}</div>
          <div className="setting-hint">{tr('自动：格子够大显示月份数字，小格子显示圆点')}</div>
        </div>
        <Segmented<Settings['monthMarker']>
          label={tr('每月 1 号标记')}
          value={settings.monthMarker}
          onChange={(v) => set('monthMarker', v)}
          options={[
            { id: 'auto', label: tr('自动') },
            { id: 'number', label: tr('数字') },
            { id: 'dot', label: tr('圆点') },
            { id: 'none', label: tr('不标') },
          ]}
        />
      </div>
    </div>
  );
}

/** 数据：本机存储、导出、导入、从滴答清单导入、演示模式（开关、重置演示数据、清除旧演示数据）。 */
function DataSection() {
  const store = useStore();
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    store.adapter.pendingOutbox(100000).then((o) => setPending(o.length));
  }, [store, store.version]);
  return (
    <>
    <div className="card settings-card">
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('本地存储')}</div>
          <div className="setting-hint">
            {storageInfo.engine === 'sqlite'
              ? storageInfo.detail === 'tauri-rusqlite'
                ? tr('SQLite（本机文件）')
                : tr('SQLite（浏览器本地）')
              : storageInfo.fallbackReason
                ? tr('浏览器 localStorage（{reason}）', { reason: storageInfo.fallbackReason })
                : tr('浏览器 localStorage')}
            {storageInfo.demo && tr(' · 演示库')}
            {tr(' · 设备 {id}', { id: store.deviceId })}
            {pending !== null && pending > 0 && tr(' · {pending} 处改动还没同步', { pending })}
          </div>
        </div>
      </div>
      <ArchiveRows />
      <DemoModeRows />
    </div>
    </>
  );
}

/**
 * 我的一天（Rei 2026-11-01「我的一天中的建议，可以toggle on/off」）：「显示建议」开关，默认开，只存在这台设备上。
 * 「默认日期：今天」（Rei 2026-11-09）：我的一天里新建的任务日期填今天，2026-12-13 起默认开，也只存本机。
 * 我的一天里建议那段标题右边「…」→「隐藏建议」关的也是它。
 */
function MyDaySection() {
  const { settings, set } = useSettings();
  return (
    <Section title={tr('我的一天')}>
      <div className="card settings-card">
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('显示建议')}</div>
            <div className="setting-hint">{tr('在我的一天下面列出今天到期、今天要打卡、刚解锁的任务。只在这台设备上生效。')}</div>
          </div>
          <Switch label={tr('显示建议')} isSelected={suggestionsOn(settings)} onChange={(v) => set('myDaySuggestions', v)} />
        </div>
        {/* Rei 2026-11-09 03:49「添加"默认日期：今天" switch，on 则我的一天中新建任务自动添加目标日期今天」；2026-12-13 起默认开，只存本机 */}
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('默认日期：今天')}</div>
            <div className="setting-hint">{tr('在我的一天里新建的任务，日期自动填今天。只在这台设备上生效。')}</div>
          </div>
          <Switch label={tr('默认日期：今天')} isSelected={settings.myDayDateToday} onChange={(v) => set('myDayDateToday', v)} />
        </div>
      </div>
    </Section>
  );
}

/**
 * 新建任务（Rei 2026-11-13 03:31「设置→任务里加一个下拉，控制回车新建后光标去哪」）：
 * 我的一天、等待安排、项目详情的添加框按回车新建以后，光标留在添加框 / 放到详情标题末尾（默认）/ 不放。
 * 电脑和手机都按它；存同步的偏好 tasks.new_task_focus，换设备也一样（lib/quick-add）。日历「+」、打卡 / 倒数日「新建」不归它管。
 */
const NEW_TASK_FOCUS_LABEL: Record<NewTaskFocus, () => string> = {
  input: () => tr('留在添加框'),
  title: () => tr('详情标题末尾'),
  none: () => tr('不放光标'),
};
function NewTaskSection() {
  const store = useStore();
  const focus = normalizeNewTaskFocus(store.pref(NEW_TASK_FOCUS_PREF));
  return (
    <Section title={tr('新建任务')}>
      <div className="card settings-card">
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('新建后光标')}</div>
            <div className="setting-hint">{tr('在我的一天、等待安排、项目的添加框里按回车新建以后，光标放在哪。留在添加框能接着新建；不放光标时手机键盘收起。跟着账户同步。')}</div>
          </div>
          <Select
            label={tr('新建后光标')}
            className="setting-select"
            value={focus}
            onChange={(v) => store.setPref(NEW_TASK_FOCUS_PREF, normalizeNewTaskFocus(v))}
            options={NEW_TASK_FOCUS.map((f) => ({ id: f, label: NEW_TASK_FOCUS_LABEL[f]() }))}
          />
        </div>
      </div>
    </Section>
  );
}

/**
 * 打卡（Rei 2026-11-10 08:30「设置里新增「打卡」选项卡，里面一个开关「在打卡页顶部显示活动图」」）：
 * 开 = 打卡页顶部显示「过去一年」的活动图，关 = 不显示；默认关，只存本机。
 */
/** 列表里的说明要在 SettingsProvider 外也能算：先看 <html data-platform>（SettingsProvider 挂的，Tauri 下是 os 插件给的准值），没有再看 UA。 */
function currentPlatform(): Platform {
  const p = document.documentElement.dataset.platform;
  if (p === 'macos' || p === 'ios' || p === 'windows' || p === 'android' || p === 'linux') return p;
  return detectPlatform(navigator as Navigator & { userAgentData?: { platform?: string } });
}

/** 「启动时打开」的选项名：侧栏各页用侧栏上的名字。 */
function startPageLabel(p: StartPage): string {
  switch (p) {
    case 'myday':
      return tr('我的一天');
    case 'backlog':
      return tr('等待安排');
    case 'doable':
      return tr('过期积压');
    case 'agenda':
      return trc('导航', '日历');
    case 'groups':
      return trc('导航', '项目');
    case 'checkin':
      return trc('导航', '打卡');
    case 'countdown':
      return tr('倒数日');
    case 'journal':
      return tr('日记');
    case 'library':
      return tr('资料库');
    case 'types':
      return trc('分类', '类型');
    case 'done':
      return trc('导航', '已完成');
    case 'last':
      return tr('上次打开的页面');
  }
}

/**
 * 系统（Rei 2026-11-13「设置里加"系统"选项卡」）：
 * - 开机时启动：tauri-plugin-autostart（lib/autostart.ts），开没开以系统登记的为准，每次进来去问；
 * - 开机自启时最小化应用：上一项关着时置灰；存 Rust 那边的 launch.json（启动时要先读到）；
 * - 记住窗口大小和位置：默认开，存 Rust 那边的 window.json（lib/window-state.ts），桌面 App 三个平台都有；
 * - 启动时打开：本机设置 startPage（lib/start-page.ts），所有平台都有。
 * 开机两项只在 macOS / Windows 桌面 App 显示，窗口一项 macOS / Windows / Linux 桌面 App 显示；网页、安卓、iOS 只有「启动时打开」。
 * 都只管这台设备，不同步。
 */
function SystemSection() {
  const { settings, set, platform } = useSettings();
  const { toast } = useUi();
  const desktop = autostartSupported(platform);
  const windowed = windowStateSupported(platform);
  // null = 还在问 Rust
  const [remember, setRemember] = useState<boolean | null>(null);
  useEffect(() => {
    if (!windowed) return;
    let dead = false;
    void rememberWindow()
      .catch(() => true)
      .then((r) => {
        if (!dead) setRemember(r);
      });
    return () => {
      dead = true;
    };
  }, [windowed]);
  const changeRemember = (on: boolean) => {
    setRemember(on);
    setRememberWindow(on).catch(() => {
      setRemember(!on);
      toast({ tone: 'error', message: tr('没能保存这个设置') });
    });
  };
  // null = 还在问系统
  const [auto, setAuto] = useState<boolean | null>(null);
  const [minimize, setMinimize] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let dead = false;
    void Promise.all([autostartEnabled().catch(() => false), minimizeOnAutostart().catch(() => false)]).then(([a, m]) => {
      if (dead) return;
      setAuto(a);
      setMinimize(m);
    });
    return () => {
      dead = true;
    };
  }, [desktop]);
  const changeAuto = (on: boolean) => {
    setAuto(on);
    setAutostart(on).catch(() => {
      setAuto(!on);
      toast({ tone: 'error', message: on ? tr('没能设置开机时启动') : tr('没能取消开机时启动') });
    });
  };
  const changeMinimize = (on: boolean) => {
    setMinimize(on);
    setMinimizeOnAutostart(on).catch(() => {
      setMinimize(!on);
      toast({ tone: 'error', message: tr('没能保存这个设置') });
    });
  };
  const startPage = normalizeStartPage(settings.startPage);
  return (
    <div className="card settings-card">
      {desktop && (
        <>
          <div className="setting">
            <div className="setting-text">
              <div className="setting-name">{tr('开机时启动')}</div>
              <div className="setting-hint">{tr('登录电脑后自动打开。')}</div>
            </div>
            <Switch label={tr('开机时启动')} isSelected={auto === true} isDisabled={auto === null} onChange={changeAuto} />
          </div>
          <div className={`setting${auto ? '' : ' is-disabled'}`}>
            <div className="setting-text">
              <div className="setting-name">{tr('开机自启时最小化应用')}</div>
              <div className="setting-hint">{auto ? (platform === 'macos' ? tr('自动打开时收进程序坞，不挡在前面。') : tr('自动打开时收进任务栏，不挡在前面。')) : tr('先打开「开机时启动」。')}</div>
            </div>
            <Switch label={tr('开机自启时最小化应用')} isSelected={auto === true && minimize} isDisabled={!auto} onChange={changeMinimize} />
          </div>
        </>
      )}
      {windowed && (
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('记住窗口大小和位置')}</div>
            <div className="setting-hint">{tr('关闭时记下窗口的大小、位置，以及是否最大化，下次打开照原样。关掉后，每次都用默认大小在屏幕中间打开。只在这台电脑上生效。')}</div>
          </div>
          <Switch label={tr('记住窗口大小和位置')} isSelected={remember === true} isDisabled={remember === null} onChange={changeRemember} />
        </div>
      )}
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('启动时打开')}</div>
          <div className="setting-hint">{tr('打开 App 时先进这一页；从链接打开的照链接走。只在这台设备上生效。')}</div>
        </div>
        <Select
          label={tr('启动时打开')}
          className="setting-select"
          value={startPage}
          onChange={(v) => set('startPage', normalizeStartPage(v))}
          options={START_PAGES.map((p) => ({ id: p, label: startPageLabel(p) }))}
        />
      </div>
    </div>
  );
}

function CheckInSection() {
  const { settings, set } = useSettings();
  return (
    <div className="card settings-card">
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('在打卡页顶部显示活动图')}</div>
          <div className="setting-hint">{tr('打卡页最上面显示过去一年每天的打卡情况。只在这台设备上生效。')}</div>
        </div>
        <Switch label={tr('在打卡页顶部显示活动图')} isSelected={settings.checkInsYearHeatmap} onChange={(v) => set('checkInsYearHeatmap', v)} />
      </div>
    </div>
  );
}

/**
 * 严格模式（Rei 2026-11-08「设置-任务中，添加严格模式switch，严格模式开启后完成的任务不能修改」）：默认关，只存在这台设备上（同「显示建议」）。
 * 规则见 lib/strict.ts 和 core strict.ts。
 */
function StrictSection() {
  const { settings, set } = useSettings();
  return (
    <Section title={tr('严格模式')}>
      <div className="card settings-card">
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('严格模式')}</div>
            <div className="setting-hint">{tr('打开后，已完成或已关闭的任务不能再改，只能重新打开或删除。只在这台设备上生效。')}</div>
          </div>
          <Switch label={tr('严格模式')} isSelected={settings.strictMode} onChange={(v) => set('strictMode', v)} />
        </div>
      </div>
    </Section>
  );
}

/**
 * 日期显示（Rei 2026-10-26「设置-任务：支持自定义日期显示格式，相对时间、年月日、年月日+时区、自动等」）：
 * 四选一，只存在这台设备上。每项右边用今天（带现在的时刻）和三天后做实时预览。
 */
const DATE_DISPLAY_LABEL: Record<DateDisplay, () => string> = {
  auto: () => tr('自动'),
  relative: () => tr('相对时间'),
  ymd: () => tr('年月日'),
  'ymd-tz': () => tr('年月日+时区'),
};
function DateDisplaySection() {
  const { settings, set } = useSettings();
  const now = useNow(30_000);
  const today = toDateKey(now);
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const later = addDays(today, 3);
  const preview = (mode: DateDisplay) => (
    <>
      <span className="date-display-sample">{formatTaskDate(today, { mode, today, time: hm })}</span>
      <span aria-hidden> · </span>
      <span className="date-display-sample">{formatTaskDate(later, { mode, today })}</span>
    </>
  );
  return (
    <Section title={tr('日期显示')}>
      <div className="card settings-card">
        <div className="setting date-display-row">
          <div className="setting-text">
            <div className="setting-hint">{tr('任务列表、详情、提醒、倒数日、任务链、项目时间轴里的日期怎么写。只存在这台设备上。')}</div>
            <RadioGroup aria-label={tr('日期显示')} className="date-display-choice" value={settings.dateDisplay ?? 'auto'} onChange={(v) => set('dateDisplay', v as DateDisplay)}>
              {DATE_DISPLAYS.map((m) => (
                <Radio key={m} value={m} className="date-display-option">
                  <span className="date-display-dot" aria-hidden />
                  <span className="date-display-name">{DATE_DISPLAY_LABEL[m]()}</span>
                  <span className="date-display-preview">{preview(m)}</span>
                </Radio>
              ))}
            </RadioGroup>
          </div>
        </div>
      </div>
    </Section>
  );
}

/**
 * 演示模式（Rei 2026-11-18，docs/DEMO-MODE.md）：
 * - 开关：开了换到演示库（演示库保留上次的样子，没生成过就生成），关之前弹确认。都会整页重载。
 * - 重置演示数据：只在演示模式下有，只清演示库、重新生成。生产库里原来那个「重置演示数据」（清空本机全部）去掉了。
 * - 清除旧演示数据：只在生产库、而且查到以前混进来的演示数据时有（core demo-cleanup.ts）。清完这一行就不见了。
 *   Rei 2026-11-19 定：全删，改过的也删（演示那一批写进来的都算，见 core demo-cleanup.ts）。
 */
function DemoModeRows() {
  const store = useStore();
  const sync = useSyncView();
  const { toast } = useUi();
  const demo = isDemoMode();
  const [offOpen, setOffOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [stamp, setStamp] = useState<string | null>(null);
  // outbox 里演示那一批写的行：认出改过的演示行（Rei 2026-11-19「不要留」）
  const [batch, setBatch] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (demo) return;
    void store.adapter.getMeta(DEMO_STAMP_META).then(async (v) => {
      setBatch(await demoBatchWrites(store, v));
      setStamp(v ?? '');
    });
  }, [store, demo]);
  // 只在生产库算；数据一变重算（清完就是 0，这一行跟着消失）
  const oldRows = useMemo(() => (demo || !stamp ? 0 : oldDemoRows(store, stamp, batch).length), [store, store.version, demo, stamp, batch]);
  return (
    <>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('演示模式')}</div>
          <div className="setting-hint">
            {demo
              ? tr('现在看到的是演示数据，可以随便改。改动只存在这台设备的演示库里，不会同步。关掉就回到你自己的数据。')
              : tr('打开后换成一份演示数据，可以随便试。你自己的数据不受影响，演示数据也不会混进来。')}
          </div>
        </div>
        <Switch label={tr('演示模式')} isSelected={demo} onChange={(on) => (on ? void switchDemoMode(store, true) : setOffOpen(true))} />
      </div>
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
      <DemoOffDialog isOpen={offOpen} onOpenChange={setOffOpen} store={store} />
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

/** 重置演示数据之后重新载入（演示模式里）。设置窗口里点的：先让主窗口重新载入，等它生成好演示数据再载入自己，免得生成两份。 */
function reloadAfterReset() {
  if (isSettingsWindow() && isTauri()) {
    relay('reload');
    setTimeout(() => location.reload(), 1500);
  } else location.reload();
}

/** 设置窗口里点「从滴答清单导入…」：导入窗口开在主窗口里（和菜单栏 文件 → 导入 一样）。 */
async function importDidaInMain() {
  const { emitTo } = await import('@tauri-apps/api/event');
  await focusMainWindow();
  await emitTo('main', MENU_EVENT, IMPORT_DIDA);
}

/** 导出 / 导入 Markdown 文件夹（格式见 docs/EXPORT.md）。 */
function ArchiveRows() {
  const store = useStore();
  const { toast, setDidaImportOpen } = useUi();
  const [busy, setBusy] = useState<null | 'images' | 'attachments' | 'zip'>(null);
  const [importing, setImporting] = useState(false);
  const doExport = async () => {
    setBusy('zip');
    try {
      const c = await exportToZip(store, setBusy);
      toast({
        tone: 'success',
        message:
          (c.journal ? tr('已导出 {n} 件任务、{j} 条日记', { n: c.tasks, j: c.journal }) : tr('已导出 {n} 件任务', { n: c.tasks })) +
          (c.attachments ? tr('，{a} 个附件', { a: c.attachments }) : '') +
          (c.missedImages ? tr('；{m} 张网上的图片没取到，照原链接写着', { m: c.missedImages }) : '') +
          (c.missingAttachments ? tr('；{m} 个附件的文件没取到，只写了记录', { m: c.missingAttachments }) : ''),
      });
    } catch (e) {
      toast({ tone: 'error', message: tr('没能导出：{msg}', { msg: e instanceof Error ? e.message : String(e) }) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('导出')}</div>
          <div className="setting-hint">{tr('所有任务、日记、附件、资料库和人物存成 Markdown 文件夹（zip），Obsidian 能直接打开')}</div>
        </div>
        <Button variant="secondary" isDisabled={!!busy} onPress={() => void doExport()}>
          {busy === 'images' ? tr('正在取图片…') : busy === 'attachments' ? tr('正在取附件…') : busy ? tr('正在打包…') : tr('导出…')}
        </Button>
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('导入')}</div>
          <div className="setting-hint">{tr('念头团导出的 zip，或任何 Markdown 文件夹；导入前先看一眼会改什么')}</div>
        </div>
        <Button variant="secondary" onPress={() => setImporting(true)}>
          {tr('导入…')}
        </Button>
      </div>
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('从滴答清单导入')}</div>
          <div className="setting-hint">{tr('连接滴答清单（TickTick）账户，或用它的备份文件；清单变成项目，再导一次不会重复')}</div>
        </div>
        <Button variant="secondary" onPress={() => (isSettingsWindow() && isTauri() ? void importDidaInMain() : setDidaImportOpen(true))}>
          {tr('从滴答清单导入…')}
        </Button>
      </div>
      {importing && (
        <Suspense fallback={null}>
          <ArchiveImportSheet isOpen={importing} onOpenChange={setImporting} />
        </Suspense>
      )}
    </>
  );
}

/**
 * 关于（2026-10-26 从数据页底部挪成单独一项）：app 自己的标识（名字随语言：念头团 / Mindough）和版本号在前；
 * TMDB 的署名按它的要求放（认可的 logo、比我们的标识不显眼、原文声明、链接到 themoviedb.org）。
 */
function AboutSection() {
  const version = versionLabel();
  return (
    <section className="about" aria-label={tr('关于')}>
      <img src="/icons/icon-192.png" alt="" className="about-icon" width={36} height={36} />
      <div className="about-name">{appName()}</div>
      {version && <div className="about-version">{tr('版本 {version}', { version })}</div>}
      <p className="muted small">{tr('数据先存在这台设备上，离线也能用')}</p>
      <div className="about-credits">
        <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer" className="about-tmdb" aria-label="TMDB">
          <img src={tmdbLogo} alt="TMDB" height={10} />
        </a>
        <p className="about-credit-text">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        {getLocale() === 'zh' && <p className="about-credit-text">{tr('本产品使用 TMDB 的 API，但没有得到 TMDB 的认可或认证。')}</p>}
        <p className="about-credit-text">
          <a href="https://www.igdb.com" target="_blank" rel="noopener noreferrer">
            {tr('游戏资料来自 IGDB.com')}
          </a>
        </p>
        {/* 开源组件（Rei 2026-11-09 04:02「关于中写上tauri，以及其他的三方库」）：默认收起；列表在 lib/third-party.ts，测试核对和依赖文件一致 */}
        <details className="about-oss">
          <summary>{tr('开源组件')}</summary>
          <p className="about-credit-text">{tr('桌面和手机 app 用 Tauri 打包。还用到这些开源库，感谢作者们：')}</p>
          <ul className="about-oss-list">
            {THIRD_PARTY.map((e) => (
              <li key={e.name}>
                <a href={e.url} target="_blank" rel="noopener noreferrer">
                  {e.name}
                </a>
                <span className="about-oss-license">{e.license}</span>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}

/** 登录 / 账户与同步状态。不登录也能完整离线使用；登录后改动在各设备间自动同步。 */
function AccountSection() {
  const [acc, refresh] = useAccount();
  const sync = useSyncView();
  const { toast } = useUi();
  const storage = useCloudStorage();
  const native = isTauri();
  const store = useStore();
  // 演示模式下不同步，也不让登录（Rei 2026-11-18）：先关闭演示模式
  const demo = isDemoMode();
  const [offOpen, setOffOpen] = useState(false);
  const login = () => {
    if (demo) return;
    if (native) void startNativeLogin().catch(() => toast({ message: tr('没能打开浏览器，请再试一次。'), tone: 'error' }));
    else window.location.href = loginUrl();
  };
  return (
    <div className="card settings-card">
        {demo && (
          <div className="setting">
            <div className="setting-text">
              <div className="setting-name">{tr('演示模式下不同步')}</div>
              <div className="setting-hint">{tr('演示数据只存在这台设备的演示库里。要登录、同步你自己的数据，先关闭演示模式。')}</div>
            </div>
            <Button variant="secondary" onPress={() => setOffOpen(true)}>
              {tr('关闭演示模式')}
            </Button>
            <DemoOffDialog isOpen={offOpen} onOpenChange={setOffOpen} store={store} />
          </div>
        )}
        <div className="setting account-row">
          {acc.status === 'in' ? (
            <>
              {acc.user.picture ? <img className="account-avatar" src={acc.user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="account-avatar" />}
              <div className="setting-text">
                <div className="setting-name">{acc.user.name}</div>
                <div className="setting-hint">{acc.user.email}</div>
              </div>
              <Button
                variant="secondary"
                onPress={async () => {
                  await logout();
                  refresh();
                  toast({ message: tr('已退出登录。这台设备上的数据都还在，只是不再同步。') });
                }}
              >
                <LogOut size={15} />
                {tr('退出登录')}</Button>
            </>
          ) : (
            <>
              <div className="setting-text">
                <div className="setting-name">{acc.status === 'loading' ? tr('正在查看登录状态…') : tr('未登录')}</div>
                <div className="setting-hint">
                  {acc.status === 'offline'
                    ? tr('现在离线，联网后可以登录。')
                    : acc.status === 'unavailable'
                      ? tr('暂时不能登录：{reason}。', { reason: acc.reason })
                      : native
                        ? tr('登录后，改动会在你的设备间自动同步。会在浏览器里打开 Google 登录，登好后自动回到这里。')
                        : tr('登录后，改动会在你的设备间自动同步。')}{' '}
                  {tr('不登录也能完整使用，数据都存在这台设备上。')}
                </div>
              </div>
              <Button variant="primary" isDisabled={acc.status !== 'out' || demo} onPress={login}>
                <LogIn size={15} />
                {tr('用 Google 登录')}</Button>
            </>
          )}
        </div>
        {acc.status === 'in' && sync.enabled && !demo && <SyncRow sync={sync} onLogin={login} />}
        <DataFlowRow signedIn={acc.status === 'in'} storage={storage} />
    </div>
  );
}

/**
 * 数据怎么走（Rei 2026-10-17「写清楚数据流向，先经过 worker 认证是你自己，再存到 turso 中，也可以选择存在 D1 中」；
 * 2026-10-26「这个数据流不对吧，其他设备不也要通过worker么？」）：一句说明 + 流向示意。
 * Worker 在中间：这台设备 ⇄ Worker ⇄ 云端库，其他设备 ⇄ Worker（推送、拉取都走 /api/sync，所以箭头是双向的）。
 * 宽时排成 T 字（上一排三格，其他设备在 Worker 下面）；窄时两列竖排，箭头转 90°（styles/app.css 按容器宽度切）。
 * 云端库是哪个由服务器的 STORAGE_BACKEND 决定，这里只读显示。
 */
function DataFlowRow({ signedIn, storage }: { signedIn: boolean; storage: CloudStorage | null }) {
  const name = cloudStorageName(storage);
  const steps = [
    { id: 'device', icon: <Laptop size={16} />, name: tr('这台设备'), hint: tr('先存在这里') },
    { id: 'worker', icon: <ShieldCheck size={16} />, name: 'Worker', hint: tr('核对是你本人，转发改动') },
    { id: 'cloud', icon: <Database size={16} />, name, hint: tr('保存一份') },
    { id: 'other', icon: <MonitorSmartphone size={16} />, name: tr('其他设备'), hint: tr('也经 Worker 同步') },
  ];
  return (
    <div className="setting data-flow-row">
      <div className="setting-text">
        <div className="setting-name">{signedIn ? tr('数据存在：这台设备 + {storage}', { storage: name }) : tr('登录后数据怎么走')}</div>
        <div className="setting-hint">
          {signedIn
            ? tr('改动先存在这台设备上。Worker（app.mindough.rei8t.dev）核对是你本人以后，把改动存进 {storage}；你的其他设备也经 Worker 同步。图片存在 Cloudflare R2。', { storage: name })
            : tr('改动先存在这台设备上。用 Google 登录后，Worker（app.mindough.rei8t.dev）核对是你本人，把改动存进 {storage}；你的其他设备也经 Worker 同步。图片存在 Cloudflare R2。', { storage: name })}
        </div>
        <div className="data-flow-box">
          <div className="data-flow" role="group" aria-label={tr('数据流向')}>
            {steps.map((s) => (
              <div key={s.id} className={`data-flow-step is-${s.id}`}>
                <span className="data-flow-icon" aria-hidden>
                  {s.icon}
                </span>
                <span className="data-flow-text">
                  <span className="data-flow-name">{s.name}</span>
                  <span className="data-flow-hint">{s.hint}</span>
                </span>
              </div>
            ))}
            {(['a1', 'a2', 'a3'] as const).map((a) => (
              <span key={a} className={`data-flow-arrow is-${a}`} aria-hidden>
                <ArrowLeftRight size={14} />
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 同步状态一行：已同步 · 刚刚 / 正在同步… / 离线，联网后自动同步 / 同步出错 + 重试。 */
function SyncRow({ sync, onLogin }: { sync: Extract<SyncView, { enabled: true }>; onLogin: () => void }) {
  const now = useNow(30_000);
  const busy = sync.phase === 'syncing';
  const ago = syncedAgo(sync.lastSyncedAt, now);
  let icon = <CloudCheck size={18} />;
  let title = ago ? tr('已同步 · {ago}', { ago }) : tr('已同步');
  let hint = tr('改动会自动同步到你的其他设备。');
  if (busy) {
    icon = <RefreshCw size={18} className="spin" />;
    title = tr('正在同步…');
    hint = ago ? tr('上次同步 · {ago}', { ago }) : tr('第一次同步，会把这台设备上的数据和账户里的合在一起。');
  } else if (sync.phase === 'offline') {
    icon = <CloudOff size={18} />;
    title = tr('离线，联网后自动同步');
    hint = ago ? tr('上次同步 · {ago}。离线时的改动都存在这台设备上。', { ago }) : tr('离线时的改动都存在这台设备上。');
  } else if (sync.phase === 'error') {
    icon = <AlertCircle size={18} />;
    title = tr('同步出错');
    const err = (sync.error ?? '').replace(/[。.]$/, '');
    const retry = sync.needsLogin ? '' : tr('改动都还在这台设备上，稍后会自动再试。');
    hint = err ? tr('{error}。{retry}', { error: err, retry }).trim() : retry;
  }
  return (
    <div className={`setting sync-row sync-${sync.phase}`} aria-live="polite">
      <span className="sync-icon" aria-hidden>
        {icon}
      </span>
      <div className="setting-text">
        <div className="setting-name">{title}</div>
        {hint && <div className="setting-hint">{hint}</div>}
      </div>
      {sync.phase === 'error' && sync.needsLogin ? (
        <Button variant="primary" onPress={onLogin}>
          <LogIn size={15} />
          {tr('重新登录')}</Button>
      ) : (
        <Button variant={sync.phase === 'error' ? 'primary' : 'secondary'} isDisabled={busy} onPress={() => void syncNow()}>
          <RefreshCw size={15} />
          {sync.phase === 'error' ? tr('重试') : tr('立即同步')}
        </Button>
      )}
    </div>
  );
}

/** 提醒时间的选项：18:00–23:30 每半小时（现在的值不在里面也列上）。 */
function journalTimeOptions(cur: string) {
  const list: string[] = [];
  for (let h = 18; h < 24; h++) for (const m of ['00', '30']) list.push(`${String(h).padStart(2, '0')}:${m}`);
  if (!list.includes(cur)) list.push(cur);
  return list.sort().map((t) => ({ id: t, label: formatRemindTime(t) }));
}

/**
 * 时间（Rei 2026-11-13 01:16「设置中新建一个"时间"选项卡；把"日记"中的"一天从几点开始"移动到这个"时间"选项卡中，
 * 这个会更改我的一天、过期积压、日历、项目、打卡、倒数日、日记中的"一天"的范围」）：
 * 「一天从几点开始」（0–23 整点，默认 5 点），同步的偏好，键还是 journal.day_start（老数据照用）。还没到这个点就算前一天（core day-start.ts）。
 * 提醒照真实时钟响，不受它影响。
 * 「编辑器里的日期」（Rei 2026-11-20）：绝对日期（默认）/ 相对日期，同步的偏好 editor.date_display（core date-mention.ts）。
 */
function TimeSection() {
  const store = useStore();
  const dayStart = store.dayStart();
  const hourLabel = (h: number) => formatRemindTime(`${String(h).padStart(2, '0')}:00`);
  return (
    <div className="card settings-card">
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('一天从几点开始')}</div>
          <div className="setting-hint">{tr('还没到这个点就算前一天：凌晨 3 点打开，我的一天、过期积压、日历、项目、打卡、倒数日、日记都还是昨天。提醒照实际时间响。')}</div>
        </div>
        <Select
          label={tr('一天从几点开始')}
          className="setting-select"
          value={String(dayStart)}
          onChange={(v) => store.setPref(DAY_START_PREF, Number(v))}
          options={Array.from({ length: 24 }, (_, h) => ({ id: String(h), label: hourLabel(h) }))}
        />
      </div>
      {/* 编辑器里的日期（Rei 2026-11-20 12:08「如果设置中设定相对日期，则显示成相对日期+时区」）：@ 插进正文的日期胶囊怎么显示，同步的偏好 */}
      <div className="setting">
        <div className="setting-text">
          <div className="setting-name">{tr('编辑器里的日期')}</div>
          <div className="setting-hint">{tr('正文里用 @ 插入的日期和时间怎么显示。相对日期像「今天 12:03 · UTC+8」，按这台设备的时区算；存的内容不变。')}</div>
        </div>
        <Segmented<DateMentionDisplay>
          label={tr('编辑器里的日期')}
          value={normalizeDateMentionDisplay(store.pref(DATE_MENTION_DISPLAY_PREF))}
          onChange={(v) => store.setPref(DATE_MENTION_DISPLAY_PREF, v)}
          options={[
            { id: 'absolute', label: tr('绝对日期') },
            { id: 'relative', label: tr('相对日期') },
          ]}
        />
      </div>
    </div>
  );
}

/**
 * 日记（Rei 2026-10-17）：每天提醒写日记（默认开、21:00，写没写都响）。跟着账户同步；提醒还要这台设备的「提醒通知」开着。
 * 「一天从几点开始」2026-11-13 挪到「时间」（TimeSection）。
 */
function JournalSection() {
  const store = useStore();
  const remind = store.pref(JOURNAL_PREFS.remind) !== false;
  const time = normalizeRemindTime(String(store.pref(JOURNAL_PREFS.remindTime) ?? '')) ?? JOURNAL_REMIND_TIME_DEFAULT;
  const [deviceOn, setDeviceOn] = useState(remindersEnabled);
  useEffect(() => onReminderSettings(() => setDeviceOn(remindersEnabled())), []);
  return (
    <div className="card settings-card">
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('每天提醒写日记')}</div>
            <div className="setting-hint">
              {!remind
                ? tr('关着：不提醒写日记。')
                : deviceOn
                  ? tr('每天 {time} 提醒，写没写都会响。', { time: formatRemindTime(time) })
                  : tr('这台设备的「提醒通知」关着，开了才会响。')}
            </div>
          </div>
          <div className="setting-actions">
            {remind && (
              <Select label={tr('提醒时间')} className="setting-select" value={time} onChange={(v) => store.setPref(JOURNAL_PREFS.remindTime, v)} options={journalTimeOptions(time)} />
            )}
            <Switch label={tr('每天提醒写日记')} isSelected={remind} onChange={(v) => store.setPref(JOURNAL_PREFS.remind, v)} />
          </div>
        </div>
    </div>
  );
}

/** 提醒：总开关（这台设备）+ 通知权限。权限没给时到点只在 app 里提示。 */
function ReminderSection() {
  const [on, setOn] = useState(remindersEnabled);
  const [perm, setPerm] = useState<NotifyPermission | null>(null);
  useEffect(() => {
    const refresh = () => {
      setOn(remindersEnabled());
      void notifyPermission().then(setPerm);
    };
    refresh();
    window.addEventListener('focus', refresh);
    const off = onReminderSettings(refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      off();
    };
  }, []);
  const toggle = async (v: boolean) => {
    setRemindersEnabled(v);
    // 第一次打开时顺便问通知权限（浏览器只允许在点击里问）
    if (v && perm === 'default') setPerm(await requestNotifyPermission());
  };
  const web = !isTauri();
  const hint = !on
    ? tr('关着：到点不提醒。只影响这台设备。')
    : perm === 'granted'
      ? web
        ? tr('到点发系统通知；念头团开着（标签页可以在后台）才会提醒。')
        : tr('到点发系统通知。')
      : perm === 'denied'
        ? web
          ? tr('通知被浏览器关掉了：到点只在念头团里提示。要系统通知，到浏览器的网站设置里允许通知。')
          : tr('通知被系统关掉了：到点只在念头团里提示。要系统通知，到系统设置里允许念头团发通知。')
        : perm === 'unsupported'
          ? tr('这里发不了系统通知：到点只在念头团里提示。')
          : tr('还没允许通知：到点只在念头团里提示。');
  return (
    <div className="card settings-card">
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('提醒通知')}</div>
            <div className="setting-hint">{hint}</div>
          </div>
          <div className="setting-actions">
            {on && perm === 'default' && (
              <Button variant="secondary" onPress={async () => setPerm(await requestNotifyPermission())}>
                {tr('允许通知')}
              </Button>
            )}
            <Switch label={tr('提醒通知')} isSelected={on} onChange={(v) => void toggle(v)} />
          </div>
        </div>
        <div className="setting">
          <div className="setting-text">
            <div className="setting-name">{tr('什么时候提醒')}</div>
            <div className="setting-hint">{tr('在任务上设「提醒」时间：有日期的那天、倒数日的目标日、定期打卡的每个要打卡的日子。计时有目标时长的，到点总会提醒。')}</div>
          </div>
        </div>
        <ToastPositionSetting />
    </div>
  );
}

/** 通知位置（Rei 2026-11-13 06:16）：app 里弹的提示放在哪儿。只存本机；手机屏幕窄，右上 / 右下按顶部 / 底部居中。 */
function ToastPositionSetting() {
  const { settings, set } = useSettings();
  const label: Record<ToastPosition, string> = {
    top: trc('通知位置', '顶部'),
    bottom: trc('通知位置', '底部'),
    'top-right': trc('通知位置', '右上角'),
    'bottom-right': trc('通知位置', '右下角'),
  };
  return (
    <div className="setting">
      <div className="setting-text">
        <div className="setting-name">{tr('通知位置')}</div>
        <div className="setting-hint">{tr('念头团里弹出的提示放在哪儿。手机屏幕窄，选右上角、右下角时放在顶部、底部正中。只在这台设备上生效。')}</div>
      </div>
      <Select
        label={tr('通知位置')}
        className="setting-select"
        value={normalizeToastPosition(settings.toastPosition)}
        onChange={(v) => set('toastPosition', normalizeToastPosition(v))}
        options={TOAST_POSITIONS.map((p) => ({ id: p, label: label[p] }))}
      />
    </div>
  );
}
