"""Windows smoke test for an isolated debug build. See README. No real cloud calls."""

import ctypes
import json
import os
import socket
import subprocess
import threading
import time
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
EXE = ROOT / "src-tauri/target/debug/meetscribe.exe"
QA = Path(os.environ["APPDATA"]) / "com.meetscribe.qa140"
OUT = ROOT / "src-tauri/target/qa"
OUT.mkdir(exist_ok=True)
image = EXE.read_bytes()
if b"com.meetscribe.qa140" not in image or b"com.meetscribe.app" in image:
    raise RuntimeError("Only run with a QA identifier")
del image
if QA.exists():
    if not (QA / "smoke-test").exists():
        raise RuntimeError("Existing directory is not owned by QA")
QA.mkdir(exist_ok=True)
(QA / "smoke-test").touch()
(QA / "personal-todos.json").unlink(missing_ok=True)
(QA / "task-reviews.json").unlink(missing_ok=True)
for folder in ["meetings", "trash", "recordings"]:
    (QA / folder).mkdir(exist_ok=True)
    for file in (QA / folder).glob("mtg-*"):
        if file.is_file() and file.suffix in (".wav", ".json"):
            file.unlink()


def wav(file, seconds):
    with wave.open(str(file), "wb") as f:
        f.setparams((1, 2, 16000, 0, "NONE", ""))
        f.writeframes(b"\0\0" * (16000 * seconds))


mid = "mtg-1000-aaa777"
audio = QA / "recordings" / (mid + "_mixed.wav")
wav(audio, 70)
wav(OUT / "import-test.wav", 4)


def save(file, data):
    file.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


lines = [
    ("sys:1", "这次主要讨论新版本的试用安排。我们先过一下进度，再确认下周的分工。"),
    ("me", "录音和逐字稿已经对齐。现在点时间戳，就能听到发言的原声。"),
    ("sys:2", "测试组想再补一轮蓝牙耳机和弱网切换测试，周五之前可以给出结果。"),
    ("sys:1", "可以。那试用名单由小林整理，周四下班前发给大家。"),
    ("me", "我会把收集到的反馈按项目归类，下周一例会一起看。"),
    ("sys:2", "还有一项需要确认，导入的视频会保留原件吗？"),
    ("me", "原件会保留。导入后可以直接在本地回听。"),
]
save(
    QA / "meetings" / (mid + ".json"),
    dict(
        id=mid,
        title="产品周会 · 试用安排",
        createdAt=1798304400000,
        updatedAt=1798304400000,
        durationMs=70000,
        captureMode="mixed",
        recordingMode="tingwu",
        speakerNames={"me": "我", "sys:1": "王宁", "sys:2": "林晓"},
        audioFiles={"mixedWav": str(audio)},
        summaries=[],
        utterances=[
            dict(
                id=f"u{i}",
                speakerKey=k,
                channel="system",
                text=t,
                startMs=i * 10000,
                endMs=i * 10000 + 9000,
                isFinal=True,
                createdAt=1000 + i,
            )
            for i, (k, t) in enumerate(lines)
        ],
    ),
)


class Model(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        reply = (
            "新版本试用及测试排期"
            if "会议标题" in body["messages"][0]["content"]
            else json.dumps(
                [
                    dict(
                        text="整理试用名单",
                        owner="林晓",
                        dueDate="2026-12-31",
                        source=4,
                    )
                ]
            )
        )
        data = json.dumps({"choices": [{"message": {"content": reply}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
threading.Thread(target=server.serve_forever, daemon=True).start()
save(
    QA / "settings.json",
    {
        "theme": "light",
        "autoCheckUpdates": False,
        "llm": {
            "baseUrl": f"http://127.0.0.1:{server.server_port}/v1",
            "apiKey": "test-only",
        },
    },
)
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
env = dict(
    os.environ,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --mute-audio",
)
proc = subprocess.Popen([EXE], env=env, creationflags=subprocess.CREATE_NO_WINDOW)
try:
    with sync_playwright() as pw:
        endpoint = f"http://127.0.0.1:{port}"
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        for _ in range(75):
            try:
                with opener.open(endpoint + "/json/list", timeout=0.25) as res:
                    if any(
                        "tauri.localhost" in p.get("url", "") for p in json.load(res)
                    ):
                        break
            except OSError:
                pass
            time.sleep(0.1)
        else:
            raise RuntimeError("WebView2 did not expose a local QA endpoint")
        browser = pw.chromium.connect_over_cdp(endpoint, timeout=6000)
        context=browser.contexts[0]
        page=context.pages[0] if context.pages else context.wait_for_event("page", timeout=8000)
        page.wait_for_url("**://tauri.localhost/**", timeout=8000)
        page.set_default_timeout(6000)
        page.on("pageerror", lambda err: print("PAGE ERROR", err))
        page.on(
            "console",
            lambda msg: print("console:", msg.text[:300])
            if msg.type == "error"
            else None,
        )

        def click(s):
            page.get_by_text(s, exact=True).first.click()

        def title(s):
            page.get_by_title(s, exact=True).first.click()

        def invoke(cmd, args=None):
            return page.evaluate(
                "([cmd,args])=>window.__TAURI_INTERNALS__.invoke(cmd,args)",
                [cmd, args or {}],
            )

        def snap(name):
            page.screenshot(path=OUT / (name + ".png"))

        try:
            expect(page.locator(".utterance-row")).to_have_count(7)
            assert invoke("get_settings")["llm"]["apiKey"] == "test-only"
            snap("light")
            print(
                "ready",
                page.url,
                page.locator("audio").evaluate("a=>[a.src,a.duration,a.error?.code]"),
                flush=True,
            )
            page.locator(".utterance-row .time-link").nth(2).click()
            page.wait_for_function(
                '()=>document.querySelector("audio").currentTime>20.08'
            )
            page.get_by_label("播放速度").select_option("1.5")
            assert page.locator("audio").evaluate("a=>a.playbackRate") == 1.5
            title("暂停播放")
            page.locator(".utterance-text").nth(5).click()
            page.wait_for_function(
                '()=>document.querySelector("audio").currentTime>50.08'
            )
            title("暂停播放")
            page.locator(".utterance-text").nth(2).click()
            page.wait_for_function(
                '()=>document.querySelector("audio").currentTime>20 && document.querySelector("audio").currentTime<22'
            )
            title("暂停播放")
            title("标记当前位置")
            expect(page.locator(".pin-line")).to_have_count(1)
            title("设置所属项目")
            page.get_by_label("项目名称").fill("桌面应用")
            title("保存项目")
            expect(page.locator(".project-button")).to_have_text("桌面应用")
            click("待办")
            click("提取待办")
            expect(page.locator(".task-line")).to_have_count(1)
            click("手动添加")
            page.get_by_label("待办事项").fill("发送测试结果")
            page.get_by_label("负责人").fill("我")
            page.get_by_label("截止日期").fill("2026-12-31")
            click("保存")
            expect(page.locator(".task-line")).to_have_count(2)
            page.locator(".task-line [type=checkbox]").last.click()
            expect(page.locator(".completed")).to_have_count(1)
            title("AI 命名")
            expect(page.locator(".meeting-title span")).to_have_text(
                "新版本试用及测试排期"
            )
            click("深色")
            page.wait_for_timeout(400)
            snap("dark")
            page.set_viewport_size({"width": 1000, "height": 660})
            page.wait_for_timeout(300)
            snap("compact")
            assert page.evaluate(
                '()=>[...document.querySelectorAll(".app-shell,.sidebar,.transcript-main,.library-panel,.task-controls,.workspace-header")].every(x=>x.scrollWidth<=x.clientWidth+1)'
            )
            print(
                "PASS: playback seek & speed, projects, manual and AI tasks, naming, light/dark/compact",
                flush=True,
            )
            # Validate responsive utility classes in the actual WebView, not just DOM text.
            assert (
                page.locator(".sidebar").evaluate(
                    "e=>getComputedStyle(e).containerType"
                )
                == "inline-size"
            )
            assert (
                page.locator(".transcript-main").evaluate(
                    "e=>getComputedStyle(e).containerType"
                )
                == "inline-size"
            )
            click("设置")
            for tab in [
                "阿里云通义听悟",
                "AI 大模型",
                "音频设备",
                "软件更新",
                "外观与常规",
            ]:
                page.locator(".modal-tabs").get_by_text(tab, exact=True).click()
                assert page.locator(".modal-dialog").evaluate(
                    'e=>[e,...e.querySelectorAll(".modal-tabs,.modal-body,.modal-footer")].every(el=>el.scrollWidth<=el.clientWidth+1)'
                ), tab
            expect(page.get_by_text("启用全局快捷键")).to_be_visible()
            snap("settings")
            click("取消")
            page.emulate_media(color_scheme="light", reduced_motion="reduce")
            click("系统")
            expect(page.locator("html")).to_have_attribute("data-theme", "light")
            page.emulate_media(color_scheme="dark", reduced_motion="reduce")
            expect(page.locator("html")).to_have_attribute("data-theme", "dark")
            click("深色")
            print(
                "PASS: container queries, settings layout and live system theme",
                flush=True,
            )
            # Exercise the separate frameless WebView using only synthetic transcript data.
            page.get_by_role("button", name="悬浮字幕", exact=True).click()
            until = time.monotonic() + 10
            caption = None
            while time.monotonic() < until:
                caption = next(
                    (
                        p
                        for c in browser.contexts
                        for p in c.pages
                        if "caption" in p.url
                    ),
                    None,
                )
                if caption:
                    break
                page.wait_for_timeout(120)
            assert caption is not None, "Missing caption WebView"
            expect(caption.locator(".caption-shell")).to_be_visible()
            caption.get_by_text("取消置顶", exact=True).click()
            caption.get_by_text("恢复置顶", exact=True).click()
            caption.get_by_title("放大字幕字号").click()
            caption.get_by_title("缩小字幕字号").click()
            assert caption.locator(".caption-topbar").evaluate(
                "e=>e.scrollWidth<=e.clientWidth+1"
            )
            caption.screenshot(path=OUT / "caption.png")
            caption.locator(".caption-shell").press("Escape")
            expect(
                page.get_by_role("button", name="悬浮字幕", exact=True)
            ).to_be_visible()
            print("PASS: floating captions, pinning, size, Esc", flush=True)
            settings = invoke("get_settings")
            assert not any(
                settings[k]
                for k in [
                    "autoStart",
                    "meetingDetection",
                    "globalShortcuts",
                    "autoTitle",
                ]
            )
            try:
                for mod in [3, 7]:
                    invoke(
                        "save_settings",
                        {
                            "settings": dict(
                                settings, globalShortcuts=True, shortcutShift=mod == 7
                            )
                        },
                    )
                    for key in "RSMC":
                        if ctypes.windll.user32.RegisterHotKey(
                            None, 871, mod, ord(key)
                        ):
                            ctypes.windll.user32.UnregisterHotKey(None, 871)
                            raise AssertionError("global shortcut was not registered")
                print(
                    "PASS: four Windows hotkeys registered in both presets", flush=True
                )
            finally:
                invoke("save_settings", {"settings": settings})
            click("模拟演示")
            page.wait_for_selector(".live-timer-pill")
            page.wait_for_timeout(1200)
            click("暂停")
            page.wait_for_selector("text=继续")
            paused = invoke("get_recording_status")
            assert paused["state"] == "paused"
            click("标记重点")
            page.wait_for_timeout(1100)
            assert (
                invoke("get_recording_status")["startedAtMs"] == paused["startedAtMs"]
            )
            snap("paused")
            page.locator(".nav-action").click()
            expect(page.locator(".task-center")).to_be_visible()
            page.locator(".task-center .task-link").first.click()
            expect(page.locator(".task-center")).to_be_visible()
            assert invoke("get_recording_status")["state"] == "paused"
            click("已暂停 · 返回会议")
            click("继续")
            page.wait_for_selector("text=暂停")
            click("停止")
            page.wait_for_selector(".live-timer-pill", state="detached")
            expect(page.locator(".meeting-item")).to_have_count(2)
            assert audio.stat().st_size == 2240044
            print(
                "PASS: new record, pause, frozen timer, marker, resume, stop, old audio integrity",
                flush=True,
            )
            q = page.get_by_label("搜索全部会议")
            q.fill("弱网切换")
            page.locator(".search-snippet").first.click()
            expect(page.locator(".utterance-row.playing")).to_contain_text("蓝牙耳机")
            q.fill("")
            page.locator(".meeting-item.active").hover()
            page.locator(".meeting-item.active button").click()
            confirm = page.locator(".meeting-item.active .confirm-danger")
            assert confirm.evaluate(
                "e=>e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight<=e.clientHeight+1"
            )
            confirm.click()
            expect(page.locator(".meeting-item")).to_have_count(1)
            title("回收站")
            click("恢复")
            expect(page.locator(".meeting-item")).to_have_count(2)
            page.locator(".nav-action").click()
            expect(page.locator(".task-center")).to_be_visible()
            page.locator('[data-group="completed"] button[aria-expanded]').click()
            expect(page.locator(".task-line")).to_have_count(2)
            click("会议记录")
            rec = invoke("import_media", {"path": str(OUT / "import-test.wav")})
            assert rec["durationMs"] == 4000 and len(rec["gaps"]) == 1
            page.get_by_text("import-test", exact=True).first.click()
            expect(page.get_by_text("用听悟转写", exact=True)).to_be_visible()
            assert (OUT / "import-test.wav").stat().st_size == 128044
            print(
                "PASS: search and source jump, trash, restore, all tasks, native import",
                flush=True,
            )
            page.set_viewport_size({"width": 1340, "height": 840})
            click("新建会议")
            click("浅色")
            page.wait_for_timeout(320)
            snap("empty")
            page.get_by_label("筛选项目").select_option(label="桌面应用")
            expect(page.locator(".meeting-item")).to_have_count(1)
            page.get_by_label("筛选项目").select_option(label="全部项目")
            expect(page.locator(".meeting-item")).to_have_count(4)
            print("PASS: project filters and empty state", flush=True)
            from task_center_smoke import exercise_task_center

            exercise_task_center(page, mid, invoke, snap)
            from planner_smoke import exercise_planner

            exercise_planner(page, mid, invoke, snap)
            from schedule_smoke import exercise_schedule

            exercise_schedule(page, mid, invoke, snap, browser, OUT)
        except Exception:
            snap("failure")
            print(page.locator("body").inner_text()[:640], flush=True)
            raise
finally:
    if proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=8)
    server.shutdown()
