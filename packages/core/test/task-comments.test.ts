/**
 * 任务评论（docs/JOURNAL.md「任务评论」）：journal_post.task_id（迁移 v28）。
 * 发评论、新的在前、不进日记、发了不能改、删任务连评论一起删、老客户端推上来的行不把评论变回日记、同步、搜索算到任务上、导出写进任务的 .md（日记文件不带）、导入读回成评论。
 */
import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { MemoryAdapter } from '../src/storage/memory';
import { SqlAdapter, migrate } from '../src/storage/sql';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/storage/schema';
import { SyncEngine } from '../src/sync/engine';
import { MemoryRemote } from '../src/sync/memory-remote';
import { applyImport, exportArchive, fromUtf8, planImport, summarizeImport, utf8 } from '../src/archive';
import { splitTaskComments } from '../src/journal-feed';
import { search } from '../src/search';
import { BUILTIN_TASK_TYPES } from '../src/seed/builtin-types';
import { JournalPostLockedError } from '../src/journal';
import { NodeSqliteDriver } from './sql-drivers';
import { local } from './helpers';

async function open(adapter: MemoryAdapter | SqlAdapter = new MemoryAdapter(), deviceId = 'dev1', t0 = local(2026, 12, 7, 15).getTime()) {
  let t = t0;
  const store = await Store.open(adapter, { deviceId, now: () => new Date(t) });
  return { store, advance: (ms: number) => (t += ms) };
}

describe('任务评论', () => {
  it('发评论：挂在任务上，新的在前；日记里看不到', async () => {
    const { store, advance } = await open();
    const task = store.createTask({ body_md: '修自行车' });
    const diary = store.addJournalPost({ body_md: '今天天气好' })!;
    const c1 = store.addJournalPost({ body_md: '买了内胎', task_id: task.id })!;
    advance(60_000);
    const c2 = store.addJournalPost({ body_md: '换好了', mood: 'happy', task_id: task.id })!;
    expect(c1.task_id).toBe(task.id);
    expect(diary.task_id).toBeNull();
    expect(store.taskComments(task.id).map((p) => p.id)).toEqual([c2.id, c1.id]);
    expect(store.journalPosts().map((p) => p.id)).toEqual([diary.id]);
    expect(store.diaryPosts().map((p) => p.id)).toEqual([diary.id]);
    // 不存在的任务不能评论；空的不发
    expect(store.addJournalPost({ body_md: 'x', task_id: 'nope' })).toBeUndefined();
    expect(store.addJournalPost({ body_md: '  ', task_id: task.id })).toBeUndefined();
  });

  it('hasTaskComments：有没删的评论才算有；删了、撤销、删任务跟着变', async () => {
    const { store } = await open();
    const a = store.createTask({ body_md: 'A' });
    const b = store.createTask({ body_md: 'B' });
    store.addJournalPost({ body_md: '日记' });
    expect(store.hasTaskComments(a.id)).toBe(false);
    const c = store.addJournalPost({ body_md: '评论', task_id: a.id })!;
    expect(store.hasTaskComments(a.id)).toBe(true);
    expect(store.hasTaskComments(b.id)).toBe(false);
    store.deleteJournalPost(c.id);
    expect(store.hasTaskComments(a.id)).toBe(false);
    store.restoreJournalPost(c.id);
    expect(store.hasTaskComments(a.id)).toBe(true);
    // 评论没增删时还是同一个 Set（列表拿它当重画依赖）
    const ids = store.commentedTaskIds();
    store.updateTask(b.id, { body_md: 'B2' });
    expect(store.commentedTaskIds()).toBe(ids);
    store.deleteTask(a.id);
    expect(store.hasTaskComments(a.id)).toBe(false);
    expect(store.commentedTaskIds()).not.toBe(ids);
  });

  it('发了不能改，也不能挪到别的任务；能删、能撤销', async () => {
    const { store } = await open();
    const a = store.createTask({ body_md: 'A' });
    const b = store.createTask({ body_md: 'B' });
    const c = store.addJournalPost({ body_md: '评论', task_id: a.id })!;
    expect(() => store.write([{ table: 'journal_post', row: { ...c, task_id: b.id } as never }])).toThrow(JournalPostLockedError);
    expect(() => store.write([{ table: 'journal_post', row: { ...c, task_id: null } as never }])).toThrow(JournalPostLockedError);
    expect(() => store.write([{ table: 'journal_post', row: { ...c, body_md: '改了' } as never }])).toThrow(JournalPostLockedError);
    store.deleteJournalPost(c.id);
    expect(store.taskComments(a.id)).toEqual([]);
    store.restoreJournalPost(c.id);
    expect(store.taskComments(a.id).map((p) => p.id)).toEqual([c.id]);
  });

  it('完成、严格模式锁着的任务照样能加评论', async () => {
    const { store } = await open();
    const t = store.createTask({ body_md: '写周报' });
    store.completeTask(t.id);
    store.strictDone = true;
    expect(store.isLocked(t.id)).toBe(true);
    expect(store.addJournalPost({ body_md: '补一句', task_id: t.id })).toBeDefined();
    expect(store.taskComments(t.id)).toHaveLength(1);
  });

  it('删任务：评论和评论上的图片一起打墓碑', async () => {
    const { store } = await open();
    const t = store.createTask({ body_md: '搬家' });
    const other = store.createTask({ body_md: '别的' });
    const c = store.addJournalPost({ body_md: '订了车', task_id: t.id })!;
    const keep = store.addJournalPost({ body_md: '留着', task_id: other.id })!;
    const att = store.addAttachment({ owner_type: 'journal', owner_id: c.id, file_name: 'a.png', mime: 'image/png', size: 10 });
    store.deleteTask(t.id);
    expect(store.raw('journal_post', c.id)!.deleted).toBe(true);
    expect(store.raw('attachment', att.id)!.deleted).toBe(true);
    expect(store.get('journal_post', keep.id)).toBeDefined();
  });

  it('同步：评论带着 task_id 过去；老客户端推上来的行没有 task_id，沿用本机的', async () => {
    const remote = new MemoryRemote();
    const dev = async (id: string) => {
      const { store } = await open(new MemoryAdapter(), id);
      const engine = new SyncEngine(store, remote.transport(), { account: 'rei@example.com', now: () => new Date(), timers: { set: () => 0, clear: () => {} } });
      return { store, sync: () => engine.syncNow() };
    };
    const A = await dev('devA');
    const t = A.store.createTask({ body_md: '看牙' });
    const c = A.store.addJournalPost({ body_md: '约了周五', task_id: t.id })!;
    await A.sync();
    const B = await dev('devB');
    await B.sync();
    expect(B.store.taskComments(t.id).map((p) => p.id)).toEqual([c.id]);
    expect(B.store.journalPosts()).toEqual([]);
    // 老客户端删了又撤销：推上来的行没有 task_id
    const { task_id: _t, ...old } = { ...B.store.get('journal_post', c.id)!, updated_at: '9999999999999-0000-old' };
    B.store.applyRemote([{ table: 'journal_post', row: old as never }]);
    expect(B.store.get('journal_post', c.id)!.task_id).toBe(t.id);
    expect(B.store.journalPosts()).toEqual([]);
  });

  it('迁移 v28：journal_post 多一列 task_id，老行是空', async () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(28);
    expect(MIGRATIONS.find((m) => m.version === 28)?.sql).toContain('"task_id"');
    const d = new NodeSqliteDriver();
    await migrate(d, MIGRATIONS.filter((m) => m.version <= 27));
    await d.run(`INSERT INTO "journal_post" ("id","updated_at","deleted","day","body_md","mood","created_at") VALUES ('p1','0000000000005-0000-old',0,'2026-12-06','旧日记',NULL,'2026-12-06T02:00:00.000Z')`);
    const { store: s } = await open(new SqlAdapter(d));
    expect(s.get('journal_post', 'p1')!.task_id).toBeNull();
    expect(s.journalPosts().map((p) => p.id)).toEqual(['p1']);
    const t = s.createTask({ body_md: '任务' });
    const c = s.addJournalPost({ body_md: '评论', task_id: t.id })!;
    await s.flush();
    const { store: again } = await open(new SqlAdapter(d));
    expect(again.get('journal_post', c.id)!.task_id).toBe(t.id);
    expect(again.journalPosts().map((p) => p.id)).toEqual(['p1']);
  });

  it('搜索：评论命中算到任务上，不出日记的结果', async () => {
    const { store } = await open();
    const t = store.createTask({ body_md: '修自行车' });
    store.addJournalPost({ body_md: '内胎在楼下车行买的', task_id: t.id });
    store.addJournalPost({ body_md: '车行关门了' });
    const input = { tasks: store.tasks(), types: BUILTIN_TASK_TYPES, people: [], groups: [], taskPeople: [], journal: store.list('journal_post') };
    const hits = search(input, '内胎');
    expect(hits.map((h) => h.kind)).toEqual(['task']);
    expect(hits[0]!.id).toBe(t.id);
    expect(hits[0]!.snippet).toContain('内胎');
    const both = search(input, '车行');
    expect(both.filter((h) => h.kind === 'journal')).toHaveLength(1);
    expect(both.filter((h) => h.kind === 'task').map((h) => h.id)).toEqual([t.id]);
  });

  it('导出：日记里不带评论', async () => {
    const { store } = await open();
    const t = store.createTask({ body_md: '任务' });
    store.addJournalPost({ body_md: '日记正文' });
    store.addJournalPost({ body_md: '评论正文', task_id: t.id });
    const { files, counts } = exportArchive(store);
    const journal = files.filter((f) => f.path.startsWith('journal/')).map((f) => fromUtf8(f.data)).join('\n');
    expect(journal).toContain('日记正文');
    expect(journal).not.toContain('评论正文');
    expect(counts.journal).toBe(1);
    expect(counts.comments).toBe(1);
  });

  it('导出：评论写在任务 .md 正文后面、附件清单前面，新的在上，带时间、心情、图片', async () => {
    const { store, advance } = await open();
    const t = store.createTask({ body_md: '# 修自行车\n\n先买内胎' });
    const c1 = store.addJournalPost({ body_md: '买了内胎', task_id: t.id })!;
    advance(60 * 60_000);
    const c2 = store.addJournalPost({ body_md: '换好了', mood: 'happy', task_id: t.id })!;
    const img = store.addAttachment({ owner_type: 'journal', owner_id: c2.id, file_name: '车.jpg', mime: 'image/jpeg', size: 3 })!;
    const pdf = store.addAttachment({ owner_type: 'task', owner_id: t.id, file_name: '说明书.pdf', mime: 'application/pdf', size: 3 })!;
    const data = new Map([[img.id, new Uint8Array([1, 2, 3])], [pdf.id, new Uint8Array([4, 5, 6])]]);
    const { files } = exportArchive(store, { attachments: data });
    const md = fromUtf8(files.find((f) => f.path === '修自行车.md')!.data);
    const body = md.slice(md.indexOf('# 修自行车'));
    expect(body).toBe(
      [
        '# 修自行车',
        '',
        '先买内胎',
        '',
        '<!-- mindough:comments -->',
        '## 评论',
        '',
        `<!-- mindough:comment id="${c2.id}" day="2026-12-07" created="${c2.created_at}" mood="happy" -->`,
        '**2026-12-07 16:00** · 开心',
        '',
        '换好了',
        '',
        '<!-- mindough:comment-files -->',
        '- ![车.jpg](attachments/车.jpg)',
        '',
        `<!-- mindough:comment id="${c1.id}" day="2026-12-07" created="${c1.created_at}" -->`,
        '**2026-12-07 15:00**',
        '',
        '买了内胎',
        '',
        '',
        '<!-- mindough:attachments -->',
        '## 附件',
        '',
        '- [说明书.pdf](attachments/说明书.pdf)',
        '',
      ].join('\n'),
    );
    // 评论的图片跟着导出，_meta/attachments.json 里有记录
    expect(files.some((f) => f.path === 'attachments/车.jpg')).toBe(true);
    expect(fromUtf8(files.find((f) => f.path === '_meta/attachments.json')!.data)).toContain(c2.id);
  });

  it('导入：评论不算正文，按条读回成那件任务的评论；再导一次不重复', async () => {
    const { store, advance } = await open();
    const t = store.createTask({ body_md: '修自行车' });
    store.addJournalPost({ body_md: '买了内胎\n\n- 两条', task_id: t.id });
    advance(60_000);
    store.addJournalPost({ body_md: '', mood: 'tired', task_id: t.id });
    store.addJournalPost({ body_md: '日记' });
    const { files } = exportArchive(store);

    const { store: other } = await open(new MemoryAdapter(), 'dev2');
    const plan = planImport(other, files);
    expect(plan.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(summarizeImport(plan, false).byKind.comment.create).toBe(2);
    expect(summarizeImport(plan, false).byKind.journal.create).toBe(1);
    applyImport(other, plan);
    expect(other.get('task', t.id)!.body_md).toBe('修自行车');
    const back = other.taskComments(t.id);
    expect(back.map((p) => [p.body_md, p.mood, p.day, p.task_id])).toEqual(store.taskComments(t.id).map((p) => [p.body_md, p.mood, p.day, t.id]));
    expect(back.map((p) => p.id)).toEqual(store.taskComments(t.id).map((p) => p.id));
    expect(other.diaryPosts().map((p) => p.body_md)).toEqual(['日记']);

    // 同一个包再导进原来的库：任务和评论都是「一样」，什么都不新建
    const again = summarizeImport(planImport(store, files), true);
    expect(again.create).toBe(0);
    expect(again.byKind.task.update).toBe(0);
  });

  it('splitTaskComments：没有评论段的正文原样返回', () => {
    expect(splitTaskComments('正文\n')).toEqual({ body: '正文\n', comments: [] });
    // 正文空、只有评论
    const r = splitTaskComments('\n\n<!-- mindough:comments -->\n## 评论\n\n<!-- mindough:comment id="x" day="2026-12-07" created="2026-12-07T07:00:00.000Z" -->\n**2026-12-07 15:00**\n\n嗯\n');
    expect(r.body).toBe('');
    expect(r.comments).toEqual([{ id: 'x', day: '2026-12-07', created: '2026-12-07T07:00:00.000Z', mood: null, body: '嗯' }]);
  });
});
