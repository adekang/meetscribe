//! Independent, bounded per-track connection state. The capture loop never waits on network I/O.
use super::UtteranceSink;
use crate::models::{TingwuSettings, TranscriptionGap};
use crate::tingwu::TingwuRealtimeStream;
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tokio::task::JoinHandle;

const FRAME_MS: u64 = 100;
const BUFFER_FRAMES: usize = 50;
type Report = Arc<dyn Fn(&'static str, Option<String>) + Send + Sync>;

#[derive(Clone)]
pub(super) struct Source {
    pub settings: TingwuSettings,
    pub mode: String,
    pub meeting_id: String,
    pub sink: UtteranceSink,
    pub report: Report,
    pub backup: bool,
}

struct Connection {
    stream: TingwuRealtimeStream,
    confirmed: Arc<AtomicU64>,
    error: Arc<Mutex<Option<String>>>,
}

struct Attempt {
    base: Arc<AtomicU64>,
    handle: JoinHandle<Result<Connection, String>>,
}

pub(super) struct Track {
    source: Source,
    name: &'static str,
    connection: Option<Connection>,
    attempt: Option<Attempt>,
    failures: u32,
    retry_at: Instant,
    buffer: VecDeque<Vec<u8>>,
    gaps: Vec<TranscriptionGap>,
}

fn missing(gaps: &mut Vec<TranscriptionGap>, name: &str, start: u64, end: u64) {
    if start >= end {
        return;
    }
    if let Some(last) = gaps.last_mut() {
        if last.channel == name && start <= last.end_ms {
            last.start_ms = last.start_ms.min(start);
            last.end_ms = last.end_ms.max(end);
            return;
        }
    }
    gaps.push(TranscriptionGap {
        channel: name.to_owned(),
        start_ms: start,
        end_ms: end,
    });
}

impl Track {
    pub fn new(name: &'static str, source: Source) -> Self {
        Self {
            source,
            name,
            connection: None,
            attempt: None,
            failures: 0,
            retry_at: Instant::now(),
            buffer: VecDeque::new(),
            gaps: Vec::new(),
        }
    }

    fn connect(&mut self, offset: u64) {
        let name = self.name;
        let source = self.source.clone();
        let base = Arc::new(AtomicU64::new(offset));
        let start = base.clone();
        let handle = tokio::spawn(async move {
            let confirmed = Arc::new(AtomicU64::new(offset));
            let end = confirmed.clone();
            let error = Arc::new(Mutex::new(None));
            let failure = error.clone();
            let stream = TingwuRealtimeStream::start(
                source.settings,
                name.to_string(),
                source.mode,
                source.meeting_id,
                Instant::now(),
                move |mut u| {
                    let shift = start.load(Ordering::Acquire);
                    u.start_ms = u.start_ms.saturating_add(shift);
                    u.end_ms = u.end_ms.saturating_add(shift);
                    if u.is_final {
                        end.fetch_max(u.end_ms, Ordering::Relaxed);
                    }
                    (source.sink)(u);
                },
                move |e| *failure.lock().unwrap() = Some(e),
            )
            .await?;
            Ok(Connection {
                stream,
                confirmed,
                error,
            })
        });
        self.attempt = Some(Attempt { base, handle });
    }

    fn failed(&mut self, start: u64, end: u64, detail: String) {
        self.connection.take();
        self.buffer.clear();
        missing(&mut self.gaps, self.name, start, end);
        self.failures = (self.failures + 1).min(5);
        self.retry_at = Instant::now() + Duration::from_secs((1 << self.failures).min(30));
        let label = if self.name == "mic" {
            "麦克风"
        } else {
            "系统音"
        };
        let local = if self.source.backup {
            "本地录音继续"
        } else {
            "未启用本地录音"
        };
        (self.source.report)(
            self.name,
            Some(format!("{label}转写重连中，{local}。{detail}")),
        );
    }

    /// Submit a local 100 ms frame. Buffer at most five seconds during the handshake.
    pub async fn push(&mut self, offset: u64, bytes: Vec<u8>) {
        if self.connection.is_none() && self.attempt.is_none() {
            if Instant::now() < self.retry_at {
                missing(&mut self.gaps, self.name, offset, offset + FRAME_MS);
                return;
            }
            self.connect(offset);
        }
        self.buffer.push_back(bytes);
        let end = offset + FRAME_MS;
        if let Some(attempt) = &self.attempt {
            if self.buffer.len() > BUFFER_FRAMES {
                self.buffer.pop_front();
                let next = end - self.buffer.len() as u64 * FRAME_MS;
                let old = attempt.base.swap(next, Ordering::AcqRel);
                missing(&mut self.gaps, self.name, old, next);
                if self.failures == 0 {
                    (self.source.report)(self.name, Some("转写连接较慢，等待网络恢复".to_owned()));
                }
            }
            if !attempt.handle.is_finished() {
                return;
            }
            let attempt = self.attempt.take().unwrap();
            let start = attempt.base.load(Ordering::Acquire);
            match attempt.handle.await.unwrap_or_else(|e| Err(e.to_string())) {
                Ok(connection) => {
                    connection.confirmed.fetch_max(start, Ordering::Relaxed);
                    self.connection = Some(connection);
                    (self.source.report)(self.name, None);
                }
                Err(e) => {
                    self.failed(start, end, e);
                    return;
                }
            }
        }

        let connection = self.connection.as_ref().unwrap();
        // Drain short startup delays gradually, without bursting unbounded data into the socket.
        for _ in 0..2 {
            let Some(frame) = self.buffer.pop_front() else {
                break;
            };
            if let Err(e) = connection.stream.try_send_pcm(frame) {
                let detail = connection.error.lock().unwrap().take().unwrap_or(e);
                let confirmed = connection.confirmed.load(Ordering::Relaxed);
                self.failed(confirmed, end, detail);
                return;
            }
        }
        self.failures = 0;
    }

    /// Finish a segment on pause/stop. This runs concurrently for both audio tracks.
    pub async fn finish(mut self, end: u64, flush: bool) -> Vec<TranscriptionGap> {
        if let Some(mut attempt) = self.attempt.take() {
            // Short recordings can end while the socket is still negotiating. Allow a
            // brief grace period on Stop, but don't upload pending audio on Pause.
            let start = attempt.base.load(Ordering::Acquire);
            if flush {
                if let Ok(Ok(Ok(connection))) =
                    tokio::time::timeout(Duration::from_secs(2), &mut attempt.handle).await
                {
                    connection.confirmed.fetch_max(start, Ordering::Relaxed);
                    self.connection = Some(connection);
                }
            }
            if self.connection.is_none() {
                // Dropping the handle lets an in-flight CreateTask finish and release its task ID.
                missing(&mut self.gaps, self.name, start, end);
            }
        }
        if let Some(connection) = self.connection.take() {
            if flush {
                while let Some(frame) = self.buffer.pop_front() {
                    if connection.stream.send_pcm(frame).await.is_err() {
                        break;
                    }
                }
            }
            let sent_end = end.saturating_sub(self.buffer.len() as u64 * FRAME_MS);
            if connection.stream.finish().await.is_err() {
                let confirmed = connection.confirmed.load(Ordering::Relaxed);
                missing(&mut self.gaps, self.name, confirmed, end);
            } else {
                missing(&mut self.gaps, self.name, sent_end, end);
            }
        }
        self.gaps
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_track() -> (Track, tokio::sync::mpsc::UnboundedReceiver<Option<String>>) {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let source = Source {
            settings: TingwuSettings::default(),
            mode: "dual".into(),
            meeting_id: "test".into(),
            sink: Arc::new(|_| {}),
            backup: true,
            report: Arc::new(move |_, warning| {
                let _ = tx.send(warning);
            }),
        };
        (Track::new("system", source), rx)
    }

    fn local_connection() -> (Connection, tokio::sync::mpsc::UnboundedReceiver<Vec<u8>>) {
        let (stream, rx) = TingwuRealtimeStream::local_sink();
        (
            Connection {
                stream,
                confirmed: Arc::new(AtomicU64::new(0)),
                error: Arc::new(Mutex::new(None)),
            },
            rx,
        )
    }

    #[tokio::test]
    async fn offline_retry_keeps_one_gap_and_resumes_at_correct_audio_offset() {
        let (mut track, mut warnings) = test_track();
        // Empty test credentials fail locally before any network I/O.
        track.push(1000, vec![1]).await;
        tokio::task::yield_now().await;
        track.push(1100, vec![2]).await;
        assert!(warnings.try_recv().unwrap().unwrap().contains("重连"));
        track.push(1200, vec![3]).await;
        assert!(track.attempt.is_none());
        let (connection, mut bytes) = local_connection();
        track.attempt = Some(Attempt {
            base: Arc::new(AtomicU64::new(1300)),
            handle: tokio::spawn(async move { Ok(connection) }),
        });
        tokio::task::yield_now().await;
        track.push(1300, vec![4]).await;
        assert_eq!(warnings.try_recv().unwrap(), None);
        assert_eq!(
            track
                .connection
                .as_ref()
                .unwrap()
                .confirmed
                .load(Ordering::Relaxed),
            1300
        );
        let gaps = track.finish(1400, true).await;
        assert_eq!(bytes.recv().await, Some(vec![4]));
        assert_eq!(bytes.recv().await, None);
        assert_eq!(
            gaps,
            vec![TranscriptionGap {
                channel: "system".into(),
                start_ms: 1000,
                end_ms: 1300
            }]
        );
    }

    #[tokio::test]
    async fn paused_track_does_not_upload_frames_buffered_during_handshake() {
        let (mut track, _) = test_track();
        let (connection, mut bytes) = local_connection();
        track.connection = Some(connection);
        track.buffer.extend([vec![1], vec![2]]);
        let gaps = track.finish(1200, false).await;
        assert_eq!(bytes.recv().await, None);
        assert_eq!(gaps[0].start_ms, 1000);
        assert_eq!(gaps[0].end_ms, 1200);
    }

    #[tokio::test]
    async fn slow_handshake_has_bounded_buffer_and_preserves_offsets() {
        let (mut track, _) = test_track();
        let base = Arc::new(AtomicU64::new(0));
        track.attempt = Some(Attempt {
            base: base.clone(),
            handle: tokio::spawn(std::future::pending()),
        });
        for i in 0..77 {
            track.push(i * 100, vec![1]).await;
        }
        assert_eq!(track.buffer.len(), BUFFER_FRAMES);
        assert_eq!(base.load(Ordering::Acquire), 2700);
        let gaps = track.finish(7700, false).await;
        assert_eq!(
            gaps,
            vec![TranscriptionGap {
                channel: "system".into(),
                start_ms: 0,
                end_ms: 7700
            }]
        );
    }

    #[test]
    fn joins_adjacent_or_overlapping_gaps_but_retains_good_audio_between() {
        let mut gaps = vec![];
        for (start, end) in [
            (1200, 1900),
            (1900, 2000),
            (1800, 2100),
            (2500, 2600),
            (2700, 2700),
        ] {
            missing(&mut gaps, "mic", start, end);
        }
        assert_eq!(gaps.len(), 2);
        assert_eq!((gaps[0].start_ms, gaps[0].end_ms), (1200, 2100));
        assert_eq!((gaps[1].start_ms, gaps[1].end_ms), (2500, 2600));
    }
}
