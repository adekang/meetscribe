import type {
  Bookmark,
  DateBasis,
  MeetingListItem,
  MeetingRecord,
  PersonalTodo,
  Priority,
  Task,
  Todo,
  TranscriptUtterance,
} from './types';

export const priorities = ['high', 'medium', 'low', 'none'] as const;
export const priorityName: Record<Priority, string> = {
  high: '高',
  medium: '中',
  low: '低',
  none: '无',
};
export const buckets = ['overdue', 'today', 'week', 'later', 'undated', 'completed'] as const;
export type Bucket = (typeof buckets)[number];
export type DateView = Bucket | 'all';
export const bucketName: Record<DateView, string> = {
  all: '全部待办',
  overdue: '已逾期',
  today: '今天到期',
  week: '未来 7 天',
  later: '更晚',
  undated: '待安排',
  completed: '已完成',
};
export const plannedBucketName: Record<DateView, string> = {
  ...bucketName,
  overdue: '计划已过',
  today: '今天计划',
  undated: '未计划',
};
export interface TaskFilters {
  view: DateView;
  scope: 'all' | 'personal' | 'meeting';
  project: string | null;
  owner: string | null;
  priority: Priority | 'all';
  search: string;
}
export const emptyFilters: TaskFilters = {
  view: 'all',
  scope: 'all',
  project: null,
  owner: null,
  priority: 'all',
  search: '',
};

export function dateKey(d: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return [String(d.getFullYear()).padStart(4, '0'), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
}

export function plusDays(day: string, days: number) {
  const [year, month, date] = day.split('-').map(Number);
  // Calendar days, not 24-hour intervals or UTC dates, including at DST and year boundaries.
  const local = new Date(0);
  local.setHours(12, 0, 0, 0);
  local.setFullYear(year, month - 1, date + days);
  return dateKey(local);
}

export function taskBucket(
  task: Todo,
  today: string,
  end = plusDays(today, 7),
  basis: DateBasis = 'dueDate',
): Bucket {
  const day = task[basis];
  if (task.done) return 'completed';
  if (!day) return 'undated';
  if (day < today) return 'overdue';
  if (day === today) return 'today';
  return day <= end ? 'week' : 'later';
}

export function taskKey(task: Task) {
  return (task.meetingId ?? 'personal') + '/' + task.id;
}
type SourceMeeting = Pick<MeetingListItem, 'id' | 'title' | 'project'>;

export function newTask(m?: SourceMeeting): Task {
  return {
    id: '',
    text: '',
    owner: '',
    dueDate: '',
    plannedDate: '',
    reminderAt: null,
    snoozedUntil: null,
    remindedAt: null,
    deletedAt: null,
    done: false,
    priority: 'none',
    atMs: null,
    sourceUtteranceId: null,
    completedAt: null,
    createdAt: null,
    subtasks: [],
    repeat: null,
    nextOccurrenceId: null,
    meetingId: m?.id ?? null,
    meetingTitle: m?.title ?? '',
    project: m?.project ?? '',
  };
}
export function meetingTask(m: SourceMeeting, t: Todo): Task {
  return { ...t, meetingId: m.id, meetingTitle: m.title, project: m.project };
}
export function personalTask(t: PersonalTodo): Task {
  return { ...t, meetingId: null, meetingTitle: '' };
}
export function fromUtterance(m: SourceMeeting, u: TranscriptUtterance): Task {
  // A speaker can assign work to someone else. Do not assume they are the owner.
  return { ...newTask(m), text: u.text, atMs: u.startMs, sourceUtteranceId: u.id };
}
export function fromBookmark(m: MeetingRecord, b: Bookmark): Task {
  const label = b.label.trim();
  const speech = m.utterances
    .filter((u) => u.isFinal && u.startMs <= b.atMs && b.atMs <= u.endMs)
    .sort((a, b) => b.startMs - a.startMs)[0];
  return { ...newTask(m), text: label && label !== '重点' ? label : (speech?.text ?? ''), atMs: b.atMs };
}
function searchWords(search: string) {
  return search.trim().toLowerCase().split(/\s+/).filter(Boolean);
}
export function taskMatches(t: Task, f: TaskFilters, words = searchWords(f.search)) {
  if (f.scope === 'meeting' && !t.meetingId) return false;
  if (f.scope === 'personal' && t.meetingId) return false;
  if (f.project !== null && t.project !== f.project) return false;
  if (f.owner !== null && t.owner !== f.owner) return false;
  if (f.priority !== 'all' && t.priority !== f.priority) return false;
  if (!words.length) return true;
  const haystack = [t.text, t.meetingTitle, t.owner, t.project, ...t.subtasks.map((s) => s.text)]
    .join(' ')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function compareTasks(a: Todo, b: Todo) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.done) return (b.completedAt ?? 0) - (a.completedAt ?? 0);
  return (
    Number(!a.dueDate) - Number(!b.dueDate) ||
    a.dueDate.localeCompare(b.dueDate) ||
    priorities.indexOf(a.priority) - priorities.indexOf(b.priority)
  );
}

export function groupTasks(
  tasks: Task[],
  filters: TaskFilters,
  today: string,
  basis: DateBasis = 'dueDate',
) {
  const end = plusDays(today, 7);
  const groups: Record<Bucket, Task[]> = {
    overdue: [],
    today: [],
    week: [],
    later: [],
    undated: [],
    completed: [],
  };
  const words = searchWords(filters.search);
  const matched: Task[] = [];
  for (const task of tasks) {
    if (task.deletedAt != null || !taskMatches(task, filters, words)) continue;
    groups[taskBucket(task, today, end, basis)].push(task);
    matched.push(task);
  }
  for (const b of buckets)
    groups[b].sort((a, b) =>
      basis === 'plannedDate' && !a.done
        ? a.plannedDate.localeCompare(b.plannedDate) || compareTasks(a, b)
        : compareTasks(a, b),
    );
  return { groups, matched, total: matched.length, open: matched.length - groups.completed.length };
}
