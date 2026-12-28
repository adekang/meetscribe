import type {
  CalendarMode,
  DateBasis,
  Frequency,
  RepeatRule,
  ReviewPeriod,
  Task,
  TaskReview,
} from './types';
import { dateKey, plusDays, compareTasks, taskKey } from './tasks.ts';

export const frequencyLabels: Record<Frequency, string> = {
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
};
export function repeatLabel(rule: RepeatRule, full = false) {
  const unit = { daily: '天', weekdays: '工作日', weekly: '周', monthly: '月', yearly: '年' }[
    rule.frequency
  ];
  const name =
    rule.interval === 1 ? frequencyLabels[rule.frequency] : '每 ' + rule.interval + ' ' + unit;
  return full && rule.until ? name + '，至 ' + rule.until : name;
}
export const weekLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export function localDay(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(y, m - 1, d);
  return date;
}
export function monday(key: string) {
  return plusDays(key, -((localDay(key).getDay() + 6) % 7));
}
export function shortDay(day: string) {
  const [, m, d] = day.split('-');
  return Number(m) + '月' + Number(d) + '日';
}
export function dateTitle(day: string) {
  return shortDay(day) + ' ' + weekLabels[(localDay(day).getDay() + 6) % 7];
}
export function periodTitle(from: string, to: string) {
  if (from === to) return from.slice(0, 4) + '年' + dateTitle(from);
  return (
    from.slice(0, 4) +
    '年' +
    shortDay(from) +
    ' – ' +
    (from.slice(0, 4) === to.slice(0, 4) ? '' : to.slice(0, 4) + '年') +
    shortDay(to)
  );
}
export function shiftMonth(day: string, delta: number) {
  const d = localDay(day);
  const n = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + delta);
  const last = localDay(dateKey(d));
  last.setMonth(last.getMonth() + 1, 0);
  d.setDate(Math.min(n, last.getDate()));
  return dateKey(d);
}
export function calendarDays(selected: string, mode: CalendarMode) {
  const first = selected.slice(0, 8) + '01';
  const start = monday(mode === 'week' ? selected : first);
  const next = shiftMonth(first, 1);
  const count =
    mode === 'week' ? 7 : plusDays(start, 28) >= next ? 28 : plusDays(start, 35) >= next ? 35 : 42;
  return Array.from({ length: count }, (_, i) => plusDays(start, i));
}
export interface CalendarEntry {
  task: Task;
  preview: boolean;
}
export function indexCalendar(
  tasks: Task[],
  dateGrid: string[],
  previews: Map<string, string[]>,
  basis: DateBasis = 'dueDate',
) {
  const byDay = new Map<string, CalendarEntry[]>(dateGrid.map((d) => [d, []]));
  for (const task of tasks) {
    if (task.deletedAt != null || !task[basis]) continue;
    byDay.get(task[basis])?.push({ task, preview: false });
    if (!task.done && task.repeat && !task.nextOccurrenceId) {
      for (const day of previews.get(taskKey(task)) ?? []) {
        if (day <= task[basis]) continue;
        byDay.get(day)?.push({ task, preview: true });
      }
    }
  }
  for (const entries of byDay.values())
    entries.sort((a, b) => Number(a.preview) - Number(b.preview) || compareTasks(a.task, b.task));
  return byDay;
}

function localTimestamp(ms: number | null) {
  return ms == null ? '' : dateKey(new Date(ms));
}
export function summarizePeriod(tasks: Task[], date: string, period: ReviewPeriod) {
  const start = period === 'week' ? monday(date) : date;
  const days = Array.from({ length: period === 'week' ? 7 : 1 }, (_, i) => ({
    date: plusDays(start, i),
    created: 0,
    completed: 0,
  }));
  const end = days.at(-1)!.date;
  const map = new Map(days.map((d) => [d.date, d]));
  const completed: Task[] = [];
  const pending: Task[] = [];
  const created: Task[] = [];
  let onTime = 0;
  for (const task of tasks) {
    if (task.deletedAt != null) continue;
    const c = map.get(localTimestamp(task.createdAt));
    if (c) {
      c.created++;
      created.push(task);
    }
    const finish = task.done ? localTimestamp(task.completedAt) : '';
    const day = map.get(finish);
    if (day) {
      day.completed++;
      completed.push(task);
      if (task.dueDate && finish <= task.dueDate) onTime++;
    }
    if (!task.done && task.dueDate >= start && task.dueDate <= end) pending.push(task);
  }
  completed.sort(compareTasks);
  pending.sort(compareTasks);
  created.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return { start, end, days, completed, pending, created, onTime };
}
export type PeriodSummary = ReturnType<typeof summarizePeriod>;
export function reviewMarkdown(data: PeriodSummary, review: TaskReview, filter?: string) {
  const lines = [
    '# ' +
      (data.start === data.end ? '每日复盘' : '每周复盘') +
      ' · ' +
      periodTitle(data.start, data.end),
    '',
  ];
  if (filter) lines.push('筛选范围 · ' + filter, '');
  lines.push(
    '新增 ' +
      data.created.length +
      ' 项，完成 ' +
      data.completed.length +
      ' 项，其中按期完成 ' +
      data.onTime +
      ' 项，本期到期仍未完成 ' +
      data.pending.length +
      ' 项。',
    '',
  );
  const section = (title: string, items: Task[]) => {
    lines.push('## ' + title, '');
    if (!items.length) lines.push('无');
    for (const task of items) {
      const detail = [
        task.project,
        task.owner,
        task.plannedDate && '计划 ' + task.plannedDate,
        task.dueDate && '截止 ' + task.dueDate,
        task.meetingTitle,
      ]
        .filter(Boolean)
        .join(' · ');
      lines.push(
        '- [' +
          (task.done ? 'x' : ' ') +
          '] ' +
          task.text.replace(/\r?\n/g, ' ') +
          (detail ? '（' + detail + '）' : ''),
      );
      for (const child of task.subtasks)
        lines.push('  - [' + (child.done ? 'x' : ' ') + '] ' + child.text.replace(/\r?\n/g, ' '));
    }
    lines.push('');
  };
  section('本期完成', data.completed);
  section('到期未完成', data.pending);
  if (review.rating) lines.push('自评 ' + review.rating + ' / 5', '');
  if (review.notes) lines.push('## 复盘记录', '', review.notes, '');
  if (review.nextSteps) lines.push('## 下一步', '', review.nextSteps, '');
  return lines.join('\n').trimEnd() + '\n';
}
