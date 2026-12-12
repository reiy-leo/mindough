// @vitest-environment happy-dom
/**
 * 我的一天新建的任务，日期自动是今天（Rei 2026-12-13 00:13「我的一天中新建任务，目标日期自动是今天」）：
 * 设置「默认日期：今天」默认开；老设备上存着的旧键 myDayDefaultToday=false 不再算数；
 * 今天按「一天从几点开始」算；建出来只占我的一天一行；建进关了「出现在我的一天」的项目时日期照样是今天、不进我的一天。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryAdapter, Store } from '@mindough/core';
import { readLocalSettings } from './settings';
import { createToday, todayDefaults } from './quick-add';
import { dayItems } from './myday-items';

afterEach(() => localStorage.clear());

async function open(at: Date) {
  return Store.open(new MemoryAdapter(), { now: () => at });
}

describe('设置「默认日期：今天」', () => {
  it('没设过：默认开', () => {
    expect(readLocalSettings().myDayDateToday).toBe(true);
  });

  it('老设备存着旧键 myDayDefaultToday=false：照样开', () => {
    localStorage.setItem('mindough:settings', JSON.stringify({ myDayDefaultToday: false, myDaySuggestions: false }));
    const s = readLocalSettings();
    expect(s.myDayDateToday).toBe(true);
    expect(s.myDaySuggestions).toBe(false);
  });

  it('自己关掉的（新键 false）：保持关', () => {
    localStorage.setItem('mindough:settings', JSON.stringify({ myDayDateToday: false }));
    expect(readLocalSettings().myDayDateToday).toBe(false);
  });
});

describe('我的一天添加框新建', () => {
  it('日期是今天，我的一天里只有一行', async () => {
    const store = await open(new Date(2026, 11, 13, 9));
    const today = store.today();
    const id = createToday(store, '买牛奶', today, { dateToday: readLocalSettings().myDayDateToday });
    expect(store.get('task', id)?.scheduled_date).toBe('2026-12-13');
    expect(dayItems(store).filter((i) => i.task.id === id)).toHaveLength(1);
    expect(store.list('my_day').filter((r) => !r.deleted && r.task_id === id)).toHaveLength(1);
  });

  it('凌晨 3 点、一天从 5 点开始：今天还是前一天', async () => {
    const store = await open(new Date(2026, 11, 13, 3));
    const today = store.today();
    expect(today).toBe('2026-12-12');
    const id = createToday(store, '写日报', today, { dateToday: true });
    expect(store.get('task', id)?.scheduled_date).toBe('2026-12-12');
    expect(dayItems(store).filter((i) => i.task.id === id)).toHaveLength(1);
  });

  it('关掉开关：照旧没日期，放进今天', async () => {
    const store = await open(new Date(2026, 11, 13, 9));
    const id = createToday(store, '买牛奶', store.today(), { dateToday: false });
    expect(store.get('task', id)?.scheduled_date).toBeNull();
    expect(dayItems(store).filter((i) => i.task.id === id)).toHaveLength(1);
  });
});

describe('我的一天按 N 的新建面板', () => {
  it('建进关了「出现在我的一天」的项目：日期照样是今天，不进我的一天', async () => {
    const store = await open(new Date(2026, 11, 13, 9));
    const g = store.insert('group', { name: '工作', icon: '💼', start_at: null, end_at: null, category_id: null, default_type_id: null, my_day_auto: false });
    const today = store.today();
    // 新建面板的默认值（App newTaskDefaults → todayDefaults）+ 用户在面板里挑了这个项目
    const t = store.createTask({ body_md: '周报', group_id: g.id, ...todayDefaults(true, today) });
    expect(t.scheduled_date).toBe('2026-12-13');
    expect(store.myDayOff(t.id)).toBe(true);
    expect(dayItems(store).some((i) => i.task.id === t.id)).toBe(false);
  });
});
