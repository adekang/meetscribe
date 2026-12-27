mod reconnect;

use crate::audio::{
    samples_to_pcm_le_bytes, start_mic_capture, start_system_loopback, CaptureHandle,
    StreamingWavWriter, FRAME_SAMPLES_100MS, TARGET_SAMPLE_RATE,
};
use crate::mock::MockMeetingHandle;
use crate::models::{
    AppSettings, AudioFiles, AudioLevelsEvent, CaptionLine, CaptionPayload, RecordingStatusEvent,
    StopRecordingResult, TranscriptStreamEvent, TranscriptUtterance, TranscriptionGap,
};
use crate::storage::{resolve_speaker_name, MeetingStore};
use chrono::Utc;
use reconnect::{Source, Track};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex as StdMutex,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot, Mutex};

type UtteranceSink = Arc<dyn Fn(TranscriptUtterance) + Send + Sync>;
type LastStatus = Arc<StdMutex<RecordingStatusEvent>>;

struct Health {
    app: AppHandle,
    status: LastStatus,
    id: String,
    issues: StdMutex<BTreeMap<&'static str, String>>,
}

impl Health {
    fn warn(&self, key: &'static str, message: String) {
        self.change(key, Some(message));
    }

    fn clear(&self, key: &'static str) {
        self.change(key, None);
    }

    fn change(&self, key: &'static str, message: Option<String>) {
        let mut issues = self.issues.lock().unwrap();
        if issues.get(key) == message.as_ref() {
            return;
        }
        if let Some(message) = message {
            issues.insert(key, message);
        } else {
            issues.remove(key);
        }
        let mut status = self.status.lock().unwrap();
        if status.meeting_id.as_ref() != Some(&self.id)
            || !matches!(status.state.as_str(), "recording" | "paused")
        {
            return;
        }
        status.message = issue_text(&issues);
        let next = status.clone();
        drop(status);
        drop(issues);
        let _ = self.app.emit("recording:status", next);
    }
}

fn issue_text(issues: &BTreeMap<&'static str, String>) -> Option<String> {
    (!issues.is_empty()).then(|| issues.values().cloned().collect::<Vec<_>>().join(" · "))
}

enum Control {
    Pause(bool, oneshot::Sender<()>),
    Stop,
}

struct ActiveSession {
    id: String,
    health: Arc<Health>,
    control: Option<mpsc::Sender<Control>>,
    pacer: Option<tokio::task::JoinHandle<Vec<TranscriptionGap>>>,
    mock: Option<MockMeetingHandle>,
    files: AudioFiles,
}

pub struct RecordingSessionManager {
    meeting_store: Arc<MeetingStore>,
    app_handle: AppHandle,
    last_caption: Arc<StdMutex<CaptionPayload>>,
    active: Mutex<Option<ActiveSession>>,
    last_status: LastStatus,
    elapsed: Arc<AtomicU64>,
}

fn idle() -> RecordingStatusEvent {
    RecordingStatusEvent {
        state: "idle".into(),
        meeting_id: None,
        message: None,
        active_channels: None,
        started_at_ms: None,
    }
}

fn levels(app: &AppHandle, system: f32, mic: f32) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.emit("audio:levels", AudioLevelsEvent { system, mic });
    }
}

impl RecordingSessionManager {
    pub fn new(
        meeting_store: Arc<MeetingStore>,
        app_handle: AppHandle,
        last_caption: Arc<StdMutex<CaptionPayload>>,
    ) -> Self {
        Self {
            meeting_store,
            app_handle,
            last_caption,
            active: Mutex::new(None),
            last_status: Arc::new(StdMutex::new(idle())),
            elapsed: Arc::new(AtomicU64::new(0)),
        }
    }

    fn emit_status(&self, status: RecordingStatusEvent) {
        *self.last_status.lock().unwrap() = status.clone();
        let _ = self.app_handle.emit("recording:status", status);
    }

    pub fn get_status(&self) -> RecordingStatusEvent {
        self.last_status.lock().unwrap().clone()
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.elapsed.load(Ordering::Relaxed)
    }

    fn utterance_sink(&self, meeting_id: String, health: Arc<Health>) -> UtteranceSink {
        let store_for_utt = Arc::clone(&self.meeting_store);
        let app_for_utt = self.app_handle.clone();
        let mtg_for_utt = meeting_id.clone();
        let caption_for_utt = Arc::clone(&self.last_caption);
        let interims_for_caption: Arc<StdMutex<HashMap<String, TranscriptUtterance>>> =
            Arc::new(StdMutex::new(HashMap::new()));

        let sink: UtteranceSink = Arc::new(move |u: TranscriptUtterance| {
            if u.is_final {
                if store_for_utt
                    .upsert_utterance(&mtg_for_utt, u.clone())
                    .is_none()
                {
                    health.warn("transcript", "逐字稿保存失败，请检查磁盘空间".into());
                }
                if let Ok(mut map) = interims_for_caption.lock() {
                    map.remove(&u.id);
                }
            } else if let Ok(mut map) = interims_for_caption.lock() {
                // A reconnect may leave an unfinalized sentence from the old cloud task.
                map.retain(|_, old| old.channel != u.channel);
                map.insert(u.id.clone(), u.clone());
            }

            // Forward utterance to main window if currently open
            if let Some(main_win) = app_for_utt.get_webview_window("main") {
                let _ = main_win.emit(
                    "transcript:utterance",
                    TranscriptStreamEvent {
                        meeting_id: mtg_for_utt.clone(),
                        utterance: u,
                    },
                );
            }

            // Always update floating caption directly from Rust so captions keep working
            // even when the main window is destroyed while resident in the system tray!
            if let Some(meeting) = store_for_utt.get(&mtg_for_utt) {
                let mut merged: HashMap<String, TranscriptUtterance> = HashMap::new();

                let tail_start = meeting.utterances.len().saturating_sub(8);
                for item in &meeting.utterances[tail_start..] {
                    merged.insert(item.id.clone(), item.clone());
                }
                if let Ok(imap) = interims_for_caption.lock() {
                    for item in imap.values() {
                        if !merged.get(&item.id).map(|x| x.is_final).unwrap_or(false) {
                            merged.insert(item.id.clone(), item.clone());
                        }
                    }
                }
                let mut sorted: Vec<TranscriptUtterance> = merged.into_values().collect();
                sorted.sort_by(|a, b| {
                    a.start_ms
                        .cmp(&b.start_ms)
                        .then(a.created_at.cmp(&b.created_at))
                });
                let keep_from = sorted.len().saturating_sub(3);
                let lines: Vec<CaptionLine> = sorted[keep_from..]
                    .iter()
                    .map(|item| CaptionLine {
                        id: item.id.clone(),
                        speaker_name: resolve_speaker_name(
                            &item.speaker_key,
                            &meeting.speaker_names,
                        ),
                        speaker_key: item.speaker_key.clone(),
                        text: item.text.clone(),
                        is_final: item.is_final,
                    })
                    .collect();

                let payload = CaptionPayload {
                    lines,
                    is_recording: true,
                };
                if let Ok(mut g) = caption_for_utt.lock() {
                    *g = payload.clone();
                }
                if let Some(cap_win) = app_for_utt.get_webview_window("caption") {
                    let _ = cap_win.emit("caption:update", payload);
                }
            }
        });

        sink
    }

    pub async fn start(
        &self,
        meeting_id: String,
        capture_mode: String,
        recording_mode: String,
        settings: AppSettings,
    ) -> Result<RecordingStatusEvent, String> {
        // Keep the session lock through startup and finalization. A second Start must not
        // turn into a destructive stop/start when triggered from another window or tray.
        let mut guard = self.active.lock().await;
        if guard.is_some() {
            return Err("已有录音进行中，请先停止记录".into());
        }
        if !matches!(capture_mode.as_str(), "dual" | "mixed" | "system-only")
            || !matches!(recording_mode.as_str(), "mock" | "tingwu")
        {
            return Err("不支持的录音模式".into());
        }
        if meeting_id.is_empty()
            || !meeting_id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        {
            return Err("无效的会议编号".into());
        }
        self.meeting_store
            .set_modes(&meeting_id, &capture_mode, &recording_mode)
            .ok_or("会议已有内容或不可写，请新建会议")?;
        self.emit_status(RecordingStatusEvent {
            state: "connecting".into(),
            meeting_id: Some(meeting_id.clone()),
            message: Some("正在启动录音…".into()),
            ..idle()
        });
        self.elapsed.store(0, Ordering::Relaxed);
        let health = Arc::new(Health {
            app: self.app_handle.clone(),
            status: self.last_status.clone(),
            id: meeting_id.clone(),
            issues: StdMutex::new(BTreeMap::new()),
        });
        let sink = self.utterance_sink(meeting_id.clone(), health.clone());
        let mut active = ActiveSession {
            id: meeting_id.clone(),
            health: health.clone(),
            control: None,
            pacer: None,
            mock: None,
            files: AudioFiles::default(),
        };
        let mock = recording_mode == "mock";
        let channels = if capture_mode == "dual" || mock {
            vec!["system".to_owned(), "mic".to_owned()]
        } else {
            vec!["system".to_owned()]
        };
        if mock {
            let app = self.app_handle.clone();
            active.mock = Some(MockMeetingHandle::start(
                self.elapsed.clone(),
                move |u| sink(u),
                move |sys, mic| levels(&app, sys, mic),
            ));
        } else {
            let store = self.meeting_store.clone();
            let id = meeting_id.clone();
            let mode = capture_mode.clone();
            let prepare =
                tokio::task::spawn_blocking(move || Capture::open(&store, &id, &mode, settings))
                    .await
                    .map_err(|e| format!("启动录音失败。{e}"))
                    .and_then(|r| r);
            let capture = match prepare {
                Ok(capture) => capture,
                Err(e) => {
                    self.emit_status(RecordingStatusEvent {
                        state: "error".into(),
                        meeting_id: Some(meeting_id),
                        message: Some(e.clone()),
                        ..idle()
                    });
                    return Err(e);
                }
            };
            let (tx, rx) = mpsc::channel(4);
            let alerts = health.clone();
            let source = Source {
                settings: capture.settings.tingwu.clone(),
                mode: capture_mode,
                meeting_id: meeting_id.clone(),
                sink,
                report: Arc::new(move |key, message| alerts.change(key, message)),
                backup: capture.settings.save_local_audio,
            };
            active.files = capture.files.clone();
            active.control = Some(tx);
            active.pacer = Some(tokio::spawn(capture.run(
                source,
                rx,
                self.elapsed.clone(),
                health.clone(),
            )));
        }
        *guard = Some(active);
        let status = RecordingStatusEvent {
            state: "recording".into(),
            meeting_id: Some(meeting_id),
            message: issue_text(&health.issues.lock().unwrap()),
            active_channels: Some(channels),
            started_at_ms: Some(Utc::now().timestamp_millis()),
        };
        self.emit_status(status.clone());
        Ok(status)
    }

    pub async fn pause(&self, paused: bool) -> Result<RecordingStatusEvent, String> {
        let guard = self.active.lock().await;
        let active = guard.as_ref().ok_or("没有正在进行的录音")?;
        let mut status = self.get_status();
        if (status.state == "paused") == paused {
            return Ok(status);
        }
        if let Some(mock) = &active.mock {
            mock.pause(paused);
        }
        if let Some(control) = &active.control {
            let (tx, rx) = oneshot::channel();
            control
                .send(Control::Pause(paused, tx))
                .await
                .map_err(|_| "录音已中断")?;
            rx.await.map_err(|_| "录音已中断")?;
        }
        if paused {
            levels(&self.app_handle, 0.0, 0.0);
        }
        status.state = if paused { "paused" } else { "recording" }.into();
        let elapsed = self.elapsed_ms() as i64;
        status.started_at_ms = Some(if paused {
            elapsed
        } else {
            Utc::now().timestamp_millis() - elapsed
        });
        status.message = issue_text(&active.health.issues.lock().unwrap());
        self.emit_status(status.clone());
        Ok(status)
    }

    pub async fn stop(&self) -> StopRecordingResult {
        let mut guard = self.active.lock().await;
        let Some(mut active) = guard.take() else {
            return StopRecordingResult {
                meeting_id: None,
                duration_ms: 0,
                meeting: None,
            };
        };
        let id = active.id.clone();
        self.emit_status(RecordingStatusEvent {
            state: "stopping".into(),
            meeting_id: Some(id.clone()),
            message: Some("正在保存录音…".into()),
            ..idle()
        });
        if let Some(mock) = active.mock.take() {
            mock.stop().await;
        }
        if let Some(control) = active.control.take() {
            let _ = control.send(Control::Stop).await;
        }
        let mut gaps = Vec::new();
        if let Some(handle) = active.pacer.take() {
            match handle.await {
                Ok(result) => gaps = result,
                Err(e) => active.health.warn("capture", format!("录音意外中断。{e}")),
            }
        }
        let duration_ms = self.elapsed_ms();
        if !gaps.is_empty() && self.meeting_store.set_gaps(&id, gaps).is_none() {
            active.health.warn("gaps", "未能保存需要补转的时段".into());
        }
        let updated = self
            .meeting_store
            .attach_audio_files(&id, active.files, duration_ms);
        if updated.is_none() {
            active
                .health
                .warn("metadata", "会议记录保存失败，请检查磁盘空间".into());
        }
        if let Ok(mut cap) = self.last_caption.lock() {
            cap.is_recording = false;
            if let Some(win) = self.app_handle.get_webview_window("caption") {
                let _ = win.emit("caption:update", cap.clone());
            }
        }
        levels(&self.app_handle, 0.0, 0.0);
        active.health.clear("system");
        active.health.clear("mic");
        let message = issue_text(&active.health.issues.lock().unwrap());
        self.emit_status(RecordingStatusEvent {
            state: if message.is_some() { "error" } else { "idle" }.into(),
            meeting_id: Some(id.clone()),
            message,
            ..idle()
        });
        StopRecordingResult {
            meeting_id: Some(id),
            duration_ms,
            meeting: updated,
        }
    }
}

struct Capture {
    settings: AppSettings,
    system: CaptureHandle,
    mic: Option<CaptureHandle>,
    files: AudioFiles,
    system_writer: Option<StreamingWavWriter>,
    mic_writer: Option<StreamingWavWriter>,
}

fn open_wav(dir: &Path, id: &str, name: &str) -> Result<StreamingWavWriter, String> {
    let path = dir.join(format!("{id}_{name}.wav"));
    StreamingWavWriter::create(&path, TARGET_SAMPLE_RATE)
        .map_err(|e| format!("无法创建录音 {}。{e}", path.display()))
}

fn discard_unstarted(writer: StreamingWavWriter) {
    let path = writer.file_path.clone();
    drop(writer);
    // Only called for newly created headers before the first frame is written.
    let _ = std::fs::remove_file(path);
}

fn prepare_writers(
    store: &MeetingStore,
    id: &str,
    mode: &str,
    dir: &Path,
) -> Result<(AudioFiles, StreamingWavWriter, Option<StreamingWavWriter>), String> {
    let mut files = AudioFiles::default();
    let mixed = mode == "mixed";
    let system = open_wav(dir, id, if mixed { "mixed" } else { "system" })?;
    let path = system.file_path.to_string_lossy().into_owned();
    if mixed {
        files.mixed_wav = Some(path);
    } else {
        files.system_wav = Some(path);
    }
    let mic = if mode == "dual" {
        match open_wav(dir, id, "mic") {
            Ok(writer) => {
                files.mic_wav = Some(writer.file_path.to_string_lossy().into_owned());
                Some(writer)
            }
            Err(e) => {
                discard_unstarted(system);
                return Err(e);
            }
        }
    } else {
        None
    };
    // Persist each newly created path immediately, even if Windows exits before Stop.
    if store.attach_audio_files(id, files.clone(), 0).is_none() {
        discard_unstarted(system);
        if let Some(writer) = mic {
            discard_unstarted(writer);
        }
        return Err("录音文件路径无法保存".into());
    }
    Ok((files, system, mic))
}

fn write_frame(
    writer: &mut Option<StreamingWavWriter>,
    bytes: &[u8],
    health: &Health,
    key: &'static str,
) {
    if let Some(w) = writer {
        if let Err(e) = w.write_pcm(bytes) {
            health.warn(key, e);
            // Keep the valid prefix. Never silently resume after a gap as that would shift timing.
            *writer = None;
        }
    }
}

impl Capture {
    fn open(
        store: &MeetingStore,
        id: &str,
        mode: &str,
        settings: AppSettings,
    ) -> Result<Self, String> {
        if settings.tingwu.app_key.trim().is_empty()
            || settings.tingwu.access_key_id.trim().is_empty()
            || settings.tingwu.access_key_secret.trim().is_empty()
        {
            return Err("请先配置通义听悟".into());
        }
        let system = start_system_loopback(settings.system_device_name.clone())?;
        let mic = if mode == "system-only" {
            None
        } else {
            Some(start_mic_capture(settings.mic_device_name.clone())?)
        };
        let mut files = AudioFiles::default();
        let mut system_writer = None;
        let mut mic_writer = None;
        if settings.save_local_audio {
            let dir = if settings.recordings_dir.trim().is_empty() {
                store.recordings_dir.clone()
            } else {
                PathBuf::from(settings.recordings_dir.trim())
            };
            let (created, system, mic) = prepare_writers(store, id, mode, &dir)?;
            files = created;
            system_writer = Some(system);
            mic_writer = mic;
        }
        Ok(Self {
            settings,
            system,
            mic,
            files,
            system_writer,
            mic_writer,
        })
    }

    async fn run(
        mut self,
        source: Source,
        mut control: mpsc::Receiver<Control>,
        elapsed: Arc<AtomicU64>,
        health: Arc<Health>,
    ) -> Vec<TranscriptionGap> {
        let system = self.system.channel_buf.clone();
        let microphone = self.mic.as_ref().map(|handle| handle.channel_buf.clone());
        // Align devices opened at different times and discard samples from setup.
        for channel in std::iter::once(&system).chain(microphone.iter()) {
            channel.set_paused(true);
            channel.set_paused(false);
        }
        let dual = source.mode == "dual";
        let mixed = source.mode == "mixed";
        let mut tracks = Vec::<Track>::new();
        let mut finishing = Vec::new();
        let mut paused = false;
        let mut offset = 0;
        let mut ticker = tokio::time::interval(Duration::from_millis(100));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        ticker.reset();
        loop {
            tokio::select! {
                biased;
                cmd = control.recv() => {
                    match cmd {
                        Some(Control::Pause(value, ready)) => {
                            paused = value;
                            system.set_paused(paused);
                            if let Some(mic) = &microphone {mic.set_paused(paused);}
                            if paused {
                                for track in tracks.drain(..) {
                                    finishing.push(tokio::spawn(track.finish(offset, false)));
                                }
                                health.clear("system");
                                health.clear("mic");
                            }
                            ticker.reset();
                            let _ = ready.send(());
                        }
                        Some(Control::Stop) | None => break,
                    }
                }
                _ = ticker.tick(), if !paused => {
                    if let Some(e) = system.take_error() {health.warn("system_device",e);}
                    if let Some(e) = microphone.as_ref().and_then(|m| m.take_error()) {
                        health.warn("mic_device",e);
                    }
                    let (mut sys, sys_level) = system.pop_frame_padded(FRAME_SAMPLES_100MS);
                    let (mut mic, mic_level) = microphone.as_ref()
                        .map(|buf| buf.pop_frame_padded(FRAME_SAMPLES_100MS)).unwrap_or_default();
                    levels(&health.app,sys_level,mic_level);
                    if self.settings.mic_silence_gate_enabled && mic_level < 0.03 {mic.fill(0);}
                    if mixed {
                        for (s,m) in sys.iter_mut().zip(mic.iter()) { *s = s.saturating_add(*m); }
                    }
                    if tracks.is_empty() {
                        tracks.push(Track::new("system", source.clone()));
                        if dual {tracks.push(Track::new("mic",source.clone()));}
                    }
                    let bytes = samples_to_pcm_le_bytes(&sys);
                    write_frame(&mut self.system_writer,&bytes,&health,"system_wav");
                    tracks[0].push(offset,bytes).await;
                    if dual {
                        let bytes = samples_to_pcm_le_bytes(&mic);
                        write_frame(&mut self.mic_writer,&bytes,&health,"mic_wav");
                        tracks[1].push(offset,bytes).await;
                    }
                    offset += 100;
                    elapsed.store(offset, Ordering::Relaxed);
                }
            }
        }

        for track in tracks {
            finishing.push(tokio::spawn(track.finish(offset, true)));
        }
        self.system.stop();
        if let Some(mut mic) = self.mic {
            mic.stop();
        }
        for mut writer in [self.system_writer, self.mic_writer].into_iter().flatten() {
            if let Err(e) = writer.finish() {
                health.warn("finish", e);
            }
        }

        let mut gaps = Vec::new();
        for task in finishing {
            match task.await {
                Ok(mut segments) => gaps.append(&mut segments),
                Err(e) => health.warn("network", format!("转写收尾失败。{e}")),
            }
        }
        gaps.sort_by_key(|gap| gap.start_ms);
        if !source.backup && !gaps.is_empty() {
            health.warn(
                "no_backup",
                "部分音频未转写，未启用本地录音，无法补转".into(),
            );
            gaps.clear();
        }
        gaps
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn dual_capture_collision_preserves_original_and_rolls_back_only_new_header() {
        let root =
            std::env::temp_dir().join(format!("meetscribe_collision_{}", uuid::Uuid::new_v4()));
        let store = MeetingStore::new(&root);
        let m = store.create(None, None, None).unwrap();
        let dir = &store.recordings_dir;
        let mic = dir.join(format!("{}_mic.wav", m.id));
        let system = dir.join(format!("{}_system.wav", m.id));
        fs::write(&mic, b"old recording").unwrap();
        assert!(prepare_writers(&store, &m.id, "dual", dir).is_err());
        assert_eq!(fs::read(&mic).unwrap(), b"old recording");
        assert!(!system.exists());
        let (_, mut writer, _) = prepare_writers(&store, &m.id, "system-only", dir).unwrap();
        writer.write_pcm(&[42; 3200]).unwrap();
        writer.finish().unwrap();
        assert!(store.set_modes(&m.id, "system-only", "tingwu").is_none());
        assert!(prepare_writers(&store, &m.id, "system-only", dir).is_err());
        assert_eq!(&fs::read(&system).unwrap()[44..], &[42; 3200]);
        let _ = fs::remove_dir_all(root);
    }
}
