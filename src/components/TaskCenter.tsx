import { BasisSwitch, TaskTiming } from './TaskSchedule';
import { TaskTrash, TaskAlarms } from './TaskCollections';
import { TaskCheck, Checklist } from './TaskChecklist';
import { TaskCalendar } from './TaskCalendar';
import { TaskReviewView } from './TaskReviewView';
import { Bell, Trash2, CalendarDays, BookOpenCheck, List } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  AlarmClock,
  CalendarCheck2,
  CalendarClock,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheckBig,
  FilterX,
  FolderClosed,
  Inbox,
  ListChecks,
  Mic,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { formatMsToTimestamp } from '../shared/defaults';
import {
  bucketName,
  plannedBucketName,
  buckets,
  emptyFilters,
  priorities,
  priorityName,
  taskKey,
  type DateView,
  type Bucket,
} from '../shared/tasks';
import type { TaskBoard } from '../shared/useTasks';
import type { Task } from '../shared/types';
import { ConfirmRemove, PrioritySelect } from './TaskControls';

const dateIcons = {
  all: ListChecks,
  overdue: AlarmClock,
  today: CalendarCheck2,
  week: CalendarRange,
  later: CalendarClock,
  undated: Inbox,
  completed: CircleCheckBig,
};
const colors: Record<Bucket, string> = {
  overdue: 'text-danger-fg',
  today: 'text-brand-fg',
  week: 'text-success-fg',
  later: 'text-secondary',
  undated: 'text-muted',
  completed: 'text-muted',
};
// Keep headers and rows on the same tracks, even as sidebars are resized.
const rowGrid =
  'grid min-w-0 items-center gap-x-3 px-3 grid-cols-[20px_minmax(0,1fr)_minmax(64px,0.22fr)_94px_56px_68px] @min-[920px]:grid-cols-[20px_minmax(0,1fr)_minmax(85px,0.3fr)_minmax(70px,0.2fr)_110px_65px_68px]';
const navLink =
  'flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 [@media(max-height:760px)]:py-1 text-[13px] text-secondary hover:bg-hover aria-pressed:bg-elevated aria-pressed:font-semibold aria-pressed:text-fg';

export function TaskNavigation({ board }: { board: TaskBoard }) {
  const { filters, change, result } = board;
  const names = board.basis === 'plannedDate' ? plannedBucketName : bucketName;
  return (
    <div className="task-navigation min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-3 pb-2 [@media(max-height:760px)]:pt-1">
      <div className="mb-2 px-1">
        <BasisSwitch board={board} />
      </div>
      <div role="group" aria-label="按时间筛选" className="space-y-0.5">
        {(['all', ...buckets] as DateView[]).map((view) => {
          const Icon = dateIcons[view];
          const count = view === 'all' ? result.total : result.groups[view].length;
          return (
            <button
              key={view}
              type="button"
              className={navLink}
              aria-label={names[view]}
              aria-pressed={board.page === 'list' && filters.view === view}
              onClick={() => {
                board.toPage('list');
                change({ view });
              }}
            >
              <Icon size={15} className={view === 'all' ? 'text-secondary' : colors[view]} />
              <span className="truncate">{names[view]}</span>
              <span
                className={
                  'ml-auto text-xs font-medium tabular-nums ' +
                  (view === 'overdue' && count ? 'text-danger-fg' : 'text-muted')
                }
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 space-y-0.5 border-t border-line pt-2">
        {(
          [
            ['reminders', '待办提醒', Bell, board.alarms.length],
            ['trash', '任务回收站', Trash2, board.removed.length],
          ] as const
        ).map(([key, name, Icon, count]) => (
          <button
            key={key}
            type="button"
            className={navLink}
            aria-label={name}
            aria-pressed={board.page === key}
            onClick={() => {
              board.toPage(key);
              change(emptyFilters);
            }}
          >
            <Icon size={15} />
            {name}
            <span className="ml-auto text-xs text-muted tabular-nums">{count}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 mb-1.5 border-t border-line px-2.5 pt-4 [@media(max-height:760px)]:mt-2 [@media(max-height:760px)]:pt-2 text-xs font-medium text-muted">
        按来源
      </div>
      <div role="group" aria-label="按来源筛选" className="space-y-0.5">
        {(
          [
            ['all', '全部来源', FolderClosed],
            ['personal', '个人待办', UserRound],
            ['meeting', '会议待办', Mic],
          ] as const
        ).map(([scope, label, Icon]) => (
          <button
            key={scope}
            className={navLink}
            aria-pressed={filters.scope === scope}
            onClick={() => change({ scope })}
          >
            <Icon size={15} />
            {label}
            {filters.scope === scope && <Check size={14} className="ml-auto text-brand-fg" />}
          </button>
        ))}
      </div>
    </div>
  );
}

function DirectoryFilter({
  name,
  values,
  blank,
  value,
  onChange,
}: {
  name: string;
  values: string[];
  blank: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const options = value && !values.includes(value) ? [value, ...values] : values;
  return (
    <select
      className="h-9 min-w-0 max-w-full truncate font-medium"
      value={value === null ? '' : ':' + value}
      aria-label={'按' + name + '筛选'}
      onChange={(e) => onChange(e.target.value ? e.target.value.slice(1) : null)}
    >
      <option value="">全部{name}</option>
      <option value=":">{blank}</option>
      {options.map((v) => (
        <option key={v} value={':' + v}>
          {v}
        </option>
      ))}
    </select>
  );
}

interface Props {
  board: TaskBoard;
  newTask: () => void;
  edit: (t: Task) => void;
  jump: (task: Task) => void;
  returnToMeeting: () => void;
  sidebarOpen: boolean;
  expand: () => void;
  recordingLabel: string;
  remindersEnabled: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
}

function CenterRow({
  task,
  board,
  edit,
  jump,
  bucket,
}: { task: Task; bucket: Bucket } & Pick<Props, 'board' | 'edit' | 'jump'>) {
  const personal = !task.meetingId;
  return (
    <article
      className={
        rowGrid +
        ' task-line rounded-lg border-b border-line py-3 hover:bg-surface focus-within:bg-surface [content-visibility:auto] [contain-intrinsic-size:auto_70px]'
      }
    >
      <TaskCheck task={task} board={board} className="justify-self-center" />
      <div className="min-w-0">
        <button
          type="button"
          title={task.text}
          onClick={() => edit(task)}
          className={
            'block max-w-full rounded text-left text-[15px] leading-relaxed font-medium whitespace-pre-wrap wrap-anywhere hover:text-brand-fg ' +
            (task.done ? 'completed text-muted line-through' : 'text-fg')
          }
        >
          {task.text}
        </button>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {personal ? (
            <span className="inline-flex items-center gap-1">
              <UserRound size={12} />
              个人待办
            </span>
          ) : (
            <button
              className="task-link inline-flex min-w-0 max-w-full items-center gap-1 rounded text-left text-brand-fg hover:underline"
              title={'打开来源会议 · ' + task.meetingTitle}
              onClick={() => jump(task)}
            >
              <Mic className="shrink-0" size={12} />
              <span className="truncate">{task.meetingTitle}</span>
              {task.atMs !== null && (
                <span className="shrink-0 tabular-nums">{formatMsToTimestamp(task.atMs)}</span>
              )}
            </button>
          )}
          <TaskTiming task={task} board={board} showPlan={board.basis !== 'plannedDate'} />
          {board.basis === 'plannedDate' && task.dueDate && (
            <span
              className={!task.done && task.dueDate < board.today ? 'text-danger-fg' : 'text-secondary'}
            >
              截止 {task.dueDate}
            </span>
          )}
          {task.project && (
            <span className="inline-flex max-w-full items-center gap-1 truncate @min-[920px]:hidden">
              <FolderClosed size={12} className="shrink-0" />
              <span className="truncate">{task.project}</span>
            </span>
          )}
        </div>
        <Checklist task={task} board={board} />
      </div>
      <span
        className="hidden truncate text-[13px] text-secondary @min-[920px]:block"
        title={task.project || '未分类'}
      >
        {task.project || '未分类'}
      </span>
      <span className="truncate text-[13px] text-secondary" title={task.owner || '未指定'}>
        {task.owner || '未指定'}
      </span>
      <span
        className={
          'whitespace-nowrap text-[13px] tabular-nums ' +
          (bucket === 'overdue' || bucket === 'today' ? colors[bucket] : 'text-secondary')
        }
      >
        {task[board.basis] || '未设置'}
      </span>
      <div className="flex items-center">
        <PrioritySelect task={task} disabled={board.saving} save={board.changeTask} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1">
        <button
          className="icon-btn-xs"
          title="编辑待办"
          aria-label={'编辑 ' + task.text}
          onClick={() => edit(task)}
        >
          <Pencil size={14} />
        </button>
        <ConfirmRemove label="删除待办" onRemove={() => board.changeTask(task, true)} />
      </div>
    </article>
  );
}

export function TaskCenter({
  board,
  newTask,
  edit,
  jump,
  returnToMeeting,
  sidebarOpen,
  expand,
  recordingLabel,
  remindersEnabled,
  searchRef,
}: Props) {
  const { filters: f, owners, projects, change, result, loading, error } = board;
  const [collapsed, setCollapsed] = useState<Partial<Record<Bucket, boolean>>>({});
  const scroll = useRef<HTMLDivElement>(null);
  const filtered =
    f.view !== 'all' ||
    f.scope !== 'all' ||
    f.project !== null ||
    f.owner !== null ||
    f.priority !== 'all' ||
    !!f.search.trim();
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    setCollapsed({});
  }, [f, board.basis]);
  const visible = buckets.filter(
    (key) => (f.view === 'all' || f.view === key) && result.groups[key].length,
  );
  const clear = () => change(emptyFilters);
  const names = board.basis === 'plannedDate' ? plannedBucketName : bucketName;
  const special = board.page === 'trash' || board.page === 'reminders';
  const label =
    board.page === 'trash'
      ? '任务回收站'
      : board.page === 'reminders'
        ? '待办提醒'
        : f.view === 'all'
          ? '待办中心'
          : names[f.view];
  return (
    <main
      className="task-center @container flex h-full min-w-0 flex-1 flex-col bg-canvas"
      aria-label="待办中心"
    >
      <div className="shrink-0 border-b border-line">
        <div className="mx-auto flex w-full max-w-[1240px] flex-wrap items-center gap-3 px-5 pt-4 pb-3 @min-[850px]:px-8">
          {!sidebarOpen && (
            <button className="icon-btn" title="展开侧边栏" onClick={expand}>
              <PanelLeftOpen size={17} />
            </button>
          )}
          <h1 className="truncate text-[21px] font-semibold tracking-tight">{label}</h1>
          {!special && (
            <span className="hidden text-[13px] text-muted tabular-nums @min-[940px]:inline">
              {f.view === 'all' ? result.open + ' 项未完成' : result.groups[f.view].length + ' 项'}
            </span>
          )}
          <div className="flex gap-0.5 rounded-xl bg-elevated p-1" role="group" aria-label="待办视图">
            {(
              [
                ['list', '列表', List],
                ['calendar', '日历', CalendarDays],
                ['review', '复盘', BookOpenCheck],
              ] as const
            ).map(([mode, name, Icon]) => (
              <button
                key={mode}
                aria-pressed={board.page === mode}
                className="inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[13px] font-medium text-secondary hover:text-fg aria-pressed:bg-card aria-pressed:text-brand-fg aria-pressed:shadow-xs @min-[900px]:px-3"
                onClick={() => board.toPage(mode)}
              >
                <Icon size={14} />
                {name}
              </button>
            ))}
          </div>
          {!sidebarOpen && (board.page === 'list' || board.page === 'calendar') && (
            <BasisSwitch board={board} />
          )}
          <div className="ml-auto flex items-center gap-2">
            {recordingLabel && (
              <button
                className="btn btn-sm border-danger-soft bg-danger-soft text-danger-fg"
                onClick={returnToMeeting}
              >
                <span className="live-dot-sm" />
                {recordingLabel} · 返回会议
              </button>
            )}
            <button className="btn btn-primary" title="新建待办 (Ctrl+N)" onClick={newTask}>
              <Plus size={16} />
              新建待办
            </button>
          </div>
        </div>
        <div className="task-filters mx-auto flex w-full max-w-[1240px] flex-wrap items-center gap-2 px-5 pb-4 @min-[850px]:px-8">
          <div className="flex h-9 min-w-[180px] flex-[1_1_200px] items-center gap-2 rounded-lg border border-line-strong bg-field px-2.5 text-muted focus-within:border-focus focus-within:ring-2 focus-within:ring-brand-soft">
            <Search size={15} />
            <input
              ref={searchRef}
              className="min-w-0 flex-1 text-[13px] text-fg focus-visible:outline-none"
              type="text"
              placeholder="搜索待办、会议或负责人"
              aria-label="搜索待办"
              value={f.search}
              onChange={(e) => change({ search: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') change({ search: '' });
              }}
            />
            {f.search && (
              <button
                className="icon-btn-xs"
                aria-label="清空待办搜索"
                onClick={() => {
                  change({ search: '' });
                  searchRef.current?.focus();
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="grid min-w-0 flex-[1.15_1_320px] grid-cols-3 items-center gap-2">
            <DirectoryFilter
              name="项目"
              values={projects}
              value={f.project}
              blank="未分类"
              onChange={(project) => change({ project })}
            />
            <DirectoryFilter
              name="负责人"
              values={owners}
              value={f.owner}
              blank="未指定负责人"
              onChange={(owner) => change({ owner })}
            />
            <select
              aria-label="按优先级筛选"
              className="h-9 truncate font-medium"
              value={f.priority}
              onChange={(e) => change({ priority: e.target.value as typeof f.priority })}
            >
              <option value="all">全部优先级</option>
              {priorities.map((p) => (
                <option key={p} value={p}>
                  {p === 'none' ? '无优先级' : priorityName[p] + '优先级'}
                </option>
              ))}
            </select>
          </div>
          <button
            className="icon-btn"
            aria-label="重置筛选"
            disabled={!filtered}
            onClick={clear}
            title="重置筛选"
          >
            <FilterX size={16} />
          </button>
        </div>
      </div>
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 bg-danger-soft px-5 py-3 text-sm text-danger-fg"
        >
          <span>{error}</span>
          <button className="btn btn-secondary btn-sm" onClick={board.reload}>
            重试
          </button>
        </div>
      )}
      {board.page === 'trash' ? (
        <TaskTrash board={board} />
      ) : board.page === 'reminders' ? (
        <TaskAlarms board={board} edit={edit} jump={jump} enabled={remindersEnabled} />
      ) : board.page === 'calendar' ? (
        <TaskCalendar board={board} edit={edit} jump={jump} newTask={newTask} />
      ) : board.page === 'review' ? (
        <TaskReviewView board={board} edit={edit} jump={jump} />
      ) : (
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto flex min-h-full w-full max-w-[1240px] flex-col px-5 pt-3 pb-8 @min-[850px]:px-8">
            {visible.length === 0 ? (
              <div
                role="status"
                className="m-auto flex max-w-[380px] flex-col items-center gap-3 px-4 py-12 text-center"
              >
                <div className="mb-1 grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand-fg">
                  <ListChecks size={27} />
                </div>
                <h2 className="text-base font-semibold">
                  {loading
                    ? '正在读取待办…'
                    : error
                      ? '暂时无法显示个人待办'
                      : filtered
                        ? '没有符合条件的待办'
                        : '还没有待办'}
                </h2>
                {!loading &&
                  !error &&
                  (filtered ? (
                    <button className="link-btn" onClick={clear}>
                      查看全部待办
                    </button>
                  ) : (
                    <button className="btn btn-secondary" onClick={newTask}>
                      <Plus size={15} />
                      添加第一条待办
                    </button>
                  ))}
              </div>
            ) : (
              <>
                <div className={rowGrid + ' py-1.5 text-xs font-medium text-muted'}>
                  <span />
                  <span>待办事项</span>
                  <span className="hidden @min-[920px]:block">项目</span>
                  <span>负责人</span>
                  <span>{board.basis === 'plannedDate' ? '计划日期' : '截止日期'}</span>
                  <span>优先级</span>
                  <span className="text-right">操作</span>
                </div>
                {visible.map((key) => {
                  const group = result.groups[key];
                  const hidden =
                    collapsed[key] ??
                    (key === 'completed' && f.view === 'all' && result.open > 0 && !f.search.trim());
                  return (
                    <section key={key} data-group={key} className="mt-3 first:mt-0">
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg bg-surface px-2.5 py-2 text-[13px] font-semibold hover:bg-hover"
                        aria-expanded={!hidden}
                        onClick={() => setCollapsed((prev) => ({ ...prev, [key]: !hidden }))}
                      >
                        {hidden ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        <span className={colors[key]}>{names[key]}</span>
                        <span className="text-xs font-medium text-muted tabular-nums">
                          {group.length}
                        </span>
                      </button>
                      {!hidden &&
                        group.map((t) => (
                          <CenterRow
                            key={taskKey(t)}
                            task={t}
                            board={board}
                            edit={edit}
                            jump={jump}
                            bucket={key}
                          />
                        ))}
                    </section>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
