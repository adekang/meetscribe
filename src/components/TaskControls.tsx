import { useEffect, useState } from 'react';
import { Trash2, Flag } from 'lucide-react';
import { priorities, priorityName } from '../shared/tasks';
import type { Priority, Task } from '../shared/types';

export function ConfirmRemove({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(id);
  }, [armed]);
  return (
    <button
      aria-label={armed ? '确认删除' : label}
      title={label}
      className={armed ? 'icon-btn-xs confirm-danger' : 'icon-btn-xs danger-hover'}
      onClick={() => {
        if (armed) onRemove();
        setArmed(!armed);
      }}
    >
      {armed ? '确认删除' : <Trash2 size={14} />}
    </button>
  );
}

const flagStyle: Record<Priority, string> = {
  high: 'text-danger-fg',
  medium: 'text-pin',
  low: 'text-brand-fg',
  none: 'text-muted',
};

export function PriorityFlag({ priority }: { priority: Priority }) {
  return (
    <Flag
      aria-hidden="true"
      size={14}
      className={flagStyle[priority]}
      fill={priority === 'none' ? 'none' : 'currentColor'}
    />
  );
}

export function PrioritySelect({
  task,
  disabled,
  save,
}: {
  task: Task;
  disabled: boolean;
  save: (t: Task) => void;
}) {
  return (
    <label
      className="group relative inline-flex min-h-7 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium whitespace-nowrap text-secondary hover:bg-hover focus-within:outline-2 focus-within:outline-focus"
      title="修改优先级"
    >
      <PriorityFlag priority={task.priority} />
      <span>{priorityName[task.priority]}</span>
      <select
        className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:opacity-0"
        aria-label={'优先级 · ' + task.text}
        disabled={disabled}
        value={task.priority}
        onChange={(e) => save({ ...task, priority: e.currentTarget.value as Priority })}
      >
        {priorities.map((p) => (
          <option key={p} value={p}>
            {p === 'none' ? '无优先级' : priorityName[p] + '优先级'}
          </option>
        ))}
      </select>
    </label>
  );
}
