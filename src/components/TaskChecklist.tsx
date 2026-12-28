import { tauriApi } from '../api/tauriApi';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ListChecks,
  Plus,
  Repeat2,
  X,
} from 'lucide-react';
import type { Task, Subtask, RepeatRule, Frequency } from '../shared/types';
import type { TaskBoard } from '../shared/useTasks';
import { dateKey } from '../shared/tasks';
import { repeatLabel, frequencyLabels } from '../shared/planning';

type RowProps = { task: Task; board: TaskBoard };

export function TaskCheck({ task, board, className = '' }: RowProps & { className?: string }) {
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!confirm) return;
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, [confirm]);
  const incomplete = task.subtasks.filter((c) => !c.done).length;
  function toggle() {
    board.changeTask({ ...task, done: !task.done });
  }
  return (
    <>
      <input
        className={'size-4 shrink-0 rounded accent-brand ' + className}
        type="checkbox"
        aria-label={'完成 ' + task.text}
        checked={task.done}
        disabled={board.saving}
        onChange={() => (!task.done && incomplete > 0 ? setConfirm(true) : toggle())}
      />
      {confirm && (
        <dialog
          ref={dialog}
          className="m-auto w-[min(390px,88vw)] rounded-2xl border border-line-strong bg-canvas p-5 text-fg shadow-xl backdrop:bg-scrim"
          aria-label="确认完成全部子任务"
          onCancel={() => setConfirm(false)}
        >
          <h2 className="text-base font-semibold">还有 {incomplete} 项子任务未完成</h2>
          <p className="mt-2 leading-relaxed text-secondary wrap-anywhere">
            确认将「{task.text}」和剩余子任务一起标为完成？
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn btn-ghost" autoFocus onClick={() => setConfirm(false)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setConfirm(false);
                toggle();
              }}
            >
              全部完成
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}

export function Checklist({ task, board }: RowProps) {
  const [expanded, setExpanded] = useState(false);
  const total = task.subtasks.length;
  const done = task.subtasks.filter((c) => c.done).length;
  if (!total && !task.repeat) return null;
  return (
    <div className="mt-1 flex min-w-0 flex-col items-start">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {total > 0 && (
          <button
            type="button"
            aria-label={'子任务进度 ' + done + '/' + total + ' · ' + task.text}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="inline-flex min-h-6 items-center gap-1 rounded-md bg-elevated px-1.5 text-secondary hover:bg-hover"
          >
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <ListChecks size={13} />
            <span className="tabular-nums">
              {done}/{total}
            </span>
            <span className="h-1 w-9 overflow-hidden rounded bg-line-strong" aria-hidden="true">
              <span
                className={'block h-full rounded ' + (done === total ? 'bg-success' : 'bg-brand')}
                style={{ width: (100 * done) / total + '%' }}
              />
            </span>
          </button>
        )}
        {task.repeat && (
          <span
            className="inline-flex items-center gap-1 text-brand-fg"
            title={repeatLabel(task.repeat, true)}
          >
            <Repeat2 size={13} />
            {repeatLabel(task.repeat)}
          </span>
        )}
      </div>
      {expanded && total > 0 && (
        <div className="mt-1 w-full space-y-0.5 border-l-2 border-line pl-2">
          {task.subtasks.map((child) => (
            <label key={child.id} className="flex items-start gap-2 rounded-md py-1 text-[13px]">
              <input
                type="checkbox"
                className="mt-0.5 size-3.5 shrink-0"
                aria-label={'子任务 · ' + child.text}
                checked={child.done}
                disabled={board.saving || task.done}
                onChange={() =>
                  board.changeTask({
                    ...task,
                    subtasks: task.subtasks.map((c) =>
                      c.id === child.id ? { ...c, done: !c.done } : c,
                    ),
                  })
                }
              />
              <span
                className={
                  'min-w-0 wrap-anywhere ' + (child.done ? 'text-muted line-through' : 'text-secondary')
                }
              >
                {child.text}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function SubtaskEditor({
  children: items,
  change,
  locked,
}: {
  children: Subtask[];
  change: (v: Subtask[]) => void;
  locked: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  function focus(id: string) {
    requestAnimationFrame(() =>
      group.current?.querySelectorAll<HTMLInputElement>('input[type=text]').forEach((el) => {
        if (el.dataset.id === id) el.focus();
      }),
    );
  }
  function add() {
    const blank = items.find((i) => !i.text.trim());
    if (blank) {
      focus(blank.id);
      return;
    }
    const id = crypto.randomUUID();
    change([...items, { id, text: '', done: false }]);
    focus(id);
  }
  function move(index: number, offset: number) {
    const next = [...items];
    const to = index + offset;
    [next[index], next[to]] = [next[to], next[index]];
    change(next);
    focus(items[index].id);
  }
  function edit(index: number, patch: Partial<Subtask>) {
    change(items.map((i, n) => (n === index ? { ...i, ...patch } : i)));
  }
  return (
    <div ref={group} className="subtask-editor grid min-w-0 gap-1">
      <div className="flex items-center justify-between gap-2 text-[13px] text-secondary">
        <span className="inline-fields">
          <ListChecks size={15} />
          子任务{' '}
          {items.length > 0 && (
            <span className="tabular-nums">
              {items.filter((c) => c.done).length}/{items.length}
            </span>
          )}
        </span>
        {!locked && (
          <button type="button" className="link-btn inline-flex items-center gap-1" onClick={add}>
            <Plus size={14} />
            添加子任务
          </button>
        )}
      </div>
      {items.map((c, i) => (
        <div key={c.id} className="flex min-w-0 items-center gap-1 rounded-lg bg-surface px-2 py-1">
          <input
            type="checkbox"
            checked={c.done}
            aria-label={'勾选子任务 ' + (i + 1)}
            disabled={locked}
            onChange={() => edit(i, { done: !c.done })}
          />
          <input
            type="text"
            aria-label={'子任务 ' + (i + 1)}
            data-id={c.id}
            value={c.text}
            disabled={locked}
            placeholder="输入内容，回车继续添加"
            className={
              'min-w-0 flex-1 rounded bg-transparent px-2 py-1.5 text-[13px] ' +
              (c.done ? 'text-muted line-through' : 'text-fg')
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (c.text.trim()) add();
              }
            }}
            onChange={(e) => edit(i, { text: e.target.value })}
          />
          {!locked && (
            <>
              {items.length > 1 && (
                <>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    title="上移子任务"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    title="下移子任务"
                    disabled={i === items.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                </>
              )}
              <button
                type="button"
                className="icon-btn-xs danger-hover"
                title="移除子任务"
                onClick={() => change(items.filter((_, n) => n !== i))}
              >
                <X size={14} />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function RepeatPreview({ dueDate, rule }: { dueDate: string; rule: RepeatRule }) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let live = true;
    setMessage('');
    if (
      !dueDate ||
      rule.interval < 1 ||
      rule.interval > 99 ||
      !Number.isInteger(rule.interval) ||
      (rule.until && rule.until < dueDate)
    )
      return;
    const timer = window.setTimeout(() => {
      tauriApi.planner
        .nextDue(dueDate, rule)
        .then((date) => {
          if (live) setMessage(date ? '下一期 ' + date : '本期为最后一期');
        })
        .catch(() => {
          if (live) setMessage('无法预览下一期');
        });
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [dueDate, rule.frequency, rule.interval, rule.until, rule.anchorDay]);
  return (
    <span
      className="text-xs tabular-nums"
      role="status"
      title="完成本期后生成下一期，跳过已过期的重复日期"
    >
      {message || (dueDate ? '完成后生成下一期' : '请设置截止日期')}
    </span>
  );
}

export function RepeatEditor({
  task,
  update,
  initial,
}: {
  task: Task;
  initial: Task;
  update: (patch: Partial<Task>) => void;
}) {
  const rule = task.repeat;
  const locked = task.done || !!task.nextOccurrenceId;
  const patch = (fields: Partial<RepeatRule>) => {
    if (rule) update({ repeat: { ...rule, ...fields } });
  };
  function setFrequency(value: string) {
    if (!value) {
      update({ repeat: null });
      return;
    }
    update({
      dueDate: task.dueDate || task.plannedDate || dateKey(new Date()),
      repeat: { frequency: value as Frequency, interval: 1, until: rule?.until ?? '', anchorDay: 0 },
    });
  }
  if (locked && !rule) return null;
  return (
    <div className="grid gap-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-fields flex-1 text-secondary">
          <Repeat2 size={15} className="shrink-0" />
          重复
          <select
            aria-label="重复规则"
            className="min-w-0 flex-1"
            disabled={locked}
            value={rule?.frequency ?? ''}
            onChange={(e) => setFrequency(e.target.value)}
          >
            <option value="">不重复</option>
            {Object.entries(frequencyLabels).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {rule && rule.frequency !== 'weekdays' && (
          <label className="inline-fields text-secondary">
            每
            <input
              type="number"
              min={1}
              max={99}
              step={1}
              required
              aria-label="重复间隔"
              className="input w-16 px-2 py-1.5"
              disabled={locked}
              value={rule.interval || ''}
              onChange={(e) => patch({ interval: Number(e.target.value) })}
            />
            {{ daily: '天', weekly: '周', monthly: '月', yearly: '年' }[rule.frequency]}
          </label>
        )}
      </div>
      {rule &&
        (locked ? (
          <span className="text-xs text-muted">
            {task.nextOccurrenceId
              ? '下一期已生成，请在后续任务上修改重复规则。'
              : '已完成的周期任务保留原规则。'}
          </span>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-secondary">
            <RepeatPreview
              dueDate={task.dueDate}
              rule={{
                ...rule,
                anchorDay:
                  initial.dueDate === task.dueDate && initial.repeat?.frequency === rule.frequency
                    ? initial.repeat.anchorDay
                    : 0,
              }}
            />
            <label className="inline-fields text-xs">
              重复至
              <input
                type="date"
                min={task.dueDate || '0001-01-01'}
                max="9999-12-31"
                aria-label="重复结束日期"
                className="input w-36 px-2 py-1"
                disabled={locked}
                value={rule.until}
                onChange={(e) => patch({ until: e.target.value })}
              />
            </label>
          </div>
        ))}
    </div>
  );
}
