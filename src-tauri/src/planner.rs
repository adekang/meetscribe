//! Recurrence and checklist transitions for both meeting and personal tasks.
//! A mutation and its successor are persisted by the same atomic file write.
use crate::models::{Frequency, PersonalTodo, RepeatRule, Todo};
use chrono::{Datelike, Days, Months, NaiveDate, TimeZone, Weekday};
use serde::Deserialize;
use std::collections::HashSet;
use uuid::Uuid;

pub(crate) fn parse_day(raw: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .ok()
        .filter(|day| (1..=9999).contains(&day.year()) && day.to_string() == raw)
        .ok_or_else(|| "日期无效，请使用 YYYY-MM-DD".to_owned())
}

impl RepeatRule {
    fn validate(&self, due: NaiveDate) -> Result<(), String> {
        if !(1..=99).contains(&self.interval)
            || (self.frequency == Frequency::Weekdays && self.interval != 1)
        {
            return Err("重复间隔须为 1 到 99，工作日须每天重复".into());
        }
        if !self.until.is_empty() && parse_day(&self.until)? < due {
            return Err("重复结束日期不能早于截止日期".into());
        }
        Ok(())
    }

    pub(crate) fn label(&self) -> String {
        let unit = match self.frequency {
            Frequency::Daily => "天",
            Frequency::Weekdays => "工作日",
            Frequency::Weekly => "周",
            Frequency::Monthly => "月",
            Frequency::Yearly => "年",
        };
        let mut name = if self.interval == 1 {
            format!("每{unit}")
        } else {
            format!("每 {} {unit}", self.interval)
        };
        if !self.until.is_empty() {
            name.push_str(&format!("，至 {}", self.until));
        }
        name
    }
}

// Find the first occurrence strictly after the saved due date and on/after
// 'floor'. Jump whole periods, avoiding a backlog after a long absence.
fn next_day(due: NaiveDate, rule: &RepeatRule, floor: NaiveDate) -> Option<NaiveDate> {
    let earliest = floor.max(due.succ_opt()?);
    let interval = rule.interval.max(1);
    let next = match rule.frequency {
        Frequency::Daily | Frequency::Weekly => {
            let step = u64::from(interval)
                * if rule.frequency == Frequency::Weekly {
                    7
                } else {
                    1
                };
            let distance = (earliest - due).num_days() as u64;
            due.checked_add_days(Days::new(distance.div_ceil(step) * step))?
        }
        Frequency::Weekdays => match earliest.weekday() {
            Weekday::Sat => earliest.checked_add_days(Days::new(2))?,
            Weekday::Sun => earliest.succ_opt()?,
            _ => earliest,
        },
        Frequency::Monthly | Frequency::Yearly => {
            let step = interval
                * if rule.frequency == Frequency::Yearly {
                    12
                } else {
                    1
                };
            let months = ((earliest.year() - due.year()) * 12 + earliest.month() as i32
                - due.month() as i32) as u32;
            let period = months.div_ceil(step).max(1);
            let anchor = if (1..=31).contains(&rule.anchor_day) {
                rule.anchor_day
            } else {
                due.day()
            };
            let at = |k: u32| -> Option<NaiveDate> {
                let first = due.with_day(1)?.checked_add_months(Months::new(step * k))?;
                let last = first.checked_add_months(Months::new(1))?.pred_opt()?;
                first.with_day(anchor.min(last.day()))
            };
            let candidate = at(period)?;
            if candidate < earliest {
                at(period + 1)?
            } else {
                candidate
            }
        }
    };
    (next.year() <= 9999 && (rule.until.is_empty() || next <= parse_day(&rule.until).ok()?))
        .then_some(next)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Schedule {
    #[serde(default)]
    planned_date: String,
    due_date: String,
    repeat: RepeatRule,
}

#[tauri::command]
pub(crate) fn preview_next_due(schedule: Schedule) -> Result<Option<String>, String> {
    let due = parse_day(&schedule.due_date)?;
    schedule.repeat.validate(due)?;
    Ok(next_day(due, &schedule.repeat, chrono::Local::now().date_naive()).map(|v| v.to_string()))
}

// The UI requests only the visible calendar interval. These dates never create
// tasks, trigger notifications or contribute to completion statistics.
#[tauri::command]
pub(crate) fn project_occurrences(
    schedules: Vec<Schedule>,
    from: String,
    to: String,
) -> Result<Vec<Vec<String>>, String> {
    let start = parse_day(&from)?;
    let end = parse_day(&to)?;
    if !(0..=41).contains(&(end - start).num_days()) {
        return Err("日历范围不能超过六周".into());
    }
    schedules
        .into_iter()
        .map(|s| {
            let mut due = parse_day(&s.due_date)?;
            s.repeat.validate(due)?;
            let offset = if s.planned_date.is_empty() {
                chrono::Duration::zero()
            } else {
                parse_day(&s.planned_date)? - due
            };
            let mut dates = Vec::new();
            let mut rule = s.repeat;
            if rule.anchor_day == 0 {
                rule.anchor_day = due.day();
            }
            while let Some(next) = next_day(due, &rule, start - offset) {
                if next + offset > end {
                    break;
                }
                dates.push((next + offset).to_string());
                due = next;
            }
            Ok(dates)
        })
        .collect()
}

pub(crate) trait TaskEntry: Clone {
    fn todo(&self) -> &Todo;
    fn todo_mut(&mut self) -> &mut Todo;
}
impl TaskEntry for Todo {
    fn todo(&self) -> &Todo {
        self
    }
    fn todo_mut(&mut self) -> &mut Todo {
        self
    }
}
impl TaskEntry for PersonalTodo {
    fn todo(&self) -> &Todo {
        &self.todo
    }
    fn todo_mut(&mut self) -> &mut Todo {
        &mut self.todo
    }
}

fn prepare(todo: &mut Todo, old: Option<&Todo>, now: i64) -> Result<(), String> {
    todo.text = todo.text.trim().to_owned();
    todo.owner = todo.owner.trim().to_owned();
    todo.due_date = todo.due_date.trim().to_owned();
    if todo.text.is_empty() {
        return Err("待办事项不能为空".into());
    }
    if !todo.due_date.is_empty() {
        parse_day(&todo.due_date)?;
    }
    todo.planned_date = todo.planned_date.trim().to_owned();
    if !todo.planned_date.is_empty() {
        parse_day(&todo.planned_date)?;
    }
    if old.is_some_and(|t| t.deleted_at.is_some()) {
        return Err("待办已在回收站，请先恢复".into());
    }
    if let Some(at) = todo.reminder_at {
        if !(0..=253402300799999).contains(&at) {
            return Err("提醒时间无效".into());
        }
    }
    // Do not allow a stale editor or a client-supplied field to reset a sent
    // reminder, revive a trashed task or schedule a second delivery.
    let same = old.filter(|t| t.reminder_at == todo.reminder_at);
    todo.reminded_at = same.and_then(|t| t.reminded_at);
    todo.snoozed_until = same.and_then(|t| t.snoozed_until);
    todo.deleted_at = None;
    todo.next_occurrence_id = None;
    todo.spawned_from = None;
    if let Some(prev) = old {
        todo.at_ms = prev.at_ms;
        todo.source_utterance_id
            .clone_from(&prev.source_utterance_id);
        todo.created_at = prev.created_at;
        todo.next_occurrence_id.clone_from(&prev.next_occurrence_id);
        if prev.done {
            todo.subtasks.clone_from(&prev.subtasks);
        }
        // An occurrence that already produced a successor remains historical.
        if prev.next_occurrence_id.is_some() || (prev.done && prev.repeat.is_some()) {
            todo.repeat.clone_from(&prev.repeat);
            todo.due_date.clone_from(&prev.due_date);
        } else if prev.done {
            todo.repeat = None;
        }
    } else if todo.id.is_empty() {
        todo.id = Uuid::new_v4().to_string();
        todo.created_at = Some(now);
    } else {
        return Err("待办已不存在，请刷新后重试".into());
    }
    todo.completed_at = if !todo.done {
        None
    } else if let Some(prev) = old.filter(|t| t.done) {
        prev.completed_at
    } else {
        Some(now)
    };

    if let Some(rule) = &mut todo.repeat {
        if todo.due_date.is_empty() {
            return Err("重复任务需要设置首次截止日期".into());
        }
        let due = parse_day(&todo.due_date)?;
        rule.validate(due)?;
        let anchor = old
            .filter(|t| t.due_date == todo.due_date)
            .and_then(|t| t.repeat.as_ref())
            .filter(|r| r.frequency == rule.frequency && (1..=31).contains(&r.anchor_day))
            .map(|r| r.anchor_day);
        rule.anchor_day = anchor.unwrap_or(due.day());
    }
    let mut ids = HashSet::new();
    for child in &mut todo.subtasks {
        child.text = child.text.trim().to_owned();
        if child.text.is_empty() {
            return Err("子任务内容不能为空".into());
        }
        if child.id.is_empty() {
            child.id = Uuid::new_v4().to_string();
        }
        if !ids.insert(child.id.clone()) {
            return Err("子任务编号重复".into());
        }
        if todo.done {
            if !old.is_some_and(|t| t.done) {
                child.closed_with_parent = !child.done;
            }
            child.done = true;
        } else {
            if old.is_some_and(|t| t.done) && child.closed_with_parent {
                child.done = false;
            }
            child.closed_with_parent = false;
        }
    }
    Ok(())
}

fn successor<T: TaskEntry>(entry: &T, today: NaiveDate, now: i64) -> Option<T> {
    let task = entry.todo();
    let rule = task.repeat.as_ref()?;
    let previous = parse_day(&task.due_date).ok()?;
    let due = next_day(previous, rule, today)?;
    let shift = due - previous;
    let mut fresh = entry.clone();
    let next = fresh.todo_mut();
    next.id = Uuid::new_v4().to_string();
    next.due_date = due.to_string();
    next.planned_date = parse_day(&task.planned_date)
        .ok()
        .and_then(|date| date.checked_add_signed(shift))
        .filter(|date| (1..=9999).contains(&date.year()))
        .map(|date| date.to_string())
        .unwrap_or_default();
    // Move the original reminder by calendar days (not the snooze), keeping
    // local wall time through DST. A missing spring-forward hour moves forward.
    next.reminder_at = task.reminder_at.and_then(|at| {
        let old = chrono::Local.timestamp_millis_opt(at).single()?;
        let local = old.naive_local().checked_add_signed(shift)?;
        if local.year() > 9999 {
            return None;
        }
        chrono::Local
            .from_local_datetime(&local)
            .earliest()
            .or_else(|| {
                chrono::Local
                    .from_local_datetime(&(local + chrono::Duration::hours(1)))
                    .earliest()
            })
            .map(|d| d.timestamp_millis())
    });
    next.snoozed_until = None;
    next.reminded_at = None;
    next.done = false;
    next.completed_at = None;
    next.created_at = Some(now);
    next.next_occurrence_id = None;
    next.spawned_from = Some(task.id.clone());
    for child in &mut next.subtasks {
        child.id = Uuid::new_v4().to_string();
        child.done = false;
        child.closed_with_parent = false;
    }
    Some(fresh)
}

pub(crate) fn upsert<T: TaskEntry>(items: &mut Vec<T>, entry: T) -> Result<(), String> {
    let now = chrono::Local::now();
    upsert_at(items, entry, now.date_naive(), now.timestamp_millis())
}

fn upsert_at<T: TaskEntry>(
    items: &mut Vec<T>,
    mut entry: T,
    today: NaiveDate,
    now: i64,
) -> Result<(), String> {
    let old = items
        .iter()
        .find(|item| !entry.todo().id.is_empty() && item.todo().id == entry.todo().id)
        .map(TaskEntry::todo);
    let was_done = old.is_some_and(|t| t.done);
    prepare(entry.todo_mut(), old, now)?;
    if was_done && !entry.todo().done {
        if let Some(next_id) = entry.todo().next_occurrence_id.clone() {
            // Remove only an untouched auto-generated occurrence. Explicit edits
            // clear spawned_from, so reopening an earlier task cannot erase work.
            items.retain(|item| {
                let t = item.todo();
                !(t.id == next_id
                    && t.deleted_at.is_none()
                    && t.spawned_from.as_deref() == Some(&entry.todo().id)
                    && !t.done)
            });
            if !items.iter().any(|item| item.todo().id == next_id) {
                entry.todo_mut().next_occurrence_id = None;
            }
        }
    }
    if !was_done && entry.todo().done && entry.todo().next_occurrence_id.is_none() {
        if let Some(next) = successor(&entry, today, now) {
            entry.todo_mut().next_occurrence_id = Some(next.todo().id.clone());
            items.push(next);
        }
    }
    if let Some(item) = items.iter_mut().find(|t| t.todo().id == entry.todo().id) {
        *item = entry;
    } else {
        items.push(entry);
    }
    Ok(())
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TrashAction {
    Restore,
    Purge,
}

pub(crate) fn trash<T: TaskEntry>(items: &mut [T], id: &str) -> Result<(), String> {
    let todo = items
        .iter_mut()
        .map(TaskEntry::todo_mut)
        .find(|t| t.id == id && t.deleted_at.is_none())
        .ok_or("待办已不存在")?;
    todo.deleted_at = Some(chrono::Utc::now().timestamp_millis());
    // A deleted occurrence is an explicit edit. Never retract it on a later undo.
    todo.spawned_from = None;
    Ok(())
}

pub(crate) fn recycle<T: TaskEntry>(
    items: &mut Vec<T>,
    id: &str,
    action: TrashAction,
    confirm: bool,
) -> Result<(), String> {
    let todo = items
        .iter_mut()
        .map(TaskEntry::todo_mut)
        .find(|t| t.id == id && t.deleted_at.is_some())
        .ok_or("回收站中没有这条待办")?;
    match action {
        TrashAction::Purge if !confirm => Err("请确认永久删除".into()),
        TrashAction::Purge => remove(items, id),
        TrashAction::Restore => {
            todo.deleted_at = None;
            let now = chrono::Utc::now().timestamp_millis();
            if todo
                .snoozed_until
                .or(todo.reminder_at)
                .is_some_and(|at| at <= now)
            {
                todo.reminded_at = Some(now);
            }
            Ok(())
        }
    }
}

pub(crate) fn remove<T: TaskEntry>(items: &mut Vec<T>, id: &str) -> Result<(), String> {
    let i = items
        .iter()
        .position(|item| item.todo().id == id)
        .ok_or("待办已不存在")?;
    items.remove(i);
    for t in items.iter_mut().map(TaskEntry::todo_mut) {
        if t.next_occurrence_id.as_deref() == Some(id) {
            t.next_occurrence_id = None;
        }
        if t.spawned_from.as_deref() == Some(id) {
            t.spawned_from = None;
        }
    }
    Ok(())
}

use crate::{models::TaskReview, AppState};
use tauri::State;

fn review_key(period: &str, date: &str) -> Result<String, String> {
    let day = parse_day(date)?;
    match period {
        "day" => Ok(format!("day:{day}")),
        "week" if day.weekday() == Weekday::Mon => Ok(format!("week:{day}")),
        _ => Err("请选择日期或以周一开始的自然周".into()),
    }
}

#[derive(serde::Serialize)]
pub(crate) struct ReviewSummary {
    review: TaskReview,
    days: Vec<(String, TaskReview)>,
}

fn review_overview(
    store: &crate::storage::MeetingStore,
    period: &str,
    date: &str,
) -> Result<ReviewSummary, String> {
    let key = review_key(period, date)?;
    let mut notes = store.reviews()?;
    let review = notes.remove(&key).unwrap_or_default();
    let mut days = Vec::new();
    if period == "week" {
        let monday = parse_day(date)?;
        for offset in 0..7 {
            let day = monday
                .checked_add_days(Days::new(offset))
                .ok_or("超出日期范围")?;
            if let Some(entry) = notes.remove(&format!("day:{day}")) {
                days.push((day.to_string(), entry));
            }
        }
    }
    Ok(ReviewSummary { review, days })
}

#[tauri::command]
pub(crate) fn get_task_review(
    state: State<'_, AppState>,
    period: String,
    date: String,
) -> Result<ReviewSummary, String> {
    review_overview(&state.meeting_store, &period, &date)
}

#[tauri::command]
pub(crate) fn save_task_review(
    state: State<'_, AppState>,
    period: String,
    date: String,
    review: TaskReview,
) -> Result<TaskReview, String> {
    let _permit = state.task_permit()?;
    state
        .meeting_store
        .save_review(review_key(&period, &date)?, review)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Priority, Subtask};
    use crate::storage::MeetingStore;
    use serde_json::json;
    fn day(s: &str) -> NaiveDate {
        parse_day(s).unwrap()
    }
    fn rule(frequency: Frequency, interval: u32) -> RepeatRule {
        RepeatRule {
            frequency,
            interval,
            until: String::new(),
            anchor_day: 0,
        }
    }
    fn item() -> Todo {
        Todo {
            text: "例会准备".into(),
            due_date: "2027-01-31".into(),
            owner: "小林".into(),
            priority: Priority::High,
            at_ms: Some(0),
            source_utterance_id: Some("speech".into()),
            subtasks: vec![
                Subtask {
                    text: "核对数据".into(),
                    done: true,
                    ..Default::default()
                },
                Subtask {
                    text: "发通知".into(),
                    ..Default::default()
                },
            ],
            repeat: Some(rule(Frequency::Monthly, 1)),
            ..Default::default()
        }
    }
    fn set_done(items: &mut Vec<Todo>, index: usize, done: bool) {
        let mut changed = items[index].clone();
        changed.done = done;
        upsert_at(items, changed, day("2027-01-01"), 456).unwrap();
    }
    #[test]
    fn completion_creates_one_successor_and_preserves_anchor_and_source() {
        let mut items = vec![];
        upsert_at(&mut items, item(), day("2027-01-01"), 123).unwrap();
        let original = items[0].clone();
        set_done(&mut items, 0, true);
        set_done(&mut items, 0, true);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].created_at, Some(123));
        assert_eq!(items[0].completed_at, Some(456));
        assert!(items[0].subtasks.iter().all(|s| s.done));
        assert_eq!(items[1].due_date, "2027-02-28");
        assert_eq!(items[1].created_at, Some(456));
        assert_eq!(items[1].completed_at, None);
        assert_eq!(items[1].at_ms, Some(0));
        assert_eq!(items[1].source_utterance_id, original.source_utterance_id);
        assert_eq!(items[1].priority, Priority::High);
        assert!(items[1].subtasks.iter().all(|s| !s.done));
        assert_ne!(items[1].subtasks[0].id, original.subtasks[0].id);
        set_done(&mut items, 1, true);
        assert_eq!(items[2].due_date, "2027-03-31");
        set_done(&mut items, 0, false);
        set_done(&mut items, 0, true);
        assert_eq!(items.len(), 3);
    }
    #[test]
    fn undo_removes_only_pristine_successors_and_restores_progress() {
        let mut tasks = vec![];
        upsert(&mut tasks, item()).unwrap();
        set_done(&mut tasks, 0, true);
        set_done(&mut tasks, 0, false);
        assert_eq!(tasks.len(), 1);
        assert!(tasks[0].subtasks[0].done);
        assert!(!tasks[0].subtasks[1].done);
        assert_eq!(tasks[0].next_occurrence_id, None);
        set_done(&mut tasks, 0, true);
        let mut next = tasks[1].clone();
        next.text = "已改名".into();
        upsert(&mut tasks, next.clone()).unwrap();
        set_done(&mut tasks, 0, false);
        assert_eq!(tasks[1].text, "已改名");
        set_done(&mut tasks, 0, true);
        assert_eq!(tasks.len(), 2);
        remove(&mut tasks, &next.id).unwrap();
        assert_eq!(tasks.len(), 1);
        assert!(tasks[0].next_occurrence_id.is_none());
    }
    #[test]
    fn shared_engine_for_personal_and_meeting_tasks() {
        let mut items = vec![];
        let first = PersonalTodo {
            project: "研发".into(),
            todo: item(),
        };
        upsert(&mut items, first).unwrap();
        let mut completed = items[0].clone();
        completed.todo.done = true;
        upsert_at(&mut items, completed, day("2027-01-10"), 789).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[1].project, "研发");
        let mut stopped = items[1].clone();
        stopped.todo.repeat = None;
        upsert(&mut items, stopped.clone()).unwrap();
        stopped.todo.done = true;
        upsert(&mut items, stopped).unwrap();
        assert_eq!(items.len(), 2);
    }
    #[test]
    fn weekdays_intervals_overdue_and_leap_days() {
        use Frequency::*;
        for (start, f, n, floor, expected) in [
            ("2026-12-25", Weekdays, 1, "2026-12-25", "2026-12-28"),
            ("2026-12-25", Weekdays, 1, "2027-01-02", "2027-01-04"),
            ("2026-12-25", Daily, 3, "2026-12-31", "2026-12-31"),
            ("2026-12-25", Weekly, 2, "2027-01-09", "2027-01-22"),
            ("2028-02-29", Yearly, 1, "2028-01-01", "2029-02-28"),
            ("2028-02-29", Yearly, 1, "2032-02-11", "2032-02-29"),
            ("2027-01-31", Monthly, 2, "2027-04-01", "2027-05-31"),
            ("2026-01-29", Monthly, 1, "2026-04-30", "2026-05-29"),
        ] {
            assert_eq!(
                next_day(day(start), &rule(f, n), day(floor)),
                Some(day(expected))
            );
        }
        let mut yearly = rule(Yearly, 1);
        yearly.anchor_day = 29;
        assert_eq!(
            next_day(day("2031-02-28"), &yearly, day("2031-02-28")),
            Some(day("2032-02-29"))
        );
        let mut daily = rule(Daily, 1);
        daily.until = "2027-01-01".into();
        assert_eq!(
            next_day(day("2026-12-31"), &daily, day("2027-01-01")),
            Some(day("2027-01-01"))
        );
        assert!(next_day(day("2027-01-01"), &daily, day("2027-01-01")).is_none());
        assert!(next_day(day("9999-12-31"), &rule(Yearly, 1), day("9999-12-31")).is_none());
    }
    #[test]
    fn plans_and_reminders_follow_a_monthly_occurrence_but_snoozes_do_not() {
        let mut items = vec![];
        let mut initial = item();
        initial.planned_date = "2027-01-29".into();
        let local_alarm = |month, date| {
            chrono::Local
                .with_ymd_and_hms(2027, month, date, 9, 30, 0)
                .unwrap()
                .timestamp_millis()
        };
        initial.reminder_at = Some(local_alarm(1, 29));
        upsert_at(&mut items, initial, day("2027-01-01"), 123).unwrap();
        items[0].snoozed_until = Some(local_alarm(1, 29) + 600000);
        items[0].reminded_at = Some(local_alarm(1, 29) + 600010);
        set_done(&mut items, 0, true);
        assert_eq!(items[1].planned_date, "2027-02-26");
        assert_eq!(items[1].reminder_at, Some(local_alarm(2, 26)));
        assert_eq!((items[1].snoozed_until, items[1].reminded_at), (None, None));
        let schedule = Schedule {
            due_date: items[0].due_date.clone(),
            planned_date: items[0].planned_date.clone(),
            repeat: items[0].repeat.clone().unwrap(),
        };
        let previews =
            project_occurrences(vec![schedule], "2027-02-22".into(), "2027-02-26".into()).unwrap();
        assert_eq!(previews[0], vec!["2027-02-26"]);
    }

    #[test]
    fn deletion_preserves_history_and_only_allows_confirmed_purge_from_trash() {
        let mut items = vec![];
        let mut t = item();
        t.reminder_at = Some(1000);
        upsert(&mut items, t).unwrap();
        let saved = items[0].clone();
        assert!(recycle(&mut items, &saved.id, TrashAction::Purge, true).is_err());
        trash(&mut items, &saved.id).unwrap();
        assert!(upsert(&mut items, saved.clone()).is_err());
        assert!(trash(&mut items, &saved.id).is_err());
        assert!(recycle(&mut items, &saved.id, TrashAction::Purge, false).is_err());
        recycle(&mut items, &saved.id, TrashAction::Restore, false).unwrap();
        assert!(items[0].deleted_at.is_none() && items[0].reminded_at.is_some());
        assert!(items[0].subtasks[0].done && !items[0].subtasks[1].done);
        assert_eq!(items[0].source_utterance_id, saved.source_utterance_id);
        assert_eq!(items[0].at_ms, Some(0));
        assert_eq!(items[0].repeat.as_ref().unwrap().anchor_day, 31);
        set_done(&mut items, 0, true);
        let next = items[1].id.clone();
        trash(&mut items, &next).unwrap();
        set_done(&mut items, 0, false);
        set_done(&mut items, 0, true);
        assert_eq!(items.len(), 2);
        assert!(items[1].deleted_at.is_some());
        recycle(&mut items, &next, TrashAction::Purge, true).unwrap();
        assert_eq!(items.len(), 1);
        assert!(items[0].next_occurrence_id.is_none());
    }

    #[test]
    fn legacy_and_untrusted_fields_never_produce_phantom_notifications() {
        let old: Todo = serde_json::from_value(json!({"text":"旧版"})).unwrap();
        assert!(
            old.planned_date.is_empty() && old.reminder_at.is_none() && old.deleted_at.is_none()
        );
        let mut items = vec![];
        assert!(upsert(
            &mut items,
            Todo {
                planned_date: "2026-02-29".into(),
                ..item()
            }
        )
        .is_err());
        assert!(upsert(
            &mut items,
            Todo {
                reminder_at: Some(-1),
                ..item()
            }
        )
        .is_err());
        upsert(
            &mut items,
            Todo {
                reminder_at: Some(1234),
                deleted_at: Some(12),
                snoozed_until: Some(12345),
                reminded_at: Some(21),
                ..item()
            },
        )
        .unwrap();
        let stale = items[0].clone();
        assert!(
            stale.reminded_at.is_none()
                && stale.deleted_at.is_none()
                && stale.snoozed_until.is_none()
        );
        items[0].reminded_at = Some(1250);
        upsert(&mut items, stale.clone()).unwrap();
        assert_eq!(items[0].reminded_at, Some(1250));
        upsert(
            &mut items,
            Todo {
                reminder_at: Some(4321),
                ..stale
            },
        )
        .unwrap();
        assert!(items[0].reminded_at.is_none());
    }
    #[test]
    fn previews_respect_bounds_and_exclude_real_task() {
        let schedules = vec![Schedule {
            planned_date: String::new(),
            due_date: "2027-01-31".into(),
            repeat: rule(Frequency::Monthly, 1),
        }];
        assert_eq!(
            project_occurrences(schedules, "2027-02-20".into(), "2027-03-31".into()).unwrap()[0],
            vec!["2027-02-28", "2027-03-31"]
        );
        let schedules = vec![Schedule {
            planned_date: String::new(),
            due_date: "2027-01-01".into(),
            repeat: rule(Frequency::Daily, 1),
        }];
        let dates =
            project_occurrences(schedules, "2027-01-01".into(), "2027-01-02".into()).unwrap();
        assert_eq!(dates[0], vec!["2027-01-02"]);
        assert!(project_occurrences(vec![], "2027-01-01".into(), "2027-02-28".into()).is_err());
    }
    #[test]
    fn invalid_rules_and_children_are_rejected_without_changing_data() {
        let mut items = vec![];
        let mut t = item();
        t.due_date.clear();
        assert!(upsert(&mut items, t).is_err());
        for n in [0, 100] {
            let mut t = item();
            t.repeat = Some(rule(Frequency::Weekly, n));
            assert!(upsert(&mut items, t).is_err());
        }
        let mut t = item();
        t.repeat.as_mut().unwrap().until = "2026-12-30".into();
        assert!(upsert(&mut items, t).is_err());
        let mut t = item();
        t.subtasks[1].text = "  ".into();
        assert!(upsert(&mut items, t).is_err());
        let mut t = item();
        for st in &mut t.subtasks {
            st.id = "same".into();
        }
        assert!(upsert(&mut items, t).is_err());
        assert!(items.is_empty());
        let old: Todo =
            serde_json::from_value(json!({"id":"old","text":"旧记录","done":true})).unwrap();
        assert!(
            old.subtasks.is_empty()
                && old.repeat.is_none()
                && old.created_at.is_none()
                && old.completed_at.is_none()
        );
    }
    #[test]
    fn review_keys_are_local_and_independent_and_corruption_is_preserved() {
        assert!(review_key("week", "2026-12-29").is_err());
        assert!(review_key("day", "2026-02-29").is_err());
        let root = std::env::temp_dir().join(format!("meetscribe-review-{}", Uuid::new_v4()));
        let store = MeetingStore::new(&root);
        let d = review_key("day", "2026-12-28").unwrap();
        let w = review_key("week", "2026-12-28").unwrap();
        store
            .save_review(
                d.clone(),
                TaskReview {
                    rating: 5,
                    notes: " 周一 ".into(),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .save_review(
                w.clone(),
                TaskReview {
                    next_steps: "跟进".into(),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store
            .save_review(
                d.clone(),
                TaskReview {
                    rating: 6,
                    ..Default::default()
                }
            )
            .is_err());
        let reopened = MeetingStore::new(&root);
        let week = review_overview(&reopened, "week", "2026-12-28").unwrap();
        assert_eq!(week.days.len(), 1);
        assert_eq!(week.days[0].1.notes, "周一");
        assert_eq!(week.review.next_steps, "跟进");
        assert_eq!(
            review_overview(&reopened, "day", "2026-12-28")
                .unwrap()
                .review
                .notes,
            "周一"
        );
        assert_eq!(reopened.reviews().unwrap()[&w].next_steps, "跟进");
        reopened
            .save_review(d.clone(), TaskReview::default())
            .unwrap();
        assert_eq!(
            review_overview(&store, "day", "2026-12-28")
                .unwrap()
                .review
                .rating,
            0
        );
        assert_eq!(store.reviews().unwrap()[&w].next_steps, "跟进");
        let path = root.join("task-reviews.json");
        std::fs::write(&path, b"broken").unwrap();
        assert!(store.save_review(w, TaskReview::default()).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"broken");
        std::fs::remove_dir_all(root).unwrap();
    }
}
