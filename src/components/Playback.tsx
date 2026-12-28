import { useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { BookmarkPlus, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { formatMsToTimestamp as stamp } from '../shared/defaults';
import type { MeetingRecord, Seek } from '../shared/types';

interface Props {
  meeting: MeetingRecord;
  seek: Seek | null;
  onPosition: (ms: number) => void;
  onMark: (ms: number) => void;
}
export function Playback({ meeting, seek, onPosition, onMark }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(meeting.durationMs);
  const [error, setError] = useState('');
  const [rate, setRate] = useState(1);
  const url = convertFileSrc(meeting.id, 'recording');
  function play() {
    void audio.current?.play().catch((e) => {
      if (e.name !== 'AbortError') setError('无法播放，请检查录音文件是否已移动');
    });
  }
  function jump(ms: number) {
    const value = Math.max(0, Math.min(ms, duration));
    if (audio.current) audio.current.currentTime = value / 1000;
    setPosition(value);
    onPosition(value);
  }
  useEffect(() => {
    if (seek?.id !== meeting.id) return;
    jump(seek.atMs);
    if (seek.play) play();
  }, [seek]);
  return (
    <footer className="playback shrink-0 border-t border-line bg-canvas px-3.5 pt-2 pb-3 @min-[626px]:px-5 @min-[626px]:pb-3.5">
      <audio
        ref={audio}
        preload="metadata"
        src={url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError('找不到可播放的录音，请检查原保存目录')}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration))
            setDuration(Math.round(e.currentTarget.duration * 1000));
          setError('');
        }}
        onTimeUpdate={(e) => {
          const t = Math.round(e.currentTarget.currentTime * 1000);
          setPosition(t);
          onPosition(t);
        }}
      />
      {error ? (
        <div role="alert" className="save-error flex min-h-9 items-center justify-between gap-3">
          {error}
          <button
            className="link-btn"
            onClick={() => {
              setError('');
              audio.current?.load();
            }}
          >
            重试
          </button>
        </div>
      ) : (
        <>
          <div className="scrubber relative flex h-7 items-center">
            <input
              className="h-4 w-full cursor-pointer accent-brand"
              type="range"
              min={0}
              max={Math.max(duration, 1)}
              step={10}
              value={position}
              aria-label="播放进度"
              aria-valuetext={stamp(position) + ' / ' + stamp(duration)}
              onChange={(e) => jump(Number(e.target.value))}
            />
            {meeting.bookmarks.map((b) => (
              <button
                key={b.id}
                className="absolute top-0 grid h-3 w-4 -translate-x-1/2 place-items-start justify-center rounded-sm before:h-2.5 before:w-1 before:rounded-full before:bg-pin hover:before:w-1.5"
                title={b.label + ' ' + stamp(b.atMs)}
                aria-label={'跳转到' + b.label}
                style={{ left: Math.min(100, (b.atMs / Math.max(1, duration)) * 100) + '%' }}
                onClick={() => jump(b.atMs)}
              />
            ))}
          </div>
          <div className="transport flex min-w-0 flex-wrap items-center gap-0.5 @min-[626px]:gap-1.5">
            <button
              className="play-round grid size-9 shrink-0 place-items-center rounded-full bg-brand text-white transition-colors hover:bg-brand-hover"
              title={playing ? '暂停播放' : '播放录音'}
              onClick={() => (playing ? audio.current?.pause() : play())}
            >
              {playing ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" />
              )}
            </button>
            <button className="icon-btn" title="后退 10 秒" onClick={() => jump(position - 10000)}>
              <RotateCcw size={16} />
            </button>
            <button className="icon-btn" title="前进 10 秒" onClick={() => jump(position + 10000)}>
              <RotateCw size={16} />
            </button>
            <span className="elapsed mr-auto ml-1 text-[13px] whitespace-nowrap text-fg tabular-nums">
              {stamp(position)} <span className="text-muted">/ {stamp(duration)}</span>
            </span>
            <select
              className="min-h-8 rounded-lg border border-transparent bg-surface px-2 py-1 text-[13px] text-secondary hover:border-line-strong"
              aria-label="播放速度"
              value={rate}
              onChange={(e) => {
                const next = Number(e.target.value);
                setRate(next);
                if (audio.current) audio.current.playbackRate = next;
              }}
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
            <button
              className="btn btn-ghost btn-sm min-h-8 px-1.5 @min-[626px]:px-2.5"
              title="标记当前位置"
              onClick={() => onMark(position)}
            >
              <BookmarkPlus size={16} />
              标记重点
            </button>
          </div>
        </>
      )}
    </footer>
  );
}
