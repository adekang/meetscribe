import React, { useEffect, useMemo, useState } from 'react';
import {
  AudioWaveform,
  ArrowUpCircle,
  FileText,
  FileUp,
  ListChecks,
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
  const total = meetings.reduce((sum, m) => sum + m.todoCount, 0);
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
    <aside className="sidebar" style={{ width }}>
      <div className="sidebar-brand">
        <div className="brand-left">
          <div className="brand-icon">
            <AudioWaveform size={17} />
          </div>
          <div className="brand-title">MeetScribe</div>
        </div>
        <button className="icon-btn" onClick={onCollapse} title="收起侧边栏">
          <PanelLeftClose size={16} />
        </button>
      </div>

      <div className="sidebar-action">
        <div className="side-create">
          <button
            className="btn btn-primary"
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
            className="btn btn-secondary"
            disabled={mediaBusy || !!recordingMeetingId}
            onClick={onImport}
            title="导入音频或视频"
          >
            <FileUp size={15} />
            导入
          </button>
        </div>
        <button className="nav-action" onClick={onTasks}>
          <ListChecks size={16} />
          全部待办<span>{total || ''}</span>
        </button>
        {meetings.length > 0 && (
          <div className="sidebar-search">
            <Search size={12.5} className="muted" />
            <input
              aria-label="搜索全部会议"
              placeholder="搜索会议、逐字稿、纪要"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
            {filterText && (
              <button className="icon-btn-xs" onClick={() => setFilterText('')}>
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="library-filter">
        <FolderClosed size={14} />
        <select value={project} aria-label="筛选项目" onChange={(e) => setProject(e.target.value)}>
          <option value="">全部项目</option>
          <option value="*">未分类</option>
          {projects.map((p) => (
            <option key={p} value={':' + p}>
              {p}
            </option>
          ))}
        </select>
        <span>{filteredMeetings.length}</span>
      </div>
      <div className="meeting-list">
        {query && (searching || failure) ? (
          <div role="status" className="meeting-empty">
            {failure || '正在搜索…'}
          </div>
        ) : filteredMeetings.length === 0 ? (
          <div className="meeting-empty">{query ? '未找到结果，试试其他关键词' : '暂无会议记录'}</div>
        ) : (
          filteredMeetings.map((m) => {
            const isActive = m.id === activeMeetingId;
            const isRecording = m.id === recordingMeetingId;
            const isConfirming = confirmDeleteId === m.id;
            return (
              <div
                key={m.id}
                className={`meeting-item ${isActive ? 'active' : ''}`}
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
                <div className="meeting-item-top">
                  <span className="meeting-item-title" title={m.title}>
                    {isRecording && <span className="live-dot-sm" />}
                    {m.title}
                  </span>
                  {!isRecording && (
                    <button
                      className={`icon-btn-xs ${isConfirming ? 'confirm-danger' : 'danger-hover'}`}
                      title={isConfirming ? '再次点击确认删除' : '移入回收站'}
                      onClick={(e) => handleDeleteClick(e, m.id)}
                    >
                      {isConfirming ? '移入回收站？' : <Trash2 size={13} />}
                    </button>
                  )}
                </div>
                {query && hitMap.get(m.id)?.snippet && (
                  <p className="search-snippet">{hitMap.get(m.id)?.snippet}</p>
                )}
                <div className="meeting-item-meta">
                  <span>{formatDate(m.createdAt)}</span>
                  <span>·</span>
                  <span>{formatMsToTimestamp(m.durationMs)}</span>
                  {m.utteranceCount > 0 && (
                    <span className="meta-pill">
                      <FileText size={10} />
                      {m.utteranceCount}
                    </span>
                  )}
                  {m.summaryCount > 0 && (
                    <span className="meta-pill accent">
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

      <div className="sidebar-footer">
        {updateLabel && (
          <button
            className="update-notice"
            onClick={() => onOpenSettings('updates')}
            title="打开软件更新"
          >
            <ArrowUpCircle size={16} aria-hidden="true" />
            <span>{updateLabel}</span>
          </button>
        )}
        {/* 3-mode Theme Switcher */}
        <div className="theme-switcher" role="group" aria-label="界面主题">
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
                className={`theme-btn ${themeMode === item.id ? 'active' : ''}`}
                onClick={() => onChangeTheme(item.id)}
                title={`切换为${item.label}模式`}
              >
                <Icon size={12.5} />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="status-pills">
          <button
            className={`status-chip ${tingwuConfigured ? 'ok' : 'warn'}`}
            onClick={() => onOpenSettings('tingwu')}
            title={tingwuConfigured ? '阿里云通义听悟已配置（点击修改）' : '点击配置通义听悟 Key'}
          >
            <span className="dot" />
            通义听悟
          </button>
          <button
            className={`status-chip ${llmConfigured ? 'ok' : 'warn'}`}
            onClick={() => onOpenSettings('llm')}
            title={llmConfigured ? 'AI 大模型已配置（点击修改）' : '点击配置 AI 大模型 Key'}
          >
            <span className="dot" />
            AI 纪要
          </button>
        </div>

        <div className="footer-buttons">
          <button
            className="btn btn-ghost btn-sm"
            onClick={onOpenRecordingsFolder}
            title="打开本地 WAV 录音目录"
          >
            <FolderOpen size={14} />
            录音目录
          </button>
          <button className="icon-btn" onClick={onTrash} title="回收站" aria-label="回收站">
            <Trash2 size={15} />
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => onOpenSettings('tingwu')}>
            <Settings size={14} />
            设置
          </button>
        </div>
      </div>
    </aside>
  );
};
