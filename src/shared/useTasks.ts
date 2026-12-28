import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { tauriApi } from '../api/tauriApi';
import { dateKey, emptyFilters, groupTasks, meetingTask, personalTask, type TaskFilters } from './tasks';
import type { MeetingListItem, MeetingRecord, PersonalTodo, Task } from './types';

const api = tauriApi.library;
function useToday() {
  const [today, setToday] = useState(() => dateKey(new Date()));
  useEffect(() => {
    let timer: number;
    const check = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(dateKey(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(check, Math.max(500, midnight.getTime() - now.getTime() + 100));
    };
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}

export function useTasks(
  meetings: MeetingListItem[],
  onUpdate: (m: MeetingRecord) => void,
  notify: (message: string) => void,
) {
  const [personal, setPersonal] = useState<PersonalTodo[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<TaskFilters>(emptyFilters);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const readId = useRef(0);
  const today = useToday();
  const deferredFilters = useDeferredValue(filters);
  const reload = useCallback(async () => {
    const id = ++readId.current;
    setLoading(true);
    try {
      const records = await api.personal();
      if (id === readId.current) {
        setPersonal(records);
        setError('');
      }
    } catch (err) {
      if (id === readId.current) setError(String(err));
    } finally {
      if (id === readId.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    return () => {
      ++readId.current;
    };
  }, [reload]);

  const tasks = useMemo(
    () => [
      ...personal.map(personalTask),
      ...meetings.flatMap((m) => m.todos.map((t) => meetingTask(m, t))),
    ],
    [personal, meetings],
  );
  const projects = useMemo(
    () =>
      Array.from(
        new Set([...meetings.map((m) => m.project), ...personal.map((t) => t.project)].filter(Boolean)),
      ).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [personal, meetings],
  );
  const owners = useMemo(
    () =>
      Array.from(new Set(tasks.map((t) => t.owner).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'zh-CN'),
      ),
    [tasks],
  );
  const open = useMemo(() => tasks.reduce((n, t) => n + Number(!t.done), 0), [tasks]);
  const result = useMemo(
    () => groupTasks(tasks, deferredFilters, today),
    [tasks, deferredFilters, today],
  );
  const change = useCallback(
    (patch: Partial<TaskFilters>) => setFilters((current) => ({ ...current, ...patch })),
    [],
  );

  const mutate = useCallback(
    async (task: Task, remove = false) => {
      if (savingRef.current) throw new Error('正在保存，请稍后再试');
      savingRef.current = true;
      setSaving(true);
      try {
        const { meetingTitle: _, meetingId, project, ...todo } = task;
        if (meetingId !== null) {
          const record = remove
            ? await api.removeTodo(meetingId, todo.id)
            : await api.todo(meetingId, todo);
          onUpdate(record);
        } else {
          const updated = remove
            ? await api.deletePersonal(todo.id)
            : await api.savePersonal({ ...todo, project });
          ++readId.current;
          setPersonal(updated);
          setLoading(false);
          setError('');
        }
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [onUpdate],
  );

  const changeTask = useCallback(
    (task: Task, remove = false) => {
      void mutate(task, remove)
        .then(() => {
          if (remove) notify('已删除待办');
        })
        .catch((e) => notify(String(e)));
    },
    [mutate, notify],
  );
  return {
    tasks,
    open,
    projects,
    owners,
    today,
    filters,
    result,
    change,
    saving,
    mutate,
    changeTask,
    loading,
    error,
    reload,
  };
}
export type TaskBoard = ReturnType<typeof useTasks>;
