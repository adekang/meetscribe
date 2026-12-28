import React, { useEffect, useMemo, useState } from 'react';
import {
  AudioWaveform,
  ArrowUpCircle,
  FileText,
  FileUp,
  ListChecks,
  Mic,
  FolderClosed,
  FolderOpen,
  Monitor,
  Moon,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { SettingsTab } from './SettingsModal';
import { formatMsToTimestamp } from '../shared/defaults';
import { tauriApi } from '../api/tauriApi';
import type { MeetingListItem, ThemeMode, SearchHit } from '../shared/types';

interface SidebarProps {
  width: number;
  meetings: MeetingListItem[];
  activeMeetingId: string | null;
  recordingMeetingId?: string;
  tingwuConfigured: boolean;
  llmConfigured: boolean;
  themeMode: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  onSelectMeeting: (id: string, atMs?: number | null) => void;
  onImport: () => void;
  onTrash: () => void;
  onTasks: () => void;
  onMeetings: () => void;
  taskNavigation?: React.ReactNode;
  taskCount: number;
  mediaBusy: boolean;
  onCreateMeeting: () => void;
  onDeleteMeeting: (id: string) => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  updateLabel: string;
  onOpenRecordingsFolder: () => void;
  onCollapse: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  meetings,
  activeMeetingId,
  recordingMeetingId,
  tingwuConfigured,
  llmConfigured,
  themeMode,
  onChangeTheme,
  onSelectMeeting,
  onImport,
  onTrash,
  onTasks,
  onMeetings,
  taskNavigation,
  taskCount,
  mediaBusy,
  onCreateMeeting,
  onDeleteMeeting,
  onOpenSettings,
  updateLabel,
  onOpenRecordingsFolder,
  onCollapse,
}) => {
  const [filterText, setFilterText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [project, setProject] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [failure, setFailure] = useState('');
  const query = filterText.trim();
  const projects = useMemo(
    () => [...new Set(meetings.map((m) => m.project).filter(Boolean))].sort(),
    [meetings],
  );
  const isTasks = Boolean(taskNavigation);
  const hitMap = useMemo(() => new Map(hits.map((h) => [h.id, h])), [hits]);
  useEffect(() => {
    if (!query) {
      setHits([]);
      setSearching(false);
      return;
    }
    let stale = false;
    setFailure('');
    setSearching(true);
    const timer = window.setTimeout(() => {
      tauriApi.library
        .search(query)
        .then((res) => {
          if (!stale) setHits(res);
        })
        .catch((e) => {
          if (!stale) setFailure(String(e));
        })
        .finally(() => {
          if (!stale) setSearching(false);
        });
    }, 220);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, meetings]);
  const filteredMeetings = meetings.filter(
    (m) =>
      (!query || hitMap.has(m.id)) &&
      (!project || (project === '*' ? !m.project : m.project === project.slice(1))),
  );
  useEffect(() => {
    if (project && project !== '*' && !projects.includes(project.slice(1))) setProject('');
  }, [projects, project]);

  const formatDate = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const handleDeleteClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (confirmDeleteId === id) {
      setConfirmDeleteId(null);
      onDeleteMeeting(id);
    } else {
      setConfirmDeleteId(id);
      setTimeout(() => {
        setConfirmDeleteId((prev) => (prev === id ? null : prev));
      }, 2800);
    }
  };

  return (
    <aside
      className="sidebar @container flex h-full shrink-0 flex-col overflow-hidden border-r border-line bg-surface"
      style={{ width }}
    >
      <div className="sidebar-brand flex h-[62px] shrink-0 items-center justify-between gap-2 px-3 @min-[221px]:px-4">
        <div className="brand-left flex min-w-0 items-center gap-2.5">
          <div className="brand-icon">
            <AudioWaveform size={17} />
          </div>
          <div className="brand-title text-[17px] font-bold tracking-tight text-fg">MeetScribe</div>
        </div>
        <button className="icon-btn" onClick={onCollapse} title="收起侧边栏">
          <PanelLeftClose size={16} />
        </button>
      </div>

      <nav
        className="mx-3 mb-2 flex shrink-0 flex-col gap-0.5 border-b border-line pb-3"
        aria-label="主导航"
      >
        <button className="nav-link" aria-current={!isTasks ? 'page' : undefined} onClick={onMeetings}>
          <Mic size={17} />
          会议记录
          {recordingMeetingId && <span className="live-dot-sm ml-auto" title="录音进行中" />}
        </button>
        <button
          className="nav-link nav-action"
          aria-current={isTasks ? 'page' : undefined}
          onClick={onTasks}
        >
          <ListChecks size={17} />
          待办中心
          {taskCount > 0 && (
            <span
              className="ml-auto rounded-md bg-card px-1.5 py-0.5 text-xs font-medium text-secondary tabular-nums"
              aria-label={taskCount + ' 项未完成'}
            >
              {taskCount}
            </span>
          )}
        </button>
      </nav>
      {taskNavigation ?? (
        <>
          <div className="sidebar-action flex flex-col gap-2.5 px-2 pt-1.5 pb-2 @min-[221px]:px-3.5">
            <div className="side-create grid min-w-0 grid-cols-[1.4fr_1fr] items-center gap-1 @min-[221px]:gap-2">
              <button
                className="btn btn-primary min-h-9 px-1.5"
                disabled={!!recordingMeetingId}
                onClick={() => {
                  setFilterText('');
                  setProject('');
                  onCreateMeeting();
                }}
              >
                <Plus size={16} /> 新建会议
              </button>
              <button
                className="btn btn-secondary min-h-9 px-1.5"
                disabled={mediaBusy || !!recordingMeetingId}
                onClick={onImport}
                title="导入音频或视频"
              >
                <FileUp size={15} />
                导入
              </button>
            </div>
            {meetings.length > 0 && (
              <div className="sidebar-search flex h-9 min-w-0 items-center gap-2 rounded-lg border border-line-strong bg-field px-2.5 transition-shadow focus-within:border-focus focus-within:ring-2 focus-within:ring-brand-soft">
                <Search size={12.5} className="muted shrink-0" />
                <input
                  className="min-w-0 flex-1 text-[13px] focus-visible:outline-none"
                  aria-label="搜索全部会议"
                  placeholder="搜索会议、逐字稿、纪要"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
                {filterText && (
                  <button
                    className="icon-btn-xs"
                    aria-label="清空会议搜索"
                    onClick={() => setFilterText('')}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="library-filter mx-4 my-1 flex min-w-0 items-center gap-1 text-[13px] font-medium text-secondary">
            <FolderClosed size={14} />
            <select
              className="flex-1 truncate border-0 bg-transparent px-1 py-1.5 text-[13px]"
              value={project}
              aria-label="筛选项目"
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">全部项目</option>
              <option value="*">未分类</option>
              {projects.map((p) => (
                <option key={p} value={':' + p}>
                  {p}
                </option>
              ))}
            </select>
            <span className="ml-1.5 text-xs text-muted tabular-nums">{filteredMeetings.length}</span>
          </div>
          <div className="meeting-list flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2.5 py-1">
            {query && (searching || failure) ? (
              <div role="status" className="meeting-empty px-3 py-6 text-center text-[13px] text-muted">
                {failure || '正在搜索…'}
              </div>
            ) : filteredMeetings.length === 0 ? (
              <div className="meeting-empty px-3 py-6 text-center text-[13px] text-muted">
                {query ? '未找到结果，试试其他关键词' : '暂无会议记录'}
              </div>
            ) : (
              filteredMeetings.map((m) => {
                const isActive = m.id === activeMeetingId;
                const isRecording = m.id === recordingMeetingId;
                const isConfirming = confirmDeleteId === m.id;
                return (
                  <div
                    key={m.id}
                    className={`meeting-item group/meeting shrink-0 cursor-pointer rounded-[10px] p-2.5 transition-colors ${isActive ? 'active bg-brand-soft text-brand-fg' : 'text-fg hover:bg-elevated'}`}
                    tabIndex={0}
                    role="button"
                    aria-current={isActive ? 'true' : undefined}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelectMeeting(m.id, hitMap.get(m.id)?.atMs);
                      }
                    }}
                    onClick={() => onSelectMeeting(m.id, hitMap.get(m.id)?.atMs)}
                  >
                    <div className="meeting-item-top flex min-w-0 items-center justify-between gap-1">
                      <span
                        className="meeting-item-title min-w-0 flex-1 truncate text-[13.5px] font-semibold"
                        title={m.title}
                      >
                        {isRecording && <span className="live-dot-sm mr-1.5 align-middle" />}
                        {m.title}
                      </span>
                      {!isRecording && (
                        <button
                          className={`icon-btn-xs ${isConfirming ? 'confirm-danger' : 'danger-hover opacity-0 group-hover/meeting:opacity-100 group-focus-within/meeting:opacity-100'}`}
                          title={isConfirming ? '再次点击确认删除' : '移入回收站'}
                          onClick={(e) => handleDeleteClick(e, m.id)}
                        >
                          {isConfirming ? '移入回收站？' : <Trash2 size={13} />}
                        </button>
                      )}
                    </div>
                    {query && hitMap.get(m.id)?.snippet && (
                      <p className="search-snippet my-1 truncate text-xs text-secondary">
                        {hitMap.get(m.id)?.snippet}
                      </p>
                    )}
                    <div className="meeting-item-meta mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted tabular-nums">
                      <span>{formatDate(m.createdAt)}</span>
                      <span>·</span>
                      <span>{formatMsToTimestamp(m.durationMs)}</span>
                      {m.utteranceCount > 0 && (
                        <span className="meta-pill inline-flex items-center gap-1 rounded-md bg-elevated px-1.5 py-0.5 text-[11px] text-secondary">
                          <FileText size={10} />
                          {m.utteranceCount}
                        </span>
                      )}
                      {m.summaryCount > 0 && (
                        <span className="meta-pill accent inline-flex items-center gap-1 rounded-md bg-brand-soft px-1.5 py-0.5 text-[11px] text-brand-fg">
                          <Sparkles size={10} />
                          {m.summaryCount}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
      <div className="sidebar-footer flex shrink-0 flex-col gap-2 border-t border-line px-2 py-3 @min-[221px]:px-3">
        {updateLabel && (
          <button
            className="update-notice flex min-w-0 items-center justify-center gap-2 rounded-lg border border-brand-border bg-brand-soft px-2 py-1.5 text-[13px] font-medium text-brand-fg hover:bg-hover"
            onClick={() => onOpenSettings('updates')}
            title="打开软件更新"
          >
            <ArrowUpCircle size={16} aria-hidden="true" />
            <span className="truncate">{updateLabel}</span>
          </button>
        )}
        {/* 3-mode Theme Switcher */}
        <div
          className="theme-switcher grid grid-cols-3 gap-0.5 rounded-xl bg-elevated p-1"
          role="group"
          aria-label="界面主题"
        >
          {(
            [
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'dark', label: '深色', icon: Moon },
              { id: 'system', label: '系统', icon: Monitor },
            ] as Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ size?: number }> }>
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`theme-btn inline-flex min-h-7 items-center justify-center gap-1 rounded-lg text-xs ${themeMode === item.id ? 'active bg-card text-fg shadow-xs' : 'text-secondary hover:text-fg'}`}
                aria-pressed={themeMode === item.id}
                onClick={() => onChangeTheme(item.id)}
                title={`切换为${item.label}模式`}
              >
                <Icon size={12.5} />
                {item.label}
              </button>
            );
          })}
        </div>

        {!isTasks && (
          <div className="status-pills grid grid-cols-2 gap-1.5">
            <button
              className={`status-chip group/status inline-flex min-h-7 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-elevated px-1 text-xs text-secondary hover:border-line-strong ${tingwuConfigured ? 'ok' : 'warn'}`}
              onClick={() => onOpenSettings('tingwu')}
              title={tingwuConfigured ? '阿里云通义听悟已配置（点击修改）' : '点击配置通义听悟 Key'}
            >
              <span className="dot size-1.5 rounded-full bg-warn group-[.ok]/status:bg-success" />
              通义听悟
            </button>
            <button
              className={`status-chip group/status inline-flex min-h-7 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-elevated px-1 text-xs text-secondary hover:border-line-strong ${llmConfigured ? 'ok' : 'warn'}`}
              onClick={() => onOpenSettings('llm')}
              title={llmConfigured ? 'AI 大模型已配置（点击修改）' : '点击配置 AI 大模型 Key'}
            >
              <span className="dot size-1.5 rounded-full bg-warn group-[.ok]/status:bg-success" />
              AI 纪要
            </button>
          </div>
        )}

        <div className="footer-buttons grid grid-cols-[1fr_28px_1fr] items-center gap-0.5 @min-[221px]:grid-cols-[1.2fr_32px_1fr]">
          <button
            className="btn btn-ghost btn-sm gap-1 px-0 @min-[221px]:gap-1.5 @min-[221px]:px-1"
            onClick={onOpenRecordingsFolder}
            title="打开本地 WAV 录音目录"
          >
            <FolderOpen size={14} />
            录音目录
          </button>
          <button className="icon-btn" onClick={onTrash} title="回收站" aria-label="回收站">
            <Trash2 size={15} />
          </button>
          <button
            className="btn btn-ghost btn-sm gap-1 px-0 @min-[221px]:gap-1.5 @min-[221px]:px-1"
            onClick={() => onOpenSettings('tingwu')}
          >
            <Settings size={14} />
            设置
          </button>
        </div>
      </div>
    </aside>
  );
};
