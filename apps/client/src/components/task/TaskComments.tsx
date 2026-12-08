/**
 * 任务详情的「评论」（docs/JOURNAL.md「任务评论」）：评论就是挂在这件任务上的日记条目（journal_post.task_id），
 * 一条条带时间，发了不能改，能删（提示里能撤销）。不出现在日记页，只在这里看。
 * - 位置：「关系」下面。输入框平时不显示，有没有评论都一样（Rei 2026-12-08「评论输入框要在点击右上角的评论图标按钮后再显示」）：
 *   有评论时这里只有评论列表，没评论时整块不显示。顶栏的评论按钮（「添加评论」）在这块最上面打开输入框、光标进去；
 *   输入框开着再按一次，只把光标放回去，不收起。
 * - 收起输入框：发出一条以后；空着（没字、没心情、没图片）离开；在输入框里按 Esc（写了一半的草稿留着）。
 * - 这件任务有没发的草稿时，打开详情输入框就开着，免得草稿藏起来看不见。
 * - 输入框打开过一次就一直挂着，收起只是藏起来：待发的图片不存草稿，藏起来不丢，换任务才丢。
 * - 输入框复用日记的（心情、图片、⌘/Ctrl + Enter 发送、本机草稿）。下面是评论，新的在上。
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
  // open：输入框显示着；mounted：打开过（之后收起只是藏起来）
  const [open, setOpen] = useState(() => hasCommentDraft(task.id));
  const [mounted, setMounted] = useState(open);
  const composer = useRef<ComposerHandle>(null);
  const [confirm, setConfirm] = useState<JournalPost | null>(null);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!ask) return;
    setOpen(true);
    setMounted(true);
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

  if (!comments.length && !open && !mounted) return null;

  // 收起输入框：焦点还在里面的话交给评论区本身（不弹按钮的悬停提示），免得落在藏起来的编辑器里
  // （刚发出一条时评论区一定还在；只剩空输入框时整块会藏起来，焦点就直接放掉）
  const collapse = (sent = false) => {
    const box = section.current?.querySelector('.task-comments-composer');
    if (box?.contains(document.activeElement)) {
      if (sent || comments.length) section.current?.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    setOpen(false);
  };
  const send = (body: string, mood: MoodId | null, images: File[]) => {
    // 发出一条就收起（Rei 2026-12-08）
    window.setTimeout(() => collapse(true), 0);
    void sendJournalPost(store, { body, mood, images, taskId: task.id }).then((r) => {
      if (r?.tooBig.length) ui.toast({ tone: 'error', message: tooBigMessage(r.tooBig) });
    });
  };
  const remove = (p: JournalPost) => {
    store.deleteJournalPost(p.id);
    ui.toast({ message: tr('删了一条评论'), actions: [{ label: tr('撤销'), onPress: () => store.restoreJournalPost(p.id) }] });
  };

  return (
    <section ref={section} className="task-comments" aria-label={tr('评论')} hidden={!comments.length && !open} tabIndex={-1}>
      <div className="detail-section-head">
        <h3 className="detail-section-title">
          {tr('评论')}
          {comments.length > 0 && <span className="task-comments-count">{comments.length}</span>}
        </h3>
      </div>
      {mounted && (
        <div className="task-comments-composer" hidden={!open}>
          <JournalComposer ref={composer} comment={task.id} onSend={send} onLeaveEmpty={() => setOpen(false)} onEscape={() => collapse()} />
        </div>
      )}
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
