//! System tray and optional Windows integrations live in the Rust process. They
//! continue to work when there is no WebView, including on a silent login launch.
use crate::{AppSettings, AppState, RecordingStatusEvent};
use std::{
    collections::BTreeSet,
    sync::{atomic::Ordering, Arc, Mutex},
    time::Duration,
};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Listener, Manager, Wry,
};
use tokio::sync::watch;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as os;

#[cfg(not(windows))]
mod os {
    pub(super) struct Hotkeys;
    pub(super) struct StartupChange;
    impl Hotkeys {
        pub(super) fn install(_: tauri::AppHandle, _: bool) -> Result<Self, String> {
            Err("系统快捷键仅支持 Windows".into())
        }
    }
    impl StartupChange {
        pub(super) fn apply(_: bool) -> std::io::Result<Self> {
            Err(std::io::Error::other("开机自启动仅支持 Windows"))
        }
        pub(super) fn rollback(self) -> std::io::Result<()> {
            Ok(())
        }
    }
    pub(super) fn running_clients() -> std::io::Result<super::Clients> {
        Ok(Default::default())
    }
    pub(super) fn confirm_start(_: &str) -> bool {
        false
    }
}

struct Desktop {
    hotkeys: Mutex<Option<os::Hotkeys>>,
    detection: watch::Sender<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Start,
    Stop,
    Toggle,
    Pause,
    Mark,
    Caption,
    Recordings,
}

pub(crate) fn show_main(app: &AppHandle) {
    let state = app.state::<AppState>();
    if !state.is_quitting.load(Ordering::SeqCst) {
        crate::show_or_recreate_main_window(
            app,
            state.settings_store.clone(),
            state.session_manager.clone(),
            state.is_quitting.clone(),
        );
    }
}

fn warn(app: &AppHandle, message: String) {
    let _ = app.emit("desktop:notice", &message);
    if !app
        .get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
    {
        tauri::async_runtime::spawn(async move {
            rfd::AsyncMessageDialog::new()
                .set_title("MeetScribe")
                .set_level(rfd::MessageLevel::Warning)
                .set_description(message)
                .show()
                .await;
        });
    }
}

fn idle(state: &str) -> bool {
    matches!(state, "idle" | "error")
}

fn dispatch(app: &AppHandle, action: Action) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        if state.is_quitting.load(Ordering::SeqCst) {
            return;
        }

        // Do not let a delayed prompt act as a toggle, stop another recording,
        // or begin a second session if the user started one from the main window.
        let result = match action {
            Action::Caption => {
                crate::toggle_caption_internal(&app, &state.last_caption, None).map(|_| ())
            }
            Action::Recordings => {
                let custom = state.settings_store.get().recordings_dir;
                let dir = state.meeting_store.resolve_recordings_dir(&custom);
                crate::open_dir_in_explorer(&dir)
            }
            _ => {
                let current = state.session_manager.get_status().state;
                let active = matches!(current.as_str(), "recording" | "paused");
                match action {
                    Action::Start | Action::Toggle if idle(&current) => {
                        crate::desktop_start(&app).await
                    }
                    Action::Stop | Action::Toggle if active || current == "connecting" => {
                        crate::desktop_stop(&app).await
                    }
                    Action::Pause if active => {
                        crate::pause_recording(app.state(), current != "paused")
                            .await
                            .map(|_| ())
                    }
                    Action::Mark if active => crate::desktop_mark(&app).await,
                    _ => return,
                }
            }
        };
        if let Err(message) = result {
            warn(&app, message);
        }
    });
}

const TRAY_ID: &str = "main-tray";

struct TrayControls {
    start: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    mark: MenuItem<Wry>,
    stop: MenuItem<Wry>,
    status: MenuItem<Wry>,
}

#[derive(Debug, PartialEq)]
struct Presentation<'a> {
    text: &'a str,
    color: Option<[u8; 3]>,
    active: bool,
    paused: bool,
    can_start: bool,
    can_stop: bool,
}

fn presentation<'a>(state: &str, message: Option<&'a str>) -> Presentation<'a> {
    let active = matches!(state, "recording" | "paused");
    let paused = state == "paused";
    let warning = Some([244, 158, 11]);
    let (text, color) = match (state, message.filter(|s| !s.trim().is_empty())) {
        ("recording" | "paused" | "error", Some(detail)) => (detail, warning),
        ("recording", _) => ("正在录音", Some([234, 55, 73])),
        ("paused", _) => ("录音已暂停", Some([59, 130, 246])),
        ("connecting", _) => ("正在连接", Some([59, 130, 246])),
        ("stopping", _) => ("正在保存录音", Some([59, 130, 246])),
        ("error", _) => ("录音异常", warning),
        _ => ("待机", None),
    };
    Presentation {
        text,
        color,
        active,
        paused,
        can_start: idle(state),
        can_stop: active || state == "connecting",
    }
}

// Reuse the application artwork. A white-rimmed dot remains visible on both
// Windows taskbar themes, while the menu and tooltip convey status in text.
fn badged_icon(icon: &Image<'_>, color: [u8; 3]) -> Image<'static> {
    let mut rgba = icon.rgba().to_vec();
    let (width, height) = (icon.width(), icon.height());
    let radius = width.min(height) as f32 * 0.235;
    for y in 0..height {
        for x in 0..width {
            let dx = width as f32 - x as f32 - 0.5 - radius;
            let dy = height as f32 - y as f32 - 0.5 - radius;
            let d2 = dx * dx + dy * dy;
            if d2 <= radius * radius {
                let [r, g, b] = if d2 > radius * radius * 0.66 {
                    [255; 3]
                } else {
                    color
                };
                let i = ((y * width + x) * 4) as usize;
                rgba[i..i + 4].copy_from_slice(&[r, g, b, 255]);
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

impl TrayControls {
    fn refresh(&self, app: &AppHandle, status: &RecordingStatusEvent) {
        let view = presentation(&status.state, status.message.as_deref());
        let brief = view
            .text
            .lines()
            .next()
            .unwrap_or_default()
            .chars()
            .take(46)
            .collect::<String>();
        let _ = self.status.set_text(brief.replace('&', "&&"));
        let _ = self.start.set_enabled(view.can_start);
        let _ = self.pause.set_enabled(view.active);
        let _ = self.pause.set_text(if view.paused {
            "继续录音"
        } else {
            "暂停录音"
        });
        let _ = self.mark.set_enabled(view.active);
        let _ = self.stop.set_enabled(view.can_stop);
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            let _ = tray.set_tooltip(Some(format!("MeetScribe · {brief}")));
            if let Some(icon) = app.default_window_icon() {
                let next = match view.color {
                    Some(rgb) => badged_icon(icon, rgb),
                    None => icon.clone(),
                };
                let _ = tray.set_icon(Some(next));
            }
        }
    }
}

fn install_tray(app: &App) -> tauri::Result<()> {
    let item = |id: &str, label: &str, enabled: bool| {
        MenuItem::with_id(app, id, label, enabled, None::<&str>)
    };
    let controls = Arc::new(TrayControls {
        status: item("tray_status", "待机", false)?,
        start: item("tray_start", "新建会议并录音", true)?,
        pause: item("tray_pause", "暂停录音", false)?,
        mark: item("tray_mark", "标记重点", false)?,
        stop: item("tray_stop", "停止并保存", false)?,
    });
    let show = item("tray_show", "显示主窗口", true)?;
    let caption = item("tray_caption", "开关悬浮字幕", true)?;
    let recordings = item("tray_recordings", "打开录音目录", true)?;
    let quit = item("tray_quit", "退出 MeetScribe", true)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &controls.status,
            &controls.start,
            &controls.pause,
            &controls.mark,
            &controls.stop,
            &PredefinedMenuItem::separator(app)?,
            &caption,
            &recordings,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("MeetScribe · 待机")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => show_main(tray.app_handle()),
            _ => {}
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show" => show_main(app),
            "tray_caption" => dispatch(app, Action::Caption),
            "tray_recordings" => dispatch(app, Action::Recordings),
            "tray_start" => dispatch(app, Action::Start),
            "tray_pause" => dispatch(app, Action::Pause),
            "tray_mark" => dispatch(app, Action::Mark),
            "tray_stop" => dispatch(app, Action::Stop),
            "tray_quit" => {
                let state = app.state::<AppState>();
                crate::trigger_graceful_quit(
                    app.clone(),
                    state.session_manager.clone(),
                    state.is_quitting.clone(),
                );
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    let handle = app.handle().clone();
    app.listen("recording:status", move |event| {
        let Ok(status) = serde_json::from_str::<RecordingStatusEvent>(event.payload()) else {
            return;
        };
        let ui = controls.clone();
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || ui.refresh(&app, &status));
    });
    Ok(())
}

type Clients = BTreeSet<&'static str>;

fn meeting_name(exe: &str) -> Option<&'static str> {
    match exe.to_ascii_lowercase().as_str() {
        "wemeetapp.exe" | "tencentmeeting.exe" | "wemeet.exe" => Some("腾讯会议"),
        "voovmeeting.exe" => Some("VooV Meeting"),
        "zoom.exe" => Some("Zoom"),
        "feishu.exe" | "lark.exe" => Some("飞书"),
        "teams.exe" | "ms-teams.exe" => Some("Microsoft Teams"),
        "dingtalk.exe" => Some("钉钉"),
        "webex.exe" | "webexmta.exe" => Some("Webex"),
        _ => None,
    }
}

async fn detect_clients(app: AppHandle, mut enabled: watch::Receiver<bool>) {
    let mut seen = Clients::new();
    loop {
        if !*enabled.borrow_and_update() {
            seen.clear();
            if enabled.changed().await.is_err() {
                return;
            }
            continue;
        }
        if app.state::<AppState>().is_quitting.load(Ordering::SeqCst) {
            return;
        }
        if let Ok(Ok(now)) = tauri::async_runtime::spawn_blocking(os::running_clients).await {
            let new: Clients = now.difference(&seen).copied().collect();
            seen = now;
            if !new.is_empty()
                && idle(&app.state::<AppState>().session_manager.get_status().state)
                && *enabled.borrow()
            {
                let names = new.iter().copied().collect::<Vec<_>>().join("、");
                let accepted =
                    tauri::async_runtime::spawn_blocking(move || os::confirm_start(&names)).await;
                // Reject a stale answer if the preference changed or the client closed.
                if matches!(accepted, Ok(true))
                    && !enabled.has_changed().unwrap_or(true)
                    && *enabled.borrow()
                    && matches!(tauri::async_runtime::spawn_blocking(os::running_clients).await, Ok(Ok(live)) if !live.is_disjoint(&new))
                {
                    dispatch(&app, Action::Start);
                }
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(12)) => {},
            change = enabled.changed() => if change.is_err() { return; },
        }
    }
}

/// Use native actions before committing the user's choices. A conflict or a write
/// failure leaves the previously working hotkeys and Run entry in place.
pub(crate) fn save_settings(app: &AppHandle, settings: AppSettings) -> Result<AppSettings, String> {
    let state = app.state::<AppState>();
    let desktop = app.state::<Desktop>();
    let mut registered = desktop.hotkeys.lock().map_err(|_| "快捷键状态不可用")?;
    let previous = state.settings_store.get();
    let pending = if settings.global_shortcuts
        && (registered.is_none() || previous.shortcut_shift != settings.shortcut_shift)
    {
        Some(os::Hotkeys::install(app.clone(), settings.shortcut_shift)?)
    } else {
        None
    };
    let startup = if previous.auto_start != settings.auto_start {
        Some(
            os::StartupChange::apply(settings.auto_start)
                .map_err(|e| format!("无法更新开机自启动（{e}）"))?,
        )
    } else {
        None
    };
    let saved = match state.settings_store.save(settings) {
        Ok(value) => value,
        Err(error) => {
            if let Some(change) = startup {
                change
                    .rollback()
                    .map_err(|e| format!("{error}，开机自启动回滚失败（{e}）"))?;
            }
            return Err(error);
        }
    };
    if !saved.global_shortcuts {
        *registered = None;
    } else if pending.is_some() {
        *registered = pending;
    }
    desktop.detection.send_if_modified(|current| {
        let changed = *current != saved.meeting_detection;
        *current = saved.meeting_detection;
        changed
    });
    Ok(saved)
}

pub(crate) fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let settings = app.state::<AppState>().settings_store.get();
    let (detection, enabled) = watch::channel(settings.meeting_detection);
    app.manage(Desktop {
        hotkeys: Mutex::new(None),
        detection,
    });
    install_tray(app)?;
    if settings.global_shortcuts {
        match os::Hotkeys::install(app.handle().clone(), settings.shortcut_shift) {
            Ok(keys) => *app.state::<Desktop>().hotkeys.lock().unwrap() = Some(keys),
            Err(error) => warn(app.handle(), error),
        }
    }
    if !std::env::args_os().any(|arg| arg == "--startup") {
        show_main(app.handle());
    }
    tauri::async_runtime::spawn(detect_clients(app.handle().clone(), enabled));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meeting_detection_requires_an_exact_executable_name_and_deduplicates() {
        let names: Clients = [
            "WeMeetApp.EXE",
            "wemeet.exe",
            "zoom.exe",
            "evilzoom.exe",
            "teams-updater.exe",
            "explorer.exe",
            "ms-teams.exe",
        ]
        .into_iter()
        .filter_map(meeting_name)
        .collect();
        assert_eq!(
            names,
            Clients::from(["腾讯会议", "Zoom", "Microsoft Teams"])
        );
        let next = Clients::from(["飞书", "Zoom"]);
        assert_eq!(
            next.difference(&names).copied().collect::<Vec<_>>(),
            vec!["飞书"]
        );
    }

    #[test]
    fn tray_locking_and_warning_follow_recording_state() {
        let waiting = presentation("connecting", None);
        assert!(waiting.can_stop && !waiting.can_start && !waiting.active);
        let paused = presentation("paused", None);
        assert!(paused.paused && paused.active && paused.can_stop);
        let lost = presentation("recording", Some("网络中断，仅本地录音"));
        assert!(lost.active && !lost.can_start);
        assert_ne!(lost.color, presentation("recording", None).color);
        assert!(presentation("idle", None).can_start);
        assert!(!presentation("stopping", None).can_stop);
        assert!(presentation("error", None).can_start);
    }

    #[test]
    fn icon_badge_is_drawn_without_modifying_the_source() {
        let rgba = vec![0; 32 * 32 * 4];
        let icon = Image::new(&rgba, 32, 32);
        let next = badged_icon(&icon, [230, 50, 75]);
        assert!(next.rgba().chunks_exact(4).any(|v| v == [230, 50, 75, 255]));
        assert!(icon.rgba().iter().all(|v| *v == 0));
    }
}
