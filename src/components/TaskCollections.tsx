import { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, History, Mic, RotateCcw, Trash2, UserRound } from 'lucide-react';
import { taskKey, taskMatches } from '../shared/tasks';
import { alarmTime, dateTimeInput, timeLabel } from '../shared/schedule';
import { repeatLabel } from '../shared/planning';
import type { Task } from '../shared/types';
import type { TaskBoard } from '../shared/useTasks';
import { AgendaItem, type PeriodProps } from './TaskPeriod';

function PurgeDialog({ board, task, close }: { board: TaskBoard; task: Task; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="m-auto w-[380px] max-w-[92vw] rounded-2xl border border-line-strong bg-canvas p-5 text-fg shadow-xl backdrop:bg-scrim"
      aria-label="永久删除待办"
      onCancel={(e) => {
        e.preventDefault();
        if (!board.saving) close();
      }}
    >
      <h2 className="mb-3 text-base font-semibold">永久删除这条待办？</h2>
      <p className="line-clamp-3 text-[14px] leading-relaxed wrap-anywhere">{task.text}</p>
      <p className="mt-2 mb-5 text-[13px] text-secondary">待办及其子任务将永久删除，无法恢复。</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" disabled={board.saving} onClick={close}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={board.saving}
          onClick={() => void board.recycle(task, 'purge').then(close)}
        >
          确认永久删除
        </button>
      </div>
    </dialog>
  );
}

function Empty({ removed, filtered }: { removed: boolean; filtered: boolean }) {
  const Icon = removed ? Trash2 : Bell;
  return (
    <div role="status" className="m-auto flex flex-col items-center gap-3 px-5 py-16 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-surface text-muted">
        <Icon size={24} />
      </div>
      <h2 className="font-medium">
        {filtered ? '没有符合条件的待办' : removed ? '任务回收站是空的' : '还没有待办提醒'}
      </h2>
      {!removed && !filtered && (
        <p className="text-[13px] text-muted">新建或编辑待办时，选择「添加提醒」</p>
      )}
    </div>
  );
}

export function TaskTrash({ board }: { board: TaskBoard }) {
  const [purging, setPurging] = useState<Task | null>(null);
  const items = board.removed.filter((t) => taskMatches(t, board.filters));
  return (
    <div
      className="mx-auto flex min-h-0 w-full max-w-[1240px] flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-4 @min-[850px]:px-8"
      aria-label="已删除待办"
    >
      {!items.length ? (
        <Empty removed filtered={board.removed.length > 0} />
      ) : (
        <>
          <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
            <History size={14} />
            最近删除 · {items.length} 项
          </div>
          {items.map((task) => {
            const SourceIcon = task.meetingId ? Mic : UserRound;
            return (
              <article
                key={taskKey(task)}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-4"
                aria-label={task.text}
              >
                <div className="min-w-0 flex-[1_1_260px]">
                  <h3 className="mb-1.5 text-[15px] font-medium wrap-anywhere">{task.text}</h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span className="inline-flex max-w-full items-center gap-1">
                      <SourceIcon size={13} className="shrink-0" />
                      <span className="truncate">{task.meetingTitle || task.project || '个人待办'}</span>
                    </span>
                    <span>{dateTimeInput(task.deletedAt!).replace('T', ' ')} 删除</span>
                    {task.done && <span>已完成</span>}
                    {!!task.subtasks.length && (
                      <span>
                        子任务 {task.subtasks.filter((c) => c.done).length}/{task.subtasks.length}
                      </span>
                    )}
                    {task.repeat && <span>{repeatLabel(task.repeat)}</span>}
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={board.saving}
                    onClick={() => void board.recycle(task, 'restore')}
                  >
                    <RotateCcw size={14} />
                    恢复
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-danger-fg"
                    disabled={board.saving}
                    onClick={() => setPurging(task)}
                  >
                    <Trash2 size={14} />
                    永久删除
                  </button>
                </div>
              </article>
            );
          })}
        </>
      )}
      {purging && <PurgeDialog task={purging} board={board} close={() => setPurging(null)} />}
    </div>
  );
}

export function TaskAlarms({ board, edit, jump, enabled }: PeriodProps & { enabled: boolean }) {
  const items = board.alarms.filter((t) => taskMatches(t, board.filters));
  const sent = items.filter((t) => t.remindedAt != null).sort((a, b) => b.remindedAt! - a.remindedAt!);
  const upcoming = items.filter((t) => t.remindedAt == null);
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[1240px] flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-4 @min-[850px]:px-8">
      {!enabled && (
        <p className="mb-3 rounded-lg bg-surface px-3 py-2 text-[13px] text-secondary">
          桌面提醒已关闭，可在设置中开启
        </p>
      )}
      {!items.length && <Empty removed={false} filtered={board.alarms.length > 0} />}
      {(
        [
          ['已提醒', sent, BellRing],
          ['即将提醒', upcoming, Bell],
        ] as const
      ).map(
        ([heading, rows, Icon]) =>
          rows.length > 0 && (
            <section key={heading} className="mb-5">
              <h2 className="flex items-center gap-2 rounded-lg bg-surface px-3 py-2.5 text-[13px] font-medium text-secondary">
                <Icon size={15} className="text-brand-fg" />
                {heading}
                <span className="text-xs text-muted">{rows.length}</span>
              </h2>
              {rows.map((task) => (
                <div
                  key={taskKey(task)}
                  className="grid grid-cols-[110px_1fr] items-start gap-x-4 border-b border-line px-2 last:border-b-0"
                >
                  <div className="pt-3.5 text-[13px] font-medium tabular-nums text-secondary">
                    <span title={dateTimeInput(alarmTime(task)!).replace('T', ' ')}>
                      {timeLabel(alarmTime(task)!, board.today)}
                    </span>
                    {task.snoozedUntil != null && !task.remindedAt && (
                      <span className="mt-0.5 block text-xs text-pin">稍后提醒</span>
                    )}
                  </div>
                  <AgendaItem board={board} task={task} edit={edit} jump={jump} />
                </div>
              ))}
            </section>
          ),
      )}
    </div>
  );
}
