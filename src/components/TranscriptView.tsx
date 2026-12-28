import { Playback } from './Playback';
import { ProjectEditor } from './LibraryPanel';
import { tauriApi } from '../api/tauriApi';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  BookmarkPlus,
  ListPlus,
  Pause,
  FileUp,
  WandSparkles,
  Check,
  Copy,
  Download,
  Edit3,
  Filter,
  Mic,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Radio,
  Search,
  Square,
  Subtitles,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { formatMsToTimestamp, getSpeakerColor, resolveSpeakerName } from '../shared/defaults';
import type { ResolvedTheme } from '../shared/theme';
import type {
  AudioLevelsEvent,
  CaptureMode,
  MeetingRecord,
  Seek,
  MediaProgress,
  RecordingMode,
  RecordingStatusEvent,
  TranscriptUtterance,
} from '../shared/types';

interface TranscriptViewProps {
  projects: string[];
  seek: Seek | null;
  media: MediaProgress | null;
  onImport: () => void;
  onTranscribe: () => void;
  onPause: () => void;
  onMark: (atMs?: number, label?: string) => void;
  onTask: (utterance: TranscriptUtterance) => void;
  onUpdate: (meeting: MeetingRecord) => void;
  notify: (message: string) => void;
  meeting: MeetingRecord | null;
  interimUtterances: TranscriptUtterance[];
  recordingStatus: RecordingStatusEvent;
  recordingElapsedSec: number;
  audioLevels: AudioLevelsEvent;
  captureMode: CaptureMode;
  captionOpen: boolean;
  autoScroll: boolean;
  resolvedTheme: ResolvedTheme;
  sidebarOpen: boolean;
  summaryOpen: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onToggleSidebar: () => void;
  onToggleSummary: () => void;
  onChangeCaptureMode: (mode: CaptureMode) => void;
  onStartRecording: (mode: RecordingMode) => void;
  onStopRecording: () => void;
  onToggleCaption: () => void;
  onToggleAutoScroll: () => void;
  onRenameMeeting: (title: string) => void;
  onRenameSpeaker: (speakerKey: string, name: string) => void;
  onUpdateUtterance: (utteranceId: string, text: string) => void;
  onExportMarkdown: () => void;
  onOpenSettings: () => void;
}

const mediaStatusClass =
  'media-status flex min-w-0 items-center justify-between gap-2 rounded-lg bg-brand-soft px-3 py-2 text-[13px] text-brand-fg';
const speakerChipClass =
  'inline-flex min-w-0 max-w-[180px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12.5px] transition-colors';
const toolbarButtonClass =
  'btn btn-sm min-h-8 px-2 text-[12.5px] [&>span]:hidden @min-[626px]:[&>span]:inline';

function LevelMeter({ channel, value }: { channel: 'sys' | 'mic'; value: number }) {
  const system = channel === 'sys';
  const Icon = system ? Volume2 : Mic;
  const label = system ? '参会者' : '麦克风';
  const percent = Math.min(100, Math.max(0, Math.round(value * 100)));
  return (
    <div
      className="meter-item flex items-center gap-1.5 text-xs text-secondary"
      title={system ? '系统音频回环（腾讯会议参会者声音）' : '本机麦克风（你的声音）'}
    >
      <Icon size={14} className="meter-icon text-muted" />
      <span className="meter-label">{label}</span>
      <div
        className="meter-track h-1.5 w-16 overflow-hidden rounded-full bg-elevated"
        role="meter"
        aria-label={label + '音量'}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`meter-fill h-full origin-left rounded-full transition-transform duration-[80ms] ease-linear ${system ? 'sys bg-success' : 'mic bg-brand'}`}
          style={{ transform: `scaleX(${percent / 100})` }}
        />
      </div>
    </div>
  );
}

function highlightMatch(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let idx = lower.indexOf(qLower, cursor);
  let k = 0;

  while (idx !== -1) {
    if (idx > cursor) {
      parts.push(text.slice(cursor, idx));
    }
    parts.push(
      <mark
        key={k++}
        className="search-mark rounded-sm bg-[var(--mark-bg)] px-0.5 text-[color:var(--mark-text)]"
      >
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    cursor = idx + q.length;
    idx = lower.indexOf(qLower, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  meeting,
  projects,
  seek,
  media,
  onImport,
  onTranscribe,
  onMark,
  onTask,
  onPause,
  onUpdate,
  notify,
  interimUtterances,
  recordingStatus,
  recordingElapsedSec,
  audioLevels,
  captureMode,
  captionOpen,
  autoScroll,
  resolvedTheme,
  sidebarOpen,
  summaryOpen,
  searchInputRef,
  onToggleSidebar,
  onToggleSummary,
  onChangeCaptureMode,
  onStartRecording,
  onStopRecording,
  onToggleCaption,
  onToggleAutoScroll,
  onRenameMeeting,
  onRenameSpeaker,
  onUpdateUtterance,
  onExportMarkdown,
  onOpenSettings,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState<string>('all');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingSpeakerKey, setEditingSpeakerKey] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');
  const [editingUttId, setEditingUttId] = useState<string | null>(null);
  const [uttDraft, setUttDraft] = useState('');
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedUttId, setCopiedUttId] = useState<string | null>(null);
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const [position, setPosition] = useState(-1);
  const seekToSentence = (atMs: number) => {
    if (!meeting || !hasAudio) return;
    setPosition(atMs);
    setLocalSeek({ id: meeting.id, atMs, play: true });
  };
  const [localSeek, setLocalSeek] = useState<Seek | null>(null);
  const [naming, setNaming] = useState(false);
  const paused = recordingStatus.state === 'paused';
  const isBusy =
    paused ||
    recordingStatus.state === 'connecting' ||
    recordingStatus.state === 'recording' ||
    recordingStatus.state === 'stopping';
  const isRecording = recordingStatus.state === 'recording';
  const isCurrentRecording = isBusy && (!meeting || recordingStatus.meetingId === meeting.id);

  const hasAudio = !!meeting && !isBusy && Object.values(meeting.audioFiles).some(Boolean);
  const isPast =
    !!meeting && !isBusy && (meeting.durationMs > 0 || meeting.utterances.length > 0 || hasAudio);
  useEffect(() => {
    setPosition(-1);
    setLocalSeek(null);
    setEditingTitle(false);
    scrollContainerRef.current?.scrollTo(0, 0);
  }, [meeting?.id]);
  useEffect(() => {
    if (!seek || seek.id !== meeting?.id) return;
    setSpeakerFilter('all');
    setSearchQuery('');
    setPosition(seek.atMs);
    setLocalSeek(seek);
    if (isBusy) setIsUserScrolledUp(true);
  }, [seek, meeting?.id]);
  async function generateTitle() {
    if (!meeting) return;
    setNaming(true);
    try {
      onUpdate(await tauriApi.library.title(meeting.id));
    } catch (e) {
      notify(String(e));
    } finally {
      setNaming(false);
    }
  }
  // Reset filters when switching meetings
  useEffect(() => {
    setSpeakerFilter('all');
    setSearchQuery('');
    setEditingSpeakerKey(null);
    setEditingUttId(null);
    setIsUserScrolledUp(false);
  }, [meeting?.id]);

  // Merge finalized utterances with live interim utterances
  const allUtterances = useMemo(() => {
    if (!meeting) return [];
    const byId = new Map<string, TranscriptUtterance>();
    for (const u of meeting.utterances) {
      byId.set(u.id, u);
    }
    for (const u of interimUtterances) {
      if (!byId.has(u.id) || !byId.get(u.id)?.isFinal) {
        byId.set(u.id, u);
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.startMs - b.startMs || a.createdAt - b.createdAt);
  }, [meeting, interimUtterances]);

  const speakers = useMemo(() => {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const u of allUtterances) {
      if (!seen.has(u.speakerKey)) {
        seen.add(u.speakerKey);
        keys.push(u.speakerKey);
      }
    }
    return keys;
  }, [allUtterances]);

  const filteredUtterances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUtterances.filter((u) => {
      if (speakerFilter !== 'all' && u.speakerKey !== speakerFilter) return false;
      if (!q) return true;
      const spkName = resolveSpeakerName(u.speakerKey, meeting?.speakerNames ?? {}).toLowerCase();
      return u.text.toLowerCase().includes(q) || spkName.includes(q);
    });
  }, [allUtterances, searchQuery, speakerFilter, meeting?.speakerNames]);

  const selectedId = useMemo(() => {
    if (position < 0 || !filteredUtterances.length) return null;
    if (
      localSeek?.utteranceId &&
      position === localSeek.atMs &&
      filteredUtterances.some((u) => u.id === localSeek.utteranceId)
    )
      return localSeek.utteranceId;
    let left = 0,
      right = filteredUtterances.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (filteredUtterances[mid].startMs <= position) left = mid + 1;
      else right = mid;
    }
    return filteredUtterances[Math.max(0, left - 1)].id;
  }, [position, filteredUtterances, localSeek]);
  useEffect(() => {
    if (selectedId && (autoScroll || localSeek?.atMs === position))
      scrollContainerRef.current
        ?.querySelector('.utterance-row.playing')
        ?.scrollIntoView({ block: 'center' });
  }, [selectedId, localSeek, autoScroll]);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsUserScrolledUp(distanceFromBottom > 96);
  }, []);

  const jumpToBottom = useCallback(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    setIsUserScrolledUp(false);
  }, []);

  useEffect(() => {
    if (
      isCurrentRecording &&
      autoScroll &&
      !isUserScrolledUp &&
      !searchQuery &&
      speakerFilter === 'all'
    ) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [
    isCurrentRecording,
    filteredUtterances.length,
    interimUtterances,
    autoScroll,
    isUserScrolledUp,
    searchQuery,
    speakerFilter,
  ]);

  const handleCopyTranscript = async () => {
    if (!meeting || allUtterances.length === 0) return;
    const text = allUtterances
      .map((u) => {
        const name = resolveSpeakerName(u.speakerKey, meeting.speakerNames);
        return `[${formatMsToTimestamp(u.startMs)}] ${name}：${u.text}`;
      })
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 1800);
  };

  const handleCopySingle = async (u: TranscriptUtterance) => {
    const name = resolveSpeakerName(u.speakerKey, meeting?.speakerNames ?? {});
    await navigator.clipboard.writeText(`${name}：${u.text}`);
    setCopiedUttId(u.id);
    setTimeout(() => setCopiedUttId((prev) => (prev === u.id ? null : prev)), 1500);
  };

  const beginSpeakerRename = (key: string) => {
    setEditingSpeakerKey(key);
    setSpeakerDraft(resolveSpeakerName(key, meeting?.speakerNames ?? {}));
  };

  const commitSpeakerRename = () => {
    if (editingSpeakerKey) {
      onRenameSpeaker(editingSpeakerKey, speakerDraft);
      setEditingSpeakerKey(null);
    }
  };

  return (
    <main className="transcript-main @container relative flex h-full min-w-0 flex-1 flex-col bg-canvas text-fg">
      {/* The active view only exposes its relevant recording or review controls. */}
      <header className="workspace-header flex shrink-0 flex-col gap-3 border-b border-line bg-canvas px-3.5 py-3 @min-[626px]:gap-4 @min-[626px]:px-5 @min-[626px]:py-4">
        <div className="title-row flex min-h-8 items-center justify-between gap-1 @min-[626px]:gap-2.5">
          <div className="title-left flex min-w-0 flex-1 items-center gap-1.5">
            {!sidebarOpen && (
              <button className="icon-btn" onClick={onToggleSidebar} title="展开历史会议侧边栏">
                <PanelLeftOpen size={16} />
              </button>
            )}

            {meeting ? (
              editingTitle ? (
                <input
                  className="input input-title min-w-0 max-w-[420px] flex-1 px-2 py-1 text-[15px] font-semibold"
                  value={titleDraft}
                  autoFocus
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      onRenameMeeting(titleDraft);
                      setEditingTitle(false);
                    } else if (e.key === 'Escape') {
                      setEditingTitle(false);
                    }
                  }}
                  onBlur={() => {
                    onRenameMeeting(titleDraft);
                    setEditingTitle(false);
                  }}
                />
              ) : (
                <button
                  className="meeting-title group/title -ml-1 inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-lg font-[650] tracking-tight hover:bg-elevated"
                  onClick={() => {
                    setTitleDraft(meeting.title);
                    setEditingTitle(true);
                  }}
                  title="点击修改会议标题"
                >
                  <span className="truncate">{meeting.title}</span>
                  <Edit3
                    size={14}
                    className="title-edit-icon shrink-0 text-muted opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-visible/title:opacity-100"
                  />
                </button>
              )
            ) : (
              <h1 className="meeting-title truncate text-lg font-semibold tracking-tight">新会议</h1>
            )}

            {meeting && isPast && (
              <button
                aria-label="AI 命名"
                title="AI 命名"
                className="icon-btn"
                disabled={naming || !meeting.utterances.length}
                onClick={generateTitle}
              >
                <WandSparkles
                  className={naming ? 'pulse-icon motion-safe:animate-pulse' : ''}
                  size={15}
                />
              </button>
            )}
            {(isRecording || paused) && (
              <span
                className={`live-timer-pill inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${paused ? 'bg-pin-soft text-pin' : 'bg-danger-soft text-danger-fg'}`}
                title="本次录制已进行时长"
              >
                {paused ? <Pause size={12} /> : <span className="live-dot-sm" />}
                {formatMsToTimestamp(recordingElapsedSec * 1000)}
              </span>
            )}
          </div>

          <div className="header-actions flex shrink-0 items-center gap-1">
            <button
              className={`${toolbarButtonClass} ${captionOpen ? 'btn-accent' : 'btn-ghost border-transparent'}`}
              aria-pressed={captionOpen}
              aria-label={captionOpen ? '关闭字幕' : '悬浮字幕'}
              onClick={onToggleCaption}
              title={captionOpen ? '关闭桌面悬浮字幕条（Alt+C）' : '开启置顶悬浮字幕条（Alt+C）'}
            >
              <Subtitles size={14} />
              <span>{captionOpen ? '关闭字幕' : '悬浮字幕'}</span>
            </button>
            <button
              className={`${toolbarButtonClass} btn-ghost border-transparent`}
              onClick={handleCopyTranscript}
              disabled={!meeting || allUtterances.length === 0}
              title="复制全部逐字稿"
              aria-label={copiedAll ? '已复制' : '复制全部逐字稿'}
            >
              {copiedAll ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedAll ? '已复制' : '复制'}</span>
            </button>
            <button
              className={`${toolbarButtonClass} btn-ghost border-transparent`}
              onClick={onExportMarkdown}
              disabled={!meeting || allUtterances.length === 0}
              title="导出 Markdown（含 AI 纪要 + 逐字稿）"
              aria-label="导出 Markdown"
            >
              <Download size={14} />
              <span>导出</span>
            </button>
            {!summaryOpen && (
              <button className="icon-btn active" onClick={onToggleSummary} title="展开 AI 会议纪要面板">
                <PanelRightOpen size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="recorder-bar flex min-w-0 flex-wrap items-center justify-between gap-1.5 @min-[626px]:gap-2.5">
          <div className="recorder-left flex min-w-0 flex-wrap items-center gap-1.5 @min-[626px]:gap-2 [&>.btn]:min-h-9">
            {isBusy ? (
              <>
                <button
                  className="btn btn-danger"
                  onClick={onStopRecording}
                  disabled={recordingStatus.state === 'stopping'}
                >
                  <Square size={13} fill="currentColor" />
                  {recordingStatus.state === 'stopping'
                    ? '保存中…'
                    : recordingStatus.state === 'connecting'
                      ? '取消连接'
                      : '停止'}
                </button>
                {(isRecording || paused) && (
                  <>
                    <button className="btn btn-secondary" onClick={onPause}>
                      {paused ? <Play size={14} /> : <Pause size={14} />}
                      {paused ? '继续' : '暂停'}
                    </button>
                    <button className="btn btn-ghost" onClick={() => onMark()}>
                      <BookmarkPlus size={16} />
                      标记重点
                    </button>
                  </>
                )}
              </>
            ) : (
              <>
                <button className="btn btn-primary" onClick={() => onStartRecording('tingwu')}>
                  <Radio size={16} />
                  {isPast ? '录制新会议' : '开始实时记录'}
                </button>
                <select
                  className="mode-picker h-9 rounded-lg border border-line-strong bg-field px-2 text-[13px] text-secondary"
                  value={captureMode}
                  onChange={(e) => onChangeCaptureMode(e.target.value as CaptureMode)}
                  aria-label="采集模式"
                >
                  <option value="dual">双路分离</option>
                  <option value="mixed">单路混音</option>
                  <option value="system-only">仅系统音</option>
                </select>
                <button
                  className="btn btn-ghost btn-sm demo-btn border-transparent"
                  onClick={() => onStartRecording('mock')}
                  title="无需配置即可模拟演示"
                >
                  <Play size={13} />
                  模拟演示
                </button>
              </>
            )}
          </div>
          {meeting && !isBusy && (
            <ProjectEditor
              key={meeting.id}
              meeting={meeting}
              projects={projects}
              onUpdate={onUpdate}
              notify={notify}
            />
          )}
          {/* Live Audio Level Meters */}
          {isBusy && (
            <div className="meters-wrap flex flex-wrap items-center gap-3">
              <LevelMeter channel="sys" value={audioLevels.system} />
              {captureMode !== 'system-only' && <LevelMeter channel="mic" value={audioLevels.mic} />}
            </div>
          )}
        </div>

        {recordingStatus.message &&
          (!recordingStatus.meetingId || recordingStatus.meetingId === meeting?.id) && (
            <div
              role="status"
              className={`status-banner flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] ${
                isRecording || paused
                  ? 'warning bg-pin-soft text-pin'
                  : recordingStatus.state === 'error'
                    ? 'error bg-danger-soft text-danger-fg'
                    : recordingStatus.state === 'connecting'
                      ? 'connecting bg-brand-soft text-brand-fg'
                      : 'stopping bg-elevated text-secondary'
              }`}
            >
              <span className="status-banner-dot size-2 shrink-0 rounded-full bg-current" />
              <span className="status-banner-text min-w-0 flex-1 wrap-anywhere">
                {recordingStatus.message}
              </span>
              {recordingStatus.state === 'error' && (
                <button className="link-btn" onClick={onOpenSettings}>
                  去设置
                </button>
              )}
            </div>
          )}
        {media ? (
          <div className={mediaStatusClass} role="status">
            <span>
              {media.label} {media.percent}%
            </span>
            <progress
              className="h-1.5 min-w-8 flex-1 accent-brand"
              max={100}
              value={media.percent}
              aria-label={media.label}
            />
            <button className="link-btn" onClick={() => void tauriApi.media.cancel()}>
              取消
            </button>
          </div>
        ) : (
          !isBusy &&
          !!meeting?.gaps.length && (
            <div className={mediaStatusClass}>
              <span>
                {meeting.recordingMode === 'import'
                  ? '本地音频已就绪'
                  : meeting.gaps.length + ' 段待补转'}{' '}
                · 约{' '}
                {Math.max(
                  1,
                  Math.ceil(meeting.gaps.reduce((sum, g) => sum + g.endMs - g.startMs, 0) / 60000),
                )}{' '}
                分钟
              </span>
              <button title="发送至通义听悟，按录音时长转写" className="link-btn" onClick={onTranscribe}>
                {meeting.recordingMode === 'import' ? '用听悟转写' : '补转缺失片段'}
              </button>
            </div>
          )
        )}
      </header>

      {/* Speaker Rename Bar + Search */}
      {meeting && (speakers.length > 0 || allUtterances.length > 0) && (
        <div className="speaker-toolbar flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-toolbar px-3.5 py-2 @min-[626px]:px-5 @min-[626px]:py-2.5">
          <div className="speaker-pills flex max-h-20 min-w-0 max-w-full flex-wrap items-center gap-1.5 overflow-y-auto py-0.5">
            <span
              className="speaker-bar-label inline-flex items-center text-muted"
              title="点击筛选，双击或点编辑图标改名"
            >
              <Users size={13} />
            </span>
            <button
              aria-pressed={speakerFilter === 'all'}
              className={`speaker-filter-chip rounded-full border px-2.5 py-0.5 text-[12.5px] hover:border-line-strong hover:text-fg ${
                speakerFilter === 'all'
                  ? 'active border-line-strong bg-elevated font-medium text-fg'
                  : 'border-line text-secondary'
              }`}
              onClick={() => setSpeakerFilter('all')}
            >
              全部 ({allUtterances.length})
            </button>
            {speakers.map((key) => {
              const color = getSpeakerColor(key, resolvedTheme);
              const name = resolveSpeakerName(key, meeting.speakerNames);
              const isEditing = editingSpeakerKey === key;

              if (isEditing) {
                return (
                  <span key={key} className="speaker-rename-box inline-flex min-w-0 items-center">
                    <input
                      className="speaker-rename-input w-28 rounded-full border border-brand bg-field px-2.5 py-0.5 text-[12.5px] text-fg ring-2 ring-brand-soft"
                      value={speakerDraft}
                      autoFocus
                      placeholder="输入姓名，回车确认"
                      onChange={(e) => setSpeakerDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitSpeakerRename();
                        if (e.key === 'Escape') setEditingSpeakerKey(null);
                      }}
                      onBlur={commitSpeakerRename}
                    />
                  </span>
                );
              }

              return (
                <div key={key} className="speaker-chip-group inline-flex min-w-0 items-center gap-0.5">
                  <button
                    aria-pressed={speakerFilter === key}
                    className={`speaker-chip ${speakerChipClass} ${speakerFilter === key ? 'selected font-semibold' : 'font-medium'}`}
                    style={{
                      color: color.text,
                      background: color.bg,
                      borderColor: speakerFilter === key ? color.dot : color.border,
                    }}
                    onClick={() => setSpeakerFilter(speakerFilter === key ? 'all' : key)}
                    onDoubleClick={() => beginSpeakerRename(key)}
                    title="单击按该发言人筛选，双击或点右侧图标改名"
                  >
                    <span
                      className="dot size-1.5 shrink-0 rounded-full"
                      style={{ background: color.dot }}
                    />
                    <span className="truncate">{name}</span>
                  </button>
                  <button
                    className="speaker-edit-btn inline-grid size-5 shrink-0 place-items-center rounded-full text-muted hover:bg-hover hover:text-fg"
                    onClick={() => beginSpeakerRename(key)}
                    title={`重命名「${name}」`}
                  >
                    <Edit3 size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="transcript-search flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-lg border border-line-strong bg-field px-2 py-1 text-[13px] transition-colors focus-within:border-focus @min-[626px]:w-[225px]">
            <Search size={13} className="search-icon shrink-0 text-muted" />
            <input
              ref={searchInputRef}
              className="search-input min-w-0 flex-1 bg-transparent text-fg placeholder:text-muted"
              aria-label="搜索本场逐字稿"
              placeholder="搜索..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button className="icon-btn-xs" aria-label="清空搜索" onClick={() => setSearchQuery('')}>
                <X size={12} />
              </button>
            )}
            <label
              className="autoscroll-toggle inline-flex shrink-0 cursor-pointer items-center gap-1 border-l border-line pl-2 text-xs text-secondary"
              title="自动滚动到底部"
            >
              <input type="checkbox" checked={autoScroll} onChange={onToggleAutoScroll} />
              跟随
            </label>
          </div>
        </div>
      )}

      {/* Transcript Stream Feed + Floating Jump-to-Bottom */}
      <div className="transcript-body-wrap relative flex min-h-0 flex-1 flex-col">
        <div
          className="transcript-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 @min-[626px]:px-4 @min-[626px]:pt-2.5 @min-[626px]:pb-5"
          ref={scrollContainerRef}
          onScroll={handleScroll}
        >
          {filteredUtterances.length === 0 ? (
            <div className="empty-state flex min-h-full flex-col items-center justify-center gap-4 pb-[8%] text-center">
              <div
                className={
                  'wave-motif flex h-[72px] items-center gap-[5px]' + (isRecording ? ' live' : '')
                }
                aria-hidden="true"
              >
                {[8, 16, 27, 16, 32, 50, 30, 19, 40, 63, 47, 24, 32, 17, 9].map((h, i) => (
                  <i
                    key={i}
                    className={`block w-[5px] rounded-full ${i >= 10 ? 'bg-pin' : 'bg-brand-fg'} ${i % 3 === 0 ? 'opacity-50' : 'opacity-85'} ${isRecording ? 'motion-safe:animate-[level_1s_ease-in-out_infinite_alternate]' : ''}`}
                    style={{ height: h, animationDelay: i * 0.07 + 's' }}
                  />
                ))}
              </div>
              <h2 className="text-[17px] font-[550] text-secondary">
                {paused
                  ? '录音已暂停'
                  : isCurrentRecording
                    ? '正在收听…'
                    : searchQuery || speakerFilter !== 'all'
                      ? '无匹配发言'
                      : hasAudio
                        ? '可回听本地录音'
                        : '准备好记录会议了'}
              </h2>
              {!isBusy && !isPast && !searchQuery && (
                <button disabled={!!media} className="btn btn-secondary" onClick={onImport}>
                  <FileUp size={16} />
                  导入音频或视频
                </button>
              )}
            </div>
          ) : (
            <div className="utterance-list mx-auto flex max-w-[880px] flex-col gap-0.5">
              {filteredUtterances.map((u) => {
                const color = getSpeakerColor(u.speakerKey, resolvedTheme);
                const speakerName = resolveSpeakerName(u.speakerKey, meeting?.speakerNames ?? {});
                const isEditingThis = editingUttId === u.id;

                return (
                  <div
                    key={u.id}
                    className={`utterance-row group/line rounded-lg border border-transparent px-3 py-3 transition-colors [content-visibility:auto] [contain-intrinsic-size:auto_92px] @min-[626px]:px-4 @min-[626px]:py-3.5 ${
                      u.id === selectedId
                        ? 'playing bg-pin-soft shadow-[inset_3px_0_var(--pin)]'
                        : u.isFinal
                          ? 'hover:bg-surface focus-within:bg-surface'
                          : 'interim bg-brand-soft'
                    }`}
                  >
                    <div className="utterance-meta mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <button
                        className={`utterance-speaker ${speakerChipClass} font-semibold`}
                        style={{
                          color: color.text,
                          background: color.bg,
                          borderColor: color.border,
                        }}
                        onClick={() => beginSpeakerRename(u.speakerKey)}
                        title="点击修改该说话人姓名"
                      >
                        <span
                          className="dot size-1.5 shrink-0 rounded-full"
                          style={{ background: color.dot }}
                        />
                        <span className="truncate">{speakerName}</span>
                      </button>
                      {hasAudio && meeting ? (
                        <button
                          className="utterance-time time-link min-h-6 tabular-nums"
                          title="从这句话开始播放"
                          onClick={() => seekToSentence(u.startMs)}
                        >
                          <Play size={10} />
                          {formatMsToTimestamp(u.startMs)}
                        </button>
                      ) : (
                        <span className="utterance-time inline-flex min-h-6 items-center text-[12.5px] text-muted tabular-nums">
                          {formatMsToTimestamp(u.startMs)}
                        </span>
                      )}
                      {meeting?.bookmarks.some((b) => b.atMs >= u.startMs && b.atMs <= u.endMs) && (
                        <BookmarkPlus size={13} className="marked shrink-0 text-pin" />
                      )}
                      {!u.isFinal && (
                        <span className="interim-pill rounded bg-brand-soft px-1.5 py-0.5 text-xs font-medium text-brand-fg">
                          识别中
                        </span>
                      )}

                      {u.isFinal && !isEditingThis && (
                        <div className="utt-actions ml-auto inline-flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/line:opacity-100 group-hover/line:opacity-100 [@media(hover:none)]:opacity-100">
                          <button
                            className="icon-btn-xs"
                            aria-label="转为待办"
                            title="转为待办"
                            onClick={() => onTask(u)}
                          >
                            <ListPlus size={16} />
                          </button>
                          <button
                            className="icon-btn-xs"
                            title="标记这句话"
                            onClick={() => onMark(u.startMs, u.text.slice(0, 50))}
                          >
                            <BookmarkPlus size={14} />
                          </button>
                          <button
                            className="icon-btn-xs"
                            title="复制本句"
                            onClick={() => handleCopySingle(u)}
                          >
                            {copiedUttId === u.id ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                          <button
                            className="icon-btn-xs"
                            title={
                              speakerFilter === u.speakerKey
                                ? '取消仅看该发言人'
                                : `仅看「${speakerName}」的发言`
                            }
                            onClick={() =>
                              setSpeakerFilter((prev) => (prev === u.speakerKey ? 'all' : u.speakerKey))
                            }
                          >
                            <Filter size={12} />
                          </button>
                          <button
                            className="icon-btn-xs"
                            title="修正本句识别文本"
                            onClick={() => {
                              setEditingUttId(u.id);
                              setUttDraft(u.text);
                            }}
                          >
                            <Edit3 size={12} />
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditingThis ? (
                      <div className="utt-edit-box flex min-w-0 flex-col gap-2">
                        <textarea
                          className="textarea"
                          value={uttDraft}
                          rows={2}
                          autoFocus
                          onChange={(e) => setUttDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              onUpdateUtterance(u.id, uttDraft.trim());
                              setEditingUttId(null);
                            } else if (e.key === 'Escape') {
                              setEditingUttId(null);
                            }
                          }}
                        />
                        <div className="utt-edit-actions flex items-center gap-1.5">
                          <button
                            className="btn btn-primary btn-xs"
                            onClick={() => {
                              onUpdateUtterance(u.id, uttDraft.trim());
                              setEditingUttId(null);
                            }}
                          >
                            保存
                          </button>
                          <button className="btn btn-ghost btn-xs" onClick={() => setEditingUttId(null)}>
                            取消
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className={
                          'utterance-text text-[15px] leading-[1.82] wrap-anywhere whitespace-pre-wrap text-fg' +
                          (hasAudio ? ' listenable cursor-pointer' : '')
                        }
                        title={hasAudio ? '单击回听这句话' : undefined}
                        onClick={
                          hasAudio
                            ? () => {
                                if (!window.getSelection()?.toString()) seekToSentence(u.startMs);
                              }
                            : undefined
                        }
                      >
                        {highlightMatch(u.text, searchQuery)}
                        {!u.isFinal && (
                          <span className="typing-caret ml-1 inline-block h-3.5 w-1 rounded-sm bg-brand align-[-2px] motion-safe:animate-pulse" />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {isCurrentRecording && isUserScrolledUp && filteredUtterances.length > 0 && (
          <button
            className="jump-bottom-btn absolute right-4 bottom-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-brand-border bg-card px-3.5 py-2 text-[13px] font-semibold text-brand-fg shadow-md hover:border-brand hover:bg-brand hover:text-white"
            onClick={jumpToBottom}
          >
            <ArrowDown size={14} />
            回到最新发言
          </button>
        )}
      </div>
      {meeting && hasAudio && (
        <Playback
          key={meeting.id}
          meeting={meeting}
          seek={localSeek}
          onPosition={setPosition}
          onMark={(ms) => onMark(ms)}
        />
      )}
    </main>
  );
};
