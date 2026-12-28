import { useEffect, useState } from 'react';
import { AlarmClock, BellRing, X } from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import { getStoredThemeMode, useResolvedTheme } from '../shared/theme';
import { dateKey } from '../shared/tasks';
import { timeLabel } from '../shared/schedule';

const api = tauriApi.reminders;
type Card = Awaited<ReturnType<typeof api.popup>>;

export function ReminderWindow() {
  const [card, setCard] = useState<Card>(null);
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  useResolvedTheme(card?.theme ?? getStoredThemeMode());
  useEffect(() => {
    let live = true;
    void api
      .popup()
      .then((value) => {
        if (!live) return;
        if (!value) void api.action('close');
        else setCard(value);
      })
      .catch(() => {
        if (live) void api.action('close');
      });
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void api.action('close');
    };
    window.addEventListener('keydown', key);
    return () => {
      live = false;
      window.removeEventListener('keydown', key);
    };
  }, []);
  async function act(action: 'close' | 'snooze' | 'open') {
    setPending(true);
    try {
      await api.action(action);
    } catch (e) {
      setFailure(String(e));
      setPending(false);
    }
  }
  if (!card) return null;
  return (
    <main
      aria-label="待办提醒"
      className="flex h-full min-w-0 flex-col justify-between overflow-hidden border border-line-strong bg-canvas px-4 py-3"
    >
      <header className="flex shrink-0 items-center gap-2 text-[13px]">
        <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-brand-fg">
          <BellRing size={15} />
        </span>
        <span className="font-semibold">MeetScribe</span>
        <span className="truncate text-xs text-secondary">
          {timeLabel(card.at, dateKey(new Date()))}
        </span>
        <button
          type="button"
          className="icon-btn-xs ml-auto"
          aria-label="关闭提醒"
          onClick={() => void act('close')}
        >
          <X size={15} />
        </button>
      </header>
      {failure ? (
        <p role="alert" className="text-[13px] text-danger-fg">
          {failure}
        </p>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="line-clamp-2 min-w-0 text-[15px] leading-relaxed font-semibold wrap-anywhere">
            {card.title || '你有 ' + card.count + ' 项待办需要处理'}
          </h1>
          {card.title && card.count > 1 && (
            <span className="shrink-0 text-xs text-secondary">等 {card.count} 项</span>
          )}
        </div>
      )}
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          disabled={pending}
          className="btn btn-secondary btn-sm flex-1"
          onClick={() => void act('snooze')}
        >
          <AlarmClock size={14} />
          {card.count > 1 ? '全部稍后' : '稍后'} 10 分钟
        </button>
        <button
          type="button"
          disabled={pending}
          className="btn btn-primary btn-sm flex-1"
          onClick={() => void act('open')}
        >
          查看待办
        </button>
      </div>
    </main>
  );
}
