import { TaskTiming } from './TaskSchedule';
import { Checklist, TaskCheck } from './TaskChecklist';
import { ConfirmRemove, PrioritySelect } from './TaskControls';
import { compareTasks, fromBookmark, meetingTask, newTask } from '../shared/tasks';
import type { TaskBoard } from '../shared/useTasks';
import type { TaskDraft } from './TaskEditor';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bookmark as Pin,
  Plus,
  Pencil,
  Check,
  Sparkles,
  ListPlus,
  ArrowUpRight,
  Undo2,
  X,
  Crosshair,
  ListChecks,
  PanelRightClose,
  Settings2,
} from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import type { Bookmark, MeetingListItem, MeetingRecord } from '../shared/types';
import { formatMsToTimestamp as timestamp } from '../shared/defaults';

const api = tauriApi.library;
export type Panel = 'summary' | 'tasks' | 'bookmarks';
type Report = (message: string) => void;
type Update = (meeting: MeetingRecord) => void;

export function Recovery({
  onClose,
  onRestore,
  notify,
}: {
  onClose: () => void;
  onRestore: Update;
  notify: Report;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<MeetingListItem[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    api
      .trash()
      .then(setItems)
      .catch((e) => setError(String(e)));
    return () => element.close();
  }, []);
  async function change(id: string, purge: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (purge) await api.purge(id);
      else onRestore(await api.restore(id));
      setItems((old) => old?.filter((m) => m.id !== id) ?? []);
      notify(purge ? '已永久删除' : '已恢复会议');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="recovery m-auto max-h-[80vh] w-[min(520px,90vw)] overflow-hidden rounded-2xl border border-line bg-canvas text-fg shadow-xl backdrop:bg-scrim open:flex open:flex-col"
      aria-label="回收站"
      onCancel={onClose}
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-5 py-4">
        <h2 className="text-[17px] font-semibold">回收站</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="recovery-body min-h-0 overflow-y-auto overscroll-contain px-5 pt-3.5 pb-5">
        {error && (
          <p role="alert" className="save-error">
            {error}
          </p>
        )}
        {items?.length ? (
          <p className="mb-1 text-[13px] leading-relaxed text-secondary">
            永久删除会同时移除会议待办和本地录音副本，无法撤销。
          </p>
        ) : (
          !error && (
            <p role="status" className="py-8 text-center text-sm text-muted">
              {items ? '回收站为空' : '正在读取…'}
            </p>
          )
        )}
        {items?.map((m) => (
          <article
            key={m.id}
            className="flex min-w-0 items-center gap-2 border-b border-line py-3.5 last:border-b-0 last:pb-0"
          >
            <div className="min-w-0 flex-1 wrap-anywhere">
              <strong className="font-semibold">{m.title}</strong>
              <p className="mt-1 text-xs text-muted tabular-nums">
                {new Date(m.createdAt).toLocaleDateString()} · {timestamp(m.durationMs)}
              </p>
            </div>
            <button
              className="btn btn-secondary btn-sm shrink-0"
              disabled={busy}
              onClick={() => void change(m.id, false)}
            >
              <Undo2 size={14} />
              恢复
            </button>
            <ConfirmRemove label="永久删除" onRemove={() => void change(m.id, true)} />
          </article>
        ))}
      </div>
    </dialog>
  );
}

export function ProjectEditor({
  meeting,
  projects,
  onUpdate,
  notify,
}: {
  meeting: MeetingRecord;
  projects: string[];
  onUpdate: Update;
  notify: Report;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  if (!editing)
    return (
      <button
        className="project-button flex max-w-[104px] min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-secondary hover:bg-hover @[626px]:max-w-[155px]"
        title="设置所属项目"
        onClick={() => {
          setValue(meeting.project);
          setEditing(true);
        }}
      >
        <span className="truncate">{meeting.project || '添加项目'}</span>
        <Pencil size={11} className="shrink-0" />
      </button>
    );
  return (
    <form
      className="project-editor flex min-w-0 max-w-[280px] items-center gap-0.5"
      onSubmit={(e) => {
        e.preventDefault();
        api
          .project(meeting.id, value)
          .then((m) => {
            onUpdate(m);
            setEditing(false);
          })
          .catch((e) => notify(String(e)));
      }}
    >
      <input
        className="input min-w-[130px] flex-1"
        autoFocus
        maxLength={80}
        list="project-names"
        aria-label="项目名称"
        placeholder="选择或新建项目，留空移除"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(false);
        }}
      />
      <datalist id="project-names">
        {projects.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <button type="submit" className="icon-btn" title="保存项目">
        <Check size={16} />
      </button>
      <button type="button" className="icon-btn" title="取消编辑" onClick={() => setEditing(false)}>
        <X size={15} />
      </button>
    </form>
  );
}

interface Props {
  panel: Panel;
  setPanel: (p: Panel) => void;
  width: number;
  onClose: () => void;
  onSettings: () => void;
  meeting: MeetingRecord | null;
  onUpdate: Update;
  notify: Report;
  onJump: (id: string, atMs: number | null, utteranceId?: string | null) => void;
  board: TaskBoard;
  onCenter: () => void;
  onEditTask: (draft: TaskDraft) => void;
  children: ReactNode;
}
export function LibraryPanel({
  panel,
  setPanel,
  meeting: m,
  width,
  onUpdate,
  notify,
  onJump,
  board,
  onCenter,
  onEditTask,
  onClose,
  onSettings,
  children,
}: Props) {
  const [pin, setPin] = useState<Bookmark | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  useEffect(() => {
    setPin(null);
  }, [m?.id, panel]);
  const list = m
    ? m.todos
        .filter((t) => t.deletedAt == null)
        .map((t) => meetingTask(m, t))
        .sort(compareTasks)
    : [];
  async function commit(promise: Promise<MeetingRecord>) {
    try {
      const saved = await promise;
      onUpdate(saved);
      setPin(null);
      return saved;
    } catch (e) {
      notify(String(e));
    }
  }
  async function extract() {
    if (!m) return;
    setExtracting(true);
    try {
      const result = await commit(api.extract(m.id));
      if (result) notify(result.todos.length > m.todos.length ? '已添加新待办' : '未发现新的待办');
    } finally {
      setExtracting(false);
    }
  }
  return (
    <aside
      className="summary-panel library-panel @container flex h-full min-w-0 shrink-0 flex-col overflow-hidden border-l border-line bg-surface"
      style={{ width }}
    >
      <div className="summary-header flex h-[62px] shrink-0 items-center justify-between gap-1 border-b border-line px-2.5 @[337px]:px-3.5">
        <div
          className="panel-tabs flex min-w-0 items-center gap-0.5 @[337px]:gap-1"
          role="group"
          aria-label="会议工具"
        >
          {(
            [
              ['summary', '纪要', Sparkles],
              ['tasks', '待办', ListChecks],
              ['bookmarks', '重点', Pin],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              className="flex items-center gap-1 rounded-lg px-1.5 py-2 text-[13px] font-medium whitespace-nowrap text-secondary hover:bg-hover aria-pressed:bg-brand-soft aria-pressed:font-semibold aria-pressed:text-brand-fg @[337px]:gap-1.5 @[337px]:px-2 @[337px]:text-sm"
              aria-pressed={panel === key}
              onClick={() => setPanel(key)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
        <div className="summary-head-right flex shrink-0 items-center gap-1">
          {panel === 'summary' && (
            <button className="icon-btn" title="模型配置" onClick={onSettings}>
              <Settings2 size={16} />
            </button>
          )}
          <button className="icon-btn" title="收起右侧面板" onClick={onClose}>
            <PanelRightClose size={16} />
          </button>
        </div>
      </div>
      {panel === 'summary' ? (
        children
      ) : panel === 'bookmarks' ? (
        <div className="detail-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-1 @[337px]:px-4">
          {!m?.bookmarks.length && (
            <div className="panel-empty flex min-h-[180px] flex-col items-center justify-center gap-3 text-sm text-muted">
              <Pin size={23} />
              暂无重点
            </div>
          )}
          {m?.bookmarks.map((b) => (
            <article
              key={b.id}
              className="pin-line flex min-w-0 items-center gap-2 border-b border-line py-3.5"
            >
              <button className="time-link shrink-0" onClick={() => onJump(m.id, b.atMs)}>
                {timestamp(b.atMs)}
              </button>
              {pin?.id === b.id ? (
                <form
                  className="inline-fields min-w-0 flex-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commit(api.bookmark(m.id, pin));
                  }}
                >
                  <input
                    className="input min-w-0 flex-1"
                    autoFocus
                    aria-label="重点名称"
                    value={pin.label}
                    onChange={(e) => setPin({ ...pin, label: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setPin(null);
                    }}
                  />
                  <button className="icon-btn" title="保存重点">
                    <Check size={15} />
                  </button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-sm leading-relaxed wrap-anywhere">{b.label}</span>
                  <button
                    className="icon-btn-xs"
                    title="从重点创建待办"
                    aria-label="从重点创建待办"
                    onClick={() =>
                      onEditTask({
                        task: fromBookmark(m, b),
                        quote: b.label === '重点' ? undefined : b.label,
                      })
                    }
                  >
                    <ListPlus size={15} />
                  </button>
                  <button className="icon-btn-xs" title="编辑重点" onClick={() => setPin(b)}>
                    <Pencil size={13} />
                  </button>
                </>
              )}
              <ConfirmRemove
                label="删除重点"
                onRemove={() => void commit(api.removeBookmark(m.id, b.id))}
              />
            </article>
          ))}
        </div>
      ) : (
        <>
          <div className="task-controls flex shrink-0 flex-col gap-3.5 border-b border-line px-2.5 py-4 @[337px]:px-4">
            <div className="inline-fields justify-between">
              <button className="link-btn inline-flex items-center gap-1" onClick={onCenter}>
                待办中心 <ArrowUpRight size={14} />
              </button>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[13px] text-secondary">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(e) => setHideDone(e.target.checked)}
                />
                仅未完成
              </label>
            </div>
            <div className="inline-fields">
              <button
                className="btn btn-primary btn-sm min-h-[34px] flex-1"
                disabled={!m?.utterances.length || extracting}
                onClick={extract}
              >
                <Sparkles size={14} />
                {extracting ? '提取中…' : '提取待办'}
              </button>
              <button
                className="btn btn-secondary btn-sm min-h-[34px] flex-1"
                disabled={!m}
                onClick={() => m && onEditTask({ task: newTask(m) })}
              >
                <Plus size={15} />
                手动添加
              </button>
            </div>
          </div>
          <div className="detail-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-1 @[337px]:px-4">
            {!list.some((t) => !hideDone || !t.done) && (
              <div className="panel-empty flex min-h-[180px] flex-col items-center justify-center gap-3 text-sm text-muted">
                <ListChecks size={24} />
                暂无待办
              </div>
            )}
            {list
              .filter((t) => !hideDone || !t.done)
              .map((t) => (
                <article
                  className="task-line flex min-w-0 items-start gap-2 border-b border-line py-3.5"
                  key={t.id}
                >
                  <TaskCheck task={t} board={board} className="mt-1" />
                  <div className="task-text min-w-0 flex-1 wrap-anywhere">
                    <strong
                      className={`text-sm leading-relaxed font-medium whitespace-pre-wrap ${t.done ? 'completed text-muted line-through' : 'text-fg'}`}
                    >
                      {t.text}
                    </strong>
                    <Checklist task={t} board={board} />
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-secondary">
                      <PrioritySelect task={t} disabled={board.saving} save={board.changeTask} />
                      {t.owner && (
                        <span className="max-w-full truncate" title={t.owner}>
                          {t.owner}
                        </span>
                      )}
                      <TaskTiming task={t} board={board} />
                      {t.dueDate && (
                        <span
                          className={
                            !t.done && t.dueDate < board.today
                              ? 'font-medium text-danger-fg'
                              : 'tabular-nums'
                          }
                        >
                          截止 {t.dueDate}
                        </span>
                      )}
                    </div>
                    {t.atMs !== null && m && (
                      <button
                        className="task-link mt-1 inline-flex items-center gap-1.5 rounded text-[12.5px] text-brand-fg hover:underline"
                        title="定位到原文"
                        onClick={() => onJump(m.id, t.atMs, t.sourceUtteranceId)}
                      >
                        <Crosshair size={12} />
                        来源 <span className="tabular-nums">{timestamp(t.atMs)}</span>
                      </button>
                    )}
                  </div>
                  <button
                    className="icon-btn-xs"
                    title="编辑待办"
                    onClick={() => onEditTask({ task: t })}
                  >
                    <Pencil size={13} />
                  </button>
                  <ConfirmRemove label="删除待办" onRemove={() => board.changeTask(t, true)} />
                </article>
              ))}
          </div>
        </>
      )}
    </aside>
  );
}
