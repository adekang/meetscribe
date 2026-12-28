"""Read the public GitHub release through an isolated, installer-disabled WebView2 build."""

import json
import os
import re
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
QA = Path(os.environ["APPDATA"]) / "com.meetscribe.qa140"
OUT = ROOT / "src-tauri/target/qa"
VERSION = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf8"))[
    "version"
]
PREVIOUS = os.environ.get("MEETSCRIBE_PREVIOUS_VERSION", "1.6.0")
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", PREVIOUS) or PREVIOUS == VERSION:
    raise ValueError("Supply a previous test version with MEETSCRIBE_PREVIOUS_VERSION")
if not (QA / "smoke-test").exists():
    raise RuntimeError("Run the regular desktop smoke test first")
config = json.loads((QA / "settings.json").read_text(encoding="utf8"))
if (
    config.get("autoStart")
    or config.get("meetingDetection")
    or config.get("globalShortcuts")
    or config.get("llm", {}).get("apiKey") != "test-only"
):
    raise RuntimeError("An isolated test profile is required")


def run(exe, older):
    binary = exe.read_bytes()
    if b"com.meetscribe.qa140" not in binary or b"com.meetscribe.app" in binary:
        raise RuntimeError("QA build required")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(
        os.environ,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --mute-audio",
    )
    proc = subprocess.Popen([exe], env=env, creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        with sync_playwright() as pw:
            debug = f"http://127.0.0.1:{port}"
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(90):
                try:
                    with opener.open(debug + "/json/list", timeout=0.3) as res:
                        if any(
                            "tauri.localhost" in p.get("url", "")
                            for p in json.load(res)
                        ):
                            break
                except OSError:
                    pass
                time.sleep(0.1)
            else:
                raise RuntimeError("WebView2 did not start")
            browser = pw.chromium.connect_over_cdp(debug, timeout=6000)
            page = next(
                p
                for c in browser.contexts
                for p in c.pages
                if "tauri.localhost" in p.url
            )
            page.set_default_timeout(8000)
            page.set_viewport_size({"width": 1100, "height": 710})

            def click(s):
                page.get_by_text(s, exact=True).first.click()

            def call(name, args=None):
                return page.evaluate(
                    "([cmd,args])=>window.__TAURI_INTERNALS__.invoke(cmd,args)",
                    [name, args or {}],
                )

            def phase(wanted, seconds):
                until = time.monotonic() + seconds
                while time.monotonic() < until:
                    state = call("update_status")
                    if state["phase"] == "error":
                        raise RuntimeError(state["error"])
                    if state["phase"] == wanted:
                        return state
                    page.wait_for_timeout(120)
                raise TimeoutError(wanted)

            try:
                click("设置")
                click("软件更新")
                page.get_by_text("检查更新", exact=True).click()
                current = call("update_status")["currentVersion"]
                assert current == (PREVIOUS if older else VERSION), current
                if not older:
                    phase("current", 35)
                    expect(page.get_by_text("已是最新版本", exact=True)).to_be_visible()
                    page.screenshot(path=OUT / "updates-current.png")
                    print("PASS: current version", current, flush=True)
                    return
                state = phase("available", 35)
                assert state["version"] == VERSION
                expect(page.get_by_text("下载更新", exact=True)).to_be_enabled()
                page.screenshot(path=OUT / "updates-available.png")
                click("下载更新")
                state = phase("ready", 195)
                expect(page.get_by_text("签名已验证", exact=True)).to_be_visible()
                assert state["downloaded"] > 1000000
                print(
                    "PASS: public manifest, release notes and verified download",
                    state["version"],
                    state["downloaded"],
                    flush=True,
                )
                click("安装并重启")
                expect(page.get_by_text("确认安装", exact=True)).to_be_enabled()
                page.screenshot(path=OUT / "updates-ready.png")
                click("稍后")
                click("取消")
                click("模拟演示")
                click("暂停")
                expect(page.get_by_text("继续", exact=True)).to_be_visible()
                click("设置")
                click("软件更新")
                expect(page.get_by_text("安装并重启", exact=True)).to_be_disabled()
                try:
                    call("install_update", {"version": VERSION})
                except Exception as error:
                    assert "停止并保存录音" in str(error), str(error)
                else:
                    raise AssertionError("Installation while paused was not rejected")
                assert call("update_status")["phase"] == "ready"
                click("取消")
                click("停止")
                expect(page.get_by_text("模拟演示", exact=True)).to_be_visible()
                print(
                    "PASS: confirmation, defer and paused-session install guard",
                    flush=True,
                )
            except Exception:
                page.screenshot(path=OUT / "updates-diagnostic.png")
                raise
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=8)


run(ROOT / "src-tauri/target/debug/meetscribe.exe", False)
time.sleep(1)
run(OUT / f"update-from-{PREVIOUS}.exe", True)
