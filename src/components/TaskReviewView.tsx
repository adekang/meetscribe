import { useEffect, useRef, useState, useMemo } from 'react';
import { BookOpenText, Check, ChevronRight, ClipboardCopy, Pencil, Star, X } from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import {
  periodTitle,
  reviewMarkdown,
  summarizePeriod,
  weekLabels,
  shortDay,
  type PeriodSummary,
} from '../shared/planning';
import { priorityName, taskKey } from '../shared/tasks';
import type { TaskReview, ReviewPeriod } from '../shared/types';
import { AgendaItem, PeriodToolbar, type PeriodProps } from './TaskPeriod';

const emptyReview: TaskReview = { rating: 0, notes: '', nextSteps: '' };
type Section = 'completed' | 'pending' | 'created';
function ReviewEditor({
  value,
  period,
  start,
  end,
  onSave,
  onClose,
}: {
  value: TaskReview;
  period: ReviewPeriod;
  start: string;
  end: string;
  onSave: (r: TaskReview) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('textarea')?.focus();
    return () => node.close();
  }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      onSave(await tauriApi.planner.saveReview(period, start, draft));
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }
  return (
    <dialog
      className="review-editor m-auto max-h-[90vh] w-[min(520px,92vw)] overflow-y-auto rounded-2xl border border-line-strong bg-canvas text-fg shadow-xl backdrop:bg-scrim"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
      aria-label="编辑复盘"
    >
      <form
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
      >
        <header className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="font-semibold">
            {periodTitle(start, end)} · {period === 'day' ? '日复盘' : '周复盘'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            title="关闭复盘"
            disabled={saving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>
        <fieldset className="flex flex-col gap-4 px-6 py-4" disabled={saving}>
          <div className="inline-fields text-[13px] text-secondary" role="group" aria-label="复盘自评">
            自评
            {[1, 2, 3, 4, 5].map((score) => (
              <button
                className="grid size-7 place-items-center rounded-md hover:bg-surface"
                key={score}
                type="button"
                aria-label={score + ' 分'}
                aria-pressed={score === draft.rating}
                onClick={() => setDraft({ ...draft, rating: score === draft.rating ? 0 : score })}
              >
                <Star
                  size={18}
                  className={score <= draft.rating ? 'text-pin' : 'text-muted'}
                  fill={score <= draft.rating ? 'currentColor' : 'none'}
                />
              </button>
            ))}
            <span>{draft.rating > 0 ? draft.rating + ' / 5' : '未评分'}</span>
          </div>
          <label className="flex flex-col gap-2 text-[13px] font-medium">
            复盘记录
            <textarea
              className="textarea font-normal"
              rows={4}
              aria-label="复盘记录"
              placeholder="哪些事情有进展？还遇到了什么阻碍？"
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-2 text-[13px] font-medium">
            下一步
            <textarea
              className="textarea font-normal"
              rows={3}
              aria-label="下一步"
              placeholder={period === 'day' ? '明天最想推进的事' : '下周需要继续跟进的事'}
              value={draft.nextSteps}
              onChange={(e) => setDraft({ ...draft, nextSteps: e.target.value })}
            />
          </label>
          {error && (
            <div role="alert" className="save-error">
              {error}
            </div>
          )}
        </fieldset>
        <footer className="flex justify-end gap-2 border-t border-line bg-surface px-6 py-3">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? '保存中…' : '保存复盘'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function WeekChart({ data, go }: { data: PeriodSummary; go: (day: string) => void }) {
  const peak = Math.max(1, ...data.days.map((d) => Math.max(d.created, d.completed)));
  return (
    <section className="rounded-xl border border-line bg-card px-4 pt-3 pb-2" aria-label="一周进度">
      <div className="flex items-center gap-4">
        <h2 className="mr-auto text-sm font-semibold">一周进度</h2>
        <span className="inline-flex items-center gap-1.5 text-xs text-secondary">
          <span className="size-2 rounded-sm bg-brand-border" />
          新增
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs text-secondary">
          <span className="size-2 rounded-sm bg-brand" />
          完成
        </span>
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {data.days.map((day, i) => (
          <button
            key={day.date}
            aria-label={day.date + ' 新增 ' + day.created + ' 完成 ' + day.completed + '，打开每日复盘'}
            title={shortDay(day.date) + ' · 新增 ' + day.created + ' · 完成 ' + day.completed}
            type="button"
            className="min-w-0 rounded-lg py-2 hover:bg-surface"
            onClick={() => go(day.date)}
          >
            <div className="flex h-24 items-end justify-center gap-1 border-b border-line">
              {[day.created, day.completed].map((n, index) => (
                <span
                  key={index}
                  className={
                    'relative block w-4 max-w-[32%] rounded-t-sm ' +
                    (index ? 'bg-brand' : 'bg-brand-border')
                  }
                  style={{ height: Math.max(2, (n / peak) * 70) + '%' }}
                >
                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 pb-0.5 text-xs text-secondary tabular-nums">
                    {n}
                  </span>
                </span>
              ))}
            </div>
            <span className="mt-1.5 block text-xs text-secondary">{weekLabels[i]}</span>
            <span className="text-[11px] text-muted tabular-nums">
              {day.date.slice(5).replace('-', '/')}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function ReviewBody({ data, board, edit, jump }: PeriodProps & { data: PeriodSummary }) {
  const [dailyNotes, setDailyNotes] = useState<[string, TaskReview][]>([]);
  const [review, setReview] = useState<TaskReview | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [section, setSection] = useState<Section>('completed');
  const period = board.reviewPeriod,
    week = period === 'week';
  useEffect(() => {
    let active = true;
    setError('');
    tauriApi.planner
      .review(period, data.start)
      .then((v) => {
        if (active) {
          setReview(v.review);
          setDailyNotes(v.days);
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [period, data.start, refresh]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  const recorded = review && (review.notes || review.nextSteps || review.rating > 0);
  const f = board.filters;
  const filters = [
    f.scope === 'all' ? '' : f.scope === 'personal' ? '个人待办' : '会议待办',
    f.project === null ? '' : f.project || '未分类',
    f.owner === null ? '' : f.owner || '未指定负责人',
    f.priority === 'all' ? '' : priorityName[f.priority] + '优先级',
    f.search.trim(),
  ]
    .filter(Boolean)
    .join(' · ');
  useEffect(() => {
    setCopied(false);
    setCopyError('');
  }, [filters]);
  const labels: Record<Section, string> = { created: '新增', completed: '完成', pending: '到期未完成' };
  async function copy() {
    if (!review) return;
    try {
      await navigator.clipboard.writeText(reviewMarkdown(data, filters ? emptyReview : review, filters));
      setCopyError('');
      setCopied(true);
    } catch {
      setCopyError('无法复制，请检查剪贴板权限后重试');
    }
  }
  return (
    <div className="space-y-4">
      <section className="grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-surface py-3">
        {(
          [
            ['新增', data.created.length, 'text-fg'],
            ['完成', data.completed.length, 'text-brand-fg'],
            ['其中按期完成', data.onTime, 'text-success-fg'],
            ['到期未完成', data.pending.length, 'text-pin'],
          ] as const
        ).map(([label, n, color]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1 px-4 @min-[920px]:px-6">
            <span className="text-xs text-secondary">{label}</span>
            <strong
              className={'text-2xl leading-tight font-semibold tabular-nums ' + color}
              data-stat={label}
            >
              {n}
            </strong>
          </div>
        ))}
      </section>
      <div className="grid min-w-0 items-start gap-4 @min-[710px]:grid-cols-[minmax(0,1.5fr)_minmax(265px,1fr)]">
        <div className="min-w-0 space-y-4">
          {week && (
            <WeekChart
              data={data}
              go={(date) => {
                board.selectDate(date);
                board.setReviewPeriod('day');
              }}
            />
          )}
          <section className="rounded-xl border border-line px-4 pb-2">
            <div
              role="group"
              aria-label="复盘事项"
              className="flex flex-wrap items-center gap-4 border-b border-line"
            >
              {(['completed', 'pending', 'created'] as Section[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={k === section}
                  className="border-b-2 border-transparent py-3 text-[13px] font-medium text-secondary aria-pressed:border-brand aria-pressed:text-brand-fg"
                  onClick={() => setSection(k)}
                >
                  {labels[k]} <span className="ml-0.5 tabular-nums">{data[k].length}</span>
                </button>
              ))}
            </div>
            {data[section].length ? (
              data[section].map((t) => (
                <AgendaItem key={taskKey(t)} task={t} board={board} edit={edit} jump={jump} />
              ))
            ) : (
              <p className="px-2 py-9 text-center text-[13px] text-muted">
                本期没有{labels[section]}的任务
              </p>
            )}
          </section>
        </div>
        <section className="review-notes min-w-0 rounded-xl border border-line bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpenText size={17} className="text-brand-fg" />
            <h2 className="mr-auto text-sm font-semibold">{week ? '本周记录' : '当日记录'}</h2>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              disabled={!review}
              onClick={() => {
                board.pinDate(board.selectedDate);
                setEditing(true);
              }}
            >
              <Pencil size={13} />
              {recorded ? '编辑复盘' : '写复盘'}
            </button>
          </div>
          {error ? (
            <div role="alert" className="mt-3 text-sm text-danger-fg">
              {error}{' '}
              <button className="link-btn" onClick={() => setRefresh((v) => v + 1)}>
                重试
              </button>
            </div>
          ) : recorded && review ? (
            <div className="my-4 space-y-4">
              {review.rating > 0 && (
                <div className="inline-fields text-xs text-pin">
                  <Star size={15} fill="currentColor" />
                  自评 {review.rating} / 5
                </div>
              )}
              {review.notes && (
                <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {review.notes}
                </p>
              )}
              {review.nextSteps && (
                <div>
                  <h3 className="mb-1 text-xs font-medium text-muted">下一步</h3>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                    {review.nextSteps}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <p className="py-6 text-[13px] text-muted">
              {review ? '记录收获、阻碍和下一步安排。' : '正在读取…'}
            </p>
          )}
          {week && dailyNotes.length > 0 && !filters && (
            <section className="mb-3 border-t border-line pt-3">
              <h3 className="mb-2 text-xs font-medium text-muted">本周日记 · {dailyNotes.length} 天</h3>
              {dailyNotes.map(([day, note]) => (
                <button
                  key={day}
                  className="flex w-full min-w-0 items-center gap-2 rounded-lg p-2 text-left text-[13px] hover:bg-surface"
                  onClick={() => {
                    board.selectDate(day);
                    board.setReviewPeriod('day');
                  }}
                  title={'查看 ' + day + ' 的复盘'}
                >
                  <span className="shrink-0 text-xs text-brand-fg tabular-nums">
                    {day.slice(5).replace('-', '/')}
                  </span>
                  <span className="flex-1 truncate">{note.notes || note.nextSteps || '当日自评'}</span>
                  {note.rating > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs text-pin">
                      <Star size={12} fill="currentColor" />
                      {note.rating}
                    </span>
                  )}
                  <ChevronRight size={13} className="shrink-0 text-muted" />
                </button>
              ))}
            </section>
          )}
          <div className="border-t border-line pt-3">
            {filters && (
              <p className="mb-2 text-xs leading-relaxed text-muted">
                筛选只影响任务统计。复制筛选结果时不含个人笔记。
              </p>
            )}
            <button
              className="btn btn-sm btn-ghost w-full"
              type="button"
              disabled={!review}
              onClick={copy}
            >
              {copied ? <Check size={15} /> : <ClipboardCopy size={15} />}
              {copied ? '已复制' : filters ? '复制筛选结果' : '复制复盘 Markdown'}
            </button>
            {copyError && <p className="save-error">{copyError}</p>}
          </div>
        </section>
      </div>
      <details className="group text-xs text-muted">
        <summary className="inline-flex cursor-pointer items-center gap-1 rounded">
          <ChevronRight className="group-open:rotate-90" size={13} />
          统计口径
        </summary>
        <p className="mt-2 leading-relaxed">
          按本机日期统计当前保留的主任务，子任务和预计重复不另计。完成以实际完成日为准，按期完成指不晚于截止日完成。到期未完成指截止日落在本期且目前未完成。旧记录缺少时间时跳过对应统计。
        </p>
      </details>
      {editing && review && (
        <ReviewEditor
          value={review}
          period={period}
          start={data.start}
          end={data.end}
          onSave={(saved) => {
            setReview(saved);
            setEditing(false);
            setCopied(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

export function TaskReviewView(props: PeriodProps) {
  const { board } = props;
  const data = useMemo(
    () => summarizePeriod(board.result.matched, board.selectedDate, board.reviewPeriod),
    [board.result.matched, board.selectedDate, board.reviewPeriod],
  );
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [data.start, board.reviewPeriod]);
  return (
    <div
      ref={scroll}
      className="review-view mx-auto min-h-0 w-full max-w-[1240px] flex-1 overflow-y-auto overscroll-contain px-5 pb-6 @min-[850px]:px-8"
    >
      <PeriodToolbar board={board} />
      <ReviewBody {...props} key={board.reviewPeriod + data.start} data={data} />
    </div>
  );
}
