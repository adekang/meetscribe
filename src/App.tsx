import { TaskCenter, TaskNavigation } from './components/TaskCenter';
import { ReminderWindow } from './components/ReminderWindow';
import { TaskEditor, type TaskDraft } from './components/TaskEditor';
import { useTasks } from './shared/useTasks';
import { fromUtterance, newTask, emptyFilters, taskMatches, taskBucket } from './shared/tasks';
import { listen } from '@tauri-apps/api/event';
import { LibraryPanel, Recovery, type Panel } from './components/LibraryPanel';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { tauriApi } from './api/tauriApi';
import { CaptionWindow } from './components/CaptionWindow';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { SummaryPanel } from './components/SummaryPanel';
import { TranscriptView } from './components/TranscriptView';
import { DEFAULT_SETTINGS, resolveSpeakerName } from './shared/defaults';
import { useAppUpdates } from './shared/useAppUpdates';
import { getStoredThemeMode, useResolvedTheme } from './shared/theme';
import type {
  AppSettings,
  AudioLevelsEvent,
  CaptureMode,
  MeetingListItem,
  MediaProgress,
  Seek,
  MeetingRecord,
  RecordingMode,
  RecordingStatusEvent,
  ThemeMode,
  Task,
  TranscriptUtterance,
} from './shared/types';

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const val = Number(localStorage.getItem(key));
    if (Number.isFinite(val) && val >= min && val <= max) return val;
  } catch {
    // ignore
  }
  return fallback;
}

function isCaptionRoute(): boolean {
  if (window.location.hash === '#caption') return true;
  if (new URLSearchParams(window.location.search).get('view') === 'caption') return true;
  try {
    return getCurrentWindow().label === 'caption';
  } catch {
    return false;
  }
}

export const App: React.FC = () => {
  if (new URLSearchParams(window.location.search).get('view') === 'reminder') return <ReminderWindow />;
  if (isCaptionRoute()) {
    return <CaptionWindow />;
  }
  return <MainDesktopApp />;
};

const MainDesktopApp: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_SETTINGS,
    theme: getStoredThemeMode(),
  }));
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [mediaLoaded, setMediaLoaded] = useState(false);
  const [previewTheme, setPreviewTheme] = useState<ThemeMode | null>(null);
  const effectiveThemeMode: ThemeMode = previewTheme ?? settings.theme ?? 'system';
  const resolvedTheme = useResolvedTheme(effectiveThemeMode);

  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [activeMeeting, setActiveMeeting] = useState<MeetingRecord | null>(null);
  const [interimMap, setInterimMap] = useState<Record<string, TranscriptUtterance>>({});
  const interimUtterances = React.useMemo(() => Object.values(interimMap), [interimMap]);
  const [recordingStatus, setRecordingStatus] = useState<RecordingStatusEvent>({ state: 'idle' });
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [audioLevels, setAudioLevels] = useState<AudioLevelsEvent>({ system: 0, mic: 0 });
  const [captureMode, setCaptureMode] = useState<CaptureMode>('dual');
  const [captionOpen, setCaptionOpen] = useState(false);
  const [settingsModal, setSettingsModal] = useState<{ open: boolean; tab: SettingsTab }>({
    open: false,
    tab: 'tingwu',
  });
  const [toast, setToast] = useState<string | null>(null);

  // Resizable & collapsible panes
  const [panel, setPanel] = useState<Panel>('summary');
  const [taskMode, setTaskMode] = useState(false);
  const taskModeRef = useRef(false);
  taskModeRef.current = taskMode;
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null);
  const taskSearchRef = useRef<HTMLInputElement | null>(null);
  const collapsedForTasks = useRef(false);
  const openTasks = () => {
    if (taskMode) return;
    collapsedForTasks.current = !sidebarOpen;
    setSidebarOpen(true);
    setSeek(null);
    setAudioLevels({ system: 0, mic: 0 });
    setTaskMode(true);
  };
  const openMeetings = () => {
    if (taskMode && collapsedForTasks.current) setSidebarOpen(false);
    setTaskMode(false);
  };
  const [trash, setTrash] = useState(false);
  const [media, setMedia] = useState<MediaProgress | null>(null);
  const [seek, setSeek] = useState<Seek | null>(null);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [dragging, setDragging] = useState(false);
  const recordingBusy = ['connecting', 'recording', 'paused', 'stopping'].includes(
    recordingStatus.state,
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredNumber('meetscribe-sidebar-w', 252, 200, 360),
  );
  const [summaryWidth, setSummaryWidth] = useState(() =>
    readStoredNumber('meetscribe-summary-w', 360, 320, 620),
  );
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | null>(null);

  // Summary streaming state
  const [selectedTemplateId, setSelectedTemplateId] = useState('standard');
  const [activeSummaryReqId, setActiveSummaryReqId] = useState<string | null>(null);
  const [streamingSummary, setStreamingSummary] = useState('');
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const updateBlocker = taskDraft
    ? '待办尚未保存，请先完成编辑。'
    : recordingBusy
      ? '请先停止并保存当前录音，再安装更新。'
      : media
        ? '正在处理音视频，请等待任务结束后再安装。'
        : activeSummaryReqId
          ? '正在生成纪要，请等待任务结束后再安装。'
          : '';
  const updates = useAppUpdates(
    settingsLoaded && mediaLoaded && settings.autoCheckUpdates && !settingsModal.open,
    updateBlocker,
  );

  const activeMeetingRef = useRef<MeetingRecord | null>(null);
  activeMeetingRef.current = activeMeeting;
  const activeSummaryReqRef = useRef<string | null>(null);
  activeSummaryReqRef.current = activeSummaryReqId;
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const listVersion = useRef(0);
  const refreshMeetingList = useCallback(async () => {
    const revision = ++listVersion.current;
    const list = await tauriApi.meetings.list();
    if (revision === listVersion.current) setMeetings(list);
    return list;
  }, []);

  const loadId = useRef(0);
  const loadMeeting = useCallback(
    async (id: string) => {
      const token = ++loadId.current;
      const rec = await tauriApi.meetings.get(id);
      if (token !== loadId.current) return false;
      if (!rec) {
        showToast('未找到来源会议，请刷新后重试');
        return false;
      }
      setActiveMeeting(rec);
      setInterimMap({});
      setSummaryError(null);
      return true;
    },
    [showToast],
  );

  // Live 1s timer while recording (restores exact elapsed time if main window was reopened from tray)
  useEffect(() => {
    if (recordingStatus.state === 'paused') {
      setRecordingElapsedSec(Math.floor((recordingStatus.startedAtMs ?? 0) / 1000));
      return;
    }
    if (recordingStatus.state !== 'recording') {
      setRecordingElapsedSec(0);
      return;
    }
    const startedAt = recordingStatus.startedAtMs ?? Date.now();
    const update = () => {
      setRecordingElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [recordingStatus.state, recordingStatus.meetingId, recordingStatus.startedAtMs]);

  // Pane drag resizing
  useEffect(() => {
    if (!resizingSide) return;
    const onMove = (e: MouseEvent) => {
      if (resizingSide === 'left') {
        const next = Math.max(200, Math.min(360, e.clientX));
        setSidebarWidth(next);
        try {
          localStorage.setItem('meetscribe-sidebar-w', String(next));
        } catch {
          // ignore
        }
      } else {
        const next = Math.max(320, Math.min(620, window.innerWidth - e.clientX));
        setSummaryWidth(next);
        try {
          localStorage.setItem('meetscribe-summary-w', String(next));
        } catch {
          // ignore
        }
      }
    };
    const onUp = () => setResizingSide(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizingSide]);

  const handleToggleCaption = useCallback(async () => {
    const opened = await tauriApi.caption.toggle();
    setCaptionOpen(opened);
  }, []);

  // Push latest 3 lines to floating caption window
  const pushCaptions = useCallback(
    (meeting: MeetingRecord | null, interims: Record<string, TranscriptUtterance>, isRec: boolean) => {
      if (!meeting) {
        void tauriApi.caption.push({ lines: [], isRecording: isRec });
        return;
      }
      const byId = new Map<string, TranscriptUtterance>();
      for (const u of meeting.utterances) {
        byId.set(u.id, u);
      }
      for (const u of Object.values(interims)) {
        if (!byId.has(u.id) || !byId.get(u.id)?.isFinal) {
          byId.set(u.id, u);
        }
      }
      const sorted = Array.from(byId.values()).sort(
        (a, b) => a.startMs - b.startMs || a.createdAt - b.createdAt,
      );
      const latest = sorted.slice(-3).map((u) => ({
        id: u.id,
        speakerKey: u.speakerKey,
        speakerName: resolveSpeakerName(u.speakerKey, meeting.speakerNames),
        text: u.text,
        isFinal: u.isFinal,
      }));
      void tauriApi.caption.push({ lines: latest, isRecording: isRec });
    },
    [],
  );

  // Initial load & Tauri event listeners
  useEffect(() => {
    let mounted = true;
    const unlisteners: Array<() => void> = [];

    void (async () => {
      try {
        const [loadedSettings, list, status, isCapOpen] = await Promise.all([
          tauriApi.settings.get(),
          tauriApi.meetings.list(),
          tauriApi.recording.status(),
          tauriApi.caption.isOpen(),
        ]);
        if (!mounted) return;
        setSettings(loadedSettings);
        setSettingsLoaded(true);
        setCaptureMode(loadedSettings.captureMode);
        setSelectedTemplateId(loadedSettings.defaultTemplateId || 'standard');
        setMeetings(list);
        setRecordingStatus(status);
        setCaptionOpen(isCapOpen);

        // Prefer currently recording meeting when reopening main window from tray
        const preferredId =
          ['connecting', 'recording', 'paused', 'stopping'].includes(status.state) && status.meetingId
            ? status.meetingId
            : list[0]?.id;
        if (preferredId) {
          const first = await tauriApi.meetings.get(preferredId);
          if (mounted) setActiveMeeting(first);
        }
      } catch (err) {
        console.error('Initialization failed:', err);
      }
    })();

    void tauriApi.recording
      .onStatus((status) => {
        setRecordingStatus(status);
        if (status.state === 'connecting') {
          setPanel('summary');
          setSeek(null);
        }
        if (
          status.meetingId &&
          ['connecting', 'recording', 'paused'].includes(status.state) &&
          activeMeetingRef.current?.id !== status.meetingId
        ) {
          void loadMeeting(status.meetingId);
          void refreshMeetingList();
        }
        if (status.state === 'paused') setInterimMap({});
        if (status.state === 'idle' || status.state === 'error') {
          setInterimMap({});
          void refreshMeetingList();
        }
      })
      .then((u) => (mounted ? unlisteners.push(u) : u()));

    void tauriApi.audio
      .onLevels((levels) => {
        if (!taskModeRef.current) setAudioLevels(levels);
      })
      .then((u) => (mounted ? unlisteners.push(u) : u()));

    void tauriApi.recording
      .onUtterance((ev) => {
        const current = activeMeetingRef.current;
        if (!current || current.id !== ev.meetingId) {
          return;
        }
        const u = ev.utterance;
        setInterimMap((prev) => {
          const next = { ...prev };
          // A reconnected stream has a new task ID. Drop the stale partial on its channel.
          for (const other of Object.values(prev)) {
            if (other.channel === u.channel && (other.id === u.id || other.startMs <= u.startMs))
              delete next[other.id];
          }
          if (!u.isFinal) next[u.id] = u;
          return next;
        });
        if (u.isFinal) {
          setActiveMeeting((prev) => {
            if (!prev || prev.id !== ev.meetingId) return prev;
            const idx = prev.utterances.findIndex((item) => item.id === u.id);
            const nextUtterances =
              idx >= 0
                ? prev.utterances.map((item, i) => (i === idx ? u : item))
                : [...prev.utterances, u];
            return {
              ...prev,
              durationMs: Math.max(prev.durationMs, u.endMs),
              utterances: nextUtterances,
            };
          });
          setMeetings((list) =>
            list.map((m) =>
              m.id === ev.meetingId
                ? {
                    ...m,
                    durationMs: Math.max(m.durationMs, u.endMs),
                    utteranceCount:
                      current.utterances.length +
                      (current.utterances.some((a) => a.id === u.id) ? 0 : 1),
                  }
                : m,
            ),
          );
        }
      })
      .then((u) => (mounted ? unlisteners.push(u) : u()));

    void tauriApi.summary
      .onChunk((chunk) => {
        if (chunk.requestId !== activeSummaryReqRef.current) return;
        if (chunk.delta) {
          setStreamingSummary((prev) => prev + chunk.delta);
        }
        if (chunk.error) {
          setSummaryError(chunk.error);
          setActiveSummaryReqId(null);
          setStreamingSummary('');
        }
        if (chunk.done && chunk.entry) {
          const newEntry = chunk.entry;
          setActiveMeeting((prev) => {
            if (!prev || prev.id !== chunk.meetingId) return prev;
            return {
              ...prev,
              summaries: [newEntry, ...prev.summaries],
            };
          });
          setActiveSummaryReqId(null);
          setStreamingSummary('');
          void refreshMeetingList();
        }
      })
      .then((u) => (mounted ? unlisteners.push(u) : u()));

    void tauriApi.caption
      .onStateChanged((isOpen) => {
        setCaptionOpen(isOpen);
      })
      .then((u) => (mounted ? unlisteners.push(u) : u()));

    return () => {
      mounted = false;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [refreshMeetingList, loadMeeting]);

  useEffect(() => {
    pushCaptions(activeMeeting, interimMap, recordingStatus.state === 'recording');
  }, [activeMeeting, interimMap, recordingStatus.state, pushCaptions]);

  const handleChangeTheme = async (mode: ThemeMode) => {
    setPreviewTheme(null);
    setSettings((prev) => ({ ...prev, theme: mode }));
    try {
      const saved = await tauriApi.settings.setTheme(mode);
      setSettings(saved);
    } catch {
      // keep optimistic UI state
    }
  };

  const handleCreateMeeting = async () => {
    if (recordingBusy) {
      showToast('请先停止当前正在进行的录音记录');
      return;
    }
    const created = await tauriApi.meetings
      .create({
        captureMode,
        recordingMode: 'tingwu',
      })
      .catch((e) => {
        showToast(String(e));
        return null;
      });
    if (!created) return;
    setActiveMeeting(created);
    setPanel('summary');
    setSeek(null);
    setInterimMap({});
    setSummaryError(null);
    await refreshMeetingList();
  };

  const handleSelectMeeting = async (
    id: string,
    atMs?: number | null,
    play = false,
    utteranceId?: string | null,
  ) => {
    if (recordingBusy && recordingStatus.meetingId !== id) {
      showToast('正在记录中，请先停止记录再切换会议');
      return;
    }
    if (activeMeetingRef.current?.id !== id) {
      const loaded = await loadMeeting(id);
      if (!loaded) return;
    }
    openMeetings();
    setSeek(atMs != null ? { id, atMs, play, utteranceId } : null);
  };

  const handleDeleteMeeting = async (id: string) => {
    try {
      await tauriApi.meetings.delete(id);
    } catch (e) {
      showToast(String(e));
      return;
    }
    const list = await refreshMeetingList();
    if (activeMeeting?.id === id) {
      if (list.length > 0) {
        await loadMeeting(list[0].id);
      } else {
        setActiveMeeting(null);
      }
    }
    showToast('已移入回收站');
  };

  const starting = useRef(false);
  const handleStartRecording = async (recordingMode: RecordingMode) => {
    if (starting.current || recordingBusy) return;
    if (recordingMode === 'tingwu') {
      const { accessKeyId, accessKeySecret, appKey } = settings.tingwu;
      if (!accessKeyId.trim() || !accessKeySecret.trim() || !appKey.trim()) {
        setSettingsModal({ open: true, tab: 'tingwu' });
        showToast('请先填写阿里云通义听悟 AccessKey 和 AppKey（或点「模拟演示」体验）');
        return;
      }
    }

    starting.current = true;
    try {
      let target = activeMeeting;
      if (
        !target ||
        target.durationMs > 0 ||
        target.utterances.length > 0 ||
        target.recordingMode === 'import' ||
        Object.values(target.audioFiles).some(Boolean)
      ) {
        target = await tauriApi.meetings.create({
          title:
            recordingMode === 'mock'
              ? `模拟会议演示 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
              : undefined,
          captureMode,
          recordingMode,
        });
        setActiveMeeting(target);
        setInterimMap({});
        await refreshMeetingList();
      }

      await tauriApi.recording.start({
        meetingId: target.id,
        captureMode,
        recordingMode,
      });
    } catch (err) {
      showToast(String(err));
    } finally {
      starting.current = false;
    }
  };

  const handleStopRecording = async () => {
    const res = await tauriApi.recording.stop().catch((e) => {
      showToast(String(e));
      return null;
    });
    if (!res) return;
    if (res.meeting) {
      const saved = res.meeting;
      setActiveMeeting((prev) =>
        prev?.id === saved.id && prev.updatedAt <= saved.updatedAt ? saved : prev,
      );
    }
    setInterimMap({});
    await refreshMeetingList();
  };

  const handleRenameMeeting = async (title: string) => {
    if (!activeMeeting || !title.trim()) return;
    const updated = await tauriApi.meetings.rename(activeMeeting.id, title);
    if (updated) {
      setActiveMeeting(updated);
      await refreshMeetingList();
    }
  };

  const handleRenameSpeaker = async (speakerKey: string, name: string) => {
    if (!activeMeeting) return;
    const updated = await tauriApi.meetings.renameSpeaker(activeMeeting.id, speakerKey, name);
    if (updated) {
      setActiveMeeting(updated);
      showToast(`已将说话人重命名为「${name.trim() || speakerKey}」`);
    }
  };

  const handleUpdateUtterance = async (utteranceId: string, text: string) => {
    if (!activeMeeting || !text) return;
    const updated = await tauriApi.meetings.updateUtterance(activeMeeting.id, utteranceId, text);
    if (updated) {
      setActiveMeeting(updated);
    }
  };

  const handleGenerateSummary = async (templateId: string, customQuestion?: string) => {
    if (!activeMeeting) return;
    if (!settings.llm.apiKey.trim()) {
      setSummaryError('尚未配置 AI 大模型 API Key');
      setSettingsModal({ open: true, tab: 'llm' });
      return;
    }
    setSummaryError(null);
    setStreamingSummary('');
    try {
      const reqId = await tauriApi.summary.generate({
        meetingId: activeMeeting.id,
        templateId,
        customQuestion,
        customPrompt: settings.customPrompt,
      });
      setActiveSummaryReqId(reqId);
    } catch (err) {
      setSummaryError(String(err));
    }
  };

  const handleCancelSummary = async () => {
    if (!activeSummaryReqId) return;
    await tauriApi.summary.cancel(activeSummaryReqId);
    setActiveSummaryReqId(null);
    setStreamingSummary('');
  };

  const handleDeleteSummary = async (summaryId: string) => {
    if (!activeMeeting) return;
    const updated = await tauriApi.meetings.deleteSummary(activeMeeting.id, summaryId);
    if (updated) {
      setActiveMeeting(updated);
      await refreshMeetingList();
    }
  };

  const handleExportMarkdown = async () => {
    if (!activeMeeting) return;
    const res = await tauriApi.meetings.exportMarkdown(activeMeeting.id);
    if (res.ok && res.filePath) {
      showToast(`已导出 Markdown：${res.filePath}`);
    } else if (!res.canceled && res.message) {
      showToast(res.message);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    setPreviewTheme(null);
    const saved = await tauriApi.settings.save(next);
    setSettings(saved);
    setCaptureMode(saved.captureMode);
    showToast('设置已保存');
  };

  const handleToggleAutoScroll = async () => {
    const next = { ...settings, autoScroll: !settings.autoScroll };
    setSettings(next);
    try {
      await tauriApi.settings.save(next);
    } catch (e) {
      setSettings(settings);
      showToast(String(e));
    }
  };

  const updateRecord = useCallback(
    (record: MeetingRecord) => {
      setActiveMeeting((old) =>
        old?.id === record.id && old.updatedAt <= record.updatedAt ? record : old,
      );
      void refreshMeetingList();
    },
    [refreshMeetingList],
  );
  // A checkbox should not cause a full rescan of every transcript or replace
  // newer recording state with a snapshot from a completed task write.
  const updateMeetingTasks = useCallback((record: Pick<MeetingRecord, 'id' | 'todos' | 'updatedAt'>) => {
    setActiveMeeting((old) =>
      old?.id === record.id && old.updatedAt <= record.updatedAt
        ? { ...old, todos: record.todos, updatedAt: record.updatedAt }
        : old,
    );
    setMeetings((list) =>
      list.map((item) =>
        item.id === record.id && item.updatedAt <= record.updatedAt
          ? {
              ...item,
              todos: record.todos,
              todoCount: record.todos.filter((t) => !t.done && t.deletedAt == null).length,
              updatedAt: record.updatedAt,
            }
          : item,
      ),
    );
  }, []);
  const board = useTasks(meetings, updateMeetingTasks, showToast);
  const onReminderOpen = useRef(() => {});
  onReminderOpen.current = () => {
    openTasks();
    board.change(emptyFilters);
    board.toPage('reminders');
  };
  useEffect(() => {
    let live = true;
    const route = async () => {
      if (live && (await tauriApi.reminders.takeRoute())) onReminderOpen.current();
    };
    // The main WebView might have been released to the tray when Open was clicked.
    const sub = listen('reminders:open', route);
    void sub.then(route);
    return () => {
      live = false;
      void sub.then((f) => f());
    };
  }, []);
  const addFromCenter = useCallback(() => {
    const task = newTask();
    task.project = board.filters.project ?? '';
    task.owner = board.filters.owner ?? '';
    if (board.filters.priority !== 'all') task.priority = board.filters.priority;
    if (board.page === 'calendar') task[board.basis] = board.selectedDate;
    else if (board.filters.view === 'today') task[board.basis] = board.today;
    setTaskDraft({ task, chooseSource: true });
  }, [board.filters, board.today, board.selectedDate, board.page, board.basis]);
  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        (document.querySelector('.modal-backdrop') && e.key !== ',')
      )
        return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = taskMode ? taskSearchRef.current : searchInputRef.current;
        input?.focus();
        input?.select();
      } else if (taskMode && mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        addFromCenter();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setPreviewTheme(null);
        setSettingsModal((prev) =>
          prev.open ? { ...prev, open: false } : { open: true, tab: 'tingwu' },
        );
      } else if (e.altKey && !mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void handleToggleCaption();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleCaption, taskMode, addFromCenter]);

  const saveDraft = async (task: Task) => {
    await board.mutate(task);
    if (taskMode) {
      if (!task.id && board.page === 'calendar' && task[board.basis])
        board.selectDate(task[board.basis]);
      if (
        !task.id &&
        (board.page === 'review' ||
          board.page === 'trash' ||
          (board.page === 'reminders' && !task.reminderAt) ||
          (board.page === 'calendar' && !task[board.basis]))
      )
        board.toPage('list');
      const f = board.filters;
      if (
        !task.id &&
        (!taskMatches(task, f) ||
          (f.view !== 'all' && taskBucket(task, board.today, undefined, board.basis) !== f.view))
      )
        board.change(emptyFilters);
    } else if (!task.id && task.meetingId === activeMeetingRef.current?.id) {
      setPanel('tasks');
      setSummaryOpen(true);
    }
    showToast(task.id ? '待办已更新' : '已添加待办');
  };
  const showPanel = (next: Panel) => {
    setPanel(next);
    setSummaryOpen(true);
  };
  const handleImport = useCallback(
    async (path?: string) => {
      try {
        if (
          ['recording', 'paused', 'connecting', 'stopping'].includes(
            (await tauriApi.recording.status()).state,
          )
        ) {
          showToast('请先结束录音再导入');
          return;
        }
        const record = await tauriApi.media.import(path);
        if (record) {
          await refreshMeetingList();
          const status = await tauriApi.recording.status();
          if (status.state === 'idle' || status.state === 'error') {
            setTaskMode(false);
            setActiveMeeting(record);
            setInterimMap({});
            setSeek(null);
            setPanel('summary');
          }
          showToast('已导入本地录音');
        }
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast, refreshMeetingList],
  );
  const handleMark = async (atMs?: number, label = '重点') => {
    if (!activeMeeting) return;
    try {
      if (atMs == null) await tauriApi.recording.mark();
      else updateRecord(await tauriApi.library.bookmark(activeMeeting.id, { id: '', atMs, label }));
      showPanel('bookmarks');
      showToast('已标记重点');
    } catch (e) {
      showToast(String(e));
    }
  };
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    void tauriApi.media.progress().then((progress) => {
      setMedia(progress);
      setMediaLoaded(true);
    });
    const unsub = [
      listen<MeetingRecord>('meeting:updated', (e) => updateRecord(e.payload)),
      listen<MediaProgress | null>('media:progress', (e) => setMedia(e.payload)),
      ...['desktop:notice', 'library:error'].map((ev) =>
        listen<string>(ev, (e) => showToast(e.payload)),
      ),
      getCurrentWindow().onDragDropEvent(({ payload }) => {
        if (payload.type === 'enter') setDragging(true);
        if (payload.type === 'leave' || payload.type === 'drop') setDragging(false);
        if (payload.type === 'drop') {
          if (payload.paths.length !== 1) showToast('每次请导入一个音视频文件');
          else void handleImport(payload.paths[0]);
        }
      }),
    ];
    return () => {
      window.removeEventListener('resize', onResize);
      unsub.forEach((p) => void p.then((fn) => fn()));
    };
  }, [updateRecord, showToast, handleImport]);
  const shownWidth = Math.min(
    summaryWidth,
    Math.max(300, windowWidth - (sidebarOpen ? Math.min(sidebarWidth, windowWidth - 740) : 0) - 464),
  );
  const leftWidth = summaryOpen && !taskMode ? Math.min(sidebarWidth, windowWidth - 740) : sidebarWidth;
  const tingwuConfigured = Boolean(
    settings.tingwu.accessKeyId.trim() &&
      settings.tingwu.accessKeySecret.trim() &&
      settings.tingwu.appKey.trim(),
  );
  const llmConfigured = Boolean(settings.llm.apiKey.trim());

  return (
    <div
      className={`app-shell group/app flex h-screen w-screen overflow-hidden bg-canvas ${resizingSide ? 'resizing cursor-col-resize select-none' : ''}`}
    >
      {sidebarOpen && (
        <>
          <Sidebar
            width={leftWidth}
            updateLabel={updates.notice}
            onTasks={openTasks}
            onMeetings={openMeetings}
            taskCount={board.open}
            taskNavigation={taskMode ? <TaskNavigation board={board} /> : null}
            onTrash={() => setTrash(true)}
            onImport={() => void handleImport()}
            mediaBusy={!!media}
            meetings={meetings}
            activeMeetingId={activeMeeting?.id ?? null}
            recordingMeetingId={recordingBusy ? recordingStatus.meetingId : undefined}
            tingwuConfigured={tingwuConfigured}
            llmConfigured={llmConfigured}
            themeMode={effectiveThemeMode}
            onChangeTheme={handleChangeTheme}
            onSelectMeeting={handleSelectMeeting}
            onCreateMeeting={handleCreateMeeting}
            onDeleteMeeting={handleDeleteMeeting}
            onOpenSettings={(tab = 'tingwu') => setSettingsModal({ open: true, tab })}
            onOpenRecordingsFolder={() => {
              void tauriApi.meetings.openRecordingsFolder();
            }}
            onCollapse={() => setSidebarOpen(false)}
          />
          <div
            className={`pane-resizer ${resizingSide === 'left' ? 'active' : ''}`}
            onMouseDown={() => setResizingSide('left')}
            title="拖动调整侧边栏宽度"
          />
        </>
      )}

      {taskMode ? (
        <TaskCenter
          remindersEnabled={settings.taskReminders}
          board={board}
          sidebarOpen={sidebarOpen}
          expand={() => setSidebarOpen(true)}
          searchRef={taskSearchRef}
          newTask={addFromCenter}
          edit={(task) => setTaskDraft({ task })}
          jump={(task) => {
            if (task.meetingId)
              void handleSelectMeeting(task.meetingId, task.atMs, false, task.sourceUtteranceId);
          }}
          recordingLabel={
            recordingBusy ? (recordingStatus.state === 'paused' ? '已暂停' : '录音中') : ''
          }
          returnToMeeting={openMeetings}
        />
      ) : (
        <>
          <TranscriptView
            onTask={(utterance) => {
              if (activeMeeting)
                setTaskDraft({ task: fromUtterance(activeMeeting, utterance), quote: utterance.text });
            }}
            onUpdate={updateRecord}
            projects={[...new Set(meetings.map((m) => m.project).filter(Boolean))]}
            seek={seek}
            notify={showToast}
            media={media}
            onImport={() => void handleImport()}
            onMark={handleMark}
            onPause={() =>
              void tauriApi.recording
                .pause(recordingStatus.state !== 'paused')
                .catch((e) => showToast(String(e)))
            }
            onTranscribe={async () => {
              if (!activeMeeting) return;
              if (!tingwuConfigured) {
                setSettingsModal({ open: true, tab: 'tingwu' });
                return;
              }
              try {
                const saved = await tauriApi.media.transcribe(activeMeeting.id);
                updateRecord(saved);
                showToast(saved.utterances.length ? '转写完成' : '转写结束，未识别到语音');
              } catch (e) {
                showToast(String(e));
              }
            }}
            meeting={activeMeeting}
            interimUtterances={interimUtterances}
            recordingStatus={recordingStatus}
            recordingElapsedSec={recordingElapsedSec}
            audioLevels={audioLevels}
            captureMode={captureMode}
            captionOpen={captionOpen}
            autoScroll={settings.autoScroll}
            resolvedTheme={resolvedTheme}
            sidebarOpen={sidebarOpen}
            summaryOpen={summaryOpen}
            searchInputRef={searchInputRef}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onToggleSummary={() => setSummaryOpen((v) => !v)}
            onChangeCaptureMode={(mode) => setCaptureMode(mode)}
            onStartRecording={handleStartRecording}
            onStopRecording={handleStopRecording}
            onToggleCaption={handleToggleCaption}
            onToggleAutoScroll={handleToggleAutoScroll}
            onRenameMeeting={handleRenameMeeting}
            onRenameSpeaker={handleRenameSpeaker}
            onUpdateUtterance={handleUpdateUtterance}
            onExportMarkdown={handleExportMarkdown}
            onOpenSettings={() => setSettingsModal({ open: true, tab: 'tingwu' })}
          />

          {summaryOpen && (
            <>
              <div
                className={`pane-resizer ${resizingSide === 'right' ? 'active' : ''}`}
                onMouseDown={() => setResizingSide('right')}
                title="拖动调整 AI 纪要面板宽度"
              />
              <LibraryPanel
                panel={panel}
                setPanel={setPanel}
                width={shownWidth}
                onClose={() => setSummaryOpen(false)}
                onSettings={() => setSettingsModal({ open: true, tab: 'llm' })}
                meeting={activeMeeting}
                onUpdate={updateRecord}
                notify={showToast}
                board={board}
                onCenter={openTasks}
                onEditTask={setTaskDraft}
                onJump={(id, atMs, utteranceId) =>
                  void handleSelectMeeting(id, atMs, panel === 'bookmarks', utteranceId)
                }
              >
                <SummaryPanel
                  meeting={activeMeeting}
                  selectedTemplateId={selectedTemplateId}
                  streamingText={streamingSummary}
                  isGenerating={Boolean(activeSummaryReqId)}
                  summaryError={summaryError}
                  hasCustomPrompt={Boolean(settings.customPrompt.trim())}
                  onSelectTemplate={setSelectedTemplateId}
                  onGenerate={handleGenerateSummary}
                  onCancel={handleCancelSummary}
                  onDeleteSummary={handleDeleteSummary}
                  onOpenSettings={() => setSettingsModal({ open: true, tab: 'llm' })}
                />
              </LibraryPanel>
            </>
          )}
        </>
      )}
      {taskDraft && (
        <TaskEditor
          draft={taskDraft}
          remindersEnabled={settings.taskReminders}
          meetings={meetings}
          projects={board.projects}
          owners={board.owners}
          save={saveDraft}
          close={() => setTaskDraft(null)}
        />
      )}
      {settingsModal.open && (
        <SettingsModal
          settings={settings}
          initialTab={settingsModal.tab}
          updates={updates}
          onPreviewTheme={(mode) => setPreviewTheme(mode)}
          onSave={handleSaveSettings}
          onClose={() => {
            setPreviewTheme(null);
            setSettingsModal((prev) => ({ ...prev, open: false }));
          }}
        />
      )}

      {trash && (
        <Recovery
          onClose={() => setTrash(false)}
          notify={showToast}
          onRestore={(record) => {
            void refreshMeetingList();
            if (!recordingBusy) {
              setActiveMeeting(record);
              setInterimMap({});
            }
            setTrash(false);
          }}
        />
      )}
      {dragging && (
        <div className="drop-zone pointer-events-none fixed inset-5 z-[1200] grid place-items-center rounded-2xl border-2 border-dashed border-focus bg-canvas text-lg font-semibold text-brand-fg">
          松开以导入本地音视频
        </div>
      )}
      {toast && !settingsModal.open && !trash && (
        <div
          className="toast-banner pointer-events-none fixed bottom-5 left-1/2 z-[200] max-h-[30vh] max-w-[min(660px,80vw)] -translate-x-1/2 overflow-auto rounded-xl border border-brand-border bg-toast px-4 py-2 text-[13px] wrap-anywhere text-slate-50 shadow-lg group-has-[.playback]/app:bottom-24"
          role="status"
          aria-live="polite"
        >
          {toast}
        </div>
      )}
    </div>
  );
};
