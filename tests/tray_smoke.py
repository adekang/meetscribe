"""Native Windows tray lifecycle test. Requires the QA debug binary and psutil."""

import ctypes as ct
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import subprocess
import time
import sys

import psutil

EXE = Path(__file__).resolve().parents[1] / "src-tauri/target/debug/meetscribe.exe"
QA = Path(os.environ["APPDATA"]) / "com.meetscribe.qa140"
image = EXE.read_bytes()
if b"com.meetscribe.qa140" not in image or any(
    "com.meetscribe.app".encode(codec) in image for codec in ("utf-8", "utf-16-le")
):
    raise RuntimeError("Use the isolated com.meetscribe.qa140 debug binary only")
del image
if QA.exists() and not (QA / "smoke-test").exists():
    raise RuntimeError("Refusing to use an unmarked QA profile")
settings = QA / "settings.json"
if settings.exists():
    prefs = json.loads(settings.read_text(encoding="utf-8-sig"))
    if (
        not prefs.get("minimizeToTray", True)
        or prefs.get("meetingDetection")
        or prefs.get("globalShortcuts")
        or prefs.get("autoStart")
    ):
        raise RuntimeError("Use a QA profile with only minimizeToTray enabled")
# The installed app uses a different single-instance lock. Only refuse
# an existing QA instance, and only ever drive windows owned by our child.
for process in psutil.process_iter(["name", "exe"]):
    if (process.info["name"] or "").lower() != EXE.name.lower():
        continue
    path = process.info["exe"]
    if not path or Path(path).resolve() == EXE.resolve():
        raise RuntimeError("Close other QA instances before testing")

user = ct.WinDLL("user32", use_last_error=True)
callback_type = ct.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
user.EnumWindows.argtypes = (callback_type, wt.LPARAM)
user.GetWindowThreadProcessId.argtypes = (wt.HWND, ct.POINTER(wt.DWORD))
user.IsWindowVisible.argtypes = (wt.HWND,)
user.GetWindowTextW.argtypes = (wt.HWND, wt.LPWSTR, ct.c_int)
user.PostMessageW.argtypes = (wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


def visible(pid):
    found = []

    @callback_type
    def inspect(hwnd, _):
        owner = wt.DWORD()
        user.GetWindowThreadProcessId(hwnd, ct.byref(owner))
        if owner.value == pid and user.IsWindowVisible(hwnd):
            title = ct.create_unicode_buffer(256)
            user.GetWindowTextW(hwnd, title, len(title))
            if "MeetScribe" in title.value:
                found.append(hwnd)
        return True

    user.EnumWindows(inspect, 0)
    return found


def start(*args):
    return subprocess.Popen(
        [str(EXE), *args], cwd=EXE.parent, creationflags=subprocess.CREATE_NO_WINDOW
    )


def wait_until(check, description):
    until = time.monotonic() + 14
    while time.monotonic() < until:
        if primary.poll() is not None:
            raise RuntimeError(f"Primary exited during {description}")
        value = check()
        if value:
            return value
        time.sleep(0.12)
    raise TimeoutError(description)


def webviews():
    found = []
    for child in root.children(recursive=True):
        try:
            if child.name().lower() == "msedgewebview2.exe":
                found.append(child.pid)
        except psutil.NoSuchProcess:
            pass  # WebView shutdown may race enumeration.
    return found


def wake():
    secondary = start()
    try:
        assert secondary.wait(timeout=12) == 0
    finally:
        if secondary.poll() is None:
            secondary.terminate()
            secondary.wait(timeout=5)
    windows = wait_until(lambda: visible(primary.pid), "secondary launch")
    assert len(windows) == 1
    wait_until(webviews, "WebView startup")
    print(
        "wake",
        "pid",
        primary.pid,
        "hwnd",
        windows[0],
        "secondary exited",
        secondary.returncode,
        flush=True,
    )
    return windows[0]


def send_close(hwnd):
    if hwnd not in visible(primary.pid):
        raise RuntimeError("Window no longer belongs to the test process")
    if not user.PostMessageW(hwnd, 0x0010, 0, 0):
        raise ct.WinError(ct.get_last_error())
    wait_until(
        lambda: not visible(primary.pid) and not webviews(),
        "close and release WebViews",
    )
    print(
        "tray",
        "pid",
        primary.pid,
        "windows",
        visible(primary.pid),
        "webviews",
        webviews(),
        flush=True,
    )


# An optional WebView2 test reopens a paused demo and asserts that final
# sentences also reach disk with no WebView resident. Scope CDP to this QA process.

demo = "--demo" in sys.argv
if demo:
    import socket
    import urllib.request
    from playwright.sync_api import sync_playwright

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
        f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --mute-audio"
    )
    endpoint = f"http://127.0.0.1:{port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def attach(pw):
        def active():
            try:
                with opener.open(endpoint + "/json/list", timeout=0.3) as reply:
                    return any(
                        "tauri.localhost" in p.get("url", "") for p in json.load(reply)
                    )
            except OSError:
                return False

        wait_until(active, "QA WebView")
        browser = pw.chromium.connect_over_cdp(endpoint, timeout=6000)
        page = next(
            p for c in browser.contexts for p in c.pages if "tauri.localhost" in p.url
        )
        page.set_default_timeout(5000)
        return page

    def status(page):
        return page.evaluate(
            '() => window.__TAURI_INTERNALS__.invoke("get_recording_status")'
        )

    def new_alarm(page, name, delay_ms=0):
        return page.evaluate(
            """async ([name,delay]) => {
            const invoke=window.__TAURI_INTERNALS__.invoke;
            const settings=await invoke("get_settings");
            if (settings.llm.apiKey!=="test-only" || !settings.taskReminders || !settings.quietWhileRecording)
                throw new Error("Isolated reminder QA settings required");
            const items=await invoke("save_personal_todo", {task:{text:name,project:"QA",reminderAt:Date.now()+delay}});
            return items.at(-1).id;
        }""",
            [name, delay_ms],
        )

    def check_demo():
        with sync_playwright() as pw:
            first = wake()
            page = attach(pw)
            page.get_by_text("模拟演示", exact=True).click()
            page.get_by_text("暂停", exact=True).click()
            page.get_by_text("继续", exact=True).wait_for()
            initial = status(page)
            assert initial["state"] == "paused"
            quiet_id = new_alarm(page, "录音免打扰验收")
            send_close(first)
            second = wake()
            page = attach(pw)
            page.get_by_text("继续", exact=True).wait_for()
            assert initial == status(page)
            page.get_by_text("继续", exact=True).click()
            page.get_by_text("暂停", exact=True).wait_for()
            send_close(second)
            path = QA / "meetings" / (initial["meetingId"] + ".json")
            wait_until(
                lambda: len(json.loads(path.read_text(encoding="utf-8"))["utterances"])
                >= 2,
                "background demo on disk",
            )
            assert not webviews()
            # Force a second clock tick while the demo is running in the tray.
            time.sleep(5.3)
            tasks = json.loads((QA / "personal-todos.json").read_text(encoding="utf-8"))
            assert next(t for t in tasks if t["id"] == quiet_id)["remindedAt"] is None
            assert not webviews() and not visible(primary.pid)
            third = wake()
            page = attach(pw)
            page.get_by_text("暂停", exact=True).wait_for()
            assert status(page)["meetingId"] == initial["meetingId"]
            page.locator(".utterance-row").nth(1).wait_for()
            page.get_by_text("停止", exact=True).click()
            page.get_by_text("模拟演示", exact=True).wait_for()
            assert status(page)["state"] == "idle"
            print("PASS: paused restore, tray-only demo writing, resume and stop")

            def delayed_card():
                return next(
                    (
                        p
                        for c in page.context.browser.contexts
                        for p in c.pages
                        if "view=reminder" in p.url
                    ),
                    None,
                )

            page.wait_for_timeout(5500)
            popup = wait_until(delayed_card, "deferred reminder after recording")
            popup.get_by_text("录音免打扰验收", exact=True).wait_for(timeout=6000)
            popup.get_by_label("关闭提醒").click()
            page.wait_for_timeout(450)
            assert popup.is_closed()
            print("PASS: no reminder while paused/recording, delivered when idle")
            new_alarm(page, "托盘中唤起待办", 6000)
            send_close(third)
            wait_until(
                lambda: visible(primary.pid), "reminder from tray without main WebView"
            )
            popup = attach(pw)
            assert "view=reminder" in popup.url
            popup.get_by_text("托盘中唤起待办", exact=True).wait_for(timeout=6000)
            popup.get_by_text("查看待办", exact=True).click()

            def main_ready():
                try:
                    with opener.open(endpoint + "/json/list", timeout=0.3) as reply:
                        return any(
                            "tauri.localhost" in e.get("url", "")
                            and "reminder" not in e["url"]
                            for e in json.load(reply)
                        )
                except OSError:
                    return False

            wait_until(main_ready, "recreate main from reminder")
            page = attach(pw)
            page.locator(".task-center h1").filter(has_text="待办提醒").wait_for(
                timeout=8000
            )
            page.locator(".agenda-item").get_by_text(
                "托盘中唤起待办", exact=True
            ).wait_for()
            wait_until(lambda: len(visible(primary.pid)) == 1, "single main window")
            send_close(visible(primary.pid)[0])
            print(
                "PASS: cold desktop card, main recreation into reminder list and WebView release"
            )


primary = start("--startup")
try:
    root = psutil.Process(primary.pid)
    time.sleep(2.5)
    assert primary.poll() is None and not visible(primary.pid) and not webviews()
    print(
        "silent startup",
        primary.pid,
        "windows",
        visible(primary.pid),
        "webviews",
        webviews(),
        flush=True,
    )
    if demo:
        check_demo()
    else:
        send_close(wake())
        send_close(wake())
finally:
    if primary.poll() is None:
        primary.terminate()
        primary.wait(timeout=5)
    print("test process exited", primary.poll() is not None, flush=True)
