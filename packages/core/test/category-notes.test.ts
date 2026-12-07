/**
 * 类型的注释（Rei 2026-12-07，category-notes.ts / seed/category-notes.ts）：存法（顿号连起来）、默认注释（自带类型、按界面语言）、
 * 编辑器要存什么、搜索按注释、迁移 v27、老客户端推上来的行不冲掉注释、同步、导出导入。
 */
import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { SqlAdapter, migrate } from '../src/storage/sql';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/storage/schema';
import { SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { exportArchive, planImport, applyImport } from '../src/archive';
import { addLocaleMessages, setLocale } from '../src/i18n';
import {
  categoryNoteDraft,
  categoryNoteMatches,
  categoryNoteTerms,
  categoryNoteText,
  categoryNoteToSave,
  categoryNoteView,
  defaultCategoryNote,
  normalizeCategoryNote,
  parseCategoryNote,
} from '../src/category-notes';
import { DEFAULT_CATEGORY_NOTES } from '../src/seed/category-notes';
import { FORMER_BUILTIN_CATEGORIES, FORMER_BUILTIN_CATEGORY_IDS as F, BUILTIN_CATEGORIES } from '../src/seed/builtin-checkin-categories';
import { MONEY_CATEGORIES } from '../src/seed/money-categories';
import { RETIRED_FORMER_CATEGORY_IDS } from '../src/seed/category-overlap';
import { DATA_EN } from '../src/i18n-data-en';
import { local } from './helpers';
import { NodeSqliteDriver } from './sql-drivers';

async function open(adapter: MemoryAdapter | SqlAdapter = new MemoryAdapter(), deviceId = 'dev1') {
  let t = local(2026, 12, 7, 11).getTime();
  return Store.open(adapter, { deviceId, now: () => new Date((t += 10)) });
}

describe('存法', () => {
  it('顿号、逗号、分号、换行都算分隔；去空的、重复的；存成顿号连起来', () => {
    expect(parseCategoryNote(' 早餐，午饭,晚饭；零食;外卖\n咖啡、 ')).toEqual(['早餐', '午饭', '晚饭', '零食', '外卖', '咖啡']);
    expect(normalizeCategoryNote('Coffee, coffee ,  tea')).toBe('Coffee、tea');
    expect(normalizeCategoryNote('  ')).toBe('');
    expect(parseCategoryNote(Array.from({ length: 30 }, (_, i) => `s${i}`).join('、'))).toHaveLength(20);
    expect(parseCategoryNote('一'.repeat(30))[0]).toHaveLength(20);
  });
});

describe('默认注释', () => {
  it('自带类型都有（并掉的、内置锁定的没有），每类 4–8 个，每个 2–4 个字，都有英文', () => {
    const retired = new Set(Object.keys(RETIRED_FORMER_CATEGORY_IDS));
    const own = [...FORMER_BUILTIN_CATEGORIES.filter((c) => !retired.has(c.id)), ...MONEY_CATEGORIES];
    expect(own).toHaveLength(26 + 8);
    for (const c of own) {
      const scenes = DEFAULT_CATEGORY_NOTES.get(c.id);
      expect(scenes, c.name).toBeDefined();
      expect(scenes!.length, c.name).toBeGreaterThanOrEqual(4);
      expect(scenes!.length, c.name).toBeLessThanOrEqual(8);
      for (const s of scenes!) {
        expect([...s].length, s).toBeGreaterThanOrEqual(2);
        expect([...s].length, s).toBeLessThanOrEqual(4);
        expect(DATA_EN[s], s).toBeTruthy();
      }
    }
    for (const c of BUILTIN_CATEGORIES) expect(DEFAULT_CATEGORY_NOTES.has(c.id)).toBe(false);
    expect(DEFAULT_CATEGORY_NOTES.size).toBe(34);
    expect(defaultCategoryNote({ id: F.diet, name: '饮食' })).toEqual(['早餐', '午饭', '晚饭', '零食', '外卖', '咖啡', '做饭', '买菜']);
  });

  it('注释空着：自带类型显示默认的，按界面语言；自己建的同名类型按名字认；别的什么都不显示', () => {
    const diet = { id: F.diet, name: '饮食', note: '' };
    expect(categoryNoteView(diet)).toMatchObject({ isDefault: true });
    expect(categoryNoteText(diet)).toBe('早餐、午饭、晚饭、零食、外卖、咖啡、做饭、买菜');
    expect(categoryNoteText({ id: 'own', name: ' 交通 ', note: '' })).toMatch(/^打车、地铁/);
    expect(categoryNoteText({ id: 'own', name: '猫', note: '' })).toBe('');
    setLocale('en');
    try {
      expect(categoryNoteText(diet)).toMatch(/^Breakfast, Lunch, Dinner/);
      // 用户写的照原样
      expect(categoryNoteText({ ...diet, note: '早饭、宵夜' })).toBe('早饭, 宵夜');
    } finally {
      setLocale('zh');
    }
  });

  it('其他语言：注册了词典就用它，缺的退回英文', () => {
    addLocaleMessages('ja', {}, { 早餐: '朝食', 午饭: '昼食' });
    setLocale('ja');
    try {
      expect(categoryNoteView({ id: F.diet, name: '饮食', note: '' }).scenes.slice(0, 2)).toEqual(['朝食', '昼食']);
    } finally {
      setLocale('zh');
    }
  });

  it('编辑框：先填显示的样子；没改（和默认一样）不存；改了存整理过的；清空存空（又显示默认）', () => {
    const c = { id: F.diet, name: '饮食', note: '' };
    expect(categoryNoteDraft(c)).toBe(categoryNoteText(c));
    expect(categoryNoteToSave(c, categoryNoteDraft(c))).toBeNull();
    expect(categoryNoteToSave(c, '早餐, 午饭 ,宵夜')).toBe('早餐、午饭、宵夜');
    expect(categoryNoteToSave({ ...c, note: '早餐、午饭' }, '')).toBe('');
    expect(categoryNoteToSave({ ...c, note: '早餐、午饭' }, '早餐，午饭')).toBeNull();
  });

  it('搜索：按注释包含对上（中文、当前语言、英文都行），用户写了只看用户写的', () => {
    const diet = { id: F.diet, name: '饮食', note: '' };
    expect(categoryNoteMatches(categoryNoteTerms(diet), '外卖')).toBe(true);
    expect(categoryNoteMatches(categoryNoteTerms(diet), 'takeout')).toBe(true);
    expect(categoryNoteMatches(categoryNoteTerms(diet), 'wm')).toBe(false);
    expect(categoryNoteMatches(categoryNoteTerms({ ...diet, note: '宵夜' }), '外卖')).toBe(false);
    expect(categoryNoteMatches(categoryNoteTerms({ ...diet, note: '宵夜' }), '宵')).toBe(true);
  });
});

describe('Store', () => {
  it('改注释：整理后存、跟着同步；老客户端推上来没有 note 的行不冲掉；内置锁定的不能改', async () => {
    const remote = new MemoryRemote();
    const dev = async (id: string) => {
      const store = await open(new MemoryAdapter(), id);
      const engine = new SyncEngine(store, remote.transport(), { account: 'rei@example.com', now: () => store.now(), timers: { set: () => 0, clear: () => {} } });
      return { store, sync: () => engine.syncNow() };
    };
    const A = await dev('devA');
    const c = A.store.createCategory('猫');
    expect(A.store.get('category', c.id)!.note).toBe('');
    expect(A.store.updateCategory(c.id, { note: '猫粮，猫砂、 体检' })).toBe(true);
    expect(A.store.get('category', c.id)!.note).toBe('猫粮、猫砂、体检');
    await A.sync();
    const B = await dev('devB');
    await B.sync();
    expect(B.store.get('category', c.id)!.note).toBe('猫粮、猫砂、体检');
    // 老客户端：改了名字，行里没有 note
    const { note: _n, ...old } = { ...B.store.get('category', c.id)!, name: '猫咪', updated_at: '9999999999999-0000-old' };
    B.store.applyRemote([{ table: 'category', row: old as never }]);
    expect(B.store.get('category', c.id)).toMatchObject({ name: '猫咪', note: '猫粮、猫砂、体检' });
    expect(B.store.updateCategory(BUILTIN_CATEGORIES[0]!.id, { note: 'x' })).toBe(false);
  });

  it('迁移 v27：category 多一列 note，老行是空', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(27);
    expect(MIGRATIONS.find((m) => m.version === 27)?.sql).toContain('"note"');
    const d = new NodeSqliteDriver();
    await migrate(d, MIGRATIONS.filter((m) => m.version <= 26));
    await d.run(`INSERT INTO "category" ("id","updated_at","deleted","name","color","icon","builtin","hidden","sort","merged_into") VALUES ('c1','0000000000005-0000-old',0,'猫','#123456','',0,0,5,NULL)`);
    const s = await open(new SqlAdapter(d));
    expect(s.get('category', 'c1')!.note).toBe('');
    s.updateCategory('c1', { note: '猫粮、猫砂' });
    await s.flush();
    const again = await open(new SqlAdapter(d));
    expect(again.get('category', 'c1')!.note).toBe('猫粮、猫砂');
  });

  it('导出导入带上注释', async () => {
    const s = await open();
    const c = s.createCategory('猫');
    s.updateCategory(c.id, { note: '猫粮、猫砂' });
    const { files } = exportArchive(s);
    const meta = files.find((f) => f.path === '_meta/categories.json')!;
    const text = typeof meta.data === 'string' ? meta.data : new TextDecoder().decode(meta.data as Uint8Array);
    expect(text).toContain('猫粮、猫砂');
    const t = await open(new MemoryAdapter(), 'dev2');
    applyImport(t, planImport(t, files));
    expect(t.get('category', c.id)?.note).toBe('猫粮、猫砂');
  });
});
