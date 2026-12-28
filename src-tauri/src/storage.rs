use crate::models::{
    AppSettings, AudioFiles, Bookmark, MeetingListItem, MeetingRecord, PersonalTodo, SummaryEntry,
    TranscriptUtterance, TranscriptionGap,
};
use chrono::{Local, TimeZone};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

pub struct SettingsStore {
    file_path: PathBuf,
    cache: Mutex<AppSettings>,
}

impl SettingsStore {
    pub fn new(base_dir: &Path) -> Self {
        let _ = fs::create_dir_all(base_dir);
        let file_path = base_dir.join("settings.json");
        let loaded = fs::read_to_string(&file_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<AppSettings>(&raw).ok())
            .unwrap_or_default();

        Self {
            file_path,
            cache: Mutex::new(loaded),
        }
    }

    pub fn get(&self) -> AppSettings {
        self.cache.lock().unwrap().clone()
    }

    pub fn save(&self, next: AppSettings) -> Result<AppSettings, String> {
        let mut guard = self.cache.lock().unwrap();
        let serialized =
            serde_json::to_string_pretty(&next).map_err(|e| format!("序列化配置失败: {e}"))?;
        let tmp = self.file_path.with_extension("json.tmp");
        fs::write(&tmp, serialized).map_err(|e| format!("写入配置失败: {e}"))?;
        fs::rename(&tmp, &self.file_path).map_err(|e| format!("保存配置失败: {e}"))?;
        *guard = next;
        Ok(guard.clone())
    }
}

pub struct MeetingStore {
    pub meetings_dir: PathBuf,
    pub recordings_dir: PathBuf,
    trash_dir: PathBuf,
    personal_path: PathBuf,
    review_path: PathBuf,
    io_lock: Mutex<()>,
}

impl MeetingStore {
    pub fn new(base_dir: &Path) -> Self {
        let meetings_dir = base_dir.join("meetings");
        let recordings_dir = base_dir.join("recordings");
        let trash_dir = base_dir.join("trash");
        let _ = fs::create_dir_all(&meetings_dir);
        let _ = fs::create_dir_all(&recordings_dir);
        Self {
            meetings_dir,
            recordings_dir,
            trash_dir,
            personal_path: base_dir.join("personal-todos.json"),
            review_path: base_dir.join("task-reviews.json"),
            io_lock: Mutex::new(()),
        }
    }

    fn read_personal_locked(&self) -> Result<Vec<PersonalTodo>, String> {
        match fs::read(&self.personal_path) {
            Ok(raw) => {
                let items: Vec<PersonalTodo> = serde_json::from_slice(&raw).map_err(|_| {
                    "个人待办文件无法解析，已保留原文件。请检查 personal-todos.json"
                })?;
                let mut ids = std::collections::HashSet::new();
                if items.iter().any(|item| {
                    item.todo.id.trim().is_empty()
                        || item.todo.text.trim().is_empty()
                        || !ids.insert(&item.todo.id)
                }) {
                    return Err("个人待办文件中有无效或重复记录，已保留原文件".into());
                }
                Ok(items)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(format!("读取个人待办失败：{e}")),
        }
    }

    pub fn personal_todos(&self) -> Result<Vec<PersonalTodo>, String> {
        let _guard = self.io_lock.lock().unwrap();
        self.read_personal_locked()
    }

    pub fn edit_personal(
        &self,
        edit: impl FnOnce(&mut Vec<PersonalTodo>) -> Result<(), String>,
    ) -> Result<Vec<PersonalTodo>, String> {
        let _guard = self.io_lock.lock().unwrap();
        let mut items = self.read_personal_locked()?;
        edit(&mut items)?;
        let raw = serde_json::to_vec_pretty(&items).map_err(|e| e.to_string())?;
        let temp = self.personal_path.with_extension("json.tmp");
        fs::write(&temp, raw).map_err(|e| format!("写入个人待办失败：{e}"))?;
        fs::rename(&temp, &self.personal_path).map_err(|e| format!("保存个人待办失败：{e}"))?;
        Ok(items)
    }

    fn read_reviews_locked(
        &self,
    ) -> Result<std::collections::BTreeMap<String, crate::models::TaskReview>, String> {
        match fs::read(&self.review_path) {
            Ok(raw) => {
                serde_json::from_slice(&raw).map_err(|_| "复盘文件无法解析，已保留原文件".into())
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Default::default()),
            Err(err) => Err(format!("读取复盘失败：{err}")),
        }
    }
    pub fn reviews(
        &self,
    ) -> Result<std::collections::BTreeMap<String, crate::models::TaskReview>, String> {
        let _guard = self.io_lock.lock().unwrap();
        self.read_reviews_locked()
    }
    pub fn save_review(
        &self,
        key: String,
        mut review: crate::models::TaskReview,
    ) -> Result<crate::models::TaskReview, String> {
        let _guard = self.io_lock.lock().unwrap();
        if review.rating > 5 {
            return Err("评分须在 0 到 5 之间".into());
        }
        let mut notes = self.read_reviews_locked()?;
        review.notes = review.notes.trim().to_owned();
        review.next_steps = review.next_steps.trim().to_owned();
        if review.rating == 0 && review.notes.is_empty() && review.next_steps.is_empty() {
            notes.remove(&key);
        } else {
            notes.insert(key, review.clone());
        }
        let tmp = self.review_path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&notes).map_err(|e| e.to_string())?;
        fs::write(&tmp, bytes).map_err(|e| format!("写入复盘失败：{e}"))?;
        fs::rename(&tmp, &self.review_path).map_err(|e| format!("保存复盘失败：{e}"))?;
        Ok(review)
    }

    pub fn resolve_recordings_dir(&self, custom_dir: &str) -> PathBuf {
        let trimmed = custom_dir.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if fs::create_dir_all(&candidate).is_ok() {
                return candidate;
            }
        }
        let _ = fs::create_dir_all(&self.recordings_dir);
        self.recordings_dir.clone()
    }

    fn file_path(&self, id: &str) -> PathBuf {
        self.meetings_dir.join(format!("{id}.json"))
    }

    fn write_locked(&self, record: &MeetingRecord) -> Result<(), String> {
        if !valid_id(&record.id) {
            return Err("无效的会议编号".into());
        }
        let fp = self.file_path(&record.id);
        let tmp = fp.with_extension("json.tmp");
        let json =
            serde_json::to_string_pretty(record).map_err(|e| format!("序列化会议记录失败: {e}"))?;
        fs::write(&tmp, json).map_err(|e| format!("写入会议文件失败: {e}"))?;
        fs::rename(&tmp, &fp).map_err(|e| format!("保存会议文件失败: {e}"))?;
        Ok(())
    }

    fn read_locked(&self, id: &str) -> Option<MeetingRecord> {
        read_record(&self.meetings_dir, id)
    }

    pub fn create(
        &self,
        title: Option<String>,
        capture_mode: Option<String>,
        recording_mode: Option<String>,
    ) -> Result<MeetingRecord, String> {
        let _guard = self.io_lock.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        let local_now = Local::now();
        let default_title = format!("会议记录 {}", local_now.format("%Y-%m-%d %H:%M"));
        let final_title = title
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or(default_title);

        let mut speaker_names = HashMap::new();
        speaker_names.insert("me".to_string(), "我".to_string());

        let short_id = &Uuid::new_v4().simple().to_string()[..6];
        let record = MeetingRecord {
            id: format!("mtg-{now}-{short_id}"),
            title: final_title,
            created_at: now,
            updated_at: now,
            duration_ms: 0,
            capture_mode: capture_mode.unwrap_or_else(|| "dual".to_string()),
            recording_mode: recording_mode.unwrap_or_else(|| "tingwu".to_string()),
            speaker_names,
            utterances: Vec::new(),
            summaries: Vec::new(),
            audio_files: AudioFiles::default(),
            project: String::new(),
            bookmarks: Vec::new(),
            todos: Vec::new(),
            gaps: Vec::new(),
        };
        self.write_locked(&record)?;
        Ok(record)
    }

    pub fn get(&self, id: &str) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        self.read_locked(id)
    }

    pub fn list(&self) -> Vec<MeetingListItem> {
        list_in(&self.meetings_dir)
    }

    pub fn list_trash(&self) -> Vec<MeetingListItem> {
        list_in(&self.trash_dir)
    }

    // Reads see the old or new file after an atomic rename. Avoid blocking the
    // recording writer for an entire cross-meeting search.
    pub fn scan(&self, visit: impl FnMut(MeetingRecord)) {
        visit_records(&self.meetings_dir, visit);
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let _guard = self.io_lock.lock().unwrap();
        self.read_locked(id).ok_or("找不到会议记录")?;
        fs::create_dir_all(&self.trash_dir).map_err(|e| format!("无法创建回收站：{e}"))?;
        let destination = self.trash_dir.join(format!("{id}.json"));
        if destination.exists() {
            return Err("回收站已有同编号的记录，请先处理该记录".into());
        }
        fs::rename(self.file_path(id), destination).map_err(|e| format!("无法移入回收站：{e}"))
    }

    pub fn restore(&self, id: &str) -> Result<MeetingRecord, String> {
        let _guard = self.io_lock.lock().unwrap();
        let record = read_record(&self.trash_dir, id).ok_or("回收站中没有这场会议")?;
        let destination = self.file_path(id);
        if destination.exists() {
            return Err("已有同编号的会议，无法覆盖".into());
        }
        fs::rename(self.trash_dir.join(format!("{id}.json")), destination)
            .map_err(|e| format!("恢复会议失败：{e}"))?;
        Ok(record)
    }

    pub fn purge(&self, id: &str, custom_dir: &str, confirm: bool) -> Result<(), String> {
        if !confirm {
            return Err("请先确认永久删除会议和关联录音".into());
        }
        let _guard = self.io_lock.lock().unwrap();
        let record = read_record(&self.trash_dir, id).ok_or("回收站中没有这场会议")?;
        if self.file_path(id).exists() {
            return Err("该会议仍在使用，无法永久删除".into());
        }
        let mut roots = vec![self.recordings_dir.clone()];
        if !custom_dir.trim().is_empty() {
            roots.push(PathBuf::from(custom_dir.trim()));
        }
        let allowed = roots
            .iter()
            .filter_map(|dir| dir.canonicalize().ok())
            .collect::<Vec<_>>();
        let mut files = Vec::new();
        for (wav, channel) in [
            (record.audio_files.system_wav, "system"),
            (record.audio_files.mic_wav, "mic"),
            (record.audio_files.mixed_wav, "mixed"),
        ] {
            let Some(wav) = wav else { continue };
            let path = PathBuf::from(wav);
            let meta = match fs::symlink_metadata(&path) {
                Ok(meta) => meta,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(format!("无法检查关联录音：{e}")),
            };
            let expected = format!("{id}_{channel}.wav");
            if !meta.is_file() || path.file_name().and_then(|s| s.to_str()) != Some(&expected) {
                return Err("录音文件与会议编号不符，已取消删除".into());
            }
            let canonical = path
                .canonicalize()
                .map_err(|e| format!("无法定位关联录音：{e}"))?;
            if !allowed
                .iter()
                .any(|root| canonical.parent() == Some(root.as_path()))
            {
                return Err("录音不在默认或当前录音目录，请先切换至原录音目录再删除".into());
            }
            files.push(canonical);
        }
        // Validate every path first. Never delete an imported source, a symlink,
        // or any path outside the configured storage roots.
        for path in files {
            fs::remove_file(path).map_err(|e| format!("无法删除关联录音：{e}"))?;
        }
        fs::remove_file(self.trash_dir.join(format!("{id}.json")))
            .map_err(|e| format!("永久删除会议失败：{e}"))
    }

    pub fn update(
        &self,
        id: &str,
        change: impl FnOnce(&mut MeetingRecord) -> Result<(), String>,
    ) -> Result<MeetingRecord, String> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id).ok_or("找不到会议记录")?;
        change(&mut record)?;
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record)?;
        Ok(record)
    }

    // Delivery is metadata, not a meeting edit. In particular, do not move an
    // old meeting to the top of the sidebar simply because its reminder fired.
    pub fn edit_reminders(
        &self,
        id: &str,
        change: impl FnOnce(&mut [crate::models::Todo]) -> Result<(), String>,
    ) -> Result<MeetingRecord, String> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id).ok_or("找不到会议记录")?;
        change(&mut record.todos)?;
        self.write_locked(&record)?;
        Ok(record)
    }

    pub fn set_modes(&self, id: &str, capture: &str, mode: &str) -> Option<MeetingRecord> {
        self.update(id, |m| {
            if m.duration_ms != 0
                || !m.utterances.is_empty()
                || m.audio_files.mic_wav.is_some()
                || m.audio_files.system_wav.is_some()
                || m.audio_files.mixed_wav.is_some()
            {
                return Err("会议已有录音，请新建会议".into());
            }
            m.capture_mode = capture.to_owned();
            m.recording_mode = mode.to_owned();
            Ok(())
        })
        .ok()
    }

    pub fn set_gaps(&self, id: &str, gaps: Vec<TranscriptionGap>) -> Option<MeetingRecord> {
        self.update(id, |m| {
            m.gaps = gaps;
            Ok(())
        })
        .ok()
    }

    pub fn replace_gap(
        &self,
        id: &str,
        gap: &TranscriptionGap,
        utterances: Vec<TranscriptUtterance>,
    ) -> Option<MeetingRecord> {
        self.save_gap_progress(id, gap, gap.end_ms, utterances)
    }

    /// Keep a retryable tail together with each batch of finalized utterances.
    pub fn save_gap_progress(
        &self,
        id: &str,
        gap: &TranscriptionGap,
        through: u64,
        utterances: Vec<TranscriptUtterance>,
    ) -> Option<MeetingRecord> {
        self.update(id, |m| {
            if through <= gap.start_ms || through > gap.end_ms {
                return Err("无效的转写进度".into());
            }
            let index = m.gaps.iter().position(|g| g == gap).ok_or("该片段已补转")?;
            for u in utterances {
                if u.channel != gap.channel
                    || u.text.trim().is_empty()
                    || u.end_ms <= gap.start_ms
                    || u.start_ms >= gap.end_ms
                    || m.utterances.iter().any(|old| matches_utterance(old, &u))
                {
                    continue;
                }
                m.utterances.push(u);
            }
            m.utterances.sort_by_key(|u| (u.start_ms, u.created_at));
            if through == gap.end_ms {
                m.gaps.remove(index);
            } else {
                m.gaps[index].start_ms = through;
            }
            Ok(())
        })
        .ok()
    }

    pub fn mark(&self, id: &str, at_ms: u64, label: String) -> Option<MeetingRecord> {
        self.save_bookmark(
            id,
            Bookmark {
                id: String::new(),
                at_ms,
                label,
            },
        )
        .ok()
    }

    pub fn save_bookmark(&self, id: &str, mut bookmark: Bookmark) -> Result<MeetingRecord, String> {
        self.update(id, |m| {
            bookmark.label = bookmark.label.trim().to_owned();
            if bookmark.label.is_empty() {
                bookmark.label = "重点".into();
            }
            if bookmark.id.is_empty() {
                bookmark.id = Uuid::new_v4().to_string();
                m.bookmarks.push(bookmark);
            } else {
                let target = m
                    .bookmarks
                    .iter_mut()
                    .find(|b| b.id == bookmark.id)
                    .ok_or("找不到此标记")?;
                *target = bookmark;
            }
            m.bookmarks.sort_by_key(|b| b.at_ms);
            Ok(())
        })
    }

    pub fn rename(&self, id: &str, title: String) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        let trimmed = title.trim();
        if !trimmed.is_empty() {
            record.title = trimmed.to_string();
        }
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn rename_speaker(
        &self,
        id: &str,
        speaker_key: String,
        display_name: String,
    ) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        let trimmed = display_name.trim();
        if trimmed.is_empty() {
            record.speaker_names.remove(&speaker_key);
        } else {
            record
                .speaker_names
                .insert(speaker_key, trimmed.to_string());
        }
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn update_utterance(
        &self,
        id: &str,
        utterance_id: String,
        text: String,
    ) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        if let Some(target) = record.utterances.iter_mut().find(|u| u.id == utterance_id) {
            target.text = text;
        }
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn upsert_utterance(
        &self,
        id: &str,
        utterance: TranscriptUtterance,
    ) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        if utterance.end_ms > record.duration_ms {
            record.duration_ms = utterance.end_ms;
        }
        if let Some(existing) = record.utterances.iter_mut().find(|u| u.id == utterance.id) {
            *existing = utterance;
        } else {
            record.utterances.push(utterance);
        }
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn add_summary(&self, id: &str, entry: SummaryEntry) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        record.summaries.insert(0, entry);
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn delete_summary(&self, id: &str, summary_id: &str) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        record.summaries.retain(|s| s.id != summary_id);
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }

    pub fn attach_audio_files(
        &self,
        id: &str,
        audio_files: AudioFiles,
        duration_ms: u64,
    ) -> Option<MeetingRecord> {
        let _guard = self.io_lock.lock().unwrap();
        let mut record = self.read_locked(id)?;
        if audio_files.system_wav.is_some() {
            record.audio_files.system_wav = audio_files.system_wav;
        }
        if audio_files.mic_wav.is_some() {
            record.audio_files.mic_wav = audio_files.mic_wav;
        }
        if audio_files.mixed_wav.is_some() {
            record.audio_files.mixed_wav = audio_files.mixed_wav;
        }
        if duration_ms > record.duration_ms {
            record.duration_ms = duration_ms;
        }
        record.updated_at = chrono::Utc::now().timestamp_millis();
        self.write_locked(&record).ok()?;
        Some(record)
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn read_record(dir: &Path, id: &str) -> Option<MeetingRecord> {
    if !valid_id(id) {
        return None;
    }
    let file = dir.join(format!("{id}.json"));
    let raw = fs::read(file).ok()?;
    let record: MeetingRecord = serde_json::from_slice(&raw).ok()?;
    (record.id == id).then_some(record)
}

fn visit_records(dir: &Path, mut visit: impl FnMut(MeetingRecord)) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let file = entry.path();
        if file.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Some(record) = file
            .file_stem()
            .and_then(|s| s.to_str())
            .and_then(|id| read_record(dir, id))
        {
            visit(record);
        }
    }
}

fn list_in(dir: &Path) -> Vec<MeetingListItem> {
    let mut items = Vec::new();
    visit_records(dir, |m| {
        items.push(MeetingListItem {
            id: m.id,
            title: m.title,
            created_at: m.created_at,
            updated_at: m.updated_at,
            duration_ms: m.duration_ms,
            utterance_count: m.utterances.len(),
            summary_count: m.summaries.len(),
            recording_mode: m.recording_mode,
            project: m.project,
            todo_count: m
                .todos
                .iter()
                .filter(|t| !t.done && t.deleted_at.is_none())
                .count(),
            todos: m.todos,
        })
    });
    items.sort_by_key(|m| std::cmp::Reverse(m.created_at));
    items
}

fn matches_utterance(old: &TranscriptUtterance, new: &TranscriptUtterance) -> bool {
    if old.id == new.id {
        return true;
    }
    if old.channel != new.channel {
        return false;
    }
    let overlap = old
        .end_ms
        .min(new.end_ms)
        .saturating_sub(old.start_ms.max(new.start_ms));
    let longest = old
        .end_ms
        .saturating_sub(old.start_ms)
        .max(new.end_ms.saturating_sub(new.start_ms));
    // A reconnect creates new ASR task IDs. Keep the user's original corrected
    // utterance for substantially overlapping windows on the same input.
    (longest > 0 && overlap >= longest.saturating_mul(4).div_ceil(5))
        || (old.text.trim() == new.text.trim()
            && (overlap > 0 || old.start_ms.abs_diff(new.start_ms) <= 150))
}

pub fn resolve_speaker_name(speaker_key: &str, speaker_names: &HashMap<String, String>) -> String {
    if let Some(custom) = speaker_names.get(speaker_key) {
        if !custom.trim().is_empty() {
            return custom.clone();
        }
    }
    if speaker_key == "me" {
        return "我".to_string();
    }
    if let Some(rest) = speaker_key.strip_prefix("sys:") {
        return if rest.is_empty() || rest == "unknown" {
            "参会者".to_string()
        } else {
            format!("参会者 {rest}")
        };
    }
    if let Some(rest) = speaker_key.strip_prefix("mix:") {
        return if rest.is_empty() || rest == "unknown" {
            "发言人".to_string()
        } else {
            format!("发言人 {rest}")
        };
    }
    speaker_key.to_string()
}

pub fn format_ms_timestamp(ms: u64) -> String {
    let total_sec = ms / 1000;
    let h = total_sec / 3600;
    let m = (total_sec % 3600) / 60;
    let s = total_sec % 60;
    if h > 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

pub fn format_transcript_text(meeting: &MeetingRecord) -> String {
    meeting
        .utterances
        .iter()
        .filter(|u| !u.text.trim().is_empty())
        .map(|u| {
            let name = resolve_speaker_name(&u.speaker_key, &meeting.speaker_names);
            let ts = format_ms_timestamp(u.start_ms);
            format!("[{ts}] {name}：{}", u.text.trim())
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn export_meeting_markdown(meeting: &MeetingRecord) -> String {
    let date_str = Local
        .timestamp_millis_opt(meeting.created_at)
        .single()
        .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_else(|| meeting.created_at.to_string());

    let mut out = String::new();
    out.push_str(&format!("# {}\n\n", meeting.title));
    if !meeting.project.is_empty() {
        out.push_str(&format!("- **项目**：{}\n", meeting.project));
    }
    out.push_str(&format!("- **时间**：{date_str}\n"));
    out.push_str(&format!(
        "- **时长**：{}\n",
        format_ms_timestamp(meeting.duration_ms)
    ));
    out.push_str(&format!("- **发言句数**：{}\n\n", meeting.utterances.len()));
    if meeting.todos.iter().any(|t| t.deleted_at.is_none()) {
        out.push_str("## 待办事项\n\n");
        for t in meeting.todos.iter().filter(|t| t.deleted_at.is_none()) {
            out.push_str(&format!(
                "- [{}] {}",
                if t.done { "x" } else { " " },
                t.text
            ));
            if let Some(label) = t.priority.label() {
                out.push_str(&format!(" · {label}优先级"));
            }
            if !t.owner.is_empty() {
                out.push_str(&format!(" · {}", t.owner));
            }
            if !t.planned_date.is_empty() {
                out.push_str(&format!(" · 计划 {}", t.planned_date));
            }
            if !t.due_date.is_empty() {
                out.push_str(&format!(" · 截止 {}", t.due_date));
            }
            if let Some(rule) = &t.repeat {
                out.push_str(&format!(" · {}", rule.label()));
            }
            if let Some(at) = t.at_ms {
                out.push_str(&format!(" · [{}]", format_ms_timestamp(at)));
            }
            out.push('\n');
            for child in &t.subtasks {
                out.push_str(&format!(
                    "  - [{}] {}\n",
                    if child.done { "x" } else { " " },
                    child.text
                ));
            }
        }
        out.push('\n');
    }
    if !meeting.bookmarks.is_empty() {
        out.push_str("## 重点标记\n\n");
        for b in &meeting.bookmarks {
            out.push_str(&format!(
                "- **[{}]** {}\n",
                format_ms_timestamp(b.at_ms),
                b.label
            ));
        }
        out.push('\n');
    }
    if !meeting.gaps.is_empty() {
        out.push_str("## 待补转片段\n\n");
        for g in &meeting.gaps {
            out.push_str(&format!(
                "- {} [{} – {}]\n",
                g.channel,
                format_ms_timestamp(g.start_ms),
                format_ms_timestamp(g.end_ms)
            ));
        }
        out.push('\n');
    }

    if let Some(latest) = meeting.summaries.first() {
        out.push_str(&format!("## AI 会议纪要（{}）\n\n", latest.template_name));
        out.push_str(latest.content.trim());
        out.push_str("\n\n---\n\n");
    }

    out.push_str("## 完整逐字稿\n\n");
    for u in &meeting.utterances {
        if u.text.trim().is_empty() {
            continue;
        }
        let name = resolve_speaker_name(&u.speaker_key, &meeting.speaker_names);
        let ts = format_ms_timestamp(u.start_ms);
        out.push_str(&format!("- **[{ts}] {name}**：{}\n", u.text.trim()));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_recordings_dir_custom_and_default() {
        let base =
            std::env::temp_dir().join(format!("meetscribe_store_{}", Uuid::new_v4().simple()));
        let custom =
            std::env::temp_dir().join(format!("meetscribe_custom_{}", Uuid::new_v4().simple()));
        let store = MeetingStore::new(&base);

        // Empty custom dir resolves to default recordings dir
        assert_eq!(store.resolve_recordings_dir(""), store.recordings_dir);
        assert_eq!(store.resolve_recordings_dir("   "), store.recordings_dir);

        // Non-empty custom dir creates and resolves to custom dir
        let resolved = store.resolve_recordings_dir(&custom.to_string_lossy());
        assert_eq!(resolved, custom);
        assert!(custom.exists());

        let _ = fs::remove_dir_all(&base);
        let _ = fs::remove_dir_all(&custom);
    }
}

#[cfg(test)]
mod archive_tests {
    use super::*;
    use crate::models::Todo;

    // Every test owns its own temporary directory and never touches app data.
    struct Sandbox {
        base: PathBuf,
        store: MeetingStore,
        id: String,
    }

    impl Sandbox {
        fn new() -> Self {
            let base = std::env::temp_dir().join(format!("meetscribe_archive_{}", Uuid::new_v4()));
            let store = MeetingStore::new(&base);
            let id = store.create(None, None, None).unwrap().id;
            Self { base, store, id }
        }
    }
    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    fn speech(id: &str, channel: &str, start: u64, text: &str) -> TranscriptUtterance {
        TranscriptUtterance {
            id: id.to_owned(),
            channel: channel.to_owned(),
            speaker_key: "me".into(),
            text: text.to_owned(),
            start_ms: start,
            end_ms: start + 500,
            is_final: true,
            created_at: 1,
        }
    }

    #[test]
    fn legacy_record_defaults_and_safe_setting_changes() {
        let t = Sandbox::new();
        let fp = t.store.file_path(&t.id);
        let mut record: serde_json::Value =
            serde_json::from_slice(&fs::read(&fp).unwrap()).unwrap();
        for key in ["todos", "bookmarks", "project", "gaps"] {
            record.as_object_mut().unwrap().remove(key);
        }
        fs::write(fp, serde_json::to_vec(&record).unwrap()).unwrap();
        let restored = t.store.get(&t.id).unwrap();
        assert!(
            restored.project.is_empty() && restored.todos.is_empty() && restored.gaps.is_empty()
        );
        assert!(restored.bookmarks.is_empty());
        let settings: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(
            !settings.auto_title
                && !settings.auto_start
                && !settings.meeting_detection
                && !settings.global_shortcuts
        );
        assert_eq!(settings.theme, "dark");
        let settings_store = SettingsStore::new(&t.base);
        fs::create_dir(t.base.join("settings.json.tmp")).unwrap();
        assert!(settings_store.save(settings).is_err());
        assert_eq!(settings_store.get().theme, "system");
        assert!(t.store.get(&format!("../meetings/{}", t.id)).is_none());
        assert!(t.store.delete(&format!("../meetings/{}", t.id)).is_err());
        assert!(t.store.get(&t.id).is_some());
    }

    #[test]
    fn trash_restore_and_confirmed_purge_only_owned_audio() {
        let t = Sandbox::new();
        let store = &t.store;
        let dir = t.base.join("自定义录音");
        fs::create_dir(&dir).unwrap();
        let audio = dir.join(format!("{}_mixed.wav", t.id));
        let original = dir.join("原始文件.mp4");
        fs::write(&audio, b"copied").unwrap();
        fs::write(&original, b"original").unwrap();
        let paths = AudioFiles {
            mixed_wav: Some(audio.to_string_lossy().to_string()),
            ..Default::default()
        };
        store.attach_audio_files(&t.id, paths, 2000).unwrap();
        store.delete(&t.id).unwrap();
        assert!(store.list().is_empty());
        assert_eq!(store.list_trash().len(), 1);
        assert!(audio.exists());
        assert!(store.mark(&t.id, 1100, "deleted".into()).is_none());
        let restored = store.restore(&t.id).unwrap();
        assert_eq!(restored.duration_ms, 2000);
        assert!(store.list_trash().is_empty());
        assert!(store.purge(&t.id, &dir.to_string_lossy(), true).is_err());
        store.delete(&t.id).unwrap();
        assert!(store.purge(&t.id, &dir.to_string_lossy(), false).is_err());
        assert!(store.purge(&t.id, "", true).is_err());
        assert!(audio.exists());
        store.purge(&t.id, &dir.to_string_lossy(), true).unwrap();
        assert!(store.list_trash().is_empty());
        assert!(!audio.exists());
        assert_eq!(fs::read(&original).unwrap(), b"original");
    }

    #[test]
    fn tampered_audio_rejected_before_unlink() {
        let t = Sandbox::new();
        let valid = t.store.recordings_dir.join(format!("{}_system.wav", t.id));
        let other = t.store.recordings_dir.join("another_meeting_mic.wav");
        for path in [&valid, &other] {
            fs::write(path, b"ok").unwrap();
        }
        let paths = AudioFiles {
            system_wav: Some(valid.to_string_lossy().to_string()),
            mic_wav: Some(other.to_string_lossy().to_string()),
            mixed_wav: None,
        };
        t.store.attach_audio_files(&t.id, paths, 0).unwrap();
        assert!(t.store.set_modes(&t.id, "mixed", "mock").is_none());
        t.store.delete(&t.id).unwrap();
        assert!(t.store.purge(&t.id, "", true).is_err());
        assert!(valid.exists() && other.exists());
        assert!(t.store.restore(&t.id).is_ok());
    }

    #[test]
    fn partial_import_commits_sentences_and_resumes_from_the_last_boundary() {
        let t = Sandbox::new();
        let gap = TranscriptionGap {
            channel: "system".into(),
            start_ms: 0,
            end_ms: 42000,
        };
        t.store.set_gaps(&t.id, vec![gap.clone()]).unwrap();
        t.store
            .save_gap_progress(
                &t.id,
                &gap,
                17000,
                vec![speech("a", "system", 15000, "第一句")],
            )
            .unwrap();
        let reopened = t.store.get(&t.id).unwrap();
        assert_eq!(reopened.gaps[0].start_ms, 17000);
        assert_eq!(reopened.utterances.len(), 1);
        assert!(t.store.replace_gap(&t.id, &gap, vec![]).is_none());
        let saved = t
            .store
            .replace_gap(
                &t.id,
                &reopened.gaps[0],
                vec![speech("b", "system", 22000, "第二句")],
            )
            .unwrap();
        assert!(saved.gaps.is_empty());
        assert_eq!(saved.utterances.len(), 2);
    }

    #[test]
    fn repair_gap_preserves_edits_and_overlapping_other_channel() {
        let t = Sandbox::new();
        let store = &t.store;
        assert_eq!(
            store
                .set_modes(&t.id, "dual", "tingwu")
                .unwrap()
                .capture_mode,
            "dual"
        );
        store
            .upsert_utterance(&t.id, speech("first", "system", 1100, "编辑后的原文"))
            .unwrap();
        store
            .upsert_utterance(&t.id, speech("mic", "mic", 2000, "我"))
            .unwrap();
        assert!(store.set_modes(&t.id, "mixed", "mock").is_none());
        let gap = TranscriptionGap {
            channel: "system".into(),
            start_ms: 1000,
            end_ms: 4000,
        };
        let second = TranscriptionGap {
            channel: "mic".into(),
            start_ms: 3500,
            end_ms: 5000,
        };
        store
            .set_gaps(&t.id, vec![gap.clone(), second.clone()])
            .unwrap();
        let record = store
            .replace_gap(
                &t.id,
                &gap,
                vec![
                    speech("repeat", "system", 1110, "AI 重试结果"),
                    speech("new", "system", 2200, "新内容"),
                    speech("repeat2", "system", 2200, "新内容"),
                    speech("outside", "system", 10000, "越界内容"),
                ],
            )
            .unwrap();
        assert_eq!(record.utterances.len(), 3);
        assert_eq!(record.utterances[0].text, "编辑后的原文");
        assert_eq!(record.utterances[2].text, "新内容");
        assert_eq!(record.gaps, vec![second]);
        assert!(store.replace_gap(&t.id, &gap, vec![]).is_none());
    }

    #[test]
    fn bookmarks_todos_and_markdown() {
        let t = Sandbox::new();
        let store = &t.store;
        store.mark(&t.id, 8100, "稍后".into()).unwrap();
        let mut early = store.mark(&t.id, 1200, "".into()).unwrap().bookmarks[0].clone();
        assert_eq!(early.label, "重点");
        early.label = "注意检查".into();
        store.save_bookmark(&t.id, early).unwrap();
        let saved = store
            .update(&t.id, |m| {
                m.project = "科研组".into();
                m.todos.push(Todo {
                    text: "测试指标".into(),
                    planned_date: "2027-01-01".into(),
                    due_date: "2027-01-02".into(),
                    priority: crate::models::Priority::High,
                    owner: "我".into(),
                    at_ms: Some(1200),
                    ..Default::default()
                });
                m.todos.push(Todo {
                    text: "已回收的内容".into(),
                    deleted_at: Some(1234),
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        assert_eq!(saved.bookmarks.len(), 2);
        assert_eq!(store.list()[0].todo_count, 1);
        assert_eq!(
            store.list()[0].todos[0].priority,
            crate::models::Priority::High
        );
        let md = export_meeting_markdown(&saved);
        assert!(md.contains("高优先级"));
        assert!(md.contains("计划 2027-01-01 · 截止 2027-01-02"));
        assert!(!md.contains("已回收的内容"));
        for value in ["科研组", "- [ ] 测试指标", "[00:01]", "注意检查", "稍后"] {
            assert!(md.contains(value), "{value}");
        }
    }
}
