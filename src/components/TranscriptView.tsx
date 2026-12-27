import { Playback } from './Playback';
import { ProjectEditor } from './LibraryPanel';
import { tauriApi } from '../api/tauriApi';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  BookmarkPlus,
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
      <mark key={k++} className="search-mark">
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
  }, [seek]);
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
    if (position < 0 || isBusy || !filteredUtterances.length) return null;
    let left = 0,
      right = filteredUtterances.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (filteredUtterances[mid].startMs <= position) left = mid + 1;
      else right = mid;
    }
    return filteredUtterances[Math.max(0, left - 1)].id;
  }, [position, filteredUtterances, isBusy]);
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
    <main className="transcript-main">
      {/* The active view only exposes its relevant recording or review controls. */}
      <header className="workspace-header">
        <div className="title-row">
          <div className="title-left">
            {!sidebarOpen && (
              <button className="icon-btn" onClick={onToggleSidebar} title="展开历史会议侧边栏">
                <PanelLeftOpen size={16} />
              </button>
            )}

            {meeting ? (
              editingTitle ? (
                <input
                  className="input input-title"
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
                  className="meeting-title"
                  onClick={() => {
                    setTitleDraft(meeting.title);
                    setEditingTitle(true);
                  }}
                  title="点击修改会议标题"
                >
                  <span>{meeting.title}</span>
                  <Edit3 size={14} className="title-edit-icon" />
                </button>
              )
            ) : (
              <h1 className="meeting-title">新会议</h1>
            )}

            {meeting && isPast && (
              <button
                aria-label="AI 命名"
                title="AI 命名"
                className="icon-btn"
                disabled={naming || !meeting.utterances.length}
                onClick={generateTitle}
              >
                <WandSparkles className={naming ? 'pulse-icon' : ''} size={15} />
              </button>
            )}
            {(isRecording || paused) && (
              <span className="live-timer-pill" title="本次录制已进行时长">
                {paused ? <Pause size={12} /> : <span className="live-dot-sm" />}
                {formatMsToTimestamp(recordingElapsedSec * 1000)}
              </span>
            )}
          </div>

          <div className="header-actions">
            <button
              className={`btn btn-sm ${captionOpen ? 'btn-accent' : 'btn-ghost'}`}
              onClick={onToggleCaption}
              title={captionOpen ? '关闭桌面悬浮字幕条（Alt+C）' : '开启置顶悬浮字幕条（Alt+C）'}
            >
              <Subtitles size={14} />
              <span>{captionOpen ? '关闭字幕' : '悬浮字幕'}</span>
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={handleCopyTranscript}
              disabled={!meeting || allUtterances.length === 0}
              title="复制全部逐字稿"
            >
              {copiedAll ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedAll ? '已复制' : '复制'}</span>
            </button>
            <button
              className="btn btn-ghost btn-sm"
              onClick={onExportMarkdown}
              disabled={!meeting || allUtterances.length === 0}
              title="导出 Markdown（含 AI 纪要 + 逐字稿）"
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

        <div className="recorder-bar">
          <div className="recorder-left">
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
                  className="mode-picker"
                  value={captureMode}
                  onChange={(e) => onChangeCaptureMode(e.target.value as CaptureMode)}
                  aria-label="采集模式"
                >
                  <option value="dual">双路分离</option>
                  <option value="mixed">单路混音</option>
                  <option value="system-only">仅系统音</option>
                </select>
                <button
                  className="btn btn-ghost btn-sm demo-btn"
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
            <div className="meters-wrap">
              <div className="meter-item" title="系统音频回环（腾讯会议参会者声音）">
                <Volume2 size={13} className="meter-icon" />
                <span className="meter-label">参会者</span>
                <div className="meter-track">
                  <div
                    className="meter-fill sys"
                    style={{ width: `${Math.min(100, Math.round(audioLevels.system * 100))}%` }}
                  />
                </div>
              </div>
              {captureMode !== 'system-only' && (
                <div className="meter-item" title="本机麦克风（你的声音）">
                  <Mic size={13} className="meter-icon" />
                  <span className="meter-label">麦克风</span>
                  <div className="meter-track">
                    <div
                      className="meter-fill mic"
                      style={{ width: `${Math.min(100, Math.round(audioLevels.mic * 100))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {recordingStatus.message &&
          (!recordingStatus.meetingId || recordingStatus.meetingId === meeting?.id) && (
            <div
              role="status"
              className={'status-banner ' + (isRecording || paused ? 'warning' : recordingStatus.state)}
            >
              <span className="status-banner-dot" />
              <span className="status-banner-text">{recordingStatus.message}</span>
              {recordingStatus.state === 'error' && (
                <button className="link-btn" onClick={onOpenSettings}>
                  去设置
                </button>
              )}
            </div>
          )}
        {media ? (
          <div className="media-status" role="status">
            <span>
              {media.label} {media.percent}%
            </span>
            <progress max={100} value={media.percent} />
            <button className="link-btn" onClick={() => void tauriApi.media.cancel()}>
              取消
            </button>
          </div>
        ) : (
          !isBusy &&
          !!meeting?.gaps.length && (
            <div className="media-status">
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
        <div className="speaker-toolbar">
          <div className="speaker-pills">
            <span className="speaker-bar-label" title="点击筛选，双击或点编辑图标改名">
              <Users size={13} />
            </span>
            <button
              className={`speaker-filter-chip ${speakerFilter === 'all' ? 'active' : ''}`}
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
                  <span key={key} className="speaker-rename-box">
                    <input
                      className="speaker-rename-input"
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
                <div key={key} className="speaker-chip-group">
                  <button
                    className={`speaker-chip ${speakerFilter === key ? 'selected' : ''}`}
                    style={{
                      color: color.text,
                      background: color.bg,
                      borderColor: speakerFilter === key ? color.dot : color.border,
                    }}
                    onClick={() => setSpeakerFilter(speakerFilter === key ? 'all' : key)}
                    onDoubleClick={() => beginSpeakerRename(key)}
                    title="单击按该发言人筛选，双击或点右侧图标改名"
                  >
                    <span className="dot" style={{ background: color.dot }} />
                    {name}
                  </button>
                  <button
                    className="speaker-edit-btn"
                    onClick={() => beginSpeakerRename(key)}
                    title={`重命名「${name}」`}
                  >
                    <Edit3 size={11} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="transcript-search">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              className="search-input"
              placeholder="搜索..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button className="icon-btn-xs" onClick={() => setSearchQuery('')}>
                <X size={12} />
              </button>
            )}
            <label className="autoscroll-toggle" title="自动滚动到底部">
              <input type="checkbox" checked={autoScroll} onChange={onToggleAutoScroll} />
              跟随
            </label>
          </div>
        </div>
      )}

      {/* Transcript Stream Feed + Floating Jump-to-Bottom */}
      <div className="transcript-body-wrap">
        <div className="transcript-scroll" ref={scrollContainerRef} onScroll={handleScroll}>
          {filteredUtterances.length === 0 ? (
            <div className="empty-state">
              <div className={'wave-motif' + (isRecording ? ' live' : '')} aria-hidden="true">
                {[8, 16, 27, 16, 32, 50, 30, 19, 40, 63, 47, 24, 32, 17, 9].map((h, i) => (
                  <i key={i} style={{ height: h, animationDelay: i * 0.07 + 's' }} />
                ))}
              </div>
              <h2>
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
            <div className="utterance-list">
              {filteredUtterances.map((u) => {
                const color = getSpeakerColor(u.speakerKey, resolvedTheme);
                const speakerName = resolveSpeakerName(u.speakerKey, meeting?.speakerNames ?? {});
                const isEditingThis = editingUttId === u.id;

                return (
                  <div
                    key={u.id}
                    className={`utterance-row ${u.id === selectedId ? 'playing' : ''} ${u.isFinal ? '' : 'interim'}`}
                  >
                    <div className="utterance-meta">
                      <button
                        className="utterance-speaker"
                        style={{
                          color: color.text,
                          background: color.bg,
                          borderColor: color.border,
                        }}
                        onClick={() => beginSpeakerRename(u.speakerKey)}
                        title="点击修改该说话人姓名"
                      >
                        <span className="dot" style={{ background: color.dot }} />
                        {speakerName}
                      </button>
                      {hasAudio && meeting ? (
                        <button
                          className="utterance-time time-link"
                          title="从这句话开始播放"
                          onClick={() => seekToSentence(u.startMs)}
                        >
                          <Play size={10} />
                          {formatMsToTimestamp(u.startMs)}
                        </button>
                      ) : (
                        <span className="utterance-time">{formatMsToTimestamp(u.startMs)}</span>
                      )}
                      {meeting?.bookmarks.some((b) => b.atMs >= u.startMs && b.atMs <= u.endMs) && (
                        <BookmarkPlus size={13} className="marked" />
                      )}
                      {!u.isFinal && <span className="interim-pill">识别中</span>}

                      {u.isFinal && !isEditingThis && (
                        <div className="utt-actions">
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
                      <div className="utt-edit-box">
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
                        <div className="utt-edit-actions">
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
                        className={'utterance-text' + (hasAudio ? ' listenable' : '')}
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
                        {!u.isFinal && <span className="typing-caret" />}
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
          <button className="jump-bottom-btn" onClick={jumpToBottom}>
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
