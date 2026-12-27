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
    <dialog ref={ref} className="recovery" aria-label="回收站" onCancel={onClose}>
      <header>
        <h2>回收站</h2>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="recovery-body">
        {error && (
          <p role="alert" className="save-error">
            {error}
          </p>
        )}
        {items?.length ? (
          <p>永久删除会一并移除本地录音副本，无法撤销。</p>
        ) : (
          !error && <p>{items ? '回收站为空' : '正在读取…'}</p>
        )}
        {items?.map((m) => (
          <article key={m.id}>
            <div>
              <strong>{m.title}</strong>
              <p>
                {new Date(m.createdAt).toLocaleDateString()} · {timestamp(m.durationMs)}
              </p>
            </div>
            <button
              className="btn btn-secondary btn-sm"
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
        className="project-button"
        title="设置所属项目"
        onClick={() => {
          setValue(meeting.project);
          setEditing(true);
        }}
      >
        <span>{meeting.project || '添加项目'}</span>
        <Pencil size={11} />
      </button>
    );
  return (
    <form
      className="project-editor"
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
        className="input"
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
      className="todo-editor"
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
          className="input"
          aria-label="负责人"
          placeholder="负责人"
          value={draft.owner}
          onChange={(e) => setDraft({ ...draft, owner: e.target.value })}
        />
        <input
          className="input"
          type="date"
          aria-label="截止日期"
          value={draft.dueDate}
          onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
        />
      </div>
      <div className="inline-fields end">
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
    <aside className="summary-panel library-panel" style={{ width }}>
      <div className="summary-header">
        <div className="panel-tabs">
          {(
            [
              ['summary', '纪要', Sparkles],
              ['tasks', '待办', ListChecks],
              ['bookmarks', '重点', Pin],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={panel === key || (all && key === 'tasks')}
              onClick={() => setPanel(key)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
        <div className="summary-head-right">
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
        <div className="detail-scroll">
          {!m?.bookmarks.length && (
            <div className="panel-empty">
              <Pin size={23} />
              暂无重点
            </div>
          )}
          {m?.bookmarks.map((b) => (
            <article key={b.id} className="pin-line">
              <button className="time-link" onClick={() => onJump(m.id, b.atMs)}>
                {timestamp(b.atMs)}
              </button>
              {pin?.id === b.id ? (
                <form
                  className="inline-fields"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commit(api.bookmark(m.id, pin));
                  }}
                >
                  <input
                    className="input"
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
                  <span>{b.label}</span>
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
          <div className="task-controls">
            <div className="inline-fields">
              <select
                aria-label="待办范围"
                value={all ? 'all' : 'tasks'}
                onChange={(e) => setPanel(e.target.value as Panel)}
              >
                <option value="tasks">本次会议</option>
                <option value="all">全部会议</option>
              </select>
              <label>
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
                  className="btn btn-primary btn-sm"
                  disabled={!m?.utterances.length || extracting}
                  onClick={extract}
                >
                  <Sparkles size={14} />
                  {extracting ? '提取中…' : '提取待办'}
                </button>
                <button
                  className="btn btn-secondary btn-sm"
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
          <div className="detail-scroll">
            {editing?.id === '' && form}
            {!editing && !list.some((t) => !hideDone || !t.done) && (
              <div className="panel-empty">
                <ListChecks size={24} />
                {loading ? '正在读取…' : '暂无待办'}
              </div>
            )}
            {list
              .filter((t) => !hideDone || !t.done)
              .map((t) => (
                <article className="task-line" key={t.id}>
                  {editing?.id === t.id ? (
                    form
                  ) : (
                    <>
                      <input
                        type="checkbox"
                        checked={t.done}
                        aria-label={'完成 ' + t.text}
                        onChange={() => void commit(api.todo(t.meetingId, { ...t, done: !t.done }))}
                      />
                      <div className="task-text">
                        <strong className={t.done ? 'completed' : ''}>{t.text}</strong>
                        {(t.owner || t.dueDate) && (
                          <p>{[t.owner, t.dueDate].filter(Boolean).join(' · ')}</p>
                        )}
                        {(all || t.atMs !== null) && (
                          <button
                            className="task-link"
                            title="跳转到来源会议"
                            onClick={() => onJump(t.meetingId, t.atMs)}
                          >
                            <Crosshair size={12} />
                            {all && t.meetingTitle} {t.atMs !== null && timestamp(t.atMs)}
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
