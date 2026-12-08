/**
 * 编辑器用到的 Tiptap 扩展（Rei 2026-10-25 换成 Tiptap）。全部是开源扩展（StarterKit 里的那些单独引、表格、图片），没用付费的 Pro 扩展；
 * 公式、提示块、折叠块、脚注、HTML 片段、链接是自己写的（gh-syntax.ts、details.ts、这里）。
 * 不直接用 StarterKit：它会把官方 Underline、官方 Link（连带 linkifyjs）一起打进包里；下划线（三种样式，存成 `<u>`）和链接都是自己写的（underline.ts、这里）。
 *
 * 节点名用 Tiptap 自己的（paragraph、bulletList、listItem、codeBlock、hardBreak、table、tableRow…）；
 * 自己写的沿用以前的名字（gh_alert、math_inline、math_block、details、details_summary、footnote_reference、footnote_definition、html）。
 * 和 Milkdown 一样的地方：
 * - 一种列表项 listItem，`checked` 不是 null 就是清单项（`- [ ]`），所以一个列表里可以混着写；
 * - 单换行读成 hardBreak（isInline），显示成空格、写回还是换行；Shift+Enter 是真的换行（写成 `\`）；
 * - 粗体 / 强调记下原来的符号（`*` / `_`），表格格子里只有一段；
 * - 快捷键和以前一样（删除线 ⌘⌥X、列表 ⌘⌥8 / ⌘⌥7、代码块 ⌘⌥C、引用 ⌘⇧B、标题 ⌘⌥1–6）；2026-11-03 加了下划线 ⌘U（+1 波浪线、+2 双线）和 ⌘? 快捷键提示。
 *
 * 全角写法（Rei 2026-11-21 方案 B）：中文输入法不用切英文，行首打全角符号再打空格也变格式，和半角写法走同一套规则——
 * 「》 」引用、「》》 」折叠块（details.ts）、「【】 」清单、「1。 」编号列表、「··· 」代码块。
 * 只在一块开头认；第一行标题里、代码块里不认；变了以后马上退格变回原来的字；存的还是标准 markdown（`> `、`- [ ]`、`1.`、```` ``` ````）。
 */
import { TaskMention } from './mention';
import { DateMentionNode } from './date-mention';
import { Extension, InputRule as TiptapInputRule, Mark, Node, markInputRule, mergeAttributes, textblockTypeInputRule, wrappingInputRule, type AnyExtension } from '@tiptap/core';
import { Document } from '@tiptap/extension-document';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import { Heading } from '@tiptap/extension-heading';
import { Blockquote } from '@tiptap/extension-blockquote';
import { HorizontalRule } from '@tiptap/extension-horizontal-rule';
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions';
import { Bold, starInputRegex as boldStar, underscoreInputRegex as boldUnderscore } from '@tiptap/extension-bold';
import { Italic, starInputRegex as italicStar, underscoreInputRegex as italicUnderscore } from '@tiptap/extension-italic';
import { Strike } from '@tiptap/extension-strike';
import { HardBreak } from '@tiptap/extension-hard-break';
import { CodeBlock } from '@tiptap/extension-code-block';
import { Code } from '@tiptap/extension-code';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import { Image } from '@tiptap/extension-image';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { InputRule, inputRules } from '@tiptap/pm/inputrules';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import { findWrapping } from '@tiptap/pm/transform';
import { addColumn, addRow, goToNextCell, isInTable, selectedRect, TableMap } from '@tiptap/pm/tables';
import { Fragment, Slice, type Node as PMNode, type NodeType, type Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { isRemoteImage, remoteImageText } from '../../lib/remote-image';
import { isBlockedHref, schemeOf } from '../../lib/link-scheme';
import { ghExtensions } from './gh-syntax';
import { clipboardPlugin } from './clipboard';
import { detailsExtensions } from './details';
import type { MarkdownIO } from './markdown';
import { Underline } from './underline';
import { Highlight } from './highlight';
import { quoteColorOf } from './quote-color';
import { isHelpShortcut } from './shortcuts';
import { guardTitleRules } from './title';
import { tableDeleteKeys } from './table-delete';

// ───────── 链接的小工具（MdEditor 和测试也用）─────────

/** 文档里的一段链接：[from, to) 与地址。 */
export interface LinkRange {
  from: number;
  to: number;
  href: string;
}

/** 网址缺协议时补 https://（mailto: codex:// 之类有协议的照原样；a.com:8080 是端口，照样补）。 */
export const withProtocol = (url: string) => (schemeOf(url) ? url : `https://${url}`);

/** 手打的 [文字](网址) / [](网址)；前面是 ! 的是图片，不管。也认全角括号（中文输入法）。 */
export const LINK_INPUT_RE = /(?<!!)\[([^\]]*)\][(（]([^)）\s]+)[)）]$/;
/** 手打 <网址> / <mailto:…> / <codex://…>：打完 > 变成链接（任何协议，挡掉的协议在规则里再判）。 */
export const ANGLE_LINK_RE = /<([a-z][a-z0-9+.-]{1,31}:[^\s<>]+)>$/i;
/**
 * 手打裸网址后接空格：网址变成链接（GFM 自动链接，同粘贴 / 读入时的样子）。末尾的标点不算网址。
 * 除了 http(s) / www，别的 App 的「scheme://…」也认（codex://、obsidian://，Rei 2026-11-03）；挡掉的协议在规则里再判。
 */
export const BARE_URL_RE = /(?:^|[\s(（])((?:https?:\/\/|www\.|[a-z][a-z0-9+.-]{1,31}:\/\/)[^\s<>]*[^\s<>.,;:!?'"）)\]】，。；：！？、])[.,;:!?'"）)\]】，。；：！？、]*\s$/i;
/** 全角写法（Rei 2026-11-21 方案 B）：中文输入法打出来的符号，行首打完再打空格。 */
/** 「》 」：引用（同 `> `）。 */
export const FW_QUOTE_RE = /^\s*》\s$/;
/** 「1。 」：编号列表，起始号按数字（同 `1. `）。 */
export const FW_ORDERED_RE = /^(\d+)。\s$/;
/** 「··· 」：代码块（三个中点 U+00B7，中文输入法里 ` 键打出来的就是它；同 ```` ``` ````，后面可以带语言）。 */
export const FW_CODE_RE = /^\u00b7{3}([a-z]+)?[\s\n]$/;
/**
 * 「【】 」/「【 】 」：没勾的清单项（同 `[ ] `）。
 * 中文输入法打「【」常常自动补上「】」、光标停在中间，这时再打空格是「【 」后面跟着「】」——也算（match[1] 为空，由规则检查后面那个「】」）。
 */
export const FW_TASK_RE = /^\s*【\s?(】)?\s$/;

/**
 * 全角清单规则要删的范围：[start, end) 是打的那几个字（不含最后的空格），光标后面紧跟的「】」也一起删。
 * 不是清单写法（没闭合、后面也没「】」）返回 null。
 */
export function fwTaskEnd(state: EditorState, match: RegExpMatchArray, end: number): number | null {
  if (match[1]) return end;
  const $e = state.doc.resolve(end);
  const next = $e.parent.textBetween($e.parentOffset, Math.min($e.parent.content.size, $e.parentOffset + 1), '', '\ufffc');
  return next === '】' ? end + 1 : null; // i18n-ignore：全角写法的符号
}

/** 一行 |a|b|（至少两列，或一列也行）：回车变成表格，这行当表头。 */
export const TABLE_ROW_RE = /^\|(?:[^|]*\|)+\s*$/;

/** 把一行 |a|b| 拆成单元格文字。 */
export function tableCells(line: string): string[] | null {
  const t = line.trim();
  if (!TABLE_ROW_RE.test(t)) return null;
  const cells = t.slice(1, -1).split('|').map((c) => c.trim());
  // |---|---| 这种是分隔行，不当表头
  if (cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells;
}

// ───────── 节点 / mark ─────────

/** 粗体 / 强调：记下原来的符号（* 或 _），不画在页面上。 */
const markerAttr = { marker: { default: '*', rendered: false } };

const MdBold = Bold.extend({
  addAttributes: () => markerAttr,
  addInputRules() {
    return [markInputRule({ find: boldStar, type: this.type }), markInputRule({ find: boldUnderscore, type: this.type, getAttributes: { marker: '_' } })];
  },
});
const MdItalic = Italic.extend({
  addAttributes: () => markerAttr,
  addInputRules() {
    return [markInputRule({ find: italicStar, type: this.type }), markInputRule({ find: italicUnderscore, type: this.type, getAttributes: { marker: '_' } })];
  },
});

const MdStrike = Strike.extend({
  addKeyboardShortcuts() {
    return { 'Mod-Alt-x': () => this.editor.commands.toggleStrike() };
  },
});

/**
 * 引用：多认一个全角「》 」（同 `> `；空引用里再打「》 」变折叠块，见 details.ts，那条优先级更高）。
 * color：九色之一或 null（默认），画成 data-color，存法和点竖条换色见 quote-color.ts（Rei 2026-11-22）。
 */
const MdBlockquote = Blockquote.extend({
  addAttributes: () => ({
    color: {
      default: null,
      parseHTML: (el: HTMLElement) => quoteColorOf(el.getAttribute('data-color')),
      renderHTML: (a: Record<string, unknown>) => {
        const c = quoteColorOf(a.color);
        return c ? { 'data-color': c } : {};
      },
    },
  }),
  addInputRules() {
    return [...(this.parent?.() ?? []), wrappingInputRule({ find: FW_QUOTE_RE, type: this.type })];
  },
});

/** 单换行（isInline）显示成一个空格；Shift+Enter 才是真的换行。表格里 Shift+Enter 加一列（tableKeys，先过它），代码块里换成 \n。 */
/** 行内代码外面可以再套粗体 / 链接（`**\`x\`**`），和 markdown 一样；Tiptap 默认不让。 */
const MdCode = Code.extend({ excludes: '' });

const MdHardBreak = HardBreak.extend({
  addAttributes: () => ({ isInline: { default: false, rendered: false } }),
  renderHTML({ node }) {
    return node.attrs.isInline ? ['span', { 'data-type': 'hardbreak', 'data-is-inline': 'true' }, ' '] : ['br', { 'data-type': 'hardbreak' }];
  },
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () => {
        const { $from } = this.editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (name === 'table') return true;
          if (name === 'codeBlock') return this.editor.commands.insertContent('\n');
        }
        return this.editor.commands.setHardBreak();
      },
    };
  },
});

const MdCodeBlock = CodeBlock.extend({
  addAttributes() {
    return { language: { default: '', rendered: false } };
  },
  addInputRules() {
    return [...(this.parent?.() ?? []), textblockTypeInputRule({ find: FW_CODE_RE, type: this.type, getAttributes: (m) => ({ language: m[1] }) })];
  },
  renderHTML({ node }) {
    const lang = String(node.attrs.language ?? '');
    return ['pre', lang ? { 'data-language': lang } : {}, ['code', lang ? { class: `language-${lang}` } : {}, 0]];
  },
});

const MdBulletList = BulletList.extend({
  addAttributes: () => ({ spread: { default: false, rendered: false } }),
  renderHTML({ node, HTMLAttributes }) {
    return ['ul', mergeAttributes(HTMLAttributes, { 'data-spread': String(node.attrs.spread) }), 0];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Alt-8': () => this.editor.commands.toggleBulletList() };
  },
});

const MdOrderedList = OrderedList.extend({
  addAttributes() {
    return { start: { default: 1, rendered: false }, spread: { default: true, rendered: false } };
  },
  renderHTML({ node }) {
    return ['ol', { ...(node.attrs.start === 1 ? {} : { start: node.attrs.start }), 'data-spread': String(node.attrs.spread) }, 0];
  },
  addKeyboardShortcuts() {
    return { 'Mod-Alt-7': () => this.editor.commands.toggleOrderedList() };
  },
  // 「1。 」同 `1. `（接在前面的编号列表后面时并进去，规则同官方）
  addInputRules() {
    const joinPredicate = (m: RegExpMatchArray, node: PMNode) => node.childCount + Number(node.attrs.start) === +m[1]!;
    return [...(this.parent?.() ?? []), wrappingInputRule({ find: FW_ORDERED_RE, type: this.type, getAttributes: (m) => ({ start: +m[1]! }), joinPredicate })];
  },
});

/** 列表项：checked 不是 null 就是清单项（勾画在 ::before 上，点它切换，见 taskToggle）。 */
const MdListItem = ListItem.extend({
  addAttributes() {
    return {
      label: { default: '•', rendered: false },
      listType: { default: 'bullet', rendered: false },
      spread: { default: true, rendered: false },
      checked: { default: null, rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'li',
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          const c = el.dataset.checked;
          return { label: el.dataset.label ?? '•', listType: el.dataset.listType ?? 'bullet', spread: el.dataset.spread === 'true', checked: c === 'true' ? true : c === 'false' ? false : null };
        },
      },
    ];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    const base = { 'data-label': a.label, 'data-list-type': a.listType, 'data-spread': String(a.spread) };
    return ['li', a.checked == null ? base : { 'data-item-type': 'task', ...base, 'data-checked': String(a.checked) }, 0];
  },
  /**
   * Notion 式清单快捷（Rei 2026-10-25「checklist的markdown trigger `- [ ] `好复杂」）：普通段落开头打 `[] ` / `[ ] ` 变成没勾的清单项，
   * `[x] ` 变成勾上的。我们没用官方 TaskItem（一种 listItem 靠 checked 区分，列表里能混写），所以规则挂在这里：
   * 包进无序列表，再把这一项标成清单。已经在列表项里的交给 behaviorExtension 的 `[ ] ` 规则。存的还是 `- [ ]`。
   */
  addInputRules() {
    /** 段落开头的这几个字（[from, to)）删掉、整段包进无序列表，这一项标成清单。 */
    const toTask = (state: EditorState, from: number, to: number, checked: boolean) => {
      const list = state.schema.nodes.bulletList;
      const $s = state.doc.resolve(from);
      if (!list || $s.parent.type.name !== 'paragraph') return null;
      for (let d = $s.depth; d > 0; d--) if ($s.node(d).type.name === this.name) return null;
      const tr = state.tr.delete(from, to);
      const $b = tr.doc.resolve(tr.mapping.map(from));
      const blockRange = $b.blockRange();
      const wrapping = blockRange && findWrapping(blockRange, list);
      if (!blockRange || !wrapping) return null;
      tr.wrap(blockRange, wrapping);
      // 包好以后：bulletList(start) > listItem(start + 1)
      const li = tr.doc.nodeAt(blockRange.start + 1);
      if (li?.type !== this.type) return null;
      tr.setNodeMarkup(blockRange.start + 1, undefined, { ...li.attrs, checked });
      return tr;
    };
    return [
      new TiptapInputRule({
        find: /^\s*\[([ xX]?)\]\s$/,
        handler: ({ state, range, match }) => (toTask(state, range.from, range.to, (match[1] ?? '').toLowerCase() === 'x') ? undefined : null),
      }),
      // 全角「【】 」「【 】 」，光标夹在「【」「】」中间打空格也算（Rei 2026-11-21）
      new TiptapInputRule({
        find: FW_TASK_RE,
        handler: ({ state, range, match }) => {
          const to = fwTaskEnd(state, match, range.to);
          return to != null && toTask(state, range.from, to, false) ? undefined : null;
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    return {
      // 清单项里回车：新的一项还是没勾的清单项
      Enter: () => {
        const { $from } = this.editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const n = $from.node(d);
          if (n.type.name === this.name) return this.editor.commands.splitListItem(this.name, n.attrs.checked != null ? { checked: false } : {});
        }
        return false;
      },
      // Tab / Shift+Tab 在 editorKeys 里统一处理
    };
  },
});

/** 网络图片不加载，显示成文字（判断见 lib/remote-image.ts）；自己的图（data:、/api/assets/）照常。 */
const MdImage = Image.extend({
  // 手打 ![…](…) 不变成图片（和以前一样，留着原文）
  addInputRules: () => [],
  addAttributes() {
    // 网络图片显示成 span（见 renderHTML），地址在 data-*；两种都认
    const read = (k: string) => (el: HTMLElement) => el.getAttribute(`data-${k}`) ?? el.getAttribute(k) ?? '';
    return {
      src: { default: '', rendered: false, parseHTML: read('src') },
      alt: { default: '', rendered: false, parseHTML: read('alt') },
      title: { default: '', rendered: false, parseHTML: read('title') },
    };
  },
  parseHTML() {
    return [{ tag: 'img[src]' }, { tag: 'span.md-remote-image[data-src]' }];
  },
  renderHTML({ node }) {
    const src = String(node.attrs.src ?? '');
    const alt = String(node.attrs.alt ?? '');
    // 网络图片：连 <img> 都不建（复制、拖动时也不会去拉图），地址放在 data-src 里，粘回来还是图片
    if (isRemoteImage(src)) return ['span', { class: 'md-remote-image', title: src, 'data-src': src, 'data-alt': alt, 'data-title': String(node.attrs.title ?? '') }, remoteImageText(src, alt)];
    return ['img', { src, ...(node.attrs.alt ? { alt: node.attrs.alt } : {}), ...(node.attrs.title ? { title: node.attrs.title } : {}) }];
  },
  addNodeView() {
    return ({ node }) => {
      const src = String(node.attrs.src ?? '');
      const alt = String(node.attrs.alt ?? '');
      const title = String(node.attrs.title ?? '');
      if (isRemoteImage(src)) {
        const dom = document.createElement('span');
        dom.className = 'md-remote-image';
        dom.textContent = remoteImageText(src, alt);
        dom.title = src;
        return { dom, ignoreMutation: () => true };
      }
      const dom = document.createElement('img');
      dom.src = src;
      if (alt) dom.alt = alt;
      if (title) dom.title = title;
      return { dom, ignoreMutation: () => true };
    };
  },
}).configure({ inline: true, allowBase64: true });

const cellContent = { content: 'paragraph' };
const MdTableCell = TableCell.extend(cellContent);
const MdTableHeader = TableHeader.extend(cellContent);
const MdTable = Table.extend({
  // Tab 在 editorKeys 里处理（和以前一样：只在格子间跳，不自动加行）；加行、加列用回车、Shift+回车（tableKeys）
  addKeyboardShortcuts() {
    const parent = this.parent?.() ?? {};
    const { Tab: _t, 'Shift-Tab': _s, ...rest } = parent as Record<string, () => boolean>;
    return rest;
  },
}).configure({ resizable: false });

/** 段落里的 HTML 片段（`<kbd>`、`<br>`、`<!-- -->`…）：原样留着，显示成源码。 */
export const Html = Node.create({
  name: 'html',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ value: { default: '', rendered: false } }),
  parseHTML: () => [{ tag: 'span[data-type="html"]', getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value ?? '' }) }],
  renderHTML: ({ node }) => ['span', { 'data-type': 'html', 'data-value': String(node.attrs.value) }, String(node.attrs.value)],
});

/** 脚注引用 `[^1]`：上标，整个当一个字，不在编辑器里改。 */
export const FootnoteReference = Node.create({
  name: 'footnote_reference',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ label: { default: '', rendered: false } }),
  parseHTML: () => [{ tag: 'sup[data-type="footnote_reference"]', getAttrs: (dom) => ({ label: (dom as HTMLElement).dataset.label ?? '' }) }],
  renderHTML: ({ node }) => ['sup', { 'data-label': String(node.attrs.label), 'data-type': 'footnote_reference' }, String(node.attrs.label)],
});

/** 脚注定义 `[^1]: …`：标号 + 内容。 */
export const FootnoteDefinition = Node.create({
  name: 'footnote_definition',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes: () => ({ label: { default: '', rendered: false } }),
  parseHTML: () => [{ tag: 'dl[data-type="footnote_definition"]', contentElement: 'dd', getAttrs: (dom) => ({ label: (dom as HTMLElement).dataset.label ?? '' }) }],
  renderHTML: ({ node }) => ['dl', { 'data-label': String(node.attrs.label), 'data-type': 'footnote_definition' }, ['dt', { contenteditable: 'false' }, String(node.attrs.label)], ['dd', 0]],
});

/** 不收的链接地址：能跑脚本的、读本机文件的（见 lib/link-scheme.ts）。 */
const unsafeHref = (href: string) => isBlockedHref(href);

/** 链接：只有 href / title（就是 markdown 里那两样）。点开、悬停浮层、手打转换都在 behaviorExtension。 */
export const Link = Mark.create({
  name: 'link',
  priority: 1000,
  keepOnSplit: false,
  exitable: true,
  inclusive: false,
  addAttributes: () => ({ href: { default: null, rendered: false }, title: { default: null, rendered: false } }),
  parseHTML: () => [{ tag: 'a[href]', getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href'), title: (dom as HTMLElement).getAttribute('title') }) }],
  renderHTML: ({ mark }) => {
    const href = String(mark.attrs.href ?? '');
    return ['a', { href: unsafeHref(href) ? '' : href, ...(mark.attrs.title ? { title: mark.attrs.title } : {}) }, 0];
  },
});

/** 组成文档结构的扩展（schema）。测试和 getSchema 也用它。 */
export function schemaExtensions(): AnyExtension[] {
  return [
    Document,
    Paragraph,
    Text,
    Heading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
    MdBlockquote,
    HorizontalRule,
    MdBold,
    MdItalic,
    MdStrike,
    Underline,
    Highlight,
    MdCode,
    MdHardBreak,
    MdCodeBlock.configure({ enableTabIndentation: false }),
    MdBulletList,
    MdOrderedList,
    MdListItem,
    ListKeymap,
    Link,
    MdImage,
    MdTable,
    TableRow,
    MdTableHeader,
    MdTableCell,
    Html,
    TaskMention,
    DateMentionNode,
    FootnoteReference,
    FootnoteDefinition,
    ...ghExtensions,
    ...detailsExtensions,
    UndoRedo,
    Dropcursor.configure({ color: 'var(--accent)', width: 2 }),
    Gapcursor,
  ];
}

// ───────── 行为 ─────────

export interface BehaviorOptions {
  placeholder: () => string;
  onEscape?: () => void;
  onLinkShortcut?: () => void;
  /** ⌘ / Ctrl + Enter（日记输入框拿它发送）；不给就照常换行。 */
  onModEnter?: () => void;
  /** ⌘? / ⌘/：开关「写法和快捷键」浮层。 */
  onHelpShortcut?: () => void;
  /** 鼠标移到链接上（range）/ 移开（null）。 */
  onLinkHover?: (link: LinkRange | null, el: HTMLElement | null) => void;
  /** 点了链接：打开它。 */
  onLinkOpen?: (href: string) => void;
  /** 粘贴 / 拖进来的图片被拦下了：提示一下。 */
  onImageBlocked?: () => void;
  /** 拿 markdown 读写（粘贴 markdown、复制成 markdown）。 */
  io: () => MarkdownIO;
}

/**
 * pos 所在那段链接（同一个 link mark 连着的几个文字节点合成一段）。
 * strict：空光标只认在链接里面（不含两端）；inclusive 用于鼠标指着的那个字。
 */
export function linkRangeAt(doc: PMNode, pos: number, strict = true): LinkRange | null {
  const type = doc.type.schema.marks.link;
  if (!type) return null;
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.inlineContent) return null;
  const start = $pos.start();
  type Run = { from: number; to: number; mark: import('@tiptap/pm/model').Mark };
  const runs: Run[] = [];
  parent.forEach((child, off) => {
    const m = type.isInSet(child.marks);
    const from = start + off;
    const to = from + child.nodeSize;
    const last = runs[runs.length - 1];
    if (m && last && last.to === from && last.mark.eq(m)) last.to = to;
    else if (m) runs.push({ from, to, mark: m });
  });
  const hit = runs.find((r) => (strict ? r.from < pos && pos < r.to : r.from <= pos && pos <= r.to));
  return hit ? { from: hit.from, to: hit.to, href: String(hit.mark.attrs.href ?? '') } : null;
}

const placeholderKey = new PluginKey('md-placeholder');

/** 光标处能不能加链接：不在代码块、行内代码、已有链接里。 */
const canLinkAt = (state: EditorState, pos: number) => {
  const $s = state.doc.resolve(pos);
  if ($s.parent.type.spec.code) return false;
  return !$s.marks().some((m) => m.type.name === 'code' || m.type.name === 'link');
};

/** 手打 [文字](网址)、<网址>、裸网址 + 空格、|3x2| + 空格。 */
function syntaxRules(): InputRule[] {
  return guardTitleRules([
    new InputRule(LINK_INPUT_RE, (state, match, start, end) => {
      const type = state.schema.marks.link;
      const raw = match[2];
      if (!type || !raw) return null;
      const href = withProtocol(raw);
      const text = match[1] || raw;
      const $s = state.doc.resolve(start);
      if ($s.parent.type.spec.code || $s.marks().some((m) => m.type.name === 'code')) return null;
      const marks = $s.marks().filter((m) => m.type !== type);
      // end 是触发前的位置：最后那个右括号还没进文档，一起替换掉
      return state.tr.replaceWith(start, end, state.schema.text(text, [...marks, type.create({ href })])).removeStoredMark(type);
    }),
    new InputRule(ANGLE_LINK_RE, (state, match, start, end) => {
      const type = state.schema.marks.link;
      const url = match[1];
      if (!type || !url || isBlockedHref(url) || !canLinkAt(state, start)) return null;
      const marks = state.doc.resolve(start).marks();
      return state.tr.replaceWith(start, end, state.schema.text(url, [...marks, type.create({ href: url })])).removeStoredMark(type);
    }),
    new InputRule(BARE_URL_RE, (state, match, start, end) => {
      const type = state.schema.marks.link;
      const url = match[1];
      if (!type || !url || isBlockedHref(url)) return null;
      const from = start + match[0].lastIndexOf(url);
      const to = from + url.length;
      if (!canLinkAt(state, from) || state.doc.rangeHasMark(from, to, type)) return null;
      const href = url.startsWith('www.') ? `https://${url}` : url;
      // 补上触发的那个空格（input rule 接管了这次输入）
      return state.tr.addMark(from, to, type.create({ href })).insertText(match[0].slice(-1), end).removeStoredMark(type);
    }),
    // |3x2| 空格：3 列 2 行的表格（第一行是表头），光标进第一格（Milkdown 原有的写法）
    new InputRule(/^\|(\d+)[xX](\d+)\|\s$/, (state, match, start, end) => {
      const cols = Math.min(20, Math.max(1, Number(match[1])));
      const rows = Math.min(50, Math.max(1, Number(match[2])));
      const $s = state.doc.resolve(start);
      if ($s.parent.type.name !== 'paragraph' || $s.depth !== 1 || $s.parent.content.size !== end - $s.start()) return null;
      const table = makeTable(state.schema, Array.from({ length: cols }, () => ''), rows);
      if (!table) return null;
      const tr = state.tr.replaceWith($s.before(), $s.after(), table);
      return tr.setSelection(TextSelection.create(tr.doc, $s.before() + 4));
    }),
  ]);
}

/** 已经在列表项里：项开头的这几个字（[start, end)）删掉，这一项标成清单。已经是清单项的不管。 */
function itemToTask(state: EditorState, start: number, end: number, checked: boolean) {
  const $s = state.doc.resolve(start);
  const d = $s.depth;
  if (d < 2 || $s.parent.type.name !== 'paragraph' || $s.index(d - 1) !== 0) return null;
  const li = $s.node(d - 1);
  if (li.type.name !== 'listItem' || li.attrs.checked != null) return null;
  const tr = state.tr.delete(start, end);
  return tr.setNodeMarkup($s.before(d - 1), undefined, { ...li.attrs, checked });
}

/** 一个表格：第一行是表头（header 里的字），后面 rows - 1 行空的（至少一行）。 */
function makeTable(schema: Schema, header: string[], rows: number): PMNode | null {
  const n = schema.nodes;
  if (!n.table || !n.tableRow || !n.tableHeader || !n.tableCell || !n.paragraph) return null;
  const cell = (type: NodeType, text: string) => type.create({ align: null }, n.paragraph!.create(null, text ? schema.text(text) : null));
  const body = Array.from({ length: Math.max(1, rows - 1) }, () => n.tableRow!.create(null, header.map(() => cell(n.tableCell!, ''))));
  return n.table.create(null, [n.tableRow.create(null, header.map((c) => cell(n.tableHeader!, c))), ...body]);
}

/** 点清单项左边的勾：切换完成。 */
function taskToggle() {
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (!view.editable) return false;
          const li = (event.target as HTMLElement).closest?.('li[data-item-type="task"]') as HTMLElement | null;
          if (!li || !view.dom.contains(li)) return false;
          const rect = li.getBoundingClientRect();
          if (event.clientX - rect.left > 26) return false; // 只在勾的位置
          const pos = view.posAtDOM(li, 0);
          const $pos = view.state.doc.resolve(pos);
          for (let d = $pos.depth; d >= 0; d--) {
            const node = $pos.node(d);
            if (node.type.name === 'listItem' && node.attrs.checked != null) {
              event.preventDefault();
              view.dispatch(view.state.tr.setNodeMarkup($pos.before(d), undefined, { ...node.attrs, checked: !node.attrs.checked }));
              return true;
            }
          }
          return false;
        },
      },
    },
  });
}

/** 编辑器里的链接：点一下打开（mousedown 不放光标、不进编辑），鼠标移上 / 移开通知外面。 */
function linkPointer(opts: BehaviorOptions) {
  const linkOf = (view: EditorView, t: EventTarget | null) => {
    const a = (t as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    return a && view.dom.contains(a) ? a : null;
  };
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(view, event) {
          if (!linkOf(view, event.target) || event.button !== 0 || !opts.onLinkOpen) return false;
          event.preventDefault();
          return true;
        },
        click(view, event) {
          const a = linkOf(view, event.target);
          if (!a || event.button !== 0 || !opts.onLinkOpen) return false;
          event.preventDefault();
          const href = a.getAttribute('href') ?? '';
          if (href) opts.onLinkOpen(href);
          return true;
        },
        mouseover(view, event) {
          const a = linkOf(view, event.target);
          if (!a || !opts.onLinkHover) return false;
          let pos: number;
          try {
            pos = view.posAtDOM(a, 0);
          } catch {
            return false;
          }
          const doc = view.state.doc;
          const r = linkRangeAt(doc, Math.min(pos + 1, doc.content.size), false) ?? linkRangeAt(doc, pos, false);
          opts.onLinkHover(r, a);
          return false;
        },
        mouseout(view, event) {
          const a = linkOf(view, event.target);
          const to = event.relatedTarget as HTMLElement | null;
          if (!a || !opts.onLinkHover || (to && a.contains(to))) return false;
          opts.onLinkHover(null, null);
          return false;
        },
      },
    },
  });
}

/** 一行 |a|b| 回车：变成表格（这行是表头，下面一行空的），光标进第一格。 */
function tableOnEnter(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return false;
  const { state } = view;
  const { $from, empty } = state.selection;
  const para = $from.parent;
  if (!empty || para.type.name !== 'paragraph' || $from.parentOffset !== para.content.size) return false;
  // 只在文档顶层（不在列表、引用、表格里）
  if ($from.depth !== 1) return false;
  const cells = tableCells(para.textContent);
  if (!cells || !cells.length) return false;
  const table = makeTable(state.schema, cells, 2);
  if (!table) return false;
  const before = $from.before();
  const tr = state.tr.replaceWith(before, $from.after(), table);
  // 第一行数据的第一格：table(1) + 表头行 + row(1) + cell(1) + paragraph(1)
  tr.setSelection(TextSelection.create(tr.doc, before + 1 + table.child(0).nodeSize + 3));
  view.dispatch(tr.scrollIntoView());
  event.preventDefault();
  return true;
}

/**
 * 表格里回车加行、Shift+回车加列（Rei 2026-11-22「在任何单元格 回车 下方添加一行空行；shift+回车 右侧添加一列空列」）。
 * - 回车：在当前行下面插一行空行，光标进新行的同一列；表头那行回车，新行就是第一行数据。新行每格的对齐跟着这一列（表头格上的 align）。
 * - Shift+回车：在当前列右边插一列空列，光标进当前行的新格；新列不设对齐（和「新插表格每列不设对齐」一样）。
 * - 选了好几格（CellSelection）：回车插在选区最下面一行下面、光标进选区最左一列；Shift+回车插在选区最右一列右边、光标进选区最上一行。
 * - ⌘ / Ctrl / Alt 加回车不管（⌘↩ 是日记发送）；输入法组字的回车不管。
 */
function tableKeys(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229 || view.composing) return false;
  const { state } = view;
  if (!view.editable || !isInTable(state)) return false;
  const rect = selectedRect(state);
  const tr = state.tr;
  let row: number;
  let col: number;
  if (event.shiftKey) {
    addColumn(tr, rect, rect.right);
    row = rect.top;
    col = rect.right;
  } else {
    addRow(tr, rect, rect.bottom);
    row = rect.bottom;
    col = rect.left;
  }
  const table = tr.doc.nodeAt(rect.tableStart - 1);
  if (!table) return false;
  const map = TableMap.get(table);
  if (!event.shiftKey) {
    // 新行每格跟着这一列的对齐（表头格上的 align；markdown 写回只看表头那行）
    for (let c = 0; c < map.width; c++) {
      const head = table.nodeAt(map.map[c]!);
      const pos = map.map[row * map.width + c]!;
      const cell = table.nodeAt(pos);
      const align = head?.attrs.align ?? null;
      if (cell && align && cell.attrs.align !== align) tr.setNodeMarkup(rect.tableStart + pos, null, { ...cell.attrs, align });
    }
  }
  // 格子开头 + 段落开头
  const cellPos = rect.tableStart + map.map[row * map.width + col]!;
  tr.setSelection(TextSelection.create(tr.doc, cellPos + 2));
  view.dispatch(tr.scrollIntoView());
  event.preventDefault();
  return true;
}

/** Tab / Shift+Tab：列表缩进、表格跳格、代码块插两个空格；别的情况也吃掉，免得焦点跑出编辑器。 */
function handleTab(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return false;
  event.preventDefault();
  const { state } = view;
  const { $from } = state.selection;
  const dispatch = view.dispatch.bind(view);
  const inside = (name: string) => {
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === name) return true;
    return false;
  };
  if ($from.parent.type.spec.code) {
    if (!event.shiftKey) dispatch(state.tr.insertText('  ').scrollIntoView());
  } else if (inside('tableCell') || inside('tableHeader')) {
    goToNextCell(event.shiftKey ? -1 : 1)(state, dispatch);
  } else {
    const li = state.schema.nodes.listItem;
    if (li && inside('listItem')) (event.shiftKey ? liftListItem(li) : sinkListItem(li))(state, dispatch);
  }
  view.focus();
  return true;
}

/**
 * 正文不收新图片（Rei 2026-10-29：「任务的editor居然可以粘贴图片……要禁止这些操作」）：
 * 粘贴 / 拖进来的图片文件拦下来、不上传，提示一句；粘贴的网页内容里带的图也去掉。
 * 已经在正文里的图照常显示、照常保存。
 */
function noImagePlugin(opts: BehaviorOptions) {
  const block = (view: EditorView, event: Event, data: DataTransfer | null) => {
    if (!view.editable || !imageFiles(data).length) return false;
    event.preventDefault();
    opts.onImageBlocked?.();
    return true;
  };
  return new Plugin({
    props: {
      handlePaste: (view, event) => block(view, event, event.clipboardData),
      handleDrop: (view, event) => block(view, event, (event as DragEvent).dataTransfer),
      transformPasted: (slice, view) => {
        const image = view.state.schema.nodes.image;
        if (!image) return slice;
        let found = false;
        const strip = (frag: Fragment): Fragment => {
          const out: PMNode[] = [];
          frag.forEach((n) => {
            if (n.type === image) {
              found = true;
              return;
            }
            out.push(n.isLeaf ? n : n.copy(strip(n.content)));
          });
          return Fragment.fromArray(out);
        };
        const content = strip(slice.content);
        if (!found) return slice;
        opts.onImageBlocked?.();
        return new Slice(content, slice.openStart, slice.openEnd);
      },
    },
  });
}

/** 剪贴板 / 拖进来的东西里的图片文件（只有图片才算；混着别的文件的整批交给附件）。 */
export function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = [...(data.files ?? [])];
  if (!files.length || !files.every((f) => f.type.startsWith('image/'))) return [];
  return files;
}

/** 编辑器的行为扩展：占位、清单勾、链接、手打语法、Tab / Esc / ⌘K / ⌘↩、表格回车加行加列、退格删空行空列（table-delete.ts）、不收新图片、剪贴板。优先级高于 StarterKit。
 * 中文输入法选词的回车、组字时 WebKit 删掉清单项的毛病在 ime-guard.ts（优先级更高，先过它）。 */
export function behaviorExtension(opts: BehaviorOptions) {
  return Extension.create({
    name: 'mindoughBehavior',
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: placeholderKey,
          props: {
            // 文档只有一个空段落时显示占位文字
            decorations(state) {
              const doc = state.doc;
              const first = doc.firstChild;
              if (doc.childCount !== 1 || !first || !first.isTextblock || first.content.size > 0) return null;
              return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'md-placeholder', 'data-placeholder': opts.placeholder() })]);
            },
            handleKeyDown(view, event) {
              if (event.key === 'Tab') return handleTab(view, event);
              if (opts.onHelpShortcut && isHelpShortcut(event) && !event.isComposing && event.keyCode !== 229 && !view.composing) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) opts.onHelpShortcut();
                return true;
              }
              // 输入法选字时的 Esc 是取消选字，不算
              if (event.key === 'Escape' && opts.onEscape && !event.isComposing && !view.composing) {
                event.preventDefault();
                event.stopPropagation();
                opts.onEscape();
                return true;
              }
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && !event.isComposing && opts.onModEnter) {
                event.preventDefault();
                event.stopPropagation();
                opts.onModEnter();
                return true;
              }
              // ⌘K / Ctrl+K 只管加链接（Rei 2026-11-05：全局搜索改成 ⌘F）。组字时不管；没有链接框的编辑器也吃掉，不往外传。
              if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k' && !event.isComposing && event.keyCode !== 229 && !view.composing) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) opts.onLinkShortcut?.();
                return true;
              }
              return tableKeys(view, event) || tableDeleteKeys(view, event) || tableOnEnter(view, event);
            },
          },
        }),
        noImagePlugin(opts),
        clipboardPlugin(opts.io),
        taskToggle(),
        linkPointer(opts),
        inputRules({ rules: syntaxRules() }),
        // 清单：列表项开头打 [ ] / [x] 再空格；全角「【】 」「【 】 」也算（Rei 2026-11-21）
        inputRules({
          rules: guardTitleRules([
            new InputRule(/^\[([\sxX]?)\]\s$/, (state, match, start, end) => itemToTask(state, start, end, (match[1] ?? '').toLowerCase() === 'x')),
            new InputRule(FW_TASK_RE, (state, match, start, end) => {
              const to = fwTaskEnd(state, match, end);
              return to == null ? null : itemToTask(state, start, to, false);
            }),
          ]),
        }),
      ];
    },
  });
}
