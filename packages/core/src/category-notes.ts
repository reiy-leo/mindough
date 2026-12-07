/**
 * 类型的注释（Rei 2026-12-07）：这个类型包括哪些常用场景，比如饮食：早餐、午饭、晚饭、零食、外卖、咖啡。
 * 给挑类型时看一眼就知道该选哪个。docs/CATEGORY-EDITOR.md「注释」。
 *
 * 存储：category.note（v27），一串场景用顿号「、」连起来，比如 `早餐、午饭、晚饭`。空 = 没写。
 * - 编辑器里一行文字，顿号、逗号（全角半角）、分号、换行都算分隔，存的时候统一成顿号、去掉空的和重复的（normalizeCategoryNote）。
 * - 最多 20 个场景、每个最多 20 个字；多的截掉。
 * - 空着时：自带类型显示默认注释（seed/category-notes.ts，按界面语言翻译）；自己建的什么都不显示。
 * - 用户写的照原样显示（不翻译），场景之间用当前语言的分隔（中文、日文「、」，别的「, 」）。
 */
import { dataEnglish, dataLabel, tr } from './i18n';
import { normCategoryName } from './categories';
import { DEFAULT_CATEGORY_NOTES, DEFAULT_CATEGORY_NOTES_BY_NAME } from './seed/category-notes';
import type { Category } from './types';

/** 存的时候场景之间的分隔。 */
export const CATEGORY_NOTE_SEPARATOR = '、'; // i18n-ignore 存储格式，不显示
export const CATEGORY_NOTE_MAX_SCENES = 20;
export const CATEGORY_NOTE_MAX_SCENE_LENGTH = 20;

/** 一串注释拆成场景：顿号、逗号、分号、换行、制表符都算分隔；去掉首尾空白、空的、重复的（不分大小写），最多 20 个。 */
export function parseCategoryNote(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[、,，;；\n\r\t]+/)) {
    const s = [...raw.replace(/\s+/g, ' ').trim()].slice(0, CATEGORY_NOTE_MAX_SCENE_LENGTH).join('').trim();
    if (!s) continue;
    const k = s.normalize('NFKC').toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= CATEGORY_NOTE_MAX_SCENES) break;
  }
  return out;
}

/** 存进数据库的样子：场景用顿号连起来；没有场景就是空串。 */
export function normalizeCategoryNote(text: string | null | undefined): string {
  return parseCategoryNote(text).join(CATEGORY_NOTE_SEPARATOR);
}

/** 自带类型的默认场景（中文原文）：按 id 认，认不出再按名字（用户自己建的同名类型）；都没有是空的。 */
export function defaultCategoryNote(c: Pick<Category, 'id' | 'name'>): readonly string[] {
  const byId = DEFAULT_CATEGORY_NOTES.get(c.id);
  if (byId) return byId;
  const key = normCategoryName(c.name);
  for (const [name, scenes] of DEFAULT_CATEGORY_NOTES_BY_NAME) if (normCategoryName(name) === key) return scenes;
  return [];
}

export interface CategoryNoteView {
  /** 显示的场景（默认的已经按界面语言翻好）。 */
  scenes: string[];
  /** 是不是默认注释（用户没写）。 */
  isDefault: boolean;
}

/** 这个类型现在显示的注释：用户写了就是用户的，没写就是默认的（翻译过）。 */
export function categoryNoteView(c: Pick<Category, 'id' | 'name' | 'note'>): CategoryNoteView {
  const own = parseCategoryNote(c.note);
  if (own.length) return { scenes: own, isDefault: false };
  return { scenes: defaultCategoryNote(c).map((s) => dataLabel(s)), isDefault: true };
}

/** 显示用的一行：场景按当前语言的分隔连起来（中文「、」，英文「, 」）。没有注释是空串。 */
export function categoryNoteText(c: Pick<Category, 'id' | 'name' | 'note'>): string {
  return categoryNoteView(c).scenes.join(tr('、'));
}

/** 编辑框里一开始填什么：用户写过的照原样；没写的自带类型填默认的（按界面语言），改了才存。 */
export function categoryNoteDraft(c: Pick<Category, 'id' | 'name' | 'note'>): string {
  return categoryNoteText(c);
}

/**
 * 编辑框里改完要存什么：和默认注释（当前语言显示的样子）一模一样就存空（还当默认，换语言照样翻译），
 * 否则存整理过的样子。返回 null 表示和现在存的一样，不用写。
 */
export function categoryNoteToSave(c: Pick<Category, 'id' | 'name' | 'note'>, text: string): string | null {
  const scenes = parseCategoryNote(text);
  const shownDefault = defaultCategoryNote(c).map((s) => dataLabel(s));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const next = shownDefault.length && same(scenes, shownDefault) ? '' : scenes.join(CATEGORY_NOTE_SEPARATOR);
  return next === (c.note ?? '') ? null : next;
}

/** 搜类型时按注释能对上的词：用户写的场景；没写时默认场景的中文、当前语言、英文三种说法。 */
export function categoryNoteTerms(c: Pick<Category, 'id' | 'name' | 'note'>): string[] {
  const own = parseCategoryNote(c.note);
  if (own.length) return own;
  return defaultCategoryNote(c).flatMap((s) => [s, dataLabel(s), dataEnglish(s)]);
}

/** 注释里有没有包含搜索词的场景（只比包含，不比拼音首字母，免得两个字母就对上一大片）。 */
export function categoryNoteMatches(terms: readonly string[], query: string): boolean {
  const q = query.normalize('NFKC').trim().toLowerCase();
  if (!q) return false;
  return terms.some((t) => t.normalize('NFKC').toLowerCase().includes(q));
}
