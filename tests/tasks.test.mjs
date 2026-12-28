import {
  calendarDays,
  monday,
  periodTitle,
  shiftMonth,
  indexCalendar,
  reviewMarkdown,
  summarizePeriod,
  repeatLabel,
} from '../src/shared/planning.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareTasks,
  dateKey,
  plusDays,
  taskBucket,
  groupTasks,
  taskKey,
  newTask,
  meetingTask,
  personalTask,
  fromUtterance,
  fromBookmark,
  emptyFilters,
} from '../src/shared/tasks.ts';

const today = '2026-12-28';
const meeting = { id: 'm1', title: '材料组周会', project: '计算平台' };
const make = (parts = {}) => ({ ...newTask(), ...parts });

test('local day boundaries, leap years and the next seven days', () => {
  assert.equal(dateKey(new Date(2026, 11, 28, 0, 1)), today);
  assert.equal(plusDays('2028-02-28', 1), '2028-02-29');
  assert.equal(plusDays('2027-03-13', 2), '2027-03-15');
  assert.equal(plusDays(today, 7), '2027-01-04');
  for (const [dueDate, bucket] of [
    ['', 'undated'],
    ['2026-12-27', 'overdue'],
    [today, 'today'],
    ['2026-12-29', 'week'],
    ['2027-01-04', 'week'],
    ['2027-01-05', 'later'],
  ]) {
    const t = make({ dueDate });
    assert.equal(taskBucket(t, today), bucket);
    assert.equal(taskBucket({ ...t, done: true }, today), 'completed');
    assert.equal(taskBucket({ ...t, done: false }, today), bucket);
  }
});

test('search is per-task; scope, owner, priority and project filters combine', () => {
  const first = meetingTask(
    meeting,
    make({ text: '审核 AFLOW', owner: '小李', dueDate: today, priority: 'high' }),
  );
  const next = meetingTask(meeting, make({ text: '准备 aflow 数据', owner: '小李', dueDate: today }));
  const own = personalTask({ ...make({ text: 'AFLOW', owner: '小李' }), project: '计算平台' });
  const all = [first, next, own, make({ done: true })];
  const grouped = (filters) => groupTasks(all, { ...emptyFilters, ...filters }, today);
  assert.equal(grouped({}).open, 3);
  assert.equal(grouped({ search: '  afLOW   周会  ' }).total, 2);
  assert.equal(grouped({ search: 'aflow', scope: 'personal' }).total, 1);
  assert.equal(
    grouped({ scope: 'meeting', owner: '小李', priority: 'high', project: '计算平台' }).total,
    1,
  );
  assert.equal(grouped({ scope: 'personal', project: '', owner: '' }).total, 1);
  assert.equal(grouped({ owner: '小李', project: '其他' }).total, 0);
  assert.equal(grouped({ search: '计算平台' }).total, 3);
});

test('group order is by due date, then priority; completed are newest first', () => {
  const tasks = [
    make({ dueDate: '2026-12-31', priority: 'high' }),
    make({ dueDate: '2026-12-30' }),
    make({ dueDate: '2026-12-30', priority: 'high' }),
    make({ done: true, completedAt: 12 }),
    make({ done: true, completedAt: 86 }),
  ];
  const { groups } = groupTasks(tasks, emptyFilters, today);
  assert.deepEqual(groups.week, [tasks[2], tasks[1], tasks[0]]);
  assert.deepEqual(groups.completed, [tasks[4], tasks[3]]);
});

test('converting a sentence preserves zero time, stable ID and an unassigned owner', () => {
  const u = { id: 'u1', text: '请小林发报告', startMs: 0, endMs: 4000, speakerKey: 'me', isFinal: true };
  const task = fromUtterance(meeting, u);
  assert.equal(task.owner, '');
  assert.equal(task.sourceUtteranceId, 'u1');
  assert.equal(task.atMs, 0);
  assert.equal(task.meetingId, meeting.id);
  assert.notEqual(taskKey(task), taskKey(make()));
  assert.equal(newTask().meetingId, null);
});

test('a bookmark uses an explicit note or the covering utterance, never unrelated audio', () => {
  const m = { ...meeting, utterances: [{ isFinal: true, startMs: 10, endMs: 100, text: '发报告' }] };
  assert.equal(fromBookmark(m, { atMs: 12, label: '重点' }).text, '发报告');
  assert.equal(fromBookmark(m, { atMs: 201, label: '重点' }).text, '');
  const custom = fromBookmark(m, { atMs: 31, label: '跟进测试数据' });
  assert.equal(custom.text, '跟进测试数据');
  assert.equal(custom.atMs, 31);
});

test('meeting panel leaves undated and completed tasks after dated open tasks', () => {
  const undated = make({ priority: 'high' }),
    dated = make({ dueDate: today }),
    checked = make({ done: true, dueDate: today });
  assert.deepEqual([undated, checked, dated].sort(compareTasks), [dated, undated, checked]);
});

test('calendar covers whole Monday-first weeks including leap days and year boundaries', () => {
  assert.equal(monday('2027-01-03'), '2026-12-28');
  assert.equal(monday('2027-01-04'), '2027-01-04');
  assert.equal(shiftMonth('2028-01-31', 1), '2028-02-29');
  assert.equal(shiftMonth('2027-01-31', 1), '2027-02-28');
  assert.equal(shiftMonth('2027-01-15', -1), '2026-12-15');
  const leap = calendarDays('2028-02-29', 'month');
  assert.ok(leap.includes('2028-02-29'));
  assert.equal(leap[0], '2028-01-31');
  assert.equal(leap.at(-1), '2028-03-05');
  assert.equal(calendarDays('2027-02-01', 'month').length, 28);
  assert.equal(calendarDays('2027-05-01', 'month').length, 42);
  assert.deepEqual(
    calendarDays('2027-01-01', 'week'),
    Array.from({ length: 7 }, (_, i) => plusDays(today, i)),
  );
  assert.equal(periodTitle('2026-12-28', '2027-01-03'), '2026年12月28日 – 2027年1月3日');
});

test('calendar previews never duplicate an existing task and never count as work', () => {
  const days = calendarDays(today, 'week');
  const t = make({
    id: 't',
    dueDate: today,
    repeat: { frequency: 'daily', interval: 2, until: '2027-01-01', anchorDay: 28 },
  });
  const preview = new Map([[taskKey(t), [today, '2026-12-30', '2027-01-01']]]);
  const index = indexCalendar([t], days, preview);
  assert.deepEqual(index.get(today), [{ task: t, preview: false }]);
  assert.deepEqual(index.get('2026-12-30'), [{ task: t, preview: true }]);
  assert.equal(indexCalendar([{ ...t, done: true }], days, preview).get('2026-12-30').length, 0);
  assert.equal(
    indexCalendar([{ ...t, nextOccurrenceId: 'next' }], days, preview).get('2026-12-30').length,
    0,
  );
  assert.equal(repeatLabel(t.repeat, true), '每 2 天，至 2027-01-01');
});

test('review counts actual local completions and creation separately from due dates', () => {
  const midnight = new Date(2026, 11, 28, 0, 0).getTime();
  const late = make({
    text: '昨天到期',
    dueDate: '2026-12-27',
    createdAt: midnight - 1,
    done: true,
    completedAt: midnight,
  });
  const early = make({
    text: '提前完成',
    dueDate: '2026-12-31',
    createdAt: midnight,
    done: true,
    completedAt: midnight + 30000,
  });
  const pending = make({ text: '本周五', dueDate: '2027-01-01', createdAt: midnight + 1 });
  const prev = make({ text: '昨日完成', dueDate: today, done: true, completedAt: midnight - 1 });
  const unknown = make({ text: '旧版无时间', done: true, dueDate: today });
  const outside = make({ text: '下周', dueDate: '2027-01-04' });
  const tasks = [late, early, pending, prev, unknown, outside];
  const day = summarizePeriod(tasks, today, 'day');
  assert.deepEqual(day.completed, [early, late]);
  assert.equal(day.onTime, 1);
  assert.equal(day.pending.length, 0);
  assert.equal(day.created.length, 2);
  const week = summarizePeriod(tasks, '2027-01-03', 'week');
  assert.deepEqual(week.pending, [pending]);
  assert.equal(week.days.length, 7);
  assert.equal(week.days[0].created, 2);
  assert.equal(week.days[0].completed, 2);
  assert.equal(week.days[6].completed, 0);
  assert.equal(
    summarizePeriod([{ ...early, done: false, completedAt: null }], today, 'day').completed.length,
    0,
  );
});

test('subtask keyword finds its parent, and Markdown captures checklist, progress and reflections', () => {
  const task = make({
    text: '评审',
    dueDate: today,
    subtasks: [{ id: 's', text: '核对模型', done: true }],
  });
  const group = groupTasks([task], { ...emptyFilters, search: '模型' }, today);
  assert.equal(group.total, 1);
  assert.equal(group.matched[0], task);
  const day = summarizePeriod(group.matched, today, 'day');
  assert.equal(day.pending.length, 1);
  const report = reviewMarkdown(day, { rating: 4, notes: '记录', nextSteps: '跟进' });
  for (const text of ['每日复盘', '- [ ] 评审', '  - [x] 核对模型', '自评 4 / 5', '记录', '跟进'])
    assert.ok(report.includes(text), text);
});
