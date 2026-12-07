/** 全局搜索（⌘K / Ctrl+K）：搜正文、类型字段（片名、店名…）、资料库、人物、组。 */
import { fieldText, searchableMarkdown, stripUnderlineTags, stripWithLiterals, taskTitle } from './preview';
import { itemSubtitle, mergedData } from './library';
import { isHiddenFieldKey } from './lookup';
import { isFinished, type Category, type Group, type Milestone, type JournalPost, type LibraryItem, type Person, type Task, type TaskCategory, type TaskItem, type TaskPerson, type TaskType } from './types';
import { formatDate } from './dates';
import { moodLabel } from './journal';
import { postTime } from './journal-feed';
import { taskTextMatches } from './task-match';

import { dataLabel, tr, trc } from './i18n';
export type SearchHit =
  | { kind: 'task'; id: string; title: string; snippet: string; score: number; task: Task }
  | { kind: 'person'; id: string; title: string; snippet: string; score: number; person: Person }
  | { kind: 'group'; id: string; title: string; snippet: string; score: number; group: Group }
  | { kind: 'item'; id: string; title: string; snippet: string; score: number; item: LibraryItem; type: TaskType | undefined }
  /** 日记的一条（2026-10-28 起是 Feed 流）：title = 日期 + 时间（「2026年10月17日 · 14:30」），snippet = 命中附近的文字。排在任务后面。 */
  | { kind: 'journal'; id: string; title: string; snippet: string; score: number; post: JournalPost };

export interface SearchIndexInput {
  tasks: readonly Task[];
  types: readonly TaskType[];
  people: readonly Person[];
  groups: readonly Group[];
  taskPeople: readonly TaskPerson[];
  /** 资料库条目：任务按它补全片名等字段，条目本身也能搜到。 */
  items?: readonly LibraryItem[];
  /** 日记的条目（搜正文和心情的名字）。任务评论（task_id 有值）不算日记：命中算到它的任务上。 */
  journal?: readonly JournalPost[];
  /** 多类型与多资料（Rei 2026-10-28）：任务挂的其余资料、类型的名字也算进去。 */
  taskItems?: readonly TaskItem[];
  taskCategories?: readonly TaskCategory[];
  categories?: readonly Category[];
  /** 项目里程碑（Rei 2026-11-13）：任务挂的里程碑名字也算进去（里程碑要属于任务现在的项目）。 */
  milestones?: readonly Milestone[];
}

const norm = (s: string) => s.toLowerCase().normalize('NFKC');

function scoreText(hay: string, terms: string[]): number {
  const h = norm(hay);
  let score = 0;
  for (const t of terms) {
    const i = h.indexOf(t);
    if (i < 0) return 0;
    score += i === 0 ? 3 : 1;
  }
  return score;
}

function snippetAround(text: string, term: string, radius = 24): string {
  // 去掉 markdown 标记（# 标题、> 引用、- [ ] 清单、**粗体**、下划线标签、反斜杠转义）再取片段；行内代码原样
  const flat = stripWithLiterals(text, (s) =>
    stripUnderlineTags(s)
      .replace(/(^|\n)\s*(#{1,6}|>|[-*+](\s+\[[ xX]\])?|\d+[.)])\s+/g, '$1')
      .replace(/[*_`~]/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
  const i = norm(flat).indexOf(term);
  if (i < 0) return flat.slice(0, radius * 2);
  const start = Math.max(0, i - radius);
  return (start > 0 ? '…' : '') + flat.slice(start, i + term.length + radius) + (i + term.length + radius < flat.length ? '…' : '');
}

export function search(input: SearchIndexInput, query: string, limit = 30): SearchHit[] {
  const terms = norm(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const typeById = new Map(input.types.map((t) => [t.id, t]));
  const personById = new Map(input.people.filter((p) => !p.deleted).map((p) => [p.id, p]));
  const groupById = new Map(input.groups.filter((g) => !g.deleted).map((g) => [g.id, g]));
  const peopleOfTask = new Map<string, string[]>();
  for (const tp of input.taskPeople) {
    if (tp.deleted) continue;
    const name = personById.get(tp.person_id)?.name;
    if (name) peopleOfTask.set(tp.task_id, [...(peopleOfTask.get(tp.task_id) ?? []), name]);
  }
  const itemById = new Map((input.items ?? []).filter((i) => !i.deleted).map((i) => [i.id, i]));
  const catById = new Map((input.categories ?? []).map((c) => [c.id, c]));
  const refText = new Map<string, string[]>();
  const pushRef = (taskId: string, text: string | undefined) => {
    if (text) refText.set(taskId, [...(refText.get(taskId) ?? []), text]);
  };
  for (const x of input.taskItems ?? []) if (!x.deleted) pushRef(x.task_id, itemById.get(x.item_id)?.name);
  for (const x of input.taskCategories ?? []) {
    const c = catById.get(x.category_id);
    if (!x.deleted && c) pushRef(x.task_id, `${c.name} ${dataLabel(c.name)}`);
  }
  const milestoneById = new Map((input.milestones ?? []).filter((m) => !m.deleted).map((m) => [m.id, m]));
  const milestoneText = (t: Task) => {
    const m = t.milestone_id ? milestoneById.get(t.milestone_id) : undefined;
    return m && m.group_id === t.group_id ? m.name : '';
  };
  // 任务评论（docs/JOURNAL.md「任务评论」）：正文和心情名算进任务，搜到的是任务
  const commentsOf = new Map<string, JournalPost[]>();
  for (const p of input.journal ?? []) if (!p.deleted && p.task_id) commentsOf.set(p.task_id, [...(commentsOf.get(p.task_id) ?? []), p]);
  const hits: SearchHit[] = [];
  for (const it of itemById.values()) {
    const type = typeById.get(it.type_id);
    // 归档类型的资料照常能搜到（Rei 2026-10-17：「搜索里出它的资料。归档只是让它不能被后续任务使用」）
    const sub = itemSubtitle(type, it.fields);
    const s = scoreText(`${it.name} ${Object.entries(it.fields).filter(([k]) => !isHiddenFieldKey(k)).map(([, v]) => fieldText(v)).join(' ')} ${searchableMarkdown(it.note_md)}`, terms);
    if (s > 0) hits.push({ kind: 'item', id: it.id, title: it.name, snippet: sub, score: s + (scoreText(it.name, terms) > 0 ? 6 : 0), item: it, type });
  }
  for (const t0 of input.tasks) {
    if (t0.deleted) continue;
    const type = t0.type_id ? typeById.get(t0.type_id) : undefined;
    const item = t0.library_item_id ? itemById.get(t0.library_item_id) : undefined;
    const t = item ? { ...t0, type_data: mergedData(type, t0, item) } : t0;
    const fields = Object.entries(t.type_data)
      .map(([k, v]) => {
        if (isHiddenFieldKey(k)) return '';
        const def = type?.fields.find((f) => f.key === k);
        if (def?.kind === 'person' && typeof v === 'string') return personById.get(v)?.name ?? '';
        if (def?.kind === 'image') return '';
        return fieldText(v);
      })
      .join(' ');
    const comments = commentsOf.get(t.id) ?? [];
    const commentText = comments.map((c) => `${searchableMarkdown(c.body_md)} ${moodLabel(c.mood)}`).join(' ');
    const extra = [fields, (peopleOfTask.get(t.id) ?? []).join(' '), (refText.get(t.id) ?? []).join(' '), t.group_id ? (groupById.get(t.group_id)?.name ?? '') : '', milestoneText(t0), commentText].join(' ');
    const title = taskTitle(t);
    const body = searchableMarkdown(t.body_md);
    let s = scoreText(`${title} ${body} ${extra}`, terms);
    // 和挑任务的搜索一致（task-match.ts）：标题的拼音首字母 / 全拼、去掉 markdown 标记后的正文也算
    if (!s && taskTextMatches(title, t.body_md, query)) s = 1;
    if (s > 0) {
      const titleBoost = scoreText(title, terms) > 0 ? 5 : 0;
      const done = isFinished(t.status) ? -2 : 0;
      // 片段只取内容里命中的那段；资料字段（年份、平台…）不拼进片段，免得一长串
      const inBody = norm(body).includes(terms[0]!);
      // 正文没中、评论中了：片段取那条评论里命中的那段
      const inComment = inBody ? undefined : comments.find((c) => norm(searchableMarkdown(c.body_md)).includes(terms[0]!));
      const snippet = inBody ? snippetAround(t.body_md, terms[0]!) : inComment ? snippetAround(inComment.body_md, terms[0]!) : '';
      hits.push({ kind: 'task', id: t.id, title, snippet, score: s + titleBoost + done, task: t0 });
    }
  }
  for (const p of personById.values()) {
    const s = scoreText(`${p.name} ${p.relation ?? ''} ${searchableMarkdown(p.note_md)}`, terms);
    if (s > 0) hits.push({ kind: 'person', id: p.id, title: p.name, snippet: p.relation ?? '', score: s + 4, person: p });
  }
  for (const g of groupById.values()) {
    const s = scoreText(g.name, terms);
    if (s > 0) hits.push({ kind: 'group', id: g.id, title: g.name, snippet: trc('属性', '项目'), score: s + 4, group: g });
  }
  for (const p of input.journal ?? []) {
    if (p.deleted || p.task_id || !(p.body_md.trim() || p.mood)) continue;
    const date = formatDate(p.day, { year: true });
    const s = scoreText(`${searchableMarkdown(p.body_md)} ${moodLabel(p.mood)} ${p.day} ${date}`, terms);
    const time = postTime(p.created_at);
    // 比任务低一点（同样命中时任务在前）
    if (s > 0) hits.push({ kind: 'journal', id: p.id, title: time ? `${date} · ${time}` : date, snippet: snippetAround(p.body_md, terms[0]!) || moodLabel(p.mood), score: s - 0.5, post: p });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
