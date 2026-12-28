use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TingwuSettings {
    #[serde(default)]
    pub access_key_id: String,
    #[serde(default)]
    pub access_key_secret: String,
    #[serde(default)]
    pub app_key: String,
    #[serde(default = "default_region")]
    pub region: String,
    #[serde(default = "default_language")]
    pub source_language: String,
    #[serde(default = "default_true")]
    pub diarization_enabled: bool,
    #[serde(default)]
    pub speaker_count: u32,
    #[serde(default)]
    pub phrase_id: String,
}

fn default_region() -> String {
    "cn-beijing".to_string()
}

fn default_language() -> String {
    "fspk".to_string()
}

fn default_true() -> bool {
    true
}

fn default_capture_mode() -> String {
    "dual".to_string()
}

fn default_theme() -> String {
    "system".to_string()
}

fn default_template_id() -> String {
    "standard".to_string()
}

fn default_provider_name() -> String {
    "DeepSeek 官方".to_string()
}

fn default_llm_base_url() -> String {
    "https://api.deepseek.com/v1".to_string()
}

fn default_llm_model() -> String {
    "deepseek-chat".to_string()
}

fn default_temperature() -> f32 {
    0.3
}

impl Default for TingwuSettings {
    fn default() -> Self {
        Self {
            access_key_id: String::new(),
            access_key_secret: String::new(),
            app_key: String::new(),
            region: default_region(),
            source_language: default_language(),
            diarization_enabled: true,
            speaker_count: 0,
            phrase_id: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmSettings {
    #[serde(default = "default_provider_name")]
    pub provider_name: String,
    #[serde(default = "default_llm_base_url")]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_llm_model")]
    pub model: String,
    #[serde(default = "default_temperature")]
    pub temperature: f32,
}

impl Default for LlmSettings {
    fn default() -> Self {
        Self {
            provider_name: default_provider_name(),
            base_url: default_llm_base_url(),
            api_key: String::new(),
            model: default_llm_model(),
            temperature: default_temperature(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub tingwu: TingwuSettings,
    #[serde(default)]
    pub llm: LlmSettings,
    #[serde(default = "default_capture_mode")]
    pub capture_mode: String,
    #[serde(default)]
    pub system_device_name: String,
    #[serde(default)]
    pub mic_device_name: String,
    #[serde(default = "default_true")]
    pub save_local_audio: bool,
    #[serde(default)]
    pub recordings_dir: String,
    #[serde(default = "default_true")]
    pub auto_scroll: bool,
    #[serde(default = "default_template_id")]
    pub default_template_id: String,
    #[serde(default)]
    pub custom_prompt: String,
    #[serde(default)]
    pub mic_silence_gate_enabled: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub auto_title: bool,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub meeting_detection: bool,
    #[serde(default)]
    pub global_shortcuts: bool,
    #[serde(default)]
    pub shortcut_shift: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default = "default_true")]
    pub task_reminders: bool,
    #[serde(default = "default_true")]
    pub quiet_while_recording: bool,
    #[serde(default)]
    pub hide_reminder_text: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            tingwu: TingwuSettings::default(),
            llm: LlmSettings::default(),
            capture_mode: default_capture_mode(),
            system_device_name: String::new(),
            mic_device_name: String::new(),
            save_local_audio: true,
            recordings_dir: String::new(),
            auto_scroll: true,
            default_template_id: default_template_id(),
            custom_prompt: String::new(),
            mic_silence_gate_enabled: false,
            theme: default_theme(),
            minimize_to_tray: true,
            auto_title: false,
            auto_start: false,
            meeting_detection: false,
            global_shortcuts: false,
            shortcut_shift: false,
            auto_check_updates: true,
            task_reminders: true,
            quiet_while_recording: true,
            hide_reminder_text: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceList {
    pub outputs: Vec<AudioDeviceInfo>,
    pub inputs: Vec<AudioDeviceInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLevelsEvent {
    pub system: f32,
    pub mic: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptUtterance {
    pub id: String,
    pub channel: String,
    pub speaker_key: String,
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub is_final: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryEntry {
    pub id: String,
    pub template_id: String,
    pub template_name: String,
    pub prompt_label: String,
    pub content: String,
    pub created_at: i64,
    pub model: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFiles {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub system_wav: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mic_wav: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mixed_wav: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptionGap {
    pub channel: String,
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    #[serde(default)]
    pub id: String,
    pub at_ms: u64,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    #[default]
    None,
    Low,
    Medium,
    High,
}

impl Priority {
    pub fn label(self) -> Option<&'static str> {
        match self {
            Self::None => None,
            Self::Low => Some("低"),
            Self::Medium => Some("中"),
            Self::High => Some("高"),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Frequency {
    Daily,
    Weekdays,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatRule {
    pub frequency: Frequency,
    pub interval: u32,
    #[serde(default)]
    pub until: String,
    // Keep January 31 → February 28 → March 31 on the original day of month.
    #[serde(default)]
    pub anchor_day: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Subtask {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub closed_with_parent: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TaskReview {
    pub rating: u8,
    pub notes: String,
    pub next_steps: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Todo {
    pub id: String,
    pub text: String,
    pub owner: String,
    pub due_date: String,
    pub planned_date: String,
    pub reminder_at: Option<i64>,
    // These fields are set only by the native task lifecycle and reminder service.
    pub reminded_at: Option<i64>,
    pub snoozed_until: Option<i64>,
    pub deleted_at: Option<i64>,
    pub done: bool,
    pub at_ms: Option<u64>,
    pub priority: Priority,
    pub source_utterance_id: Option<String>,
    pub completed_at: Option<i64>,
    pub created_at: Option<i64>,
    pub subtasks: Vec<Subtask>,
    pub repeat: Option<RepeatRule>,
    pub next_occurrence_id: Option<String>,
    pub spawned_from: Option<String>,
}

/// A standalone task has its own project. Meeting tasks always inherit theirs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonalTodo {
    pub project: String,
    #[serde(flatten)]
    pub todo: Todo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingRecord {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub duration_ms: u64,
    pub capture_mode: String,
    pub recording_mode: String,
    pub speaker_names: HashMap<String, String>,
    pub utterances: Vec<TranscriptUtterance>,
    pub summaries: Vec<SummaryEntry>,
    pub audio_files: AudioFiles,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub bookmarks: Vec<Bookmark>,
    #[serde(default)]
    pub todos: Vec<Todo>,
    #[serde(default)]
    pub gaps: Vec<TranscriptionGap>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingListItem {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub duration_ms: u64,
    pub utterance_count: usize,
    pub summary_count: usize,
    pub recording_mode: String,
    pub project: String,
    pub todo_count: usize,
    pub todos: Vec<Todo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStartRequest {
    pub meeting_id: String,
    pub capture_mode: String,
    pub recording_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatusEvent {
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meeting_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_channels: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptStreamEvent {
    pub meeting_id: String,
    pub utterance: TranscriptUtterance,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryStreamChunk {
    pub request_id: String,
    pub meeting_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry: Option<SummaryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionLine {
    pub id: String,
    pub speaker_name: String,
    pub speaker_key: String,
    pub text: String,
    pub is_final: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionPayload {
    pub lines: Vec<CaptionLine>,
    pub is_recording: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canceled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopRecordingResult {
    pub meeting_id: Option<String>,
    pub duration_ms: u64,
    pub meeting: Option<MeetingRecord>,
}
