/**
 * 任务详情顶栏「…」菜单里有哪些项、按什么顺序、哪里加分隔线。
 * 「关闭」从详情底部挪进这里（Rei 2026-10-17「任务窗口底部的close按钮，移动到ellipsis下拉菜单中去」）：
 * 我的一天 ｜ 状态（直接标为完成、关闭 / 不再打卡，结束了的换成 重新打开 / 恢复打卡；打卡还有 归档 / 取消归档） ｜ 删除…
 * 归档（Rei 2026-11-02「打卡任务可以归档」）只给没结束的重复任务：先收起来，以后可能再打；「不再打卡」是结束这件事。
 * 归档了的只剩「取消归档」，不再给「不再打卡」（先取消归档再决定）。
 * 置顶（Rei 2026-11-08）：「置顶 / 取消置顶」跟在我的一天后面、同一组；置顶了的每天都在我的一天，不再给「加入 / 移出我的一天」。
 * 2026-11-12 起置顶是挂上 / 摘掉内置类型「置顶」。它是锁定的内置类型（04:20 起不能设成不显示），pinEnabled 总是 true，参数留着。
 * 收藏 / 紧急 / 重要（Rei 2026-11-19「也放在任务详情页右上角的"..."中，单独一个section」）：我的一天那组后面单独一组，
 * 三个都是开关（挂上 / 摘掉内置类型），挂着的打勾。归档了的打卡只剩「取消归档」，不给这组。
 * 纯逻辑，好测；TaskDetail 按 id 接上动作和图标。
 */
import { isFinished, type Task } from '@mindough/core';
import { dataLabel, tr } from './i18n';

export type MarkMenuId = 'star' | 'urgent' | 'important';

export type DetailMenuId = 'myday' | 'pin' | 'unpin' | MarkMenuId | 'skip' | 'unskip' | 'done' | 'close' | 'reopen' | 'archive' | 'unarchive' | 'delete';

/**
 * 跳过这一次（Rei 2026-12-13「打卡重复任务可以跳过这次打卡」）：能跳过给「跳过这次」，跳过了给「撤销跳过」，
 * 达标了、计时在走、不是打卡都不给（null）。排在状态那组最前面，和「不再打卡」「归档」一组。
 */
export type SkipMenuState = 'skip' | 'unskip' | null;

function skipEntry<T extends string>(skip: SkipMenuState): { id: T; label: string }[] {
  if (skip === 'skip') return [{ id: 'skip' as T, label: tr('跳过这次') }];
  if (skip === 'unskip') return [{ id: 'unskip' as T, label: tr('撤销跳过') }];
  return [];
}

export interface DetailMenuEntry {
  id: DetailMenuId;
  label: string;
  danger?: boolean;
  /** 这一项前面画一条分隔线（换了一组） */
  separator?: boolean;
  /** 开关项：true 打勾、false 不打勾；不是开关不写 */
  checked?: boolean;
}

/** 任务挂着哪几个标记类型（收藏、紧急、重要）。 */
export interface MarkState {
  star: boolean;
  urgent: boolean;
  important: boolean;
}

/** 收藏 / 紧急 / 重要这一组（第一项前画分隔线）。顺序同类型页：收藏、紧急、重要。 */
function markGroup(marks: MarkState): DetailMenuEntry[] {
  return [
    { id: 'star', label: dataLabel('收藏'), checked: marks.star, separator: true },
    { id: 'urgent', label: dataLabel('紧急'), checked: marks.urgent },
    { id: 'important', label: dataLabel('重要'), checked: marks.important },
  ];
}

/**
 * 我的一天这一组：没置顶的「加入 / 移出我的一天」+「置顶」；置顶了的只有「取消置顶」。置顶类型不显示了：只有我的一天。
 * dayOff：项目关了「出现在我的一天」（Rei 2026-12-11），不给「加入 / 移出我的一天」，置顶 / 取消置顶照常。
 */
function dayGroup<T extends string>(inDay: boolean, pinned: boolean, pinEnabled = true, dayOff = false): { id: T; label: string }[] {
  if (pinned && pinEnabled) return [{ id: 'unpin' as T, label: tr('取消置顶') }];
  const day = { id: 'myday' as T, label: inDay ? tr('移出我的一天') : tr('加入我的一天') };
  const pin = { id: 'pin' as T, label: tr('置顶') };
  if (dayOff) return pinEnabled ? [pin] : [];
  return pinEnabled ? [day, pin] : [day];
}

export function detailMenu(
  task: Pick<Task, 'status' | 'recurrence' | 'completion_mode' | 'archived_at' | 'pinned_at'>,
  inDay: boolean,
  pin: { pinned: boolean; enabled: boolean; dayOff?: boolean } = { pinned: !!task.pinned_at, enabled: true },
  marks?: MarkState,
  skip: SkipMenuState = null,
): DetailMenuEntry[] {
  const finished = isFinished(task.status);
  // 重复的倒数日（Rei 2026-11-12）不是打卡：还是「关闭」，没有归档
  const recurring = !!task.recurrence && task.completion_mode !== 'countdown';
  const out: DetailMenuEntry[] = dayGroup<DetailMenuId>(inDay, pin.pinned, pin.enabled, pin.dayOff);
  if (marks) out.push(...markGroup(marks));
  const status: DetailMenuEntry[] = [];
  if (recurring && !finished && task.archived_at) {
    // 归档了：不进我的一天，只能取消归档
    return [{ id: 'unarchive', label: tr('取消归档') }, { id: 'delete', label: tr('删除…'), danger: true, separator: true }];
  }
  if (finished) status.push({ id: 'reopen', label: recurring ? tr('恢复打卡') : tr('重新打开') });
  else {
    // 勾选完成的任务底部本来就有「完成」，这里不重复
    if (!recurring && task.completion_mode !== 'once') status.push({ id: 'done', label: tr('直接标为完成') });
    if (recurring) status.push(...skipEntry<DetailMenuId>(skip));
    status.push({ id: 'close', label: recurring ? tr('不再打卡') : tr('关闭') });
    if (recurring) status.push({ id: 'archive', label: tr('归档') });
  }
  status[0]!.separator = true;
  out.push(...status, { id: 'delete', label: tr('删除…'), danger: true, separator: true });
  return out;
}


export type HabitMenuId = 'open' | 'myday' | 'pin' | 'unpin' | 'skip' | 'unskip' | 'archive' | 'unarchive';

/** 一组菜单项，第一项前画分隔线。 */
const asGroup = <T extends string>(xs: { id: T; label: string }[]): { id: T; label: string; separator?: boolean }[] => xs.map((x, i) => (i === 0 ? { ...x, separator: true } : x));

/**
 * 打卡页一行的右键菜单（Rei 2026-11-02「打卡任务可以归档」；手机长按不出，Rei 2026-11-13）：查看详情 ｜ 加入 / 移出我的一天 ｜ 跳过这次 · 归档；
 * 归档了的：查看详情 ｜ 取消归档。跳过这次 / 撤销跳过（Rei 2026-12-13）见 SkipMenuState。
 */
export function habitMenu(archived: boolean, inDay: boolean, pinned = false, pinEnabled = true, dayOff = false, skip: SkipMenuState = null): { id: HabitMenuId; label: string; separator?: boolean }[] {
  if (archived) return [{ id: 'open', label: tr('查看详情') }, { id: 'unarchive', label: tr('取消归档'), separator: true }];
  return [{ id: 'open', label: tr('查看详情') }, ...asGroup(dayGroup<HabitMenuId>(inDay, pinned, pinEnabled, dayOff)), ...asGroup([...skipEntry<HabitMenuId>(skip), { id: 'archive' as HabitMenuId, label: tr('归档') }])];
}

