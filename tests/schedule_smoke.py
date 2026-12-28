"""Exercise schedules, recovery and real desktop cards on the isolated QA client."""

from datetime import date, datetime, timedelta
import time

from playwright.sync_api import expect


def exercise_schedule(page, mid, invoke, snap, browser, out):
    settings = invoke("get_settings")
    assert settings["llm"]["apiKey"] == "test-only"
    assert settings["taskReminders"] and settings["quietWhileRecording"]

    def day(delta=0):
        return (date.today() + timedelta(days=delta)).isoformat()

    def click(label, root=None):
        (root or page).get_by_role("button", name=label, exact=True).first.click()

    def personal(title):
        return next(t for t in invoke("list_personal_todos") if t["text"] == title)

    def center():
        page.reload()
        page.locator(".nav-action").click()
        expect(page.locator(".task-center")).to_be_visible()

    def card():
        until = time.monotonic() + 12
        while time.monotonic() < until:
            for context in browser.contexts:
                for tab in context.pages:
                    if "view=reminder" in tab.url and not tab.is_closed():
                        expect(tab.get_by_label("待办提醒")).to_be_visible()
                        return tab
            page.wait_for_timeout(100)
        raise AssertionError("Desktop reminder WebView did not appear")

    def ensure_fit():
        assert not page.evaluate(
            """()=>[...document.querySelectorAll('.task-center,.task-editor,.task-line,dialog,fieldset,.task-filters,.agenda-item')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth])"""
        )

    center()
    click("按截止日")
    page.set_viewport_size({"width": 1000, "height": 660})
    name = "安排交付演示"
    editor = page.locator("dialog.task-editor")
    click("新建待办")
    editor.get_by_label("待办事项").fill(name)
    editor.get_by_label("计划日期").fill(day())
    editor.get_by_label("截止日期").fill(day(3))
    click("添加子任务", editor)
    editor.get_by_label("子任务 1", exact=True).fill("核对演示账号")
    editor.get_by_label("勾选子任务 1").check()
    click("添加提醒", editor)
    editor.get_by_label("提醒时间").fill(day(-1) + "T09:00")
    click("保存", editor)
    expect(editor.get_by_role("alert")).to_contain_text("提醒时间已过")
    editor.get_by_label("提醒时间").fill(day(1) + "T09:00")
    expect(editor.get_by_role("alert")).to_have_count(0)
    ensure_fit()
    snap("schedule-editor")
    click("保存", editor)
    row = page.locator(".task-line").filter(has_text=name)
    expect(row).to_be_visible()
    click("快捷延期 · " + name, row)
    quick = page.get_by_role("dialog", name="快捷延期")
    expect(quick.get_by_label("同步移动提醒")).to_be_checked()
    ensure_fit()
    snap("schedule-quick")
    quick.get_by_role("button", name="明天").click()
    expect(quick).to_have_count(0)
    t = personal(name)
    assert (t["plannedDate"], t["dueDate"]) == (day(1), day(3))
    assert (
        datetime.fromtimestamp(t["reminderAt"] / 1000).isoformat()
        == day(2) + "T09:00:00"
    )
    click("快捷延期 · " + name, row)
    quick.get_by_role("button", name="截止日期").click()
    expect(quick.get_by_label("同步移动提醒")).not_to_be_checked()
    quick.get_by_label("自选日期").fill(day(4))
    click("应用", quick)
    expect(quick).to_have_count(0)
    updated = personal(name)
    assert updated["plannedDate"] == t["plannedDate"]
    assert updated["dueDate"] == day(4) and updated["reminderAt"] == t["reminderAt"]
    click("按计划日")
    center()
    expect(page.get_by_role("button", name="按计划日")).to_have_attribute(
        "aria-pressed", "true"
    )
    page.get_by_label("搜索待办").fill(name)
    expect(page.locator('[data-group="week"]')).to_contain_text(name)
    expect(row).to_contain_text("截止 " + day(4))
    ensure_fit()
    click("日历")
    click("今天")
    page.locator('[data-day="' + day(1) + '"]').click()
    expect(page.locator(".calendar-agenda")).to_contain_text(name)
    click("新建待办")
    expect(editor.get_by_label("计划日期")).to_have_value(day(1))
    expect(editor.get_by_label("截止日期")).to_have_value("")
    click("取消", editor)
    click("按截止日")
    expect(page.locator(".calendar-agenda")).not_to_contain_text(name)
    page.get_by_label("选择日期").fill(day(4))
    expect(page.locator(".calendar-agenda")).to_contain_text(name)
    click("列表")
    click("重置筛选")
    print(
        "PASS: independent plans and deadlines, quick moves, reminder follow, date-specific calendars"
    )

    row.get_by_title("删除待办").click()
    click("确认删除", row)
    expect(row).to_have_count(0)
    assert personal(name)["deletedAt"] is not None
    center()
    click("任务回收站")
    deleted = page.locator("article").filter(has_text=name)
    expect(deleted).to_contain_text("子任务 1/1")
    click("永久删除", deleted)
    confirm = page.get_by_role("dialog", name="永久删除待办")
    expect(confirm).to_contain_text(name)
    click("取消", confirm)
    click("深色")
    ensure_fit()
    snap("schedule-trash")
    click("恢复", deleted)
    expect(deleted).to_have_count(0)
    restored = personal(name)
    assert restored == updated
    previous = page.locator("article").filter(has_text="整理参考文献")
    click("永久删除", previous)
    click("确认永久删除", confirm)
    expect(previous).to_have_count(0)
    assert not any(t["text"] == "整理参考文献" for t in invoke("list_personal_todos"))
    click("浅色")
    click("列表")
    link = "核对首句行动项"
    linked_row = page.locator(".task-line").filter(has_text=link)
    linked_row.get_by_title("删除待办").click()
    click("确认删除", linked_row)
    expect(linked_row).to_have_count(0)
    assert not invoke("search_meetings", {"query": link})
    click("任务回收站")
    click("恢复", page.locator("article").filter(has_text=link))
    expect(page.locator("article").filter(has_text=link)).to_have_count(0)
    rec = invoke("get_meeting", {"id": mid})
    restored_link = next(t for t in rec["todos"] if t["text"] == link)
    assert restored_link["atMs"] == 0 and restored_link["sourceUtteranceId"] == "u0"
    assert invoke("search_meetings", {"query": link})
    click("待办提醒")
    expect(page.locator(".agenda-item")).to_contain_text(name)
    ensure_fit()
    snap("schedule-inbox")
    print(
        "PASS: personal and meeting task recovery, confirmed purge, persisted metadata, search and source"
    )

    # Disable delivery and schedule a batch. A completed or recycled task must
    # neither appear on the card nor receive a sent timestamp.
    invoke("save_settings", {"settings": {**settings, "taskReminders": False}})
    at = int(time.time() * 1000) - 100
    for title in ["已回收的提醒", "已完成的提醒", "桌面私密提醒甲", "桌面私密提醒乙"]:
        items = invoke(
            "save_personal_todo",
            {
                "task": {
                    "text": title,
                    "project": "提醒",
                    "reminderAt": at,
                    "done": "已完成" in title,
                }
            },
        )
        if "已回收" in title:
            invoke("delete_personal_todo", {"todoId": items[-1]["id"]})
    page.wait_for_timeout(350)
    assert personal("桌面私密提醒甲")["remindedAt"] is None
    invoke("save_settings", {"settings": {**settings, "hideReminderText": True}})
    popup = card()
    expect(popup.locator("body")).to_contain_text("2 项待办")
    expect(popup.locator("body")).not_to_contain_text("私密")
    popup.screenshot(path=out / "schedule-private.png")
    click("全部稍后 10 分钟", popup)
    page.wait_for_timeout(400)
    assert popup.is_closed()
    assert personal("已回收的提醒")["remindedAt"] is None
    assert personal("已完成的提醒")["remindedAt"] is None
    for title in ["桌面私密提醒甲", "桌面私密提醒乙"]:
        saved = personal(title)
        assert saved["reminderAt"] == at and saved["remindedAt"] is None
        assert 590000 <= saved["snoozedUntil"] - time.time() * 1000 <= 600000
    invoke("save_settings", {"settings": settings})
    click("列表")
    future = int(time.time() * 1000) + 1300
    invoke(
        "save_todo", {"id": mid, "todo": {"text": "会议桌面提醒", "reminderAt": future}}
    )
    popup = card()
    expect(popup.locator("body")).to_contain_text("会议桌面提醒")
    assert time.time() * 1000 >= future
    popup.screenshot(path=out / "schedule-card.png")
    click("查看待办", popup)
    expect(page.locator(".task-center h1")).to_have_text("待办提醒")
    expect(page.locator(".task-center")).to_contain_text("会议桌面提醒")
    assert personal("桌面私密提醒乙")["snoozedUntil"] is not None
    ensure_fit()
    snap("schedule-received")
    print(
        "PASS: actual scheduled desktop cards, disabling, privacy, batch snooze, completed/trash suppression, meeting open"
    )

    # Completing a visible reminder in the main window dismisses its stale card.
    invoke(
        "save_personal_todo",
        {
            "task": {
                "text": "弹窗完成联动",
                "project": "提醒",
                "reminderAt": int(time.time() * 1000) + 1200,
            }
        },
    )
    popup = card()
    expect(popup.locator("body")).to_contain_text("弹窗完成联动")
    page.get_by_label("完成 弹窗完成联动", exact=True).click()
    expect(page.get_by_label("完成 弹窗完成联动", exact=True)).to_have_count(0)
    page.wait_for_timeout(900)
    assert popup.is_closed()
    assert personal("弹窗完成联动")["done"]
    # Do not leave a timed alarm in the shared synthetic profile for later tests.
    for title in ["桌面私密提醒甲", "桌面私密提醒乙"]:
        invoke("delete_personal_todo", {"todoId": personal(title)["id"]})
    print("PASS: completing a displayed reminder dismisses the live card")
