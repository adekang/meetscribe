import type { DateBasis, Task, Todo } from './types';
import { dateKey, plusDays } from './tasks.ts';
import { localDay, monday } from './planning.ts';

export function dateTimeInput(at: number) {
  const date = new Date(at);
  return (
    dateKey(date) +
    'T' +
    [date.getHours(), date.getMinutes()].map((v) => String(v).padStart(2, '0')).join(':')
  );
}

export function timeLabel(at: number, today: string) {
  const [day, time] = dateTimeInput(at).split('T');
  const label =
    day === today
      ? '今天'
      : day === plusDays(today, 1)
        ? '明天'
        : day.slice(0, 4) === today.slice(0, 4)
          ? day.slice(5)
          : day;
  return label + ' ' + time;
}

export function alarmTime(t: Todo) {
  return t.snoozedUntil ?? t.reminderAt;
}

export function defaultAlarm(t: Todo, now: number) {
  const day = t.plannedDate || t.dueDate;
  const morning = day && new Date(day + 'T09:00').getTime();
  if (morning && morning > now) return morning;
  return (Math.floor(now / 60000) + 30) * 60000;
}

export function shortcuts(today: string, initial: string) {
  const from = initial > today ? initial : today;
  return [
    ['今天', today],
    ['明天', plusDays(today, 1)],
    ['后天', plusDays(today, 2)],
    ['下周一', plusDays(monday(today), 7)],
    ['延后 1 天', plusDays(from, 1)],
    ['延后 7 天', plusDays(from, 7)],
  ] as const;
}

// A quick move changes exactly one date. Shift the original alarm by local
// calendar days if requested, discarding any one-off ten-minute snooze.
export function reschedule(task: Task, basis: DateBasis, to: string, follow: boolean): Task {
  const changed = { ...task, [basis]: to };
  if (!to || !follow || task.reminderAt == null || task[basis] === to) return changed;
  const alarm = new Date(task.reminderAt);
  const from = task[basis] || dateKey(alarm);
  const days = Math.round((localDay(to).getTime() - localDay(from).getTime()) / 86400000);
  alarm.setDate(alarm.getDate() + days);
  if (alarm.getFullYear() < 1 || alarm.getFullYear() > 9999) throw new Error('移动后的提醒超出日期范围');
  changed.reminderAt = alarm.getTime();
  if (changed.reminderAt !== task.reminderAt) {
    changed.remindedAt = null;
    changed.snoozedUntil = null;
  }
  return changed;
}
