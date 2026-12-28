import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppSettings,
  Bookmark,
  Todo,
  PersonalTodo,
  RepeatRule,
  ReviewPeriod,
  TaskReview,
  SearchHit,
  MediaProgress,
  AudioDeviceList,
  AudioLevelsEvent,
  CaptionPayload,
  CaptureMode,
  ConnectionTestResult,
  ExportResult,
  MeetingListItem,
  MeetingRecord,
  RecordingMode,
  RecordingStartRequest,
  RecordingStatusEvent,
  SummaryStreamChunk,
  ThemeMode,
  TranscriptStreamEvent,
  UpdateStatus,
} from '../shared/types';

export const tauriApi = {
  updates: {
    status: () => invoke<UpdateStatus>('update_status'),
    check: () => invoke<UpdateStatus>('check_update'),
    download: (version: string) => invoke<UpdateStatus>('download_update', { version }),
    install: (version: string) => invoke<UpdateStatus>('install_update', { version }),
    onStatus: (cb: (status: UpdateStatus) => void) =>
      listen<UpdateStatus>('update:status', ({ payload }) => cb(payload)),
  },
  settings: {
    get: () => invoke<AppSettings>('get_settings'),
    save: (settings: AppSettings) => invoke<AppSettings>('save_settings', { settings }),
    setTheme: (theme: ThemeMode) => invoke<AppSettings>('set_theme_mode', { theme }),
    onThemeChanged: (cb: (theme: ThemeMode) => void): Promise<UnlistenFn> =>
      listen<ThemeMode>('theme:changed', (e) => cb(e.payload)),
    testTingwu: (tingwu: AppSettings['tingwu']) =>
      invoke<ConnectionTestResult>('test_tingwu', { tingwu }),
    testLlm: (llm: AppSettings['llm']) => invoke<ConnectionTestResult>('test_llm', { llm }),
  },
  audio: {
    listDevices: () => invoke<AudioDeviceList>('get_audio_devices'),
    onLevels: (cb: (levels: AudioLevelsEvent) => void): Promise<UnlistenFn> =>
      listen<AudioLevelsEvent>('audio:levels', (e) => cb(e.payload)),
  },
  meetings: {
    list: () => invoke<MeetingListItem[]>('list_meetings'),
    get: (id: string) => invoke<MeetingRecord | null>('get_meeting', { id }),
    create: (params?: { title?: string; captureMode?: CaptureMode; recordingMode?: RecordingMode }) =>
      invoke<MeetingRecord>('create_meeting', {
        title: params?.title ?? null,
        captureMode: params?.captureMode ?? null,
        recordingMode: params?.recordingMode ?? null,
      }),
    delete: (id: string) => invoke<void>('delete_meeting', { id }),
    rename: (id: string, title: string) => invoke<MeetingRecord | null>('rename_meeting', { id, title }),
    renameSpeaker: (id: string, speakerKey: string, displayName: string) =>
      invoke<MeetingRecord | null>('rename_speaker', { id, speakerKey, displayName }),
    updateUtterance: (id: string, utteranceId: string, text: string) =>
      invoke<MeetingRecord | null>('update_utterance', { id, utteranceId, text }),
    deleteSummary: (id: string, summaryId: string) =>
      invoke<MeetingRecord | null>('delete_summary', { id, summaryId }),
    exportMarkdown: (id: string) => invoke<ExportResult>('export_markdown', { id }),
    getDefaultRecordingsDir: () => invoke<string>('get_default_recordings_dir'),
    pickRecordingsDir: (initialDir?: string) =>
      invoke<string | null>('pick_recordings_dir', { initialDir: initialDir ?? null }),
    openRecordingsFolder: (customDir?: string) =>
      invoke<string>('open_recordings_folder', { customDir: customDir ?? null }),
  },
  reminders: {
    popup: () =>
      invoke<{ title: string | null; count: number; at: number; theme: ThemeMode } | null>(
        'reminder_popup',
      ),
    action: (action: 'close' | 'snooze' | 'open') => invoke<void>('reminder_action', { action }),
    takeRoute: () => invoke<boolean>('take_reminder_route'),
  },
  planner: {
    nextDue: (dueDate: string, repeat: RepeatRule) =>
      invoke<string | null>('preview_next_due', { schedule: { dueDate, repeat } }),
    project: (
      schedules: { dueDate: string; plannedDate: string; repeat: RepeatRule }[],
      from: string,
      to: string,
    ) => invoke<string[][]>('project_occurrences', { schedules, from, to }),
    review: (period: ReviewPeriod, date: string) =>
      invoke<{ review: TaskReview; days: [string, TaskReview][] }>('get_task_review', { period, date }),
    saveReview: (period: ReviewPeriod, date: string, review: TaskReview) =>
      invoke<TaskReview>('save_task_review', { period, date, review }),
  },
  library: {
    trash: () => invoke<MeetingListItem[]>('list_trash'),
    restore: (id: string) => invoke<MeetingRecord>('restore_meeting', { id }),
    purge: (id: string) => invoke<void>('purge_meeting', { id, confirm: true }),
    project: (id: string, project: string) => invoke<MeetingRecord>('set_project', { id, project }),
    search: (query: string) => invoke<SearchHit[]>('search_meetings', { query }),
    bookmark: (id: string, bookmark: Bookmark) =>
      invoke<MeetingRecord>('save_bookmark', { id, bookmark }),
    removeBookmark: (id: string, bookmarkId: string) =>
      invoke<MeetingRecord>('delete_bookmark', { id, bookmarkId }),
    todo: (id: string, todo: Todo) => invoke<MeetingRecord>('save_todo', { id, todo }),
    removeTodo: (id: string, todoId: string) => invoke<MeetingRecord>('delete_todo', { id, todoId }),
    recycle: (id: string, todoId: string, action: 'restore' | 'purge') =>
      invoke<MeetingRecord>('recycle_todo', { id, todoId, action, confirm: action === 'purge' }),
    recyclePersonal: (todoId: string, action: 'restore' | 'purge') =>
      invoke<PersonalTodo[]>('recycle_personal_todo', { todoId, action, confirm: action === 'purge' }),
    personal: () => invoke<PersonalTodo[]>('list_personal_todos'),
    savePersonal: (task: PersonalTodo) => invoke<PersonalTodo[]>('save_personal_todo', { task }),
    deletePersonal: (todoId: string) => invoke<PersonalTodo[]>('delete_personal_todo', { todoId }),
    extract: (id: string) => invoke<MeetingRecord>('extract_todos', { id }),
    title: (id: string) => invoke<MeetingRecord>('generate_title', { id }),
  },
  media: {
    import: (path?: string) => invoke<MeetingRecord | null>('import_media', { path: path ?? null }),
    transcribe: (id: string) => invoke<MeetingRecord>('transcribe_gaps', { id }),
    progress: () => invoke<MediaProgress | null>('media_progress'),
    cancel: () => invoke<void>('cancel_media'),
  },
  recording: {
    pause: (paused: boolean) => invoke<RecordingStatusEvent>('pause_recording', { paused }),
    mark: () => invoke<void>('mark_recording'),
    status: () => invoke<RecordingStatusEvent>('get_recording_status'),
    start: (request: RecordingStartRequest) =>
      invoke<RecordingStatusEvent>('start_recording', { request }),
    stop: () =>
      invoke<{ meetingId: string | null; durationMs: number; meeting: MeetingRecord | null }>(
        'stop_recording',
      ),
    onStatus: (cb: (status: RecordingStatusEvent) => void): Promise<UnlistenFn> =>
      listen<RecordingStatusEvent>('recording:status', (e) => cb(e.payload)),
    onUtterance: (cb: (event: TranscriptStreamEvent) => void): Promise<UnlistenFn> =>
      listen<TranscriptStreamEvent>('transcript:utterance', (e) => cb(e.payload)),
  },
  summary: {
    generate: (params: {
      meetingId: string;
      templateId: string;
      customQuestion?: string;
      customPrompt?: string;
    }) =>
      invoke<string>('generate_summary', {
        meetingId: params.meetingId,
        templateId: params.templateId,
        customQuestion: params.customQuestion ?? null,
        customPrompt: params.customPrompt ?? null,
      }),
    cancel: (requestId: string) => invoke<boolean>('cancel_summary', { requestId }),
    onChunk: (cb: (chunk: SummaryStreamChunk) => void): Promise<UnlistenFn> =>
      listen<SummaryStreamChunk>('summary:chunk', (e) => cb(e.payload)),
  },
  caption: {
    toggle: (forceOpen?: boolean) =>
      invoke<boolean>('toggle_caption_window', { forceOpen: forceOpen ?? null }),
    close: () => invoke<boolean>('close_caption_window'),
    setAlwaysOnTop: (alwaysOnTop: boolean) =>
      invoke<boolean>('set_caption_always_on_top', { alwaysOnTop }),
    isOpen: () => invoke<boolean>('is_caption_open'),
    push: (payload: CaptionPayload) => invoke<void>('push_caption', { payload }),
    getLast: () => invoke<CaptionPayload>('get_last_caption'),
    onUpdate: (cb: (payload: CaptionPayload) => void): Promise<UnlistenFn> =>
      listen<CaptionPayload>('caption:update', (e) => cb(e.payload)),
    onStateChanged: (cb: (isOpen: boolean) => void): Promise<UnlistenFn> =>
      listen<boolean>('caption:stateChanged', (e) => cb(e.payload)),
  },
};
