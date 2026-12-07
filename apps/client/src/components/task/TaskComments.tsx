/**
 * 任务详情的「评论」（docs/JOURNAL.md「任务评论」）：评论就是挂在这件任务上的日记条目（journal_post.task_id），
 * 一条条带时间，发了不能改，能删（提示里能撤销）。不出现在日记页，只在这里看。
 * - 位置：「关系」下面。没有评论时整块不显示；顶栏的评论按钮（「添加评论」）把它展开、光标进输入框。
 * - 输入框在最上面，下面是评论，新的在上（跟输入框挨着）。输入框复用日记的（心情、图片、⌘/Ctrl + Enter 发送、本机草稿）。
 * - 展开了却什么都没写（没字、没心情、没图片）就离开：收起来。草稿里有字的，打开详情时就展开着。
 * - 任务完成、关闭了照样能看、能加（严格模式也一样：评论不算改任务）。
 */
import { useEffect, useRef, useState } from 'react';
import { type JournalPost, type MoodId, type Store, type Task } from '@mindough/core';
import { useNow } from '../../store/StoreProvider';
import { useUi } from '../../lib/ui';
import { ConfirmDialog } from '../../ui/primitives';
import { sendJournalPost } from '../../lib/journal-send';
import { tooBigMessage } from '../../lib/attachments';
import { draftKey, isEmptyDraft, readDraft } from '../../lib/list-draft';
import { JournalComposer, type ComposerHandle } from '../journal/JournalComposer';
import { Post } from '../journal/JournalFeed';
import { tr } from '../../lib/i18n';

/** 这件任务有没有没发的评论草稿（本机）。 */
export function hasCommentDraft(taskId: string): boolean {
  const d = readDraft(draftKey('comment', taskId));
  return !!d && !isEmptyDraft(d);
}

export function TaskComments({ store, task, ask }: { store: Store; task: Task; /** 顶栏按了「添加评论」：每按一次加一，展开并聚焦 */ ask: number }) {
  const ui = useUi();
  const now = useNow();
  const today = store.journalToday(now);
  const comments = store.taskComments(task.id);
  const [open, setOpen] = useState(() => hasCommentDraft(task.id));
  const composer = useRef<ComposerHandle>(null);
  const [confirm, setConfirm] = useState<JournalPost | null>(null);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!ask) return;
    setOpen(true);
    // 等展开后的输入框挂上（编辑器是懒加载的，多等一拍）
    let n = 0;
    const tryFocus = () => {
      if (composer.current) {
        composer.current.focus();
        section.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else if (n++ < 20) window.setTimeout(tryFocus, 50);
    };
    requestAnimationFrame(tryFocus);
  }, [ask]);

  if (!comments.length && !open) return null;

  const send = (body: string, mood: MoodId | null, images: File[]) => {
    void sendJournalPost(store, { body, mood, images, taskId: task.id }).then((r) => {
      if (r?.tooBig.length) ui.toast({ tone: 'error', message: tooBigMessage(r.tooBig) });
    });
  };
  const remove = (p: JournalPost) => {
    store.deleteJournalPost(p.id);
    ui.toast({ message: tr('删了一条评论'), actions: [{ label: tr('撤销'), onPress: () => store.restoreJournalPost(p.id) }] });
  };

  return (
    <section ref={section} className="task-comments" aria-label={tr('评论')}>
      <div className="detail-section-head">
        <h3 className="detail-section-title">
          {tr('评论')}
          {comments.length > 0 && <span className="task-comments-count">{comments.length}</span>}
        </h3>
      </div>
      <JournalComposer ref={composer} comment={task.id} onSend={send} onLeaveEmpty={() => setOpen(false)} />
      {comments.length > 0 && (
        <ul className="jfeed-list task-comments-list">
          {comments.map((p) => (
            <Post key={p.id} post={p} comment today={today} onDelete={() => setConfirm(p)} />
          ))}
        </ul>
      )}
      <ConfirmDialog
        isOpen={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={tr('删除这条评论？')}
        message={tr('删了以后在提示里还能撤销。')}
        confirmLabel={tr('删除')}
        danger
        onConfirm={() => {
          if (confirm) remove(confirm);
          setConfirm(null);
        }}
      />
    </section>
  );
}
