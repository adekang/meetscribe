//! Import creates a private 16 kHz WAV. Only explicit transcription sends audio off-device.
use crate::{
    audio::{samples_to_pcm_le_bytes, LinearResampler, StreamingWavWriter},
    models::{AudioFiles, MeetingRecord, TranscriptUtterance, TranscriptionGap},
    tingwu::TingwuRealtimeStream,
    AppState,
};
use serde::Serialize;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use symphonia::core::{audio::SampleBuffer, errors::Error, io::MediaSourceStream, probe::Hint};
use tauri::{
    http::{Request, Response},
    AppHandle, Emitter, Manager, State,
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    id: String,
    label: String,
    percent: u64,
}

#[derive(Default)]
pub struct Jobs {
    current: Mutex<Option<Progress>>,
    cancel: AtomicBool,
}
impl Jobs {
    pub fn active(&self, id: &str) -> bool {
        self.current
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|p| p.id == id)
    }
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::Release);
    }
    pub async fn wait_for_shutdown(&self) {
        for _ in 0..150 {
            if self.current.lock().unwrap().is_none() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    fn check(&self) -> Result<(), String> {
        if self.cancel.load(Ordering::Acquire) {
            Err("任务已取消，原文件及未转写片段仍保留".into())
        } else {
            Ok(())
        }
    }
    fn begin<'a>(&'a self, app: &'a AppHandle, id: &str, label: &str) -> Result<Job<'a>, String> {
        let mut slot = self.current.lock().unwrap();
        if slot.is_some() {
            return Err("已有音频任务正在进行".into());
        }
        self.cancel.store(false, Ordering::Release);
        *slot = Some(Progress {
            id: id.into(),
            label: label.into(),
            percent: 0,
        });
        let _ = app.emit("media:progress", &*slot);
        Ok(Job { app, jobs: self })
    }
    fn update(&self, app: &AppHandle, id: &str, percent: u64) {
        if let Some(p) = self.current.lock().unwrap().as_mut() {
            if p.percent != percent || p.id != id {
                p.percent = percent;
                p.id = id.into();
                let _ = app.emit("media:progress", &*p);
            }
        }
    }
}
struct Job<'a> {
    app: &'a AppHandle,
    jobs: &'a Jobs,
}
impl Drop for Job<'_> {
    fn drop(&mut self) {
        let mut slot = self.jobs.current.lock().unwrap();
        *slot = None;
        let _ = self.app.emit("media:progress", ());
    }
}
#[tauri::command]
pub fn media_progress(state: State<'_, AppState>) -> Option<Progress> {
    state.media.current.lock().unwrap().clone()
}
#[tauri::command]
pub fn cancel_media(state: State<'_, AppState>) {
    state.media.stop()
}

const FORMATS: &[&str] = &["wav", "mp3", "m4a", "mp4", "aac", "flac", "ogg", "mov"];
fn decode(
    input: &Path,
    output: &Path,
    mut tick: impl FnMut(u64) -> Result<(), String>,
) -> Result<u64, String> {
    let mut hint = Hint::new();
    if let Some(ext) = input.extension().and_then(|v| v.to_str()) {
        hint.with_extension(ext);
    }
    let file = File::open(input).map_err(|e| format!("无法打开文件：{e}"))?;
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let mut format = symphonia::default::get_probe()
        .format(&hint, stream, &Default::default(), &Default::default())
        .map_err(|e| format!("无法识别音视频格式：{e}"))?
        .format;
    let (track_id, frames, mut decoder) = format
        .tracks()
        .iter()
        .find_map(|t| {
            let decoder = symphonia::default::get_codecs()
                .make(&t.codec_params, &Default::default())
                .ok()?;
            Some((t.id, t.codec_params.n_frames, decoder))
        })
        .ok_or("未找到可解码的音轨，请选择 WAV、MP3 或 AAC 音轨的 M4A / MP4")?;
    let mut writer = StreamingWavWriter::create(output, 16000)?;
    let mut resampler = None;
    let mut rate = 0;
    let mut read_frames = 0u64;
    let result = (|| {
        loop {
            let pkt = match format.next_packet() {
                Ok(p) => p,
                Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
                Err(e) => return Err(format!("读取媒体失败：{e}")),
            };
            if pkt.track_id() != track_id {
                continue;
            }
            let buf = decoder.decode(&pkt).map_err(|e| format!("解码失败：{e}"))?;
            let spec = *buf.spec();
            if spec.rate == 0 || spec.channels.count() == 0 {
                return Err("音轨参数无效".into());
            }
            if rate != spec.rate {
                rate = spec.rate;
                resampler = Some(LinearResampler::new(rate, 16000));
            }
            let mut samples = SampleBuffer::<f32>::new(buf.capacity() as u64, spec);
            samples.copy_interleaved_ref(buf);
            let channels = spec.channels.count();
            let mono: Vec<f32> = samples
                .samples()
                .chunks_exact(channels)
                .map(|frame| frame.iter().sum::<f32>() / channels as f32)
                .collect();
            read_frames += mono.len() as u64;
            tick((read_frames.saturating_mul(100) / frames.unwrap_or(u64::MAX).max(1)).min(99))?;
            let mut out = Vec::new();
            resampler.as_mut().unwrap().process(&mono, &mut out);
            writer.write_pcm(&samples_to_pcm_le_bytes(&out))?;
        }
        let (_, bytes) = writer.finish()?;
        if bytes < 32 {
            return Err("音轨没有有效内容".into());
        }
        Ok(bytes as u64 / 32)
    })();
    drop(writer);
    if result.is_err() {
        let _ = std::fs::remove_file(output);
    }
    result
}

#[tauri::command]
pub async fn import_media(
    app: AppHandle,
    path: Option<PathBuf>,
) -> Result<Option<MeetingRecord>, String> {
    let input = match path {
        Some(p) => p,
        None => match rfd::AsyncFileDialog::new()
            .set_title("导入音视频")
            .add_filter("音频与视频", FORMATS)
            .pick_file()
            .await
        {
            Some(file) => file.path().to_owned(),
            None => return Ok(None),
        },
    };
    let ext = input
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !input.is_file() || !FORMATS.contains(&ext.as_str()) {
        return Err("请选择 WAV、MP3、M4A、MP4、AAC、FLAC、OGG 或 MOV 文件".into());
    }
    let state = app.state::<AppState>();
    let _permit = state.task_permit()?;
    let _job = state.media.begin(&app, "", "正在导入")?;
    let ah = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<MeetingRecord, String> {
        let state = ah.state::<AppState>();
        let custom = state.settings_store.get().recordings_dir;
        let dir = if custom.trim().is_empty() {
            state.meeting_store.recordings_dir.clone()
        } else {
            PathBuf::from(custom.trim())
        };
        let temp = dir.join(format!(".import-{}.wav", uuid::Uuid::new_v4()));
        let duration = decode(&input, &temp, |pct| {
            state.media.check()?;
            state.media.update(&ah, "", pct);
            Ok(())
        })?;
        let title = input.file_stem().map(|s| s.to_string_lossy().to_string());
        let result = (|| {
            let m =
                state
                    .meeting_store
                    .create(title, Some("mixed".into()), Some("import".into()))?;
            state.media.update(&ah, &m.id, 99);
            let output = dir.join(format!("{}_mixed.wav", m.id));
            let attach = (|| {
                if output.exists() {
                    return Err("已存在同名录音".to_owned());
                }
                std::fs::rename(&temp, &output).map_err(|e| format!("保存音轨失败：{e}"))?;
                let files = AudioFiles {
                    mixed_wav: Some(output.to_string_lossy().into_owned()),
                    ..Default::default()
                };
                let saved = state.meeting_store.update(&m.id, |record| {
                    record.audio_files = files;
                    record.duration_ms = duration;
                    record.gaps = vec![TranscriptionGap {
                        channel: "system".into(),
                        start_ms: 0,
                        end_ms: duration,
                    }];
                    Ok(())
                });
                // Roll back only the copy created above. The imported source stays untouched.
                if saved.is_err() {
                    let _ = std::fs::remove_file(output);
                }
                saved
            })();
            if attach.is_err() {
                let _ = state.meeting_store.delete(&m.id);
            }
            attach
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temp);
        }
        result
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("meeting:updated", &result);
    Ok(Some(result))
}

fn track<'a>(m: &'a MeetingRecord, channel: &str) -> Option<&'a str> {
    if channel == "mic" {
        m.audio_files.mic_wav.as_deref()
    } else {
        m.audio_files
            .mixed_wav
            .as_deref()
            .or(m.audio_files.system_wav.as_deref())
    }
}
fn open_wav(path: &str) -> Result<(File, u64), String> {
    let mut f = File::open(path).map_err(|e| format!("无法读取本地录音：{e}"))?;
    let mut header = [0; 44];
    f.read_exact(&mut header).map_err(|e| e.to_string())?;
    if &header[..4] != b"RIFF"
        || &header[8..16] != b"WAVEfmt "
        || &header[36..40] != b"data"
        || header[20..28] != [1, 0, 1, 0, 128, 62, 0, 0]
        || header[34..36] != [16, 0]
    {
        return Err("录音格式与 16 kHz PCM 不匹配".into());
    }
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    Ok((f, len))
}

#[tauri::command]
pub async fn transcribe_gaps(app: AppHandle, id: String) -> Result<MeetingRecord, String> {
    let state = app.state::<AppState>();
    let settings = state.settings_store.get();
    if [
        &settings.tingwu.app_key,
        &settings.tingwu.access_key_id,
        &settings.tingwu.access_key_secret,
    ]
    .iter()
    .any(|k| k.trim().is_empty())
    {
        return Err("请先配置通义听悟".into());
    }
    let _permit = state.task_permit()?;
    let guard = state.operations.lock().await;
    let mut meeting = state.meeting_store.get(&id).ok_or("会议不存在")?;
    if meeting.gaps.is_empty() {
        return Err("没有待转写片段".into());
    }
    let _job = state.media.begin(&app, &id, "听悟转写中")?;
    drop(guard);
    let total = meeting
        .gaps
        .iter()
        .map(|g| g.end_ms.saturating_sub(g.start_ms))
        .sum::<u64>()
        .max(1);
    let mut done = 0;
    for mut gap in meeting.gaps.clone() {
        state.media.check()?;
        let (mut file, len) =
            open_wav(track(&meeting, &gap.channel).ok_or("缺少对应声道的本地录音")?)?;
        let start = gap.start_ms.saturating_mul(32).saturating_add(44);
        let end = gap.end_ms.saturating_mul(32).saturating_add(44);
        if end <= start || end > len {
            return Err("待转写片段超出录音范围".into());
        }
        file.seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        let items = Arc::new(Mutex::new(Vec::<TranscriptUtterance>::new()));
        let sink = items.clone();
        let failure = Arc::new(Mutex::new(None));
        let err = failure.clone();
        let offset = gap.start_ms;
        let stream = TingwuRealtimeStream::start(
            settings.tingwu.clone(),
            gap.channel.clone(),
            meeting.capture_mode.clone(),
            format!("{}-{}", id, uuid::Uuid::new_v4().simple()),
            Instant::now(),
            move |mut u| {
                if u.is_final {
                    u.start_ms += offset;
                    u.end_ms += offset;
                    sink.lock().unwrap().push(u);
                }
            },
            move |e| *err.lock().unwrap() = Some(e),
        )
        .await?;
        let sent = async {
            let mut clock = tokio::time::interval(Duration::from_millis(100));
            clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            let mut pos = start;
            while pos < end {
                clock.tick().await;
                state.media.check()?;
                if let Some(e) = failure.lock().unwrap().take() {
                    return Err(e);
                }
                let mut block = vec![0; (end - pos).min(3200) as usize];
                file.read_exact(&mut block).map_err(|e| e.to_string())?;
                pos += block.len() as u64;
                stream.send_pcm(block).await?;
                // Commit batches on sentence boundaries. A failed connection or cancellation
                // leaves the unfinished tail in the same meeting for the next retry.
                let checkpoint = {
                    let mut pending = items.lock().unwrap();
                    let through = pending.iter().map(|u| u.end_ms).max().unwrap_or(0);
                    if through > gap.start_ms
                        && through < gap.end_ms
                        && through <= offset + (pos - start) / 32
                        && (through - gap.start_ms >= 15_000 || gap.start_ms == offset)
                    {
                        Some((through, std::mem::take(&mut *pending)))
                    } else {
                        None
                    }
                };
                if let Some((through, batch)) = checkpoint {
                    let saved = state
                        .meeting_store
                        .save_gap_progress(&id, &gap, through, batch)
                        .ok_or("无法保存转写进度")?;
                    gap.start_ms = through;
                    let _ = app.emit("meeting:updated", saved);
                }
                state.media.update(
                    &app,
                    &id,
                    ((done + (pos - start) / 32) * 100 / total).min(99),
                );
            }
            Ok::<(), String>(())
        }
        .await;
        let finished = stream.finish().await;
        sent?;
        finished?;
        state.media.check()?;
        if let Some(e) = failure.lock().unwrap().take() {
            return Err(e);
        }
        let utterances = std::mem::take(&mut *items.lock().unwrap());
        meeting = state
            .meeting_store
            .replace_gap(&id, &gap, utterances)
            .ok_or("保存转写结果失败，请重试")?;
        done += gap.end_ms - offset;
        let _ = app.emit("meeting:updated", &meeting);
    }
    crate::library::maybe_auto_title(&app, &meeting);
    Ok(meeting)
}

// HTML audio uses byte ranges. Mix only the requested samples, leaving source tracks intact.
const SLICE: u64 = 1024 * 1024;
fn byte_range(range: Option<&str>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let Some(header) = range else {
        return Some((0, size.min(SLICE)));
    };
    let (left, right) = header.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if left.is_empty() {
        (size.saturating_sub(right.parse::<u64>().ok()?), size)
    } else {
        (
            left.parse::<u64>().ok()?,
            if right.is_empty() {
                size
            } else {
                right.parse::<u64>().ok()?.saturating_add(1).min(size)
            },
        )
    };
    (start < end).then(|| (start, end.min(start + SLICE)))
}
fn read_range(mut a: File, mut b: Option<File>, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let from = start & !1;
    let to = (end + 1) & !1;
    let mut buf = vec![0; (to - from) as usize];
    a.seek(SeekFrom::Start(from))?;
    a.read_exact(&mut buf)?;
    if let Some(ref mut other) = b {
        let mut extra = vec![0; buf.len()];
        other.seek(SeekFrom::Start(from))?;
        let available = other.metadata()?.len().saturating_sub(from).min(to - from) as usize;
        other.read_exact(&mut extra[..available])?;
        let skip = 44u64.saturating_sub(from).min(to - from) as usize;
        for (x, y) in buf[skip..]
            .chunks_exact_mut(2)
            .zip(extra[skip..].chunks_exact(2))
        {
            let combined =
                i16::from_le_bytes([x[0], x[1]]).saturating_add(i16::from_le_bytes([y[0], y[1]]));
            x.copy_from_slice(&combined.to_le_bytes());
        }
    }
    Ok(buf[(start - from) as usize..(end - from) as usize].to_vec())
}
fn serve(m: &MeetingRecord, req: &Request<Vec<u8>>) -> Result<Response<Vec<u8>>, String> {
    let mut tracks: Vec<_> = ["system", "mic"]
        .iter()
        .filter_map(|c| track(m, c))
        .filter_map(|p| open_wav(p).ok())
        .collect();
    tracks.sort_by_key(|(_, n)| *n);
    let (a, size) = tracks.pop().ok_or("找不到会议音频")?;
    let other = tracks.pop().map(|(b, _)| b);
    let range = req.headers().get("range").and_then(|v| v.to_str().ok());
    let Some((start, end)) = byte_range(range, size) else {
        return Ok(Response::builder()
            .status(416)
            .header("Content-Range", format!("bytes */{size}"))
            .body(Vec::new())
            .unwrap());
    };
    let mut response = Response::builder()
        .header("Content-Type", "audio/wav")
        .header("Accept-Ranges", "bytes")
        .header("Cache-Control", "no-store");
    let head = req.method() == "HEAD";
    if !head && (range.is_some() || end < size) {
        response = response
            .status(206)
            .header("Content-Range", format!("bytes {start}-{}/{size}", end - 1));
    }
    let bytes = if head {
        Vec::new()
    } else {
        read_range(a, other, start, end).map_err(|e| e.to_string())?
    };
    Ok(response
        .header("Content-Length", if head { size } else { end - start })
        .body(bytes)
        .unwrap())
}
pub fn playback(app: &AppHandle, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let id = req.uri().path().trim_start_matches('/');
    let fail = || Response::builder().status(404).body(Vec::new()).unwrap();
    if !id.starts_with("mtg-") || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return fail();
    }
    app.state::<AppState>()
        .meeting_store
        .get(id)
        .and_then(|m| serve(&m, &req).ok())
        .unwrap_or_else(fail)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranged_reads_are_bounded_and_seekable() {
        assert_eq!(byte_range(Some("bytes=0-"), 5 * SLICE), Some((0, SLICE)));
        assert_eq!(byte_range(Some("bytes=80-95"), 100), Some((80, 96)));
        assert_eq!(byte_range(Some("bytes=-12"), 100), Some((88, 100)));
        assert_eq!(byte_range(Some("bytes=100-"), 100), None);
        assert_eq!(byte_range(Some("bytes=5-2"), 100), None);
    }
    #[test]
    fn import_and_playback_preserve_source_and_mix_odd_ranges() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("source.wav");
        let out = dir.join("out.wav");
        let mut writer = StreamingWavWriter::create(&source, 16000).unwrap();
        writer
            .write_pcm(&samples_to_pcm_le_bytes(&[1234; 16000]))
            .unwrap();
        writer.finish().unwrap();
        let src = std::fs::read(&source).unwrap();
        assert_eq!(decode(&source, &out, |_| Ok(())).unwrap(), 1000);
        assert_eq!(src, std::fs::read(&source).unwrap());
        let bytes = read_range(
            open_wav(source.to_str().unwrap()).unwrap().0,
            Some(File::open(&source).unwrap()),
            41,
            121,
        )
        .unwrap();
        assert_eq!(&bytes[..3], &src[41..44]);
        assert_eq!(&bytes[3..5], &2468i16.to_le_bytes());
        assert_eq!(bytes.len(), 80);
        let cancel = dir.join("cancel.wav");
        assert!(decode(&source, &cancel, |_| Err("cancel".into())).is_err());
        assert!(!cancel.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod formats_tests;
