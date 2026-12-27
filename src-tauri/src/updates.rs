//! Only Rust may choose a download URL or hand bytes to the installer.
//! Status survives closing and rebuilding the primary WebView from the tray.
use crate::{busy, AppState};
use serde::Serialize;
use std::{
    sync::{atomic::Ordering, Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use url::Url;

const REPO: &str = include_str!("../update-repository.txt");
const EVENT: &str = "update:status";

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    Idle,
    Checking,
    Current,
    Available,
    Downloading,
    Ready,
    Installing,
    Error,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    current_version: String,
    phase: Phase,
    version: Option<String>,
    notes: Option<String>,
    downloaded: u64,
    total: Option<u64>,
    error: Option<String>,
    checked_at: Option<i64>,
}

struct Job {
    candidate: Option<Update>,
    verified: Option<Arc<Vec<u8>>>,
    status: Status,
}
pub(crate) struct Coordinator(Mutex<Job>);

impl Coordinator {
    pub fn new(version: String) -> Self {
        Self(Mutex::new(Job {
            candidate: None,
            verified: None,
            status: Status {
                current_version: version,
                phase: Phase::Idle,
                version: None,
                notes: None,
                downloaded: 0,
                total: None,
                error: None,
                checked_at: None,
            },
        }))
    }
    fn snapshot(&self) -> Status {
        self.0.lock().unwrap().status.clone()
    }
    fn change<T>(
        &self,
        app: &AppHandle,
        edit: impl FnOnce(&mut Job) -> Result<T, String>,
    ) -> Result<T, String> {
        let (result, status) = {
            let mut job = self.0.lock().unwrap();
            let result = edit(&mut job)?;
            (result, job.status.clone())
        };
        let _ = app.emit(EVENT, status);
        Ok(result)
    }
    fn failed(&self, app: &AppHandle, message: &str) -> Result<Status, String> {
        self.change(app, |job| {
            job.candidate = None;
            job.verified = None;
            job.status.phase = Phase::Error;
            job.status.error = Some(message.into());
            job.status.downloaded = 0;
            job.status.total = None;
            Ok(job.status.clone())
        })
    }
}

fn asset_allowed(url: &Url, version: &str) -> bool {
    let prefix = format!(
        "https://github.com/{}/releases/download/v{version}/MeetScribe_{version}_x64",
        REPO.trim()
    );
    ["-setup.exe", "_en-US.msi"]
        .iter()
        .any(|suffix| url.as_str() == format!("{prefix}{suffix}"))
}
fn explain(error: &Error) -> &'static str {
    match error {
        Error::ReleaseNotFound => "GitHub 未返回更新清单，请稍后再试。",
        Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion
        | Error::Minisign(_)
        | Error::SignatureUtf8(_)
        | Error::Base64(_) => "版本或签名校验失败，已丢弃更新包，当前版本未改变。",
        Error::Reqwest(_) | Error::Network(_) => "无法连接 GitHub Releases，请检查网络后重试。",
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            "此版本没有适用于当前系统的安装包。"
        }
        _ => "无法读取更新信息，请稍后重试。",
    }
}
fn matches_stage(status: &Status, phase: Phase, version: &str) -> Result<(), String> {
    if status.phase != phase || status.version.as_deref() != Some(version) {
        return Err("更新状态已变化，请重新确认版本".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn update_status(updates: State<'_, Coordinator>) -> Status {
    updates.snapshot()
}

#[tauri::command]
pub(crate) async fn check_update(
    app: AppHandle,
    updates: State<'_, Coordinator>,
) -> Result<Status, String> {
    updates.change(&app, |job| {
        if matches!(
            job.status.phase,
            Phase::Checking | Phase::Downloading | Phase::Installing
        ) {
            return Err("更新任务正在进行".into());
        }
        if job.status.phase == Phase::Ready {
            return Err("更新包已经准备好，请确认安装".into());
        }
        job.candidate = None;
        job.verified = None;
        let s = &mut job.status;
        s.phase = Phase::Checking;
        s.error = None;
        s.version = None;
        s.notes = None;
        s.downloaded = 0;
        s.total = None;
        Ok(())
    })?;
    let updater = match app
        .updater_builder()
        .timeout(Duration::from_secs(22))
        .configure_client(|client| client.https_only(true))
        .restart_after_install(true)
        .build()
    {
        Ok(u) => u,
        Err(e) => return updates.failed(&app, explain(&e)),
    };
    let result = match updater.check().await {
        Ok(u) => u,
        Err(e) => return updates.failed(&app, explain(&e)),
    };
    if let Some(update) = &result {
        if update.signature.trim().is_empty()
            || !asset_allowed(&update.download_url, &update.version)
        {
            return updates.failed(&app, "更新地址或签名信息异常，已停止下载。");
        }
    }
    updates.change(&app, |job| {
        let s = &mut job.status;
        s.checked_at = Some(chrono::Utc::now().timestamp_millis());
        s.phase = if result.is_some() {
            Phase::Available
        } else {
            Phase::Current
        };
        s.version = result.as_ref().map(|u| u.version.clone());
        s.notes = result
            .as_ref()
            .and_then(|u| u.body.as_deref())
            .map(|s| s.chars().take(8000).collect());
        job.candidate = result;
        Ok(s.clone())
    })
}

#[tauri::command]
pub(crate) async fn download_update(
    app: AppHandle,
    updates: State<'_, Coordinator>,
    version: String,
) -> Result<Status, String> {
    let mut update = updates.change(&app, |job| {
        matches_stage(&job.status, Phase::Available, &version)?;
        let candidate = job.candidate.clone().ok_or("请先检查版本")?;
        job.status.phase = Phase::Downloading;
        job.status.downloaded = 0;
        job.status.total = None;
        Ok(candidate)
    })?;
    update.timeout = Some(Duration::from_secs(180));
    let mut last = 0;
    let mut received = 0;
    let bytes = update
        .download(
            |n, total| {
                received += n as u64;
                if last == 0 || received - last >= 65536 || total == Some(received) {
                    last = received;
                    let _ = updates.change(&app, |job| {
                        job.status.downloaded = received;
                        job.status.total = total;
                        Ok(())
                    });
                }
            },
            || {},
        )
        .await;
    let bytes = match bytes {
        Ok(data) => data,
        Err(e) => return updates.failed(&app, explain(&e)),
    };
    // The Tauri downloader checks both the bytes and the signed version.
    updates.change(&app, |job| {
        job.status.downloaded = bytes.len() as u64;
        job.status.total = Some(bytes.len() as u64);
        job.verified = Some(Arc::new(bytes));
        job.status.phase = Phase::Ready;
        Ok(job.status.clone())
    })
}

#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    updates: State<'_, Coordinator>,
    state: State<'_, AppState>,
    version: String,
) -> Result<Status, String> {
    // Keep recording starts, media/AI jobs and exports out of the final hand-off.
    // Never terminate an active session to satisfy an update.
    let _operations = state
        .operations
        .try_lock()
        .map_err(|_| "正在切换录音状态，请稍后安装")?;
    if busy(&state.session_manager.get_status()) {
        return Err("请先停止并保存录音，再安装更新".into());
    }
    let _exclusive = state
        .tasks
        .try_write()
        .map_err(|_| "请等待导入、转写、导出或 AI 任务完成后再安装")?;
    if cfg!(debug_assertions) || app.config().identifier != "com.meetscribe.app" {
        return Err("测试版仅支持下载和验证，已阻止调用安装程序".into());
    }
    let (update, bytes) = updates.change(&app, |job| {
        matches_stage(&job.status, Phase::Ready, &version)?;
        let update = job.candidate.clone().ok_or("请重新检查版本")?;
        let bytes = job.verified.clone().ok_or("请先下载更新包")?;
        if state
            .is_quitting
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("应用正在退出".into());
        }
        job.status.phase = Phase::Installing;
        Ok((update, bytes))
    })?;
    // On Windows install() re-verifies, launches the signed installer and exits the process.
    match update.install(bytes.as_slice()) {
        Ok(()) => Ok(updates.snapshot()),
        Err(_) => {
            state.is_quitting.store(false, Ordering::SeqCst);
            updates.failed(&app, "无法启动安装程序，请检查磁盘空间和权限后重试。")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_origin_and_file_must_match() {
        let root = format!(
            "https://github.com/{}/releases/download/v1.6.0/MeetScribe_1.6.0_x64",
            REPO.trim()
        );
        for end in ["-setup.exe", "_en-US.msi"] {
            let url = Url::parse(&(root.clone() + end)).unwrap();
            assert!(asset_allowed(&url, "1.6.0"));
            assert!(!asset_allowed(&url, "1.5.0"));
        }
        for root in [
            root.replace("https:", "http:"),
            root.replace("github.com", "github.com.example.org"),
            root.replace("/releases/", "/other/"),
        ] {
            assert!(!asset_allowed(
                &Url::parse(&(root + "-setup.exe")).unwrap(),
                "1.6.0"
            ));
        }
    }
    #[test]
    fn require_explicit_download_and_same_release() {
        let c = Coordinator::new("1.5.0".into());
        let mut s = c.snapshot();
        assert!(matches_stage(&s, Phase::Ready, "1.6.0").is_err());
        s.version = Some("1.6.0".into());
        s.phase = Phase::Available;
        assert!(matches_stage(&s, Phase::Ready, "1.6.0").is_err());
        s.phase = Phase::Ready;
        assert!(matches_stage(&s, Phase::Ready, "1.6.0").is_ok());
        assert!(matches_stage(&s, Phase::Ready, "1.7.0").is_err());
    }
    #[test]
    fn recorded_and_background_work_prevent_installation() {
        let tasks = Arc::new(tokio::sync::RwLock::new(()));
        let permit = tasks.clone().try_read_owned().unwrap();
        assert!(tasks.try_write().is_err());
        drop(permit);
        assert!(tasks.try_write().is_ok());
        for phase in ["paused", "connecting", "recording", "stopping"] {
            assert!(busy(&crate::models::RecordingStatusEvent {
                state: phase.into(),
                meeting_id: None,
                message: None,
                active_channels: None,
                started_at_ms: None
            }));
        }
    }
    #[test]
    fn production_manifest_matches_release_tool() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let u = &config["plugins"]["updater"];
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(u["requireSignedVersion"], true);
        assert_eq!(
            u["endpoints"][0],
            format!(
                "https://github.com/{}/releases/latest/download/latest.json",
                REPO.trim()
            )
        );
    }
}
