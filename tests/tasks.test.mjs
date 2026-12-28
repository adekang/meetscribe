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
