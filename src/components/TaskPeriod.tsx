import { TaskTiming } from './TaskSchedule';
import { CalendarDays, ChevronLeft, ChevronRight, Mic, Pencil, UserRound } from 'lucide-react';
import { plusDays } from '../shared/tasks';
import { localDay, monday, periodTitle, repeatLabel, shiftMonth } from '../shared/planning';
import { formatMsToTimestamp } from '../shared/defaults';
import type { Task } from '../shared/types';
import type { TaskBoard } from '../shared/useTasks';
import { PriorityFlag } from './TaskControls';
import { Checklist, TaskCheck } from './TaskChecklist';

export interface PeriodProps {
  board: TaskBoard;
  edit: (t: Task) => void;
  jump: (t: Task) => void;
}

export function PeriodToolbar({ board }: { board: TaskBoard }) {
  const { today, page, calendarMode, reviewPeriod, selectedDate: day, selectDate } = board;
  const reviewing = page === 'review';
  const mode = reviewing ? reviewPeriod : calendarMode;
  const from = mode === 'week' ? monday(day) : day;
  const title =
    mode === 'month'
      ? day.slice(0, 4) + '年' + (localDay(day).getMonth() + 1) + '月'
      : periodTitle(from, mode === 'week' ? plusDays(from, 6) : from);
  const shift = (by: number) =>
    mode === 'month' ? shiftMonth(day, by) : plusDays(day, by * (mode === 'week' ? 7 : 1));
  const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= '0002-01-01' && d <= '9998-12-31';
  const choices = reviewing
    ? [
        ['day', '每日复盘'],
        ['week', '每周复盘'],
      ]
    : [
        ['month', '月视图'],
        ['week', '周视图'],
      ];
  const unit = mode === 'month' ? '月' : mode === 'week' ? '周' : '天';
  return (
    <div className="period-toolbar sticky top-0 z-10 flex shrink-0 flex-wrap items-center gap-2 bg-canvas py-3">
      <div className="inline-flex items-center gap-0.5">
        {[-1, 1].map((direction) => (
          <button
            key={direction}
            type="button"
            className="icon-btn size-7"
            title={(direction < 0 ? '上一' : '下一') + unit}
            aria-label={(direction < 0 ? '上一' : '下一') + unit}
            disabled={!valid(shift(direction))}
            onClick={() => selectDate(shift(direction))}
          >
            {direction < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>
        ))}
      </div>
      <label
        className="relative inline-flex min-h-8 items-center gap-1.5 rounded-md px-1 text-[15px] font-semibold hover:bg-surface focus-within:outline-2 focus-within:outline-focus"
        title="选择日期"
      >
        <span>{title}</span>
        <CalendarDays size={15} className="text-muted" />
        <input
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          aria-label="选择日期"
          type="date"
          value={day}
          min="0002-01-01"
          max="9998-12-31"
          onClick={(e) => {
            try {
              e.currentTarget.showPicker();
            } catch {
              /* Native keyboard entry remains available. */
            }
          }}
          onChange={(e) => {
            if (valid(e.target.value)) selectDate(e.target.value);
          }}
        />
      </label>
      <button className="btn btn-sm btn-secondary" onClick={() => selectDate(today)}>
        今天
      </button>
      <div
        role="group"
        aria-label={reviewing ? '复盘周期' : '日历范围'}
        className="ml-auto inline-flex items-center rounded-lg border border-line-strong bg-field p-0.5"
      >
        {choices.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            className="rounded-md px-2.5 py-1.5 text-xs font-medium text-secondary hover:bg-hover aria-pressed:bg-brand-soft aria-pressed:text-brand-fg"
            onClick={() =>
              reviewing
                ? board.setReviewPeriod(key === 'week' ? 'week' : 'day')
                : board.setCalendarMode(key === 'week' ? 'week' : 'month')
            }
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function AgendaItem({
  task,
  preview = false,
  board,
  edit,
  jump,
}: PeriodProps & { task: Task; preview?: boolean }) {
  return (
    <article className="agenda-item flex min-w-0 items-start gap-2.5 border-b border-line py-3 last:border-b-0">
      {preview ? (
        <span
          className="mt-1 size-4 shrink-0 rounded border border-dashed border-brand-fg"
          title="预计重复"
        />
      ) : (
        <TaskCheck task={task} board={board} className="mt-1" />
      )}
      <div className="min-w-0 flex-1">
        <button
          className={
            'block max-w-full rounded-sm text-left text-sm leading-relaxed font-medium wrap-anywhere hover:text-brand-fg ' +
            (task.done ? 'text-muted line-through' : 'text-fg')
          }
          title={preview ? '编辑当前周期任务' : task.text}
          onClick={() => edit(task)}
        >
          {task.text}
        </button>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {task.priority !== 'none' && <PriorityFlag priority={task.priority} />}
          {task.owner && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <UserRound className="shrink-0" size={12} />
              <span className="truncate">{task.owner}</span>
            </span>
          )}
          {!preview && <TaskTiming task={task} board={board} showAlarm={board.page !== 'reminders'} />}
          {task.project && <span className="truncate">{task.project}</span>}
          {preview ? (
            <span className="text-brand-fg">预计 · {task.repeat && repeatLabel(task.repeat)}</span>
          ) : (
            task.dueDate && (
              <span className={!task.done && task.dueDate < board.today ? 'text-danger-fg' : ''}>
                截止 {task.dueDate}
              </span>
            )
          )}
        </div>
        {task.meetingId && (
          <button
            className="mt-1 inline-flex max-w-full items-center gap-1 text-left text-xs text-brand-fg hover:underline"
            title="打开来源会议"
            onClick={() => jump(task)}
          >
            <Mic className="shrink-0" size={12} />
            <span className="truncate">{task.meetingTitle}</span>
            {task.atMs != null && (
              <span className="shrink-0 tabular-nums">{formatMsToTimestamp(task.atMs)}</span>
            )}
          </button>
        )}
        {!preview && <Checklist task={task} board={board} />}
      </div>
      <button
        className="icon-btn-xs shrink-0"
        title={preview ? '编辑当前周期任务' : '编辑待办'}
        onClick={() => edit(task)}
      >
        <Pencil size={13} />
      </button>
    </article>
  );
}
