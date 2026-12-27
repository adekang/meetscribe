import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bookmark as Pin,
  Plus,
  Pencil,
  Check,
  Sparkles,
  Trash2,
  Undo2,
  X,
  Crosshair,
  ListChecks,
  PanelRightClose,
  Settings2,
} from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import type { Bookmark, MeetingListItem, MeetingRecord, Task, Todo } from '../shared/types';
import { formatMsToTimestamp as timestamp } from '../shared/defaults';

const api = tauriApi.library;
export type Panel = 'summary' | 'tasks' | 'bookmarks' | 'all';
type Report = (message: string) => void;
type Update = (meeting: MeetingRecord) => void;

function ConfirmRemove({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(id);
  }, [armed]);
  return (
    <button
      aria-label={armed ? '确认删除' : label}
      title={label}
      className={armed ? 'icon-btn-xs confirm-danger' : 'icon-btn-xs danger-hover'}
      onClick={() => {
        if (armed) onRemove();
        setArmed(!armed);
      }}
    >
      {armed ? '确认删除' : <Trash2 size={14} />}
    </button>
  );
}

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
            永久删除会一并移除本地录音副本，无法撤销。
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

function TodoForm({
  initial,
  save,
  cancel,
}: {
  initial: Todo;
  save: (t: Todo) => Promise<void>;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="todo-editor flex min-w-0 flex-1 flex-col gap-2 py-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!draft.text.trim() || saving) return;
        setSaving(true);
        try {
          await save(draft);
        } finally {
          setSaving(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel();
      }}
    >
      <input
        autoFocus
        required
        className="input"
        aria-label="待办事项"
        value={draft.text}
        placeholder="需要完成什么？"
        onChange={(e) => setDraft({ ...draft, text: e.target.value })}
      />
      <div className="inline-fields">
        <input
          className="input min-w-0 flex-1"
          aria-label="负责人"
          placeholder="负责人"
          value={draft.owner}
          onChange={(e) => setDraft({ ...draft, owner: e.target.value })}
        />
        <input
          className="input min-w-[140px] basis-[140px] grow"
          type="date"
          aria-label="截止日期"
          value={draft.dueDate}
          onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
        />
      </div>
      <div className="inline-fields end justify-end">
        <button className="btn btn-ghost btn-sm" type="button" onClick={cancel}>
          取消
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !draft.text.trim()}>
          保存
        </button>
      </div>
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
  onJump: (id: string, atMs: number | null) => void;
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
  onClose,
  onSettings,
  children,
}: Props) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [editing, setEditing] = useState<Task | null>(null);
  const [pin, setPin] = useState<Bookmark | null>(null);
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const all = panel === 'all';
  const id = m?.id;
  useEffect(() => {
    setEditing(null);
    setPin(null);
  }, [id, panel]);
  useEffect(() => {
    if (!all) return;
    let live = true;
    setLoading(true);
    api
      .tasks()
      .then((list) => {
        if (live) setTasks(list);
      })
      .catch((e) => notify(String(e)))
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [all, refresh, notify, m?.todos]);
  const list = all
    ? tasks
    : (m?.todos.map((t) => ({ ...t, meetingId: m.id, meetingTitle: m.title, project: m.project })) ??
      []);
  async function commit(promise: Promise<MeetingRecord>) {
    try {
      const saved = await promise;
      onUpdate(saved);
      setRefresh((n) => n + 1);
      setEditing(null);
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
  const form = editing && (
    <TodoForm
      key={editing.id}
      initial={editing}
      cancel={() => setEditing(null)}
      save={async (t) => {
        await commit(api.todo(editing.meetingId, t));
      }}
    />
  );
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
              aria-pressed={panel === key || (all && key === 'tasks')}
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
              <select
                className="min-w-0 text-[13px]"
                aria-label="待办范围"
                value={all ? 'all' : 'tasks'}
                onChange={(e) => setPanel(e.target.value as Panel)}
              >
                <option value="tasks">本次会议</option>
                <option value="all">全部会议</option>
              </select>
              <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[13px] text-secondary">
                <input
                  type="checkbox"
                  checked={hideDone}
                  onChange={(e) => setHideDone(e.target.checked)}
                />
                仅未完成
              </label>
            </div>
            {!all && (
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
                  onClick={() =>
                    m &&
                    setEditing({
                      id: '',
                      text: '',
                      owner: '',
                      dueDate: '',
                      done: false,
                      atMs: null,
                      meetingId: m.id,
                      meetingTitle: m.title,
                      project: m.project,
                    })
                  }
                >
                  <Plus size={15} />
                  手动添加
                </button>
              </div>
            )}
          </div>
          <div className="detail-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-1 @[337px]:px-4">
            {editing?.id === '' && form}
            {!editing && !list.some((t) => !hideDone || !t.done) && (
              <div className="panel-empty flex min-h-[180px] flex-col items-center justify-center gap-3 text-sm text-muted">
                <ListChecks size={24} />
                {loading ? '正在读取…' : '暂无待办'}
              </div>
            )}
            {list
              .filter((t) => !hideDone || !t.done)
              .map((t) => (
                <article
                  className="task-line flex min-w-0 items-start gap-2 border-b border-line py-3.5 has-[form]:py-0"
                  key={t.id}
                >
                  {editing?.id === t.id ? (
                    form
                  ) : (
                    <>
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0"
                        checked={t.done}
                        aria-label={'完成 ' + t.text}
                        onChange={() => void commit(api.todo(t.meetingId, { ...t, done: !t.done }))}
                      />
                      <div className="task-text min-w-0 flex-1 wrap-anywhere">
                        <strong
                          className={`text-sm leading-relaxed font-medium whitespace-pre-wrap ${t.done ? 'completed text-muted line-through' : 'text-fg'}`}
                        >
                          {t.text}
                        </strong>
                        {(t.owner || t.dueDate) && (
                          <p className="mt-1 text-xs leading-relaxed text-secondary tabular-nums">
                            {[t.owner, t.dueDate].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {(all || t.atMs !== null) && (
                          <button
                            className="task-link mt-1.5 flex max-w-full min-w-0 items-start gap-1.5 text-left text-[12.5px] leading-relaxed text-brand-fg hover:underline"
                            title="跳转到来源会议"
                            onClick={() => onJump(t.meetingId, t.atMs)}
                          >
                            <Crosshair className="mt-1 shrink-0" size={12} />
                            <span className="min-w-0 wrap-anywhere">
                              {all && t.meetingTitle}{' '}
                              {t.atMs !== null && (
                                <span className="whitespace-nowrap tabular-nums">
                                  {timestamp(t.atMs)}
                                </span>
                              )}
                            </span>
                          </button>
                        )}
                      </div>
                      <button className="icon-btn-xs" title="编辑待办" onClick={() => setEditing(t)}>
                        <Pencil size={13} />
                      </button>
                      <ConfirmRemove
                        label="删除待办"
                        onRemove={() => void commit(api.removeTodo(t.meetingId, t.id))}
                      />
                    </>
                  )}
                </article>
              ))}
          </div>
        </>
      )}
    </aside>
  );
}
