"""Native task-center checks. Only called on the isolated desktop_smoke profile."""

from datetime import date, timedelta
from playwright.sync_api import expect


def exercise_task_center(page, meeting_id, invoke, snap):
    today = date.today()

    def day(offset):
        return (today + timedelta(days=offset)).isoformat()

    def show_center():
        page.locator(".nav-action").click()
        expect(page.locator(".task-center")).to_be_visible()

    def btn(text):
        return page.get_by_role("button", name=text, exact=True).first

    def click(text):
        btn(text).click()

    def add(text, offset, owner, priority, project="个人计划", linked=False):
        click("新建待办")
        expect(editor.get_by_label("关联会议")).to_have_value("")
        if linked:
            editor.get_by_label("关联会议").select_option(meeting_id)
        else:
            editor.get_by_label("待办项目").fill(project)
        editor.get_by_label("待办事项").fill(text)
        editor.get_by_label("负责人").fill(owner)
        if offset is not None:
            editor.get_by_label("截止日期").fill(day(offset))
        if priority:
            editor.get_by_role("button", name=priority + "优先级").click()
        editor.get_by_text("保存", exact=True).click()
        expect(editor).to_have_count(0)
        expect(center.get_by_text(text, exact=True)).to_be_visible()

    nav = page.get_by_role("navigation", name="主导航")
    center = page.locator(".task-center")
    editor = page.locator("dialog.task-editor")
    show_center()
    baseline = len(invoke("list_meetings"))
    add("核对下周演示环境", 0, "我", "高")
    add("预约会议室", -1, "我", "中")
    add("同步项目反馈", 7, "小陈", "低", project="桌面应用")
    add("整理参考文献", None, "", None, project="")
    add("复查调研结果", 8, "小陈", "低", project="年度规划")
    assert len(invoke("list_meetings")) == baseline
    assert len(invoke("list_personal_todos")) == 5
    add("确认下轮测试安排", 0, "林晓", "高", linked=True)
    rows = invoke("get_meeting", {"id": meeting_id})["todos"]
    assert len(rows) == 3 and rows[-1]["priority"] == "high"
    for k in ["overdue", "today", "week", "undated", "later", "completed"]:
        expect(center.locator('[data-group="' + k + '"]')).to_have_count(1)
    page.wait_for_timeout(300)
    snap("tasks-light")
    page.set_viewport_size({"width": 1000, "height": 660})
    click("深色")
    page.wait_for_timeout(250)
    snap("tasks-compact")
    assert page.evaluate(
        '()=>[...document.querySelectorAll(".task-center,.task-filters,.task-center .task-line,.sidebar")].every(e=>e.scrollWidth<=e.clientWidth+1)'
    )
    page.keyboard.press("Control+k")
    expect(page.get_by_label("搜索待办")).to_be_focused()
    page.get_by_label("搜索待办").fill("测试")
    center.get_by_label("按项目筛选").select_option(label="桌面应用")
    center.get_by_label("按负责人筛选").select_option(label="林晓")
    center.get_by_label("按优先级筛选").select_option("high")
    expect(center.locator(".task-line")).to_have_count(1)
    expect(center.locator(".task-line")).to_contain_text("确认下轮测试安排")
    click("个人待办")
    expect(center.get_by_text("没有符合条件的待办")).to_be_visible()
    click("重置筛选")
    click("今天到期")
    click("个人待办")
    expect(center.locator(".task-line")).to_have_count(1)
    center.get_by_label("完成 核对下周演示环境").click()
    expect(center.locator(".task-line")).to_have_count(0)
    click("已完成")
    expect(center.locator(".task-line")).to_have_count(1)
    center.get_by_label("完成 核对下周演示环境").click()
    expect(center.locator(".task-line")).to_have_count(0)
    click("重置筛选")
    center.get_by_label("优先级 · 核对下周演示环境").select_option("medium")
    expect(center.get_by_label("优先级 · 核对下周演示环境")).to_have_value("medium")
    click("核对下周演示环境")
    expect(editor.get_by_role("button", name="中优先级")).to_have_attribute(
        "aria-pressed", "true"
    )
    editor.get_by_label("待办事项").fill("核对演示环境与设备")
    page.keyboard.press("Control+Enter")
    expect(center.get_by_text("核对演示环境与设备", exact=True)).to_be_visible()
    page.keyboard.press("Control+n")
    expect(editor).to_be_visible()
    editor.get_by_label("待办事项").fill("这是取消操作")
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    assert len(invoke("list_personal_todos")) == 5
    print(
        "PASS: personal and meeting creation, dates, owner/project/priority filters, completion, undo and shortcuts",
        flush=True,
    )
    center.locator(".task-line").filter(has_text="确认下轮测试安排").locator(
        ".task-link"
    ).click()
    expect(page.locator(".meeting-title span")).to_have_text("新版本试用及测试排期")
    page.locator(".utterance-row").first.hover()
    page.locator(".utterance-row").first.get_by_title("转为待办").click()
    expect(editor.get_by_label("待办事项")).to_have_value(
        page.locator(".utterance-text").first.inner_text()
    )
    expect(editor.get_by_label("负责人")).to_have_value("")
    editor.get_by_label("待办事项").fill("核对首句行动项")
    editor.get_by_label("负责人").fill("我")
    editor.get_by_role("button", name="高优先级").click()
    snap("tasks-from-utterance")
    editor.get_by_text("保存", exact=True).click()
    expect(page.locator(".task-line").filter(has_text="核对首句行动项")).to_have_count(
        1
    )
    task = invoke("get_meeting", {"id": meeting_id})["todos"][-1]
    assert task["atMs"] == 0 and task["sourceUtteranceId"] == "u0"
    page.locator(".panel-tabs").get_by_text("重点", exact=True).click()
    expect(page.locator(".pin-line")).to_have_count(1)
    page.locator(".pin-line").first.get_by_title("从重点创建待办").click()
    editor.get_by_label("待办事项").fill("核对重点行动项")
    editor.get_by_text("保存", exact=True).click()
    expect(page.locator(".task-line").filter(has_text="核对重点行动项")).to_have_count(
        1
    )
    show_center()
    page.get_by_label("搜索待办").fill("核对 行动项")
    expect(center.locator(".task-line")).to_have_count(2)
    center.locator(".task-line").filter(has_text="核对首句行动项").locator(
        ".task-link"
    ).click()
    expect(page.locator(".utterance-row.playing")).to_contain_text("试用安排")
    show_center()
    expect(page.get_by_label("搜索待办")).to_have_value("核对 行动项")
    click("重置筛选")
    center.locator(".task-line").filter(has_text="核对重点行动项").locator(
        ".task-link"
    ).click()
    expect(page.locator(".utterance-row.playing")).to_contain_text("蓝牙耳机")
    show_center()
    row = center.locator(".task-line").filter(has_text="整理参考文献")
    row.get_by_title("删除待办").click()
    row.get_by_role("button", name="确认删除").click()
    expect(row).to_have_count(0)
    page.reload()
    expect(page.locator(".sidebar")).to_be_visible()
    show_center()
    expect(center.get_by_text("核对演示环境与设备", exact=True)).to_be_visible()
    expect(center.get_by_text("核对首句行动项", exact=True)).to_be_visible()
    assert (
        sum(not t["deletedAt"] for t in invoke("list_personal_todos")) == 4
        and len(invoke("list_meetings")) == baseline
    )
    nav.get_by_text("会议记录", exact=True).click()
    print(
        "PASS: source links, zero timestamp, bookmark conversion, per-task search, deletion and persistence",
        flush=True,
    )

    # No meetings should be needed to add a personal task. Guard the entire
    # operation with the known synthetic profile and restore the QA meetings.
    assert invoke("get_settings")["llm"]["apiKey"] == "test-only"
    ids = [m["id"] for m in invoke("list_meetings")]
    assert len(ids) == baseline
    removed = []
    try:
        for key in ids:
            invoke("delete_meeting", {"id": key})
            removed.append(key)
        page.reload()
        expect(page.locator(".sidebar")).to_be_visible()
        show_center()
        expect(center.locator(".task-line")).to_have_count(4)
        add("独立任务不生成空会议", None, "我", "中")
        assert not invoke("list_meetings")
        assert sum(not t["deletedAt"] for t in invoke("list_personal_todos")) == 5
    finally:
        for key in removed:
            invoke("restore_meeting", {"id": key})
    print(
        "PASS: standalone tasks with zero meetings, recovery and independent storage",
        flush=True,
    )
