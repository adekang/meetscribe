export type CaptureMode = 'dual' | 'mixed' | 'system-only';
export type AudioChannel = 'system' | 'mic';
export type RecordingMode = 'tingwu' | 'mock' | 'import';
export type SourceLanguage = 'cn' | 'fspk' | 'en' | 'yue' | 'ja' | 'multilingual';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface TingwuSettings {
  accessKeyId: string;
  accessKeySecret: string;
  appKey: string;
  region: string;
  sourceLanguage: SourceLanguage;
  diarizationEnabled: boolean;
  speakerCount: number;
  phraseId: string;
}

export interface LlmSettings {
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
}

export interface AppSettings {
  tingwu: TingwuSettings;
  llm: LlmSettings;
  captureMode: CaptureMode;
  systemDeviceName: string;
  micDeviceName: string;
  saveLocalAudio: boolean;
  recordingsDir: string;
  autoScroll: boolean;
  defaultTemplateId: string;
  customPrompt: string;
  micSilenceGateEnabled: boolean;
  theme: ThemeMode;
  minimizeToTray: boolean;
  autoStart: boolean;
  autoCheckUpdates: boolean;
  taskReminders: boolean;
  quietWhileRecording: boolean;
  hideReminderText: boolean;
  globalShortcuts: boolean;
  shortcutShift: boolean;
  autoTitle: boolean;
  meetingDetection: boolean;
}

export interface AudioDeviceInfo {
  name: string;
  isDefault: boolean;
}

export interface AudioDeviceList {
  outputs: AudioDeviceInfo[];
  inputs: AudioDeviceInfo[];
}

export interface AudioLevelsEvent {
  system: number;
  mic: number;
}

export interface TranscriptUtterance {
  id: string;
  channel: AudioChannel;
  speakerKey: string;
  text: string;
  startMs: number;
  endMs: number;
  isFinal: boolean;
  createdAt: number;
}

export interface SummaryEntry {
  id: string;
  templateId: string;
  templateName: string;
  promptLabel: string;
  content: string;
  createdAt: number;
  model: string;
}

export interface AudioFiles {
  systemWav?: string;
  micWav?: string;
  mixedWav?: string;
}

export interface MeetingRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationMs: number;
  captureMode: CaptureMode;
  recordingMode: RecordingMode;
  speakerNames: Record<string, string>;
  utterances: TranscriptUtterance[];
  summaries: SummaryEntry[];
  audioFiles: AudioFiles;
  project: string;
  bookmarks: Bookmark[];
  todos: Todo[];
  gaps: { channel: string; startMs: number; endMs: number }[];
}

export interface MeetingListItem {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationMs: number;
  utteranceCount: number;
  summaryCount: number;
  project: string;
  todoCount: number;
  todos: Todo[];
  recordingMode: RecordingMode;
}

export interface RecordingStartRequest {
  meetingId: string;
  captureMode: CaptureMode;
  recordingMode: RecordingMode;
}

export interface RecordingStatusEvent {
  state: 'idle' | 'connecting' | 'recording' | 'paused' | 'stopping' | 'error';
  meetingId?: string;
  message?: string;
  activeChannels?: AudioChannel[];
  startedAtMs?: number;
}

export interface TranscriptStreamEvent {
  meetingId: string;
  utterance: TranscriptUtterance;
}

export interface SummaryTemplate {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
}

export interface SummaryStreamChunk {
  requestId: string;
  meetingId: string;
  delta?: string;
  done?: boolean;
  error?: string;
  entry?: SummaryEntry;
}

export interface CaptionLine {
  id: string;
  speakerName: string;
  speakerKey: string;
  text: string;
  isFinal: boolean;
}

export interface CaptionPayload {
  lines: CaptionLine[];
  isRecording: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
}

export interface ExportResult {
  ok: boolean;
  filePath?: string;
  canceled?: boolean;
  message?: string;
}

export interface Bookmark {
  id: string;
  atMs: number;
  label: string;
}
export type Priority = 'none' | 'low' | 'medium' | 'high';
export type Frequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';
export interface RepeatRule {
  frequency: Frequency;
  interval: number;
  until: string;
  anchorDay: number;
}
export interface Subtask {
  id: string;
  text: string;
  done: boolean;
}
export type ReviewPeriod = 'day' | 'week';
export interface TaskReview {
  rating: number;
  notes: string;
  nextSteps: string;
}
export type TaskPage = 'list' | 'calendar' | 'review' | 'trash' | 'reminders';
export type DateBasis = 'dueDate' | 'plannedDate';
export type CalendarMode = 'month' | 'week';

export interface Todo {
  id: string;
  text: string;
  owner: string;
  dueDate: string;
  plannedDate: string;
  reminderAt: number | null;
  snoozedUntil: number | null;
  remindedAt: number | null;
  deletedAt: number | null;
  done: boolean;
  atMs: number | null;
  priority: Priority;
  sourceUtteranceId: string | null;
  completedAt: number | null;
  createdAt: number | null;
  subtasks: Subtask[];
  repeat: RepeatRule | null;
  nextOccurrenceId: string | null;
}
export interface PersonalTodo extends Todo {
  project: string;
}
export interface Task extends PersonalTodo {
  meetingId: string | null;
  meetingTitle: string;
}
export interface SearchHit {
  id: string;
  snippet: string;
  atMs: number | null;
}
export interface MediaProgress {
  id: string;
  label: string;
  percent: number;
}
export interface Seek {
  id: string;
  atMs: number;
  play: boolean;
  utteranceId?: string | null;
}

export interface UpdateStatus {
  currentVersion: string;
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'installing'
    | 'error';
  version?: string | null;
  notes?: string | null;
  downloaded: number;
  total?: number | null;
  error?: string | null;
  checkedAt?: number | null;
}
