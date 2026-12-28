mod audio;
mod desktop;
mod library;
mod llm;
mod media;
mod mock;
mod models;
mod planner;
mod reminders;
mod session;
mod storage;
mod tingwu;
mod updates;

use crate::audio::list_audio_devices;
use crate::llm::{stream_meeting_summary, test_llm_connection};
use crate::models::{
    AppSettings, AudioDeviceList, CaptionPayload, ConnectionTestResult, ExportResult, LlmSettings,
    MeetingListItem, MeetingRecord, RecordingStartRequest, RecordingStatusEvent,
    StopRecordingResult, SummaryStreamChunk, TingwuSettings,
};
use crate::session::RecordingSessionManager;
use crate::storage::{export_meeting_markdown, MeetingStore, SettingsStore};
use crate::tingwu::test_tingwu_connection;
use std::collections::HashMap;
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, State, Theme, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use uuid::Uuid;

struct AppState {
    reminders: reminders::Hub,
    tasks: Arc<tokio::sync::RwLock<()>>,
    operations: tokio::sync::Mutex<()>,
    media: media::Jobs,
    settings_store: Arc<SettingsStore>,
    meeting_store: Arc<MeetingStore>,
    session_manager: Arc<RecordingSessionManager>,
    active_summaries: Arc<Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>>,
    last_caption: Arc<Mutex<CaptionPayload>>,
    is_quitting: Arc<AtomicBool>,
}

impl AppState {
    // Owned read permits live as long as background jobs, even after the main WebView closes.
    fn task_permit(&self) -> Result<tokio::sync::OwnedRwLockReadGuard<()>, String> {
        let permit = self
            .tasks
            .clone()
            .try_read_owned()
            .map_err(|_| "正在安装更新")?;
        if self.is_quitting.load(Ordering::SeqCst) {
            return Err("应用正在退出".into());
        }
        Ok(permit)
    }
}

#[cfg(target_os = "windows")]
fn trim_process_working_set() {
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn SetProcessWorkingSetSize(hProcess: isize, min: usize, max: usize) -> i32;
    }
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_process_working_set() {}

fn attach_main_window_close_handler(
    main_win: &tauri::WebviewWindow,
    app_handle: AppHandle,
    settings_store: Arc<SettingsStore>,
    session_manager: Arc<RecordingSessionManager>,
    is_quitting: Arc<AtomicBool>,
) {
    main_win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if !is_quitting.load(Ordering::SeqCst) && settings_store.get().minimize_to_tray {
                // Allow main WebView window to close & release all WebView2 child processes (~270MB -> ~10MB)
                // while Rust backend + system tray + any active recording keep running seamlessly!
                tauri::async_runtime::spawn(async {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                    trim_process_working_set();
                });
            } else {
                api.prevent_close();
                trigger_graceful_quit(
                    app_handle.clone(),
                    Arc::clone(&session_manager),
                    Arc::clone(&is_quitting),
                );
            }
        }
    });
}

fn show_or_recreate_main_window(
    app: &AppHandle,
    settings_store: Arc<SettingsStore>,
    session_manager: Arc<RecordingSessionManager>,
    is_quitting: Arc<AtomicBool>,
) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        return;
    }

    // Must build WebView2 window on a background async task to avoid wry#583 deadlock on Windows
    let ah = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(main_win) = ah.get_webview_window("main") {
            let _ = main_win.unminimize();
            let _ = main_win.show();
            let _ = main_win.set_focus();
            return;
        }
        if let Ok(win) =
            WebviewWindowBuilder::new(&ah, "main", WebviewUrl::App("index.html".into()))
                .title("MeetScribe · 实时会议逐字稿 & AI 纪要")
                .inner_size(1340.0, 840.0)
                .min_inner_size(1000.0, 660.0)
                .resizable(true)
                .center()
                .decorations(true)
                .focused(true)
                .build()
        {
            apply_native_window_theme(&ah, &settings_store.get().theme);
            attach_main_window_close_handler(
                &win,
                ah.clone(),
                Arc::clone(&settings_store),
                Arc::clone(&session_manager),
                Arc::clone(&is_quitting),
            );
            let _ = win.set_focus();
        }
    });
}

fn open_dir_in_explorer(dir: &std::path::Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("打开文件夹失败: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("open").arg(dir).spawn();
    }
    Ok(())
}

fn toggle_caption_internal(
    app: &AppHandle,
    last_caption: &Arc<Mutex<CaptionPayload>>,
    force_open: Option<bool>,
) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("caption") {
        if force_open == Some(true) {
            let _ = win.show();
            let _ = win.set_focus();
            return Ok(true);
        }
        let _ = win.close();
        let _ = app.emit("caption:stateChanged", false);
        return Ok(false);
    }

    if force_open == Some(false) {
        return Ok(false);
    }

    let win = WebviewWindowBuilder::new(
        app,
        "caption",
        WebviewUrl::App("index.html?view=caption#caption".into()),
    )
    .title("MeetScribe 悬浮字幕")
    .inner_size(820.0, 168.0)
    .min_inner_size(460.0, 118.0)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .focused(true)
    .resizable(true)
    .skip_taskbar(false)
    .build()
    .map_err(|e| format!("创建悬浮字幕窗失败: {e}"))?;

    if let Ok(Some(monitor)) = win.primary_monitor() {
        let size = monitor.size();
        let pos = monitor.position();
        let scale = monitor.scale_factor();
        let win_w = (820.0 * scale) as i32;
        let win_h = (168.0 * scale) as i32;
        let x = pos.x + ((size.width as i32 - win_w) / 2);
        let y = pos.y + size.height as i32 - win_h - (64.0 * scale) as i32;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }

    let _ = win.set_focus();

    let app_close = app.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let _ = app_close.emit("caption:stateChanged", false);
        }
    });

    if let Ok(payload) = last_caption.lock() {
        let _ = win.emit("caption:update", payload.clone());
    }

    let _ = app.emit("caption:stateChanged", true);
    Ok(true)
}

fn trigger_graceful_quit(
    app: AppHandle,
    session_manager: Arc<RecordingSessionManager>,
    is_quitting: Arc<AtomicBool>,
) {
    if is_quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(cap) = app.get_webview_window("caption") {
        let _ = cap.close();
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.hide();
    }
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        state.media.stop();
        let _guard = state.operations.lock().await;
        let _ = session_manager.stop().await;
        state.media.wait_for_shutdown().await;
        app.exit(0);
    });
}

fn apply_native_window_theme(app: &AppHandle, theme_mode: &str) {
    let tauri_theme = match theme_mode {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None, // Follow OS system theme
    };
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.set_theme(tauri_theme);
    }
    let _ = app.emit("theme:changed", theme_mode.to_string());
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.settings_store.get()
}

#[tauri::command]
async fn save_settings(app: AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let saved = desktop::save_settings(&app, settings)?;
    app.state::<AppState>().reminders.wake();
    apply_native_window_theme(&app, &saved.theme);
    Ok(saved)
}

#[tauri::command]
fn set_theme_mode(
    app: AppHandle,
    state: State<'_, AppState>,
    theme: String,
) -> Result<AppSettings, String> {
    let normalized = match theme.as_str() {
        "light" | "dark" | "system" => theme,
        _ => "system".to_string(),
    };
    let mut current = state.settings_store.get();
    current.theme = normalized;
    let saved = state.settings_store.save(current)?;
    apply_native_window_theme(&app, &saved.theme);
    Ok(saved)
}

#[tauri::command]
async fn test_tingwu(tingwu: TingwuSettings) -> ConnectionTestResult {
    test_tingwu_connection(&tingwu).await
}

#[tauri::command]
async fn test_llm(llm: LlmSettings) -> ConnectionTestResult {
    test_llm_connection(&llm).await
}

#[tauri::command]
fn get_audio_devices() -> AudioDeviceList {
    list_audio_devices()
}

#[tauri::command]
async fn list_meetings(state: State<'_, AppState>) -> Result<Vec<MeetingListItem>, String> {
    let store = state.meeting_store.clone();
    tauri::async_runtime::spawn_blocking(move || store.list())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_meeting(state: State<'_, AppState>, id: String) -> Option<MeetingRecord> {
    state.meeting_store.get(&id)
}

#[tauri::command]
fn create_meeting(
    state: State<'_, AppState>,
    title: Option<String>,
    capture_mode: Option<String>,
    recording_mode: Option<String>,
) -> Result<MeetingRecord, String> {
    state
        .meeting_store
        .create(title, capture_mode, recording_mode)
}

#[tauri::command]
async fn delete_meeting(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let _guard = state.operations.lock().await;
    let status = state.session_manager.get_status();
    if (busy(&status) && status.meeting_id.as_ref() == Some(&id)) || state.media.active(&id) {
        return Err("请先停止这场会议的录音或转写".into());
    }
    state
        .meeting_store
        .delete(&id)
        .inspect(|_| state.reminders.changed(Some(&id)))
}

#[tauri::command]
fn rename_meeting(state: State<'_, AppState>, id: String, title: String) -> Option<MeetingRecord> {
    state.meeting_store.rename(&id, title)
}

#[tauri::command]
fn rename_speaker(
    state: State<'_, AppState>,
    id: String,
    speaker_key: String,
    display_name: String,
) -> Option<MeetingRecord> {
    state
        .meeting_store
        .rename_speaker(&id, speaker_key, display_name)
}

#[tauri::command]
fn update_utterance(
    state: State<'_, AppState>,
    id: String,
    utterance_id: String,
    text: String,
) -> Option<MeetingRecord> {
    state
        .meeting_store
        .update_utterance(&id, utterance_id, text)
}

#[tauri::command]
fn delete_summary(
    state: State<'_, AppState>,
    id: String,
    summary_id: String,
) -> Option<MeetingRecord> {
    state.meeting_store.delete_summary(&id, &summary_id)
}

#[tauri::command]
async fn export_markdown(state: State<'_, AppState>, id: String) -> Result<ExportResult, String> {
    let _permit = state.task_permit()?;
    let Some(meeting) = state.meeting_store.get(&id) else {
        return Ok(ExportResult {
            ok: false,
            file_path: None,
            canceled: None,
            message: Some("会议记录不存在".to_string()),
        });
    };

    let safe_name: String = meeting
        .title
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();

    let content = export_meeting_markdown(&meeting);

    let picked = rfd::AsyncFileDialog::new()
        .set_title("导出会议逐字稿与 AI 纪要 (Markdown)")
        .set_file_name(format!("{safe_name}.md"))
        .add_filter("Markdown 文档", &["md"])
        .add_filter("纯文本", &["txt"])
        .save_file()
        .await;

    let Some(file_handle) = picked else {
        return Ok(ExportResult {
            ok: false,
            file_path: None,
            canceled: Some(true),
            message: None,
        });
    };

    let path = file_handle.path().to_path_buf();
    match fs::write(&path, content) {
        Ok(()) => Ok(ExportResult {
            ok: true,
            file_path: Some(path.to_string_lossy().to_string()),
            canceled: None,
            message: None,
        }),
        Err(e) => Ok(ExportResult {
            ok: false,
            file_path: None,
            canceled: None,
            message: Some(format!("写入文件失败: {e}")),
        }),
    }
}

#[tauri::command]
fn get_default_recordings_dir(state: State<'_, AppState>) -> String {
    state
        .meeting_store
        .recordings_dir
        .to_string_lossy()
        .to_string()
}

#[tauri::command]
async fn pick_recordings_dir(initial_dir: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("选择本地 WAV 录音保存目录");
    if let Some(dir) = initial_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let p = std::path::Path::new(dir);
        if p.exists() {
            dialog = dialog.set_directory(p);
        }
    }
    let picked = dialog.pick_folder().await;
    Ok(picked.map(|h| h.path().to_string_lossy().to_string()))
}

#[tauri::command]
fn open_recordings_folder(
    state: State<'_, AppState>,
    custom_dir: Option<String>,
) -> Result<String, String> {
    let target = custom_dir.unwrap_or_else(|| state.settings_store.get().recordings_dir);
    let dir = state.meeting_store.resolve_recordings_dir(&target);
    open_dir_in_explorer(&dir)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn get_recording_status(state: State<'_, AppState>) -> RecordingStatusEvent {
    state.session_manager.get_status()
}

fn busy(status: &RecordingStatusEvent) -> bool {
    matches!(
        status.state.as_str(),
        "recording" | "connecting" | "paused" | "stopping"
    )
}

async fn begin(
    app: &AppHandle,
    request: Option<RecordingStartRequest>,
) -> Result<RecordingStatusEvent, String> {
    let state = app.state::<AppState>();
    let _guard = state
        .operations
        .try_lock()
        .map_err(|_| "正在切换录音状态")?;
    let _permit = state.task_permit()?;
    if busy(&state.session_manager.get_status()) {
        return Err("录音已在进行中".into());
    }
    let settings = state.settings_store.get();
    let (id, capture, mode) = if let Some(r) = request {
        (Some(r.meeting_id), r.capture_mode, r.recording_mode)
    } else {
        (None, settings.capture_mode.clone(), "tingwu".to_owned())
    };
    if !matches!(capture.as_str(), "dual" | "mixed" | "system-only")
        || !matches!(mode.as_str(), "tingwu" | "mock")
    {
        return Err("录制模式无效".into());
    }
    if mode == "tingwu"
        && [
            &settings.tingwu.app_key,
            &settings.tingwu.access_key_id,
            &settings.tingwu.access_key_secret,
        ]
        .iter()
        .any(|v| v.trim().is_empty())
    {
        return Err("请先在设置中配置通义听悟".into());
    }
    let record_id = match id {
        Some(id) => id,
        None => {
            state
                .meeting_store
                .create(None, Some(capture.clone()), Some(mode.clone()))?
                .id
        }
    };
    state
        .session_manager
        .start(record_id, capture, mode, settings)
        .await
}

#[tauri::command]
async fn start_recording(
    app: AppHandle,
    request: RecordingStartRequest,
) -> Result<RecordingStatusEvent, String> {
    begin(&app, Some(request)).await
}

async fn desktop_start(app: &AppHandle) -> Result<(), String> {
    begin(app, None).await.map(|_| ())
}

#[tauri::command]
async fn pause_recording(
    state: State<'_, AppState>,
    paused: bool,
) -> Result<RecordingStatusEvent, String> {
    let _guard = state.operations.lock().await;
    state.session_manager.pause(paused).await
}

async fn finish_recording(app: &AppHandle) -> Result<StopRecordingResult, String> {
    let state = app.state::<AppState>();
    let _guard = state.operations.lock().await;
    let result = state.session_manager.stop().await;
    if let Some(record) = &result.meeting {
        let _ = app.emit("meeting:updated", record);
        if record.recording_mode != "mock" {
            library::maybe_auto_title(app, record);
        }
    }
    Ok(result)
}

async fn desktop_stop(app: &AppHandle) -> Result<(), String> {
    finish_recording(app).await.map(|_| ())
}

#[tauri::command]
async fn stop_recording(app: AppHandle) -> Result<StopRecordingResult, String> {
    finish_recording(&app).await
}

async fn desktop_mark(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _guard = state.operations.lock().await;
    let status = state.session_manager.get_status();
    let id = status
        .meeting_id
        .filter(|_| matches!(status.state.as_str(), "recording" | "paused"))
        .ok_or("当前没有录音")?;
    let record = state
        .meeting_store
        .mark(&id, state.session_manager.elapsed_ms(), "重点".into())
        .ok_or("保存重点失败")?;
    let _ = app.emit("meeting:updated", record);
    Ok(())
}

#[tauri::command]
async fn mark_recording(app: AppHandle) -> Result<(), String> {
    desktop_mark(&app).await
}

#[tauri::command]
async fn generate_summary(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: String,
    template_id: String,
    custom_question: Option<String>,
    custom_prompt: Option<String>,
) -> Result<String, String> {
    let meeting = state
        .meeting_store
        .get(&meeting_id)
        .ok_or_else(|| "找不到对应的会议记录。".to_string())?;
    let settings = state.settings_store.get();
    let permit = state.task_permit()?;
    let request_id = format!("req-{}", Uuid::new_v4().simple());

    let store = Arc::clone(&state.meeting_store);
    let summaries_map = Arc::clone(&state.active_summaries);
    let req_id_task = request_id.clone();
    let mtg_id_task = meeting_id.clone();
    let effective_custom_prompt = custom_prompt.or_else(|| Some(settings.custom_prompt.clone()));

    let handle = tauri::async_runtime::spawn(async move {
        let _permit = permit;
        let app_delta = app.clone();
        let req_delta = req_id_task.clone();
        let mtg_delta = mtg_id_task.clone();

        let res = stream_meeting_summary(
            &settings.llm,
            &meeting,
            &template_id,
            custom_question,
            effective_custom_prompt,
            move |delta| {
                let _ = app_delta.emit(
                    "summary:chunk",
                    SummaryStreamChunk {
                        request_id: req_delta.clone(),
                        meeting_id: mtg_delta.clone(),
                        delta: Some(delta),
                        done: None,
                        error: None,
                        entry: None,
                    },
                );
            },
        )
        .await;

        match res {
            Ok(entry) => {
                let _ = store.add_summary(&mtg_id_task, entry.clone());
                let _ = app.emit(
                    "summary:chunk",
                    SummaryStreamChunk {
                        request_id: req_id_task.clone(),
                        meeting_id: mtg_id_task,
                        delta: None,
                        done: Some(true),
                        error: None,
                        entry: Some(entry),
                    },
                );
            }
            Err(err_msg) => {
                let _ = app.emit(
                    "summary:chunk",
                    SummaryStreamChunk {
                        request_id: req_id_task.clone(),
                        meeting_id: mtg_id_task,
                        delta: None,
                        done: None,
                        error: Some(err_msg),
                        entry: None,
                    },
                );
            }
        }

        if let Ok(mut map) = summaries_map.lock() {
            map.remove(&req_id_task);
        }
    });

    if let Ok(mut map) = state.active_summaries.lock() {
        map.insert(request_id.clone(), handle);
    }

    Ok(request_id)
}

#[tauri::command]
fn cancel_summary(state: State<'_, AppState>, request_id: String) -> bool {
    if let Ok(mut map) = state.active_summaries.lock() {
        if let Some(handle) = map.remove(&request_id) {
            handle.abort();
            return true;
        }
    }
    false
}

#[tauri::command]
async fn toggle_caption_window(
    app: AppHandle,
    state: State<'_, AppState>,
    force_open: Option<bool>,
) -> Result<bool, String> {
    toggle_caption_internal(&app, &state.last_caption, force_open)
}

#[tauri::command]
fn is_caption_open(app: AppHandle) -> bool {
    app.get_webview_window("caption").is_some()
}

#[tauri::command]
async fn close_caption_window(app: AppHandle) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("caption") {
        let _ = win.close();
        let _ = app.emit("caption:stateChanged", false);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
async fn set_caption_always_on_top(app: AppHandle, always_on_top: bool) -> Result<bool, String> {
    if let Some(win) = app.get_webview_window("caption") {
        win.set_always_on_top(always_on_top)
            .map_err(|e| format!("设置置顶状态失败: {e}"))?;
        return Ok(always_on_top);
    }
    Ok(false)
}

#[tauri::command]
fn push_caption(app: AppHandle, state: State<'_, AppState>, payload: CaptionPayload) {
    if let Ok(mut guard) = state.last_caption.lock() {
        *guard = payload.clone();
    }
    if let Some(win) = app.get_webview_window("caption") {
        let _ = win.emit("caption:update", payload);
    }
}

#[tauri::command]
fn get_last_caption(state: State<'_, AppState>) -> CaptionPayload {
    state
        .last_caption
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let is_quitting = Arc::new(AtomicBool::new(false));
    let is_quitting_setup = Arc::clone(&is_quitting);
    let is_quitting_run = Arc::clone(&is_quitting);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if _args.iter().any(|arg| arg == "--startup") {
                return;
            }
            // Second launch detected: wake up & focus (or recreate from tray) the existing instance!
            if let Some(state) = app.try_state::<AppState>() {
                if state.is_quitting.load(Ordering::SeqCst) {
                    return;
                }
                show_or_recreate_main_window(
                    app,
                    Arc::clone(&state.settings_store),
                    Arc::clone(&state.session_manager),
                    Arc::clone(&state.is_quitting),
                );
            } else if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.unminimize();
                let _ = main_win.show();
                let _ = main_win.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("recording", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(media::playback(&app, req));
            });
        })
        .setup(move |app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app_data_dir");
            let settings_store = Arc::new(SettingsStore::new(&data_dir));
            let meeting_store = Arc::new(MeetingStore::new(&data_dir));
            let last_caption = Arc::new(Mutex::new(CaptionPayload::default()));
            let session_manager = Arc::new(RecordingSessionManager::new(
                Arc::clone(&meeting_store),
                app.handle().clone(),
                Arc::clone(&last_caption),
            ));

            let state = AppState {
                reminders: Default::default(),
                tasks: Default::default(),
                operations: Default::default(),
                media: Default::default(),
                settings_store: Arc::clone(&settings_store),
                meeting_store: Arc::clone(&meeting_store),
                session_manager: Arc::clone(&session_manager),
                active_summaries: Arc::new(Mutex::new(HashMap::new())),
                last_caption: Arc::clone(&last_caption),
                is_quitting: Arc::clone(&is_quitting_setup),
            };

            app.manage(state);
            app.manage(updates::Coordinator::new(
                app.package_info().version.to_string(),
            ));
            apply_native_window_theme(app.handle(), &settings_store.get().theme);

            desktop::setup(app)?;
            reminders::start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::update_status,
            updates::check_update,
            updates::download_update,
            updates::install_update,
            library::list_trash,
            library::restore_meeting,
            library::purge_meeting,
            library::set_project,
            library::search_meetings,
            library::save_bookmark,
            library::delete_bookmark,
            library::save_todo,
            library::delete_todo,
            library::recycle_todo,
            library::recycle_personal_todo,
            reminders::reminder_popup,
            reminders::reminder_action,
            reminders::take_reminder_route,
            planner::preview_next_due,
            planner::project_occurrences,
            planner::get_task_review,
            planner::save_task_review,
            library::list_personal_todos,
            library::save_personal_todo,
            library::delete_personal_todo,
            library::extract_todos,
            library::generate_title,
            media::import_media,
            media::transcribe_gaps,
            media::media_progress,
            media::cancel_media,
            pause_recording,
            mark_recording,
            get_settings,
            save_settings,
            set_theme_mode,
            test_tingwu,
            test_llm,
            get_audio_devices,
            list_meetings,
            get_meeting,
            create_meeting,
            delete_meeting,
            rename_meeting,
            rename_speaker,
            update_utterance,
            delete_summary,
            export_markdown,
            get_default_recordings_dir,
            pick_recordings_dir,
            open_recordings_folder,
            get_recording_status,
            start_recording,
            stop_recording,
            generate_summary,
            cancel_summary,
            toggle_caption_window,
            close_caption_window,
            set_caption_always_on_top,
            is_caption_open,
            push_caption,
            get_last_caption,
        ])
        .build(tauri::generate_context!())
        .expect("error while building MeetScribe Tauri application");

    app.run(move |_app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !is_quitting_run.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
    });
}
