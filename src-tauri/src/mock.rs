use crate::models::TranscriptUtterance;
use chrono::Utc;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tokio::sync::watch;

struct DemoLine {
    channel: &'static str,
    speaker_key: &'static str,
    text: &'static str,
}

const DEMO_SCRIPT: &[DemoLine] = &[
    DemoLine {
        channel: "system",
        speaker_key: "sys:1",
        text: "大家下午好，今天主要对齐一下 Q1 会议逐字稿项目的上线节奏和几个关键需求细节。",
    },
    DemoLine {
        channel: "mic",
        speaker_key: "me",
        text: "好的王总，Tauri 桌面端这边的 Windows WASAPI 双路采集和阿里云通义听悟实时转写都已经打通，延迟控制在 500 毫秒以内。",
    },
    DemoLine {
        channel: "system",
        speaker_key: "sys:2",
        text: "我补充一下实测情况。腾讯会议开蓝牙耳机和外放扬声器都能稳定抓到参会者声音，而且不装虚拟声卡、内存占用才 40 兆左右。",
    },
    DemoLine {
        channel: "system",
        speaker_key: "sys:1",
        text: "很棒！那多说话人区分效果怎么样？大家最关心会后纪要能不能直接对应到具体负责人。",
    },
    DemoLine {
        channel: "mic",
        speaker_key: "me",
        text: "我们做了双层保障：麦克风轨道默认直接标成“我”，系统声音轨道开启听悟实时说话人分离，开会时点一下发言人标签就能一键改名，AI 纪要会自动同步真实姓名。",
    },
    DemoLine {
        channel: "system",
        speaker_key: "sys:3",
        text: "AI 纪要建议直接兼容 DeepSeek 和阿里云百炼，支持一键切换标准纪要、技术评审和走神 30 秒速览模板，还能直接追问会议细节。",
    },
    DemoLine {
        channel: "system",
        speaker_key: "sys:1",
        text: "同意！那我们定两个节点：本周五前完成内部灰度试用，下周三前把导出 Markdown 和桌面悬浮字幕条再打磨一轮，李明负责收集大家反馈。",
    },
    DemoLine {
        channel: "mic",
        speaker_key: "me",
        text: "收到，我今晚把本地 WAV 录音自动归档和悬浮窗置顶功能一起打包发给大家试用。",
    },
];

pub struct MockMeetingHandle {
    control: watch::Sender<Option<bool>>,
    worker: tokio::task::JoinHandle<()>,
}

async fn wait_active(
    control: &mut watch::Receiver<Option<bool>>,
    elapsed: &AtomicU64,
    delay: u64,
) -> bool {
    let mut remaining = Duration::from_millis(delay);
    loop {
        let state = *control.borrow_and_update();
        match state {
            None => return false,
            Some(true) => {
                if control.changed().await.is_err() {
                    return false;
                }
            }
            Some(false) => {
                if remaining.is_zero() {
                    return true;
                }
                let start = Instant::now();
                tokio::select! {
                    _ = tokio::time::sleep(remaining) => {
                        elapsed.fetch_add(remaining.as_millis() as u64, Ordering::Relaxed);
                        remaining = Duration::ZERO;
                    }
                    changed = control.changed() => {
                        if changed.is_err() { return false; }
                        let progress = start.elapsed().min(remaining);
                        elapsed.fetch_add(progress.as_millis() as u64, Ordering::Relaxed);
                        remaining -= progress;
                    }
                }
            }
        }
    }
}

impl MockMeetingHandle {
    pub fn start<F, L>(elapsed: Arc<AtomicU64>, on_utterance: F, on_levels: L) -> Self
    where
        F: Fn(TranscriptUtterance) + Send + Sync + 'static,
        L: Fn(f32, f32) + Send + Sync + 'static,
    {
        let (control, mut rx) = watch::channel(Some(false));
        let worker = tokio::spawn(async move {
            for (idx, line) in DEMO_SCRIPT.iter().cycle().enumerate() {
                let utt_id = format!("mock-{idx}-{}", Utc::now().timestamp_millis());
                let start_ms = elapsed.load(Ordering::Relaxed);
                let chars: Vec<char> = line.text.chars().collect();
                for pos in (0..chars.len()).step_by(5) {
                    if !wait_active(&mut rx, &elapsed, if pos == 0 { 0 } else { 240 }).await {
                        return;
                    }
                    let next_pos = (pos + 5).min(chars.len());
                    if line.channel == "mic" {
                        on_levels(0.06, 0.45 + ((pos % 3) as f32) * 0.14);
                    } else {
                        on_levels(0.5 + ((pos % 4) as f32) * 0.11, 0.04);
                    }
                    on_utterance(TranscriptUtterance {
                        id: utt_id.clone(),
                        channel: line.channel.to_string(),
                        speaker_key: line.speaker_key.to_string(),
                        text: chars[..next_pos].iter().collect(),
                        start_ms,
                        end_ms: elapsed.load(Ordering::Relaxed),
                        is_final: next_pos == chars.len(),
                        created_at: Utc::now().timestamp_millis(),
                    });
                }
                on_levels(0.02, 0.02);
                if !wait_active(&mut rx, &elapsed, 1490).await {
                    return;
                }
            }
        });
        Self { control, worker }
    }

    pub fn pause(&self, paused: bool) {
        let _ = self.control.send(Some(paused));
    }

    pub async fn stop(self) {
        let _ = self.control.send(None);
        let _ = self.worker.await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn paused_demo_freezes_script_and_clock_then_resumes_same_sentence() {
        let elapsed = Arc::new(AtomicU64::new(0));
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let handle = MockMeetingHandle::start(
            elapsed.clone(),
            move |u| {
                let _ = tx.send(u);
            },
            |_, _| {},
        );
        let first = rx.recv().await.unwrap();
        handle.pause(true);
        tokio::task::yield_now().await;
        let frozen = elapsed.load(Ordering::Relaxed);
        assert!(tokio::time::timeout(Duration::from_millis(300), rx.recv())
            .await
            .is_err());
        assert_eq!(elapsed.load(Ordering::Relaxed), frozen);
        handle.pause(false);
        let second = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(second.id, first.id);
        assert!(second.text.starts_with(&first.text));
        assert!(second.end_ms <= 240);
        handle.stop().await;
        assert!(rx.recv().await.is_none());
    }
}
