//! Desktop task reminders survive closing the main WebView. Keep one deadline
//! per source, never transcripts or task titles, in the background scheduler.
use crate::{busy, models::Todo, planner::TaskEntry, storage::MeetingStore, AppState};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Emitter, Listener, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tokio::sync::Notify;

type Source = Option<String>; // None is the personal task file.
type Queue = HashMap<Source, i64>;
const SNOOZE: i64 = 10 * 60 * 1000;

#[derive(Default)]
pub(crate) struct Hub {
    dirty: Mutex<HashSet<Source>>,
    wake: Arc<Notify>,
    popup: Mutex<Option<Batch>>,
    route: AtomicBool,
}

impl Hub {
    pub(crate) fn changed(&self, meeting: Option<&str>) {
        self.dirty
            .lock()
            .unwrap()
            .insert(meeting.map(str::to_owned));
        self.wake();
    }
    pub(crate) fn wake(&self) {
        self.wake.notify_one();
    }
}

struct Batch {
    created: Instant,
    sources: Vec<Source>,
    sent: Vec<Receipt>,
    card: Option<Card>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Card {
    title: Option<String>,
    count: usize,
    at: i64,
    theme: String,
}

// A snooze applies only to the exact notification the user saw. A concurrent
// edit, completed task, or a new occurrence must not inherit the snooze.
#[derive(Clone)]
struct Receipt {
    source: Source,
    id: String,
    at: i64,
    sent: i64,
}

impl Receipt {
    fn matches(&self, t: &Todo) -> bool {
        !t.done
            && t.deleted_at.is_none()
            && t.id == self.id
            && t.reminded_at == Some(self.sent)
            && t.snoozed_until.or(t.reminder_at) == Some(self.at)
    }
}

fn due(t: &Todo) -> Option<i64> {
    if t.done || t.deleted_at.is_some() || t.reminded_at.is_some() {
        return None;
    }
    t.reminder_at.map(|at| t.snoozed_until.unwrap_or(at))
}

fn next<T: TaskEntry>(items: &[T]) -> Option<i64> {
    items.iter().filter_map(|i| due(i.todo())).min()
}

fn initialize(store: &MeetingStore) -> Queue {
    let mut queue = Queue::new();
    store.scan(|m| {
        if let Some(at) = next(&m.todos) {
            queue.insert(Some(m.id), at);
        }
    });
    if let Ok(items) = store.personal_todos() {
        if let Some(at) = next(&items) {
            queue.insert(None, at);
        }
    }
    queue
}

// Return false if a task on the visible card has been completed, removed,
// or rescheduled. Reading each changed source once also refreshes its deadline.
fn refresh(store: &MeetingStore, queue: &mut Queue, source: Source, sent: &[Receipt]) -> bool {
    let visible: HashMap<_, _> = sent
        .iter()
        .filter(|r| r.source == source)
        .map(|r| (r.id.as_str(), r))
        .collect();
    let mut matched = 0;
    let mut inspect = |t: &Todo| {
        if visible.get(t.id.as_str()).is_some_and(|r| r.matches(t)) {
            matched += 1;
        }
        due(t)
    };
    let at = match &source {
        Some(id) => store
            .get(id)
            .and_then(|m| m.todos.iter().filter_map(&mut inspect).min()),
        None => store
            .personal_todos()
            .ok()
            .and_then(|v| v.iter().filter_map(|i| inspect(&i.todo)).min()),
    };
    if let Some(at) = at {
        queue.insert(source, at);
    } else {
        queue.remove(&source);
    }
    matched == visible.len()
}

fn allowed(state: &AppState) -> bool {
    let settings = state.settings_store.get();
    settings.task_reminders
        && !(settings.quiet_while_recording && busy(&state.session_manager.get_status()))
}

fn make_window(app: &AppHandle) -> tauri::Result<()> {
    let win = WebviewWindowBuilder::new(
        app,
        "reminder",
        WebviewUrl::App("index.html?view=reminder".into()),
    )
    .title("MeetScribe 待办提醒")
    .inner_size(352.0, 162.0)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()?;
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let pos = PhysicalPosition::new(
            area.position.x + (area.size.width as i32 - (370. * scale) as i32).max(0),
            area.position.y + (area.size.height as i32 - (180. * scale) as i32).max(0),
        );
        let _ = win.set_position(pos);
    }
    let handle = app.clone();
    win.on_window_event(move |e| {
        if matches!(e, tauri::WindowEvent::Destroyed) {
            handle.state::<AppState>().reminders.wake();
        }
    });
    Ok(())
}

fn close_popup(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("reminder") {
        let _ = win.destroy();
    }
}

pub(crate) fn start(app: AppHandle) {
    let wake = app.state::<AppState>().reminders.wake.clone();
    app.listen("recording:status", move |_| wake.notify_one());
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let hub = &state.reminders;
        let store = state.meeting_store.clone();
        let mut queue = tauri::async_runtime::spawn_blocking(move || initialize(&store))
            .await
            .unwrap_or_default();
        let mut retry_after = Instant::now();
        while !state.is_quitting.load(Ordering::SeqCst) {
            let changed = std::mem::take(&mut *hub.dirty.lock().unwrap());
            let mut valid = true;
            if !changed.is_empty() {
                let sent = hub
                    .popup
                    .lock()
                    .unwrap()
                    .as_ref()
                    .map(|batch| batch.sent.clone())
                    .unwrap_or_default();
                for source in changed {
                    valid &= refresh(&state.meeting_store, &mut queue, source, &sent);
                }
            }
            let active = app.get_webview_window("reminder").is_some();
            let mut wait = Duration::from_secs(30);
            if active {
                let expired = hub
                    .popup
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_none_or(|batch| batch.created.elapsed() >= Duration::from_secs(25));
                let hide = state.settings_store.get().hide_reminder_text
                    && hub
                        .popup
                        .lock()
                        .unwrap()
                        .as_ref()
                        .and_then(|b| b.card.as_ref())
                        .is_some_and(|card| card.title.is_some());
                if !valid || hide || expired || !allowed(&state) {
                    close_popup(&app);
                }
                wait = Duration::from_secs(2);
            } else {
                if hub
                    .popup
                    .lock()
                    .unwrap()
                    .take()
                    .is_some_and(|batch| batch.card.is_none())
                {
                    // Back off when WebView initialization or disk writes fail.
                    // Otherwise an unwritable task file can cause a tight retry loop.
                    retry_after = Instant::now() + Duration::from_secs(30);
                }
                if let Some(&at) = queue.values().min() {
                    let now = Utc::now().timestamp_millis();
                    if at > now {
                        // Also check the wall clock after resume or a clock adjustment.
                        wait = wait.min(Duration::from_millis((at - now) as u64));
                    } else if retry_after > Instant::now() {
                        wait = retry_after.saturating_duration_since(Instant::now());
                    } else if allowed(&state) && state.task_permit().is_ok() {
                        let sources = queue
                            .iter()
                            .filter(|(_, at)| **at <= now)
                            .map(|(source, _)| source.clone())
                            .collect();
                        *hub.popup.lock().unwrap() = Some(Batch {
                            created: Instant::now(),
                            sources,
                            sent: vec![],
                            card: None,
                        });
                        // The hidden window claims the batch only when its JS is ready.
                        // A creation failure therefore leaves every alarm pending.
                        if make_window(&app).is_ok() {
                            wait = Duration::from_secs(2);
                        }
                    } else {
                        wait = Duration::from_secs(5);
                    }
                }
            }
            tokio::select! {
                _ = hub.wake.notified() => {},
                _ = tokio::time::sleep(wait) => {},
            }
        }
    });
}

// Re-read and modify under the same IO lock as ordinary edits. Notify only the
// main window, never send a transcript or credentials to the desktop card.
fn edit(
    app: &AppHandle,
    source: &Source,
    mut change: impl FnMut(&mut Todo) -> bool,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let store = &state.meeting_store;
    let mut apply = |items: &mut dyn Iterator<Item = &mut Todo>| {
        let mut any = false;
        for t in items {
            any |= change(t);
        }
        if any {
            Ok(())
        } else {
            Err("待办状态已改变".to_owned())
        }
    };
    match source {
        Some(id) => {
            let m = store.edit_reminders(id, |items| apply(&mut items.iter_mut()))?;
            let _ = app.emit_to("main", "reminders:meeting", (&m.id, &m.todos, m.updated_at));
        }
        None => {
            let tasks =
                store.edit_personal(|items| apply(&mut items.iter_mut().map(|i| &mut i.todo)))?;
            let _ = app.emit_to("main", "reminders:personal", tasks);
        }
    }
    Ok(())
}

fn claim(t: &mut Todo, source: &Source, now: i64) -> Option<Receipt> {
    let at = due(t).filter(|at| *at <= now)?;
    t.reminded_at = Some(now);
    Some(Receipt {
        source: source.clone(),
        id: t.id.clone(),
        at,
        sent: now,
    })
}

fn snooze(t: &mut Todo, receipt: &Receipt, now: i64) -> bool {
    if receipt.matches(t) {
        t.snoozed_until = Some(now + SNOOZE);
        t.reminded_at = None;
        t.spawned_from = None;
        return true;
    }
    false
}

#[tauri::command]
pub(crate) async fn reminder_popup(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Card>, String> {
    if window.label() != "reminder" {
        return Err("无效的提醒窗口".into());
    }
    let state = app.state::<AppState>();
    let _permit = state.task_permit()?;
    if !allowed(&state) {
        return Ok(None);
    }
    let mut guard = state.reminders.popup.lock().unwrap();
    let Some(batch) = guard.as_mut() else {
        return Ok(None);
    };
    if batch.card.is_some() {
        return Ok(batch.card.clone());
    }
    let now = Utc::now().timestamp_millis();
    let settings = state.settings_store.get();
    let mut first = None;
    for source in &batch.sources {
        let mut sent = vec![];
        let mut label = None;
        let result = edit(&app, source, |t| {
            if let Some(receipt) = claim(t, source, now) {
                if !settings.hide_reminder_text && label.is_none() {
                    label = Some(t.text.chars().take(160).collect::<String>());
                }
                sent.push(receipt);
                return true;
            }
            false
        });
        if result.is_ok() {
            if first.is_none() {
                first = label;
            }
            batch.sent.extend(sent);
        }
        state.reminders.changed(source.as_deref());
    }
    if !batch.sent.is_empty() {
        batch.created = Instant::now();
        batch.card = Some(Card {
            title: first,
            count: batch.sent.len(),
            at: batch.sent.iter().map(|r| r.at).min().unwrap_or(now),
            theme: settings.theme,
        });
        #[cfg(target_os = "windows")]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
            let hwnd = window.hwnd().map_err(|e| e.to_string())?;
            // Present a non-activating card even when another app owns keyboard focus.
            unsafe {
                ShowWindow(hwnd.0, SW_SHOWNOACTIVATE);
            }
        }
        #[cfg(not(target_os = "windows"))]
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(batch.card.clone())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Action {
    Close,
    Open,
    Snooze,
}

#[tauri::command]
pub(crate) async fn reminder_action(
    app: AppHandle,
    window: WebviewWindow,
    action: Action,
) -> Result<(), String> {
    if window.label() != "reminder" {
        return Err("无效的提醒窗口".into());
    }
    let state = app.state::<AppState>();
    let hub = &state.reminders;
    match action {
        Action::Close => (),
        Action::Open => {
            hub.route.store(true, Ordering::SeqCst);
            crate::desktop::show_main(&app);
            let _ = app.emit_to("main", "reminders:open", ());
        }
        Action::Snooze => {
            let _permit = state.task_permit()?;
            let guard = hub.popup.lock().unwrap();
            let batch = guard.as_ref().ok_or("提醒已关闭")?;
            let now = Utc::now().timestamp_millis();
            let mut saved = false;
            for source in &batch.sources {
                let receipts: HashMap<_, _> = batch
                    .sent
                    .iter()
                    .filter(|r| r.source == *source)
                    .map(|r| (r.id.as_str(), r))
                    .collect();
                if receipts.is_empty() {
                    continue;
                }
                saved |= edit(&app, source, |t| {
                    receipts
                        .get(t.id.as_str())
                        .is_some_and(|receipt| snooze(t, receipt, now))
                })
                .is_ok();
                hub.changed(source.as_deref());
            }
            if !saved {
                return Err("待办已更改或无法保存，请查看待办".into());
            }
        }
    }
    close_popup(&app);
    Ok(())
}

#[tauri::command]
pub(crate) fn take_reminder_route(
    window: WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> bool {
    window.label() == "main" && state.reminders.route.swap(false, Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn alarm() -> Todo {
        Todo {
            id: "task".into(),
            text: "准备演示".into(),
            reminder_at: Some(1000),
            ..Default::default()
        }
    }

    #[test]
    fn eligible_only_once_even_after_restart_and_snooze() {
        let mut task = alarm();
        assert!(claim(&mut task, &None, 999).is_none());
        let receipt = claim(&mut task, &None, 1050).unwrap();
        let mut task: Todo = serde_json::from_str(&serde_json::to_string(&task).unwrap()).unwrap();
        assert_eq!(due(&task), None);
        assert!(claim(&mut task, &None, 1100).is_none());
        assert!(snooze(&mut task, &receipt, 1100));
        assert!(!snooze(&mut task, &receipt, 1200));
        assert_eq!(due(&task), Some(601100));
        assert_eq!(task.reminder_at, Some(1000));
        assert!(claim(&mut task, &None, 601100).is_some());
        assert!(!snooze(&mut task, &receipt, 601200));
    }

    #[test]
    fn ignore_stale_receipts_and_hidden_tasks() {
        let mut task = alarm();
        let receipt = claim(&mut task, &None, 1001).unwrap();
        task.done = true;
        assert!(!snooze(&mut task, &receipt, 1002));
        task.done = false;
        task.reminder_at = Some(5000);
        assert!(!snooze(&mut task, &receipt, 1002));
        assert_eq!(
            next(&[
                Todo {
                    done: true,
                    ..alarm()
                },
                Todo {
                    deleted_at: Some(100),
                    ..alarm()
                }
            ]),
            None
        );
    }

    #[test]
    fn index_ignores_recycled_meetings_and_tracks_restore() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let store = MeetingStore::new(&root);
        let m = store.create(Some("项目周会".into()), None, None).unwrap();
        store
            .update(&m.id, |m| {
                m.todos.push(alarm());
                Ok(())
            })
            .unwrap();
        let mut queue = initialize(&store);
        assert_eq!(queue.get(&Some(m.id.clone())), Some(&1000));
        store.delete(&m.id).unwrap();
        refresh(&store, &mut queue, Some(m.id.clone()), &[]);
        assert!(queue.is_empty());
        store.restore(&m.id).unwrap();
        refresh(&store, &mut queue, Some(m.id), &[]);
        assert_eq!(queue.len(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}
