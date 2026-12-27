//! Windows integrations are opt-in. Registration belongs to the hotkey thread and
//! is released there, including when just one binding conflicts with another app.
use super::{dispatch, meeting_name, Action, Clients};
use std::{ffi::OsString, io, os::windows::ffi::OsStringExt, ptr::null_mut, sync::mpsc, thread};
use tauri::AppHandle;
use windows_sys::Win32::{
    Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        Threading::GetCurrentThreadId,
    },
    UI::{
        Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
        },
        WindowsAndMessaging::{
            GetMessageW, MessageBoxW, PeekMessageW, PostThreadMessageW, IDYES, MB_DEFBUTTON2,
            MB_ICONQUESTION, MB_SETFOREGROUND, MB_YESNO, MSG, PM_NOREMOVE, WM_HOTKEY, WM_QUIT,
        },
    },
};
use winreg::{
    enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE},
    RegKey, RegValue,
};

const BINDINGS: [(u8, Action); 4] = [
    (b'R', Action::Toggle),
    (b'S', Action::Pause),
    (b'M', Action::Mark),
    (b'C', Action::Caption),
];

pub(super) struct Hotkeys {
    thread_id: u32,
    worker: Option<thread::JoinHandle<()>>,
}

impl Hotkeys {
    pub(super) fn install(app: AppHandle, shift: bool) -> Result<Self, String> {
        let (ready, result) = mpsc::channel();
        let worker = thread::Builder::new()
            .name("meeting-hotkeys".into())
            .spawn(move || {
                // RegisterHotKey(NULL, ...) posts WM_HOTKEY to this thread's message queue.
                // Create the queue before advertising the thread ID to PostThreadMessageW.
                let mut msg = MSG::default();
                unsafe {
                    PeekMessageW(&mut msg, null_mut(), 0, 0, PM_NOREMOVE);
                }
                let mut registered = Vec::with_capacity(BINDINGS.len());
                for (key, _) in BINDINGS {
                    let flags =
                        MOD_ALT | MOD_CONTROL | MOD_NOREPEAT | if shift { MOD_SHIFT } else { 0 };
                    if unsafe { RegisterHotKey(null_mut(), key.into(), flags, key.into()) } == 0 {
                        let error = io::Error::last_os_error();
                        for id in registered {
                            unsafe {
                                UnregisterHotKey(null_mut(), id);
                            }
                        }
                        let _ = ready.send(Err(format!(
                            "Ctrl+Alt+{}{} 被占用，请切换快捷键组合（{error}）",
                            if shift { "Shift+" } else { "" },
                            char::from(key)
                        )));
                        return;
                    }
                    registered.push(i32::from(key));
                }
                if ready.send(Ok(unsafe { GetCurrentThreadId() })).is_ok() {
                    while unsafe { GetMessageW(&mut msg, null_mut(), 0, 0) } > 0 {
                        if msg.message == WM_HOTKEY {
                            if let Some((_, action)) =
                                BINDINGS.iter().find(|(k, _)| msg.wParam == *k as usize)
                            {
                                dispatch(&app, *action);
                            }
                        }
                    }
                }
                for id in registered {
                    unsafe {
                        UnregisterHotKey(null_mut(), id);
                    }
                }
            })
            .map_err(|e| format!("无法启动快捷键监听（{e}）"))?;
        let thread_id = result.recv().map_err(|_| "快捷键监听意外退出")??;
        Ok(Self {
            thread_id,
            worker: Some(worker),
        })
    }
}

impl Drop for Hotkeys {
    fn drop(&mut self) {
        if unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0) } != 0 {
            if let Some(worker) = self.worker.take() {
                let _ = worker.join();
            }
        }
    }
}

const RUN_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APP_NAME: &str = "MeetScribe";

/// Keep the previous registry value so a failed JSON save can restore it exactly.
pub(super) struct StartupChange {
    key: RegKey,
    previous: Option<RegValue<'static>>,
}

fn run_command(path: &std::path::Path) -> OsString {
    let mut command = OsString::from("\"");
    command.push(path);
    command.push("\" --startup");
    command
}

impl StartupChange {
    pub(super) fn apply(enabled: bool) -> io::Result<Self> {
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey_with_flags(RUN_PATH, KEY_SET_VALUE | KEY_QUERY_VALUE)?;
        let previous = match key.get_raw_value(APP_NAME) {
            Ok(value) => Some(value),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(e) => return Err(e),
        };
        if enabled {
            key.set_value(APP_NAME, &run_command(&std::env::current_exe()?))?;
        } else if previous.is_some() {
            key.delete_value(APP_NAME)?;
        }
        Ok(Self { key, previous })
    }

    pub(super) fn rollback(self) -> io::Result<()> {
        match self.previous {
            Some(value) => self.key.set_raw_value(APP_NAME, &value),
            None => self.key.delete_value(APP_NAME).or_else(|e| {
                if e.kind() == io::ErrorKind::NotFound {
                    Ok(())
                } else {
                    Err(e)
                }
            }),
        }
    }
}

pub(super) fn running_clients() -> io::Result<Clients> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let mut process = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut clients = Clients::new();
    let mut next = unsafe { Process32FirstW(snapshot, &mut process) };
    while next != 0 {
        let len = process
            .szExeFile
            .iter()
            .position(|c| *c == 0)
            .unwrap_or(process.szExeFile.len());
        let exe = OsString::from_wide(&process.szExeFile[..len]);
        if let Some(name) = exe.to_str().and_then(meeting_name) {
            clients.insert(name);
        }
        next = unsafe { Process32NextW(snapshot, &mut process) };
    }
    unsafe {
        CloseHandle(snapshot);
    }
    Ok(clients)
}

pub(super) fn confirm_start(clients: &str) -> bool {
    let message = format!("检测到 {clients} 正在运行。是否新建会议并开始录音？\n\n将按当前音频设置采集声音，并发送至通义听悟实时转写。");
    let body: Vec<u16> = message.encode_utf16().chain([0]).collect();
    let title: Vec<u16> = "MeetScribe · 会议提醒".encode_utf16().chain([0]).collect();
    // The safe default is No, including if the user is typing when the dialog appears.
    unsafe {
        MessageBoxW(
            null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_DEFBUTTON2 | MB_ICONQUESTION | MB_SETFOREGROUND,
        ) == IDYES
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_quotes_spaces_and_preserves_unicode() {
        let path = std::path::Path::new(r"C:\Program Files\会议助手\meetscribe.exe");
        assert_eq!(
            run_command(path),
            r#""C:\Program Files\会议助手\meetscribe.exe" --startup"#
        );
    }

    #[test]
    fn bindings_are_distinct() {
        let keys: std::collections::HashSet<u8> = BINDINGS.iter().map(|(key, _)| *key).collect();
        assert_eq!(keys.len(), BINDINGS.len());
    }
}
