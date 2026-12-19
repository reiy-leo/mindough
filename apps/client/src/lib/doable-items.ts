/**
 * 过期积压页上的任务（页面和侧栏数字共用一份，数字就等于页上的条数）：
 * 当前使用场景里的、没归档项目里的、没做完的、只做一次的、已经过期的任务，最近过期在上（core Store.overdueBacklog）。
 * 「今天」按一天从几点开始算（logicalToday）。
 */
import { logicalToday, type Store, type Task } from '@mindough/core';

export function doableTasks(store: Store, now: Date = store.now()): Task[] {
  return store.overdueBacklog(now, logicalToday(now));
}
