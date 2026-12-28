"""Calendar, repeat, checklist and review acceptance tests on the synthetic QA profile."""

from datetime import date, timedelta
from playwright.sync_api import expect


def exercise_planner(page, meeting_id, invoke, snap):
    assert invoke("get_settings")["llm"]["apiKey"] == "test-only"
    today = date.today()

    def day(offset=0):
        return (today + timedelta(days=offset)).isoformat()

    def click(label, root=None):
        (root or page).get_by_role("button", name=label, exact=True).first.click()

    def center():
        page.locator(".nav-action").click()
        expect(page.locator(".task-center")).to_be_visible()

    def no_overflow():
        overflow = page.evaluate(
            """()=>[...document.querySelectorAll('.task-center,.calendar-view,.review-view,.calendar-agenda,.period-toolbar,.task-editor,.review-editor,.task-filters,.task-line')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>[e.className.split(' ')[0],e.scrollWidth,e.clientWidth])"""
        )
        assert not overflow, overflow

    def read_personal(title):
        return [t for t in invoke("list_personal_todos") if t["text"] == title]

    page.set_viewport_size({"width": 1340, "height": 840})
    page.reload()
    expect(page.locator(".meeting-item")).to_have_count(4)
    click("浅色")
    center()
    title = "整理周会跟进清单"
    editor = page.locator("dialog.task-editor")
    click("新建待办")
    editor.get_by_label("待办事项").fill(title)
    editor.get_by_label("负责人").fill("我")
    editor.get_by_label("待办项目").fill("每周例会")
    click("高优先级", editor)
    click("添加子任务", editor)
    editor.get_by_label("子任务 1", exact=True).fill("核对实验数据")
    editor.get_by_label("子任务 1", exact=True).press("Enter")
    editor.get_by_label("子任务 2", exact=True).fill("发出测试报告")
    editor.get_by_title("上移子任务").last.click()
    expect(editor.get_by_label("子任务 1", exact=True)).to_have_value("发出测试报告")
    editor.get_by_label("重复规则").select_option("daily")
    expect(editor.get_by_label("截止日期")).to_have_value(day())
    editor.get_by_label("重复间隔").fill("2")
    editor.get_by_label("重复结束日期").fill(day(8))
    expect(editor.get_by_role("status")).to_contain_text(day(2))
    no_overflow()
    snap("planner-editor")
    click("保存", editor)
    expect(editor).to_have_count(0)
    row = page.locator(".task-line").filter(has_text=title)
    expect(row).to_have_count(1)
    row.get_by_role("button", name="子任务进度 0/2 · " + title).click()
    row.get_by_label("子任务 · 发出测试报告").click()
    expect(row.get_by_label("子任务 · 发出测试报告")).to_be_checked()
    page.get_by_label("搜索待办").fill("核对实验数据")
    expect(page.locator(".task-line")).to_have_count(1)
    snap("planner-list")
    page.get_by_label("搜索待办").fill("")
    row.get_by_label("完成 " + title).click()
    modal = page.get_by_role("dialog", name="确认完成全部子任务")
    click("取消", modal)
    expect(row.get_by_label("完成 " + title)).not_to_be_checked()
    row.get_by_label("完成 " + title).click()
    click("全部完成", modal)
    expect(row).to_contain_text(day(2))
    tasks = read_personal(title)
    assert len(tasks) == 2 and tasks[0]["done"] and not tasks[1]["done"]
    assert tasks[0]["nextOccurrenceId"] == tasks[1]["id"]
    assert all(s["done"] for s in tasks[0]["subtasks"])
    assert not any(s["done"] for s in tasks[1]["subtasks"])
    click("已完成")
    row.get_by_label("完成 " + title).click()
    expect(row).to_have_count(0)
    click("全部待办")
    expect(row).to_have_count(1)
    expect(row).to_contain_text("1/2")
    assert len(read_personal(title)) == 1
    row.get_by_label("完成 " + title).click()
    click("全部完成", modal)
    expect(row).to_contain_text(day(2))
    assert len(read_personal(title)) == 2
    print(
        "PASS: subtask add/reorder/search/progress, confirmation, new occurrence, undo and recheck",
        flush=True,
    )

    click("日历")
    calendar = page.locator(".calendar-view")
    expect(calendar).to_be_visible()
    cal_input = calendar.get_by_label("选择日期", exact=True)

    def choose(d):
        cal_input.fill(d)
        expect(calendar.locator('[data-day="' + d + '"]')).to_have_attribute(
            "aria-pressed", "true"
        )

    agenda = calendar.locator(".calendar-agenda")
    choose(day(4))
    expect(agenda).to_contain_text(title)
    expect(agenda).to_contain_text("预计")
    assert len(read_personal(title)) == 2
    choose(day(2))
    expect(agenda).to_contain_text(title)
    expect(agenda.get_by_label("完成 " + title)).to_have_count(1)
    snap("planner-month")
    no_overflow()
    click("在所选日期新建待办", calendar)
    expect(editor.get_by_label("截止日期")).to_have_value(day(2))
    editor.get_by_label("关联会议").select_option(meeting_id)
    editor.get_by_label("待办事项").fill("日历创建的会议任务")
    editor.get_by_label("重复规则").select_option("weekly")
    click("添加子任务", editor)
    editor.get_by_label("子任务 1", exact=True).fill("请项目成员确认")
    click("保存", editor)
    expect(agenda).to_contain_text("日历创建的会议任务")
    click("周视图", calendar)
    expect(calendar.locator("[data-day]")).to_have_count(7)
    click("下一周", calendar)
    expect(cal_input).to_have_value(day(9))
    expect(agenda).to_contain_text("日历创建的会议任务")
    expect(agenda).to_contain_text("预计")
    expect(agenda.get_by_text(title, exact=True)).to_have_count(0)
    click("上一周", calendar)
    expect(cal_input).to_have_value(day(2))
    snap("planner-week")
    agenda.get_by_label("完成 日历创建的会议任务").click()
    click("全部完成", modal)
    expect(agenda.get_by_label("完成 日历创建的会议任务")).to_be_checked()
    actual = [
        t
        for t in invoke("get_meeting", {"id": meeting_id})["todos"]
        if t["text"] == "日历创建的会议任务"
    ]
    assert (
        len(actual) == 2
        and actual[1]["dueDate"] == day(9)
        and not actual[1]["subtasks"][0]["done"]
    )
    click("月视图", calendar)
    choose("2028-02-29")
    calendar.locator('[data-day="2028-02-29"]').press("ArrowRight")
    expect(cal_input).to_have_value("2028-03-01")
    click("上一月", calendar)
    expect(cal_input).to_have_value("2028-02-01")
    click("今天", calendar)
    page.set_viewport_size({"width": 1000, "height": 660})
    click("深色")
    no_overflow()
    snap("planner-month-small")
    print(
        "PASS: date selection, repeat projections, weekly and monthly navigation, meeting-linked scheduling",
        flush=True,
    )
    click("复盘")
    review = page.locator(".review-view")
    expect(review).to_be_visible()
    expect(review.locator('[data-stat="完成"]')).not_to_have_text("0")
    expect(review).to_contain_text("日历创建的会议任务")
    click("写复盘", review)
    note = page.locator(".review-editor")
    click("4 分", note)
    note.get_by_label("复盘记录").fill("已核对本周实验报告")
    note.get_by_label("下一步").fill("明天发给小组")
    click("保存复盘", note)
    expect(review).to_contain_text("已核对本周实验报告")
    review.evaluate("el=>el.scrollTop=0")
    snap("planner-day")
    click("每周复盘", review)
    expect(review.get_by_title("查看 " + day() + " 的复盘")).to_be_visible()
    click("写复盘", review)
    note.get_by_label("复盘记录").fill("本周试用反馈整理完毕")
    click("5 分", note)
    click("保存复盘", note)
    expect(review).to_contain_text("本周试用反馈整理完毕")
    page.set_viewport_size({"width": 1340, "height": 840})
    no_overflow()
    expect(review.get_by_title("查看 " + day() + " 的复盘")).to_be_visible()
    review.evaluate("el=>el.scrollTop=0")
    snap("planner-review")
    # Mock only the clipboard write to leave the user's clipboard untouched.
    page.evaluate(
        """()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async t=>{window.reportText=t;}})"""
    )
    click("复制复盘 Markdown", review)
    page.wait_for_function("()=>window.reportText?.includes('本周试用反馈整理完毕')")
    page.get_by_label("搜索待办").fill(title)
    click("复制筛选结果", review)
    page.wait_for_function("()=>window.reportText?.includes('筛选范围')")
    assert not page.evaluate("()=>window.reportText.includes('本周试用反馈整理完毕')")
    click("重置筛选")
    review.locator('button[aria-label^="' + day() + ' 新增"]').click()
    expect(review).to_contain_text("已核对本周实验报告")
    click("上一天", review)
    expect(review.get_by_text("写复盘", exact=True)).to_be_enabled()
    click("今天", review)
    expect(review).to_contain_text("明天发给小组")
    page.reload()
    center()
    click("复盘")
    expect(review).to_contain_text("已核对本周实验报告")
    click("每周复盘", review)
    expect(review).to_contain_text("本周试用反馈整理完毕")
    review.get_by_title("查看 " + day() + " 的复盘").click()
    expect(review.get_by_text("当日记录", exact=True)).to_be_visible()
    expect(review).to_contain_text("明天发给小组")
    click("列表")
    expect(row).to_have_count(1)
    print(
        "PASS: daily/weekly review, chart navigation, privacy-aware Markdown copy and persisted independent notes",
        flush=True,
    )
