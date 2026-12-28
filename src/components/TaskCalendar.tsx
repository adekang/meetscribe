import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { CalendarDays, Check, Plus, Repeat2 } from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import { calendarDays, dateTitle, indexCalendar, weekLabels } from '../shared/planning';
import { plusDays, taskKey } from '../shared/tasks';
import type { DateBasis, Priority, RepeatRule, Task } from '../shared/types';
import { AgendaItem, PeriodToolbar, type PeriodProps } from './TaskPeriod';

const dots: Record<Priority, string> = {
  high: 'bg-danger',
  medium: 'bg-pin',
  low: 'bg-brand',
  none: 'bg-muted',
};

function useSchedules(tasks: Task[], start: string, end: string, basis: DateBasis) {
  const [answer, setAnswer] = useState<{
    request: string;
    dates: Map<string, string[]>;
    error: string;
  }>();
  const request = useMemo(
    () =>
      JSON.stringify({
        start,
        end,
        items: tasks
          .filter((t) => !t.done && t.repeat && !t.nextOccurrenceId && !!t[basis] && t[basis] < end)
          .map((t) => ({
            key: taskKey(t),
            dueDate: t.dueDate,
            plannedDate: basis === 'plannedDate' ? t.plannedDate : '',
            repeat: t.repeat,
          })),
      }),
    [tasks, start, end, basis],
  );
  useEffect(() => {
    let live = true;
    const { items } = JSON.parse(request) as {
      items: { key: string; dueDate: string; plannedDate: string; repeat: RepeatRule }[];
    };
    if (start > end || !items.length) return;
    tauriApi.planner
      .project(
        items.map(({ dueDate, plannedDate, repeat }) => ({ dueDate, plannedDate, repeat })),
        start,
        end,
      )
      .then((dates) => {
        if (live)
          setAnswer({
            request,
            dates: new Map(items.map((item, i) => [item.key, dates[i]])),
            error: '',
          });
      })
      .catch((e) => {
        if (live) setAnswer({ request, dates: new Map(), error: String(e) });
      });
    return () => {
      live = false;
    };
  }, [request, start, end]);
  return answer?.request === request ? answer : null;
}

const noPreviews = new Map<string, string[]>();
export function TaskCalendar({ board, newTask, edit, jump }: PeriodProps & { newTask: () => void }) {
  const { selectedDate: selected, selectDate, calendarMode, today, result } = board;
  const week = calendarMode === 'week';
  const days = useMemo(() => calendarDays(selected, calendarMode), [selected, calendarMode]);
  const from = days[0] > today ? days[0] : today;
  const projections = useSchedules(result.matched, from, days[days.length - 1], board.basis);
  const indexed = useMemo(
    () => indexCalendar(result.matched, days, projections?.dates ?? noPreviews, board.basis),
    [result.matched, days, projections, board.basis],
  );
  const entries = indexed.get(selected) ?? [];
  const open = entries.filter((e) => !e.preview && !e.task.done).length;
  const previews = entries.filter((e) => e.preview).length;
  const grid = useRef<HTMLDivElement>(null);
  const agenda = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(1);
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const update = () => {
      const cell = element.querySelector<HTMLButtonElement>('[data-day]');
      if (!cell) return;
      const height = cell.clientHeight;
      setLimit(Math.max(1, Math.min(4, Math.floor((height - 33) / 25))));
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [days.length]);
  useEffect(() => {
    agenda.current?.scrollTo({ top: 0 });
  }, [selected]);
  function arrow(e: KeyboardEvent<HTMLButtonElement>, day: string) {
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[
      e.key
    ];
    if (!by) return;
    e.preventDefault();
    const next = plusDays(day, by);
    if (next < '0002-01-01' || next > '9998-12-31') return;
    selectDate(next);
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLButtonElement>('[data-day="' + next + '"]')?.focus(),
    );
  }
  return (
    <div className="calendar-view mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 flex-col overflow-y-auto px-5 pb-5 @min-[850px]:px-8">
      <PeriodToolbar board={board} />
      {projections?.error && (
        <p role="alert" className="save-error">
          无法预览重复日期 · {projections.error}
        </p>
      )}
      <div
        className={
          'grid shrink-0 gap-4 ' +
          (week
            ? 'grid-cols-1'
            : 'grid-cols-1 @min-[900px]:min-h-[460px] @min-[900px]:flex-1 @min-[900px]:grid-cols-[minmax(0,1fr)_minmax(255px,28%)]')
        }
      >
        <div className="flex min-w-0 flex-col">
          <div
            className={
              'grid grid-cols-7 overflow-hidden rounded-xl border border-line bg-line gap-px ' +
              (week ? '' : 'min-h-[354px] flex-1 @min-[900px]:min-h-0')
            }
            role="group"
            aria-label={week ? '周日历' : '月日历'}
            ref={grid}
            style={{
              gridTemplateRows:
                '30px repeat(' + days.length / 7 + ', minmax(' + (week ? '135px' : '52px') + ',1fr))',
            }}
          >
            {weekLabels.map((name, i) => (
              <div
                key={name}
                className={
                  'grid place-items-center bg-surface text-xs font-medium ' +
                  (i > 4 ? 'text-muted' : 'text-secondary')
                }
              >
                {name}
              </div>
            ))}
            {days.map((day, i) => {
              const list = indexed.get(day) ?? [];
              const active = day === selected;
              const isToday = day === today;
              const other = !week && day.slice(0, 7) !== selected.slice(0, 7);
              const pending = list.filter((e) => !e.preview && !e.task.done).length;
              return (
                <button
                  key={day}
                  type="button"
                  data-day={day}
                  aria-pressed={active}
                  aria-current={isToday ? 'date' : undefined}
                  tabIndex={active ? 0 : -1}
                  aria-label={day + '，' + pending + ' 项未完成，' + list.length + ' 项安排'}
                  title={day + ' · ' + list.length + ' 项安排'}
                  onClick={() => selectDate(day)}
                  onKeyDown={(e) => arrow(e, day)}
                  disabled={day < '0002-01-01' || day > '9998-12-31'}
                  className={
                    'calendar-cell flex min-w-0 flex-col gap-0.5 overflow-hidden p-1 text-left focus-visible:-outline-offset-2 @min-[900px]:gap-1 @min-[900px]:p-1.5 ' +
                    (active
                      ? 'bg-brand-soft ring-2 ring-brand ring-inset'
                      : other
                        ? 'bg-surface text-muted hover:bg-hover'
                        : 'bg-canvas hover:bg-surface')
                  }
                >
                  <span className="flex w-full shrink-0 items-center justify-between gap-0.5">
                    <span
                      className={
                        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums ' +
                        (isToday
                          ? 'bg-brand text-white'
                          : active
                            ? 'text-brand-fg'
                            : i % 7 >= 5
                              ? 'text-muted'
                              : '')
                      }
                    >
                      {week && day.endsWith('-01')
                        ? Number(day.slice(5, 7)) + '/1'
                        : Number(day.slice(8))}
                    </span>
                    {list.length > limit && (
                      <span className="mr-0.5 text-[11px] text-muted">+{list.length - limit}</span>
                    )}
                  </span>
                  {list.slice(0, limit).map(({ task, preview }) => (
                    <span
                      key={taskKey(task)}
                      className={
                        'flex w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-xs leading-4 ' +
                        (preview
                          ? 'border border-dashed border-brand-border text-brand-fg'
                          : task.done
                            ? 'text-muted line-through'
                            : day < today
                              ? 'bg-danger-soft text-danger-fg'
                              : 'bg-elevated text-fg')
                      }
                    >
                      {preview ? (
                        <Repeat2 size={11} className="shrink-0" />
                      ) : task.done ? (
                        <Check size={11} className="shrink-0" />
                      ) : (
                        <span className={'size-1.5 shrink-0 rounded-full ' + dots[task.priority]} />
                      )}
                      <span className="truncate">{task.text}</span>
                    </span>
                  ))}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              {projections && Array.from(projections.dates.values()).some((d) => d.length) && (
                <>
                  <Repeat2 size={13} />
                  虚线表示预计重复，完成本期后生成
                </>
              )}
            </span>
            <button
              className="link-btn"
              onClick={() => {
                board.toPage('list');
                board.change({ view: 'undated' });
              }}
            >
              {board.basis === 'plannedDate' ? '未计划' : '待安排'} · {result.groups.undated.length}
            </button>
          </div>
        </div>
        <section
          className={
            'flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface ' +
            (week ? 'min-h-48' : 'min-h-[170px] @min-[900px]:min-h-0')
          }
        >
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">{dateTitle(selected)}</h2>
              <div className="mt-1 text-xs text-muted">
                {open} 项未完成 · {entries.length - open - previews} 项已完成
                {previews > 0 ? ' · ' + previews + ' 项预计' : ''}
              </div>
            </div>
            <button
              className="icon-btn bg-brand-soft text-brand-fg"
              title="在所选日期新建待办"
              aria-label="在所选日期新建待办"
              onClick={newTask}
            >
              <Plus size={17} />
            </button>
          </header>
          <div
            ref={agenda}
            className={
              'calendar-agenda min-h-0 flex-1 px-4 ' + (week ? '' : '@min-[900px]:overflow-y-auto')
            }
          >
            {!entries.length ? (
              <div className="flex min-h-[110px] flex-col items-center justify-center gap-2 py-4 text-[13px] text-muted">
                <CalendarDays size={22} />
                <span>这天没有安排</span>
                <button className="link-btn" onClick={newTask}>
                  添加待办
                </button>
              </div>
            ) : (
              entries.map(({ task, preview }) => (
                <AgendaItem
                  key={taskKey(task)}
                  task={task}
                  preview={preview}
                  board={board}
                  edit={edit}
                  jump={jump}
                />
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
