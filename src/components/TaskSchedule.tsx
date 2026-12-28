import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlarmClock, Bell, BellPlus, CalendarClock, CalendarDays, X } from 'lucide-react';
import { shortDay } from '../shared/planning';
import {
  alarmTime,
  dateTimeInput,
  defaultAlarm,
  reschedule,
  shortcuts,
  timeLabel,
} from '../shared/schedule';
import { plusDays } from '../shared/tasks';
import type { DateBasis, Task } from '../shared/types';
import type { TaskBoard } from '../shared/useTasks';

export function BasisSwitch({ board }: { board: TaskBoard }) {
  return (
    <div
      role="group"
      aria-label="日期分组"
      className="flex shrink-0 gap-0.5 rounded-lg border border-line-strong bg-field p-0.5"
    >
      {(
        [
          ['dueDate', '按截止日'],
          ['plannedDate', '按计划日'],
        ] as const
      ).map(([basis, label]) => (
        <button
          type="button"
          key={basis}
          aria-pressed={basis === board.basis}
          className="min-h-7 flex-1 rounded-md px-2 text-xs font-medium whitespace-nowrap text-secondary hover:bg-hover aria-pressed:bg-brand-soft aria-pressed:text-brand-fg"
          onClick={() => board.setBasis(basis)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function ReminderEditor({
  task,
  today,
  update,
  enabled,
}: {
  task: Task;
  today: string;
  update: (fields: Partial<Task>) => void;
  enabled: boolean;
}) {
  const set = (at: number | null) => update({ reminderAt: at, remindedAt: null, snoozedUntil: null });
  const at = task.reminderAt;
  if (task.done && at == null) return null;
  if (at == null)
    return (
      <button
        type="button"
        className="inline-flex min-h-8 items-center gap-2 self-start rounded-lg text-[13px] font-medium text-brand-fg hover:underline"
        onClick={() => set(defaultAlarm(task, Date.now()))}
      >
        <BellPlus size={15} />
        添加提醒
      </button>
    );
  return (
    <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
      <div className="flex items-center gap-2">
        <label htmlFor="task-alarm" className="inline-fields shrink-0 text-[13px] font-medium">
          <Bell size={15} className="text-brand-fg" />
          桌面提醒
        </label>
        <input
          id="task-alarm"
          type="datetime-local"
          aria-label="提醒时间"
          className="input ml-auto min-w-0 flex-1 tabular-nums"
          min="0001-01-01T00:00"
          max="9999-12-31T23:59"
          value={dateTimeInput(at)}
          disabled={task.done}
          required
          onChange={(e) => {
            if (e.target.value) set(new Date(e.target.value).getTime());
          }}
        />
        <button
          type="button"
          className="icon-btn-xs"
          aria-label="取消提醒"
          title="取消提醒"
          onClick={() => set(null)}
        >
          <X size={15} />
        </button>
      </div>
      {!task.done && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <button
            type="button"
            className="link-btn"
            onClick={() => set((Math.floor(Date.now() / 60000) + 10) * 60000)}
          >
            10 分钟后
          </button>
          <button
            type="button"
            className="link-btn"
            onClick={() => set(new Date(plusDays(today, 1) + 'T09:00').getTime())}
          >
            明早 9 点
          </button>
          {task.plannedDate && task.plannedDate >= today && (
            <button
              type="button"
              className="link-btn"
              onClick={() => set(new Date(task.plannedDate + 'T09:00').getTime())}
            >
              计划日 9 点
            </button>
          )}
          {!enabled ? (
            <span className="text-pin">已在设置中关闭桌面提醒</span>
          ) : task.remindedAt != null ? (
            <span className="text-muted">已提醒</span>
          ) : task.snoozedUntil != null ? (
            <span className="text-pin">稍后至 {timeLabel(task.snoozedUntil, today)}</span>
          ) : null}
        </div>
      )}
    </div>
  );
}

interface ScheduleProps {
  task: Task;
  board: TaskBoard;
}

export function TaskTiming({
  task,
  board,
  showPlan = true,
  showAlarm = true,
}: ScheduleProps & { showPlan?: boolean; showAlarm?: boolean }) {
  const [open, setOpen] = useState(false);
  const at = alarmTime(task);
  const planned = showPlan && task.plannedDate;
  if (task.done) return planned ? <span>计划 {planned}</span> : null;
  return (
    <>
      <button
        type="button"
        disabled={board.saving}
        title="快捷延期"
        aria-label={'快捷延期 · ' + task.text}
        className={
          'inline-flex min-h-6 shrink-0 items-center gap-1 rounded-md px-1 text-xs hover:bg-brand-soft hover:text-brand-fg ' +
          (planned ? 'text-brand-fg' : 'text-secondary')
        }
        onClick={() => setOpen(true)}
      >
        <CalendarClock size={13} />
        {planned
          ? '计划 ' + (planned.slice(0, 4) === board.today.slice(0, 4) ? shortDay(planned) : planned)
          : '改期'}
      </button>
      {showAlarm && at != null && (
        <span
          className={
            'inline-flex items-center gap-1 tabular-nums ' +
            (task.remindedAt != null ? 'text-muted' : 'text-pin')
          }
          title={task.remindedAt != null ? '已提醒' : '桌面提醒'}
        >
          <AlarmClock size={13} />
          {task.remindedAt != null ? '已提醒' : timeLabel(at, board.today)}
        </span>
      )}
      {open &&
        createPortal(
          <QuickSchedule board={board} task={task} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}

function QuickSchedule({ task, board, close }: ScheduleProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [basis, setBasis] = useState<DateBasis>('plannedDate');
  const [date, setDate] = useState(task.plannedDate);
  const [follow, setFollow] = useState(task.reminderAt != null);
  const [failure, setFailure] = useState('');
  const isPlan = basis === 'plannedDate';
  const today = board.today;
  const label = isPlan ? '计划日期' : '截止日期';
  const current = task[basis];
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const change = async (to: string) => {
    if (board.saving) return;
    try {
      const updated = reschedule(task, basis, to, follow);
      if (
        updated.reminderAt &&
        updated.reminderAt !== task.reminderAt &&
        updated.reminderAt <= Date.now()
      ) {
        setFailure('移动后提醒时间已过，请换一天或取消同步移动提醒');
        return;
      }
      await board.mutate(updated);
      board.notify(to ? label + '已改为 ' + to : '已清除' + label);
      close();
    } catch (e) {
      setFailure(String(e));
    }
  };
  return (
    <dialog
      ref={dialog}
      aria-label="快捷延期"
      className="m-auto w-[358px] rounded-2xl border border-line-strong bg-canvas p-5 text-fg shadow-xl backdrop:bg-scrim"
      onCancel={(e) => {
        e.preventDefault();
        if (!board.saving) close();
      }}
    >
      <div className="flex items-center gap-2">
        <CalendarDays size={17} className="text-brand-fg" />
        <h2 className="flex-1 text-base font-semibold">快捷延期</h2>
        <button className="icon-btn-xs" aria-label="关闭快捷延期" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <p className="mt-2 mb-4 line-clamp-2 text-[13px] leading-relaxed wrap-anywhere text-secondary">
        {task.text}
      </p>
      <fieldset disabled={board.saving} className="min-w-0 space-y-3">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-elevated p-1">
          {(['plannedDate', 'dueDate'] as const).map((key) => (
            <button
              key={key}
              className="rounded-lg px-2 py-2 text-[13px] text-secondary aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-brand-fg aria-pressed:shadow-xs"
              aria-pressed={basis === key}
              disabled={key === 'dueDate' && !!task.nextOccurrenceId}
              onClick={() => {
                setBasis(key);
                setDate(task[key]);
                setFollow(key === 'plannedDate' && task.reminderAt != null);
                setFailure('');
              }}
            >
              {key === 'plannedDate' ? '计划日期' : '截止日期'}
              <span className="mt-0.5 block text-xs font-normal tabular-nums">
                {task[key] || '未设置'}
              </span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {shortcuts(today, current).map(([name, to]) => (
            <button
              type="button"
              key={name}
              disabled={current === to || to.length !== 10}
              onClick={() => void change(to)}
              className="flex flex-col items-center gap-1 rounded-lg border border-line bg-field px-1 py-2 text-[13px] font-medium hover:border-brand-border hover:bg-brand-soft hover:text-brand-fg"
            >
              {name}
              <span
                className={
                  'text-xs font-normal tabular-nums ' +
                  (isPlan && task.dueDate && to > task.dueDate ? 'text-pin' : 'text-muted')
                }
              >
                {shortDay(to)}
              </span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            aria-label="自选日期"
            className="input min-w-0 flex-1"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setFailure('');
            }}
          />
          <button
            className="btn btn-secondary"
            disabled={!date || date === current}
            onClick={() => void change(date)}
          >
            应用
          </button>
        </div>
        {task.reminderAt != null && (
          <label className="inline-fields text-[13px] text-secondary">
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => {
                setFollow(e.target.checked);
                setFailure('');
              }}
            />
            同步移动提醒
            <span className="text-xs text-muted">{timeLabel(task.reminderAt, today)}</span>
          </label>
        )}
        {isPlan && task.dueDate && (
          <p className="text-xs text-secondary">截止日保留在 {task.dueDate}，橙色日期超出期限</p>
        )}
        {!isPlan && task.repeat && (
          <p className="text-xs text-pin">修改截止日后，后续重复日期将随之调整</p>
        )}
        {failure && (
          <div role="alert" className="save-error">
            {failure}
          </div>
        )}
        {current && (isPlan || !task.repeat) && (
          <button className="link-btn text-[13px]" onClick={() => void change('')}>
            清除{label}
          </button>
        )}
      </fieldset>
    </dialog>
  );
}
