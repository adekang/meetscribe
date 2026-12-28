import { ReminderEditor } from './TaskSchedule';
import { RepeatEditor, SubtaskEditor } from './TaskChecklist';
import { PriorityFlag } from './TaskControls';
import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CircleCheckBig,
  FolderClosed,
  Mic,
  UserRound,
  X,
} from 'lucide-react';
import { formatMsToTimestamp } from '../shared/defaults';
import { dateKey, plusDays, priorities, priorityName } from '../shared/tasks';
import type { MeetingListItem, Task } from '../shared/types';

export interface TaskDraft {
  task: Task;
  // Only drafts created in the center can choose a meeting. Existing sources never move implicitly.
  chooseSource?: boolean;
  quote?: string;
}

interface Props {
  draft: TaskDraft;
  remindersEnabled: boolean;
  meetings: MeetingListItem[];
  projects: string[];
  owners: string[];
  save: (task: Task) => Promise<void>;
  close: () => void;
}

export function TaskEditor({ draft, remindersEnabled, meetings, projects, owners, save, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [item, setItem] = useState(draft.task);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [personalProject, setPersonalProject] = useState(item.meetingId ? '' : item.project);
  const linked = meetings.find((m) => m.id === item.meetingId);
  const today = dateKey(new Date());
  const tomorrow = plusDays(today, 1);
  const update = (fields: Partial<Task>) => {
    setFailure('');
    setItem((old) => ({ ...old, ...fields }));
  };

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    textRef.current?.focus();
    return () => node.close();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !item.text.trim()) return;
    if (item.meetingId && !linked) {
      setFailure('来源会议已不存在，请重新选择。');
      return;
    }
    if (
      !item.done &&
      item.reminderAt != null &&
      item.reminderAt !== draft.task.reminderAt &&
      item.reminderAt <= Date.now()
    ) {
      setFailure('提醒时间已过，请选择未来的时间');
      return;
    }
    if (item.repeat && !item.dueDate) {
      setFailure('请先设置重复任务的首次截止日期');
      return;
    }
    if (item.repeat?.until && item.repeat.until < item.dueDate) {
      setFailure('重复结束日期不能早于截止日期');
      return;
    }
    if (
      item.subtasks.some((c) => !c.text.trim() && draft.task.subtasks.some((old) => old.id === c.id))
    ) {
      setFailure('请填写子任务内容或移除该项');
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      await save({
        ...item,
        text: item.text.trim(),
        subtasks: item.subtasks.filter((c) => c.text.trim()),
        owner: item.owner.trim(),
        project: linked?.project ?? personalProject.trim(),
        meetingTitle: linked?.title ?? '',
      });
      close();
    } catch (error) {
      setFailure(String(error));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="task-editor-title"
      className="task-editor m-auto max-h-[92vh] w-[min(560px,92vw)] overflow-hidden rounded-2xl border border-line-strong bg-canvas text-fg shadow-xl backdrop:bg-scrim"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        className="flex max-h-[91vh] min-h-0 flex-col"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
      >
        <header className="flex shrink-0 items-center gap-2.5 border-b border-line px-6 py-4">
          <CircleCheckBig size={19} className="text-brand-fg" />
          <h2 className="flex-1 text-base font-semibold" id="task-editor-title">
            {item.id ? '编辑待办' : '新建待办'}
          </h2>
          <button
            className="icon-btn"
            type="button"
            disabled={busy}
            onClick={close}
            aria-label="关闭待办编辑器"
          >
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <fieldset className="flex min-w-0 flex-col gap-3.5 px-6 py-4" disabled={busy}>
            <label className="flex flex-col gap-1.5 font-medium">
              待办事项
              <textarea
                ref={textRef}
                className="textarea min-h-[64px] text-sm font-normal"
                placeholder="需要完成什么？"
                aria-label="待办事项"
                required
                rows={2}
                value={item.text}
                onChange={(e) => update({ text: e.target.value })}
              />
            </label>
            <SubtaskEditor locked={item.done} change={(subtasks) => update({ subtasks })}>
              {item.subtasks}
            </SubtaskEditor>
            <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3">
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="inline-fields text-[13px] text-secondary">
                  <UserRound size={15} />
                  负责人
                </span>
                <input
                  aria-label="负责人"
                  placeholder="未指定"
                  list="task-owner-suggestions"
                  className="input"
                  value={item.owner}
                  onChange={(e) => update({ owner: e.target.value })}
                />
                <datalist id="task-owner-suggestions">
                  {owners.map((o) => (
                    <option key={o} value={o} />
                  ))}
                </datalist>
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="inline-fields text-[13px] text-secondary">
                  <CalendarClock size={15} />
                  计划日期
                </span>
                <input
                  aria-label="计划日期"
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  className="input px-2 text-[13px]"
                  value={item.plannedDate}
                  onChange={(e) => update({ plannedDate: e.target.value })}
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="inline-fields text-[13px] text-secondary">
                  <CalendarDays size={15} />
                  截止日期
                </span>
                <input
                  aria-label="截止日期"
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  className="input px-2 text-[13px]"
                  disabled={!!item.nextOccurrenceId || (item.done && !!item.repeat)}
                  value={item.dueDate}
                  onChange={(e) => update({ dueDate: e.target.value })}
                />
              </label>
            </div>
            <div className="-mt-2 flex justify-end gap-3">
              {[
                [today, '今天'],
                [tomorrow, '明天'],
                ['', '清除日期'],
              ].map(([day, label]) => (
                <button
                  type="button"
                  className="link-btn text-xs"
                  key={label}
                  disabled={
                    item.dueDate === day || !!item.nextOccurrenceId || (item.done && !!item.repeat)
                  }
                  onClick={() => update({ dueDate: day })}
                >
                  {label}
                </button>
              ))}
            </div>
            {item.dueDate && item.plannedDate > item.dueDate && !item.done && (
              <p className="-mt-1 text-xs text-pin">计划日期晚于截止日期</p>
            )}
            <ReminderEditor task={item} today={today} update={update} enabled={remindersEnabled} />
            <RepeatEditor task={item} initial={draft.task} update={update} />
            <div role="group" aria-label="优先级" className="space-y-2">
              <div className="text-[13px] text-secondary">优先级</div>
              <div className="grid grid-cols-4 gap-2">
                {priorities.map((p) => (
                  <button
                    type="button"
                    key={p}
                    aria-label={p === 'none' ? '无优先级' : priorityName[p] + '优先级'}
                    aria-pressed={item.priority === p}
                    className="inline-fields justify-center rounded-lg border border-line-strong px-2 py-2 text-[13px] hover:bg-surface aria-pressed:border-focus aria-pressed:bg-brand-soft aria-pressed:font-medium aria-pressed:text-brand-fg"
                    onClick={() => update({ priority: p })}
                  >
                    <PriorityFlag priority={p} />
                    {priorityName[p]}
                  </button>
                ))}
              </div>
            </div>
            {draft.chooseSource && (
              <label className="flex flex-col gap-1.5 text-[13px] text-secondary">
                关联会议
                <select
                  className="select truncate"
                  aria-label="关联会议"
                  value={item.meetingId ?? ''}
                  onChange={(e) => update({ meetingId: e.target.value || null })}
                >
                  <option value="">个人待办 · 不关联会议</option>
                  {meetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} · {dateKey(new Date(m.createdAt))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!item.meetingId ? (
              <label className="flex flex-col gap-1.5 text-[13px] text-secondary">
                <span className="inline-fields">
                  <FolderClosed size={15} />
                  项目
                </span>
                <input
                  className="input"
                  aria-label="待办项目"
                  maxLength={80}
                  list="task-project-suggestions"
                  value={personalProject}
                  onChange={(e) => setPersonalProject(e.target.value)}
                  placeholder="选择已有项目或输入新名称"
                />
                <datalist id="task-project-suggestions">
                  {projects.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </label>
            ) : (
              <div className="rounded-lg bg-surface px-3 py-2.5 text-[13px] text-secondary">
                <div className="flex items-center gap-2">
                  <Mic size={14} className="shrink-0 text-brand-fg" />
                  <span className="truncate">{linked?.title ?? item.meetingTitle}</span>
                  {item.atMs != null && (
                    <span className="shrink-0 font-medium text-pin tabular-nums">
                      {formatMsToTimestamp(item.atMs)}
                    </span>
                  )}
                </div>
                {linked?.project && <div className="mt-1 truncate">项目 · {linked.project}</div>}
                {draft.quote && (
                  <blockquote className="mt-2 line-clamp-2 border-l-2 border-brand-border pl-2 leading-relaxed wrap-anywhere">
                    {draft.quote}
                  </blockquote>
                )}
              </div>
            )}
          </fieldset>
        </div>
        {failure && (
          <div className="save-error mx-5 mb-2" role="alert">
            {failure}
          </div>
        )}
        <footer className="flex shrink-0 justify-end gap-2 border-t border-line bg-surface px-6 py-3">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="btn btn-primary min-w-20"
            title="保存 (Ctrl+Enter)"
            disabled={busy || !item.text.trim()}
          >
            {busy ? '保存中…' : '保存'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
