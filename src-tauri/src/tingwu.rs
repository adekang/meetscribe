use crate::models::{ConnectionTestResult, TingwuSettings, TranscriptUtterance};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use hmac::{Hmac, Mac};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

fn shared_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(2)
            .build()
            .expect("failed to build shared HTTP client")
    })
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// RFC 3986 percent-encoding required by Alibaba Cloud OpenAPI V3.
fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        let is_unreserved = byte.is_ascii_alphanumeric()
            || byte == b'-'
            || byte == b'_'
            || byte == b'.'
            || byte == b'~';
        if is_unreserved {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

fn build_canonical_query(query: &BTreeMap<String, String>) -> String {
    query
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

/// Sign and send an Alibaba Cloud OpenAPI V3 (ROA / ACS3-HMAC-SHA256) request.
async fn send_tingwu_roa(
    settings: &TingwuSettings,
    method: &str,
    action: &str,
    pathname: &str,
    query: BTreeMap<String, String>,
    body_json: Option<String>,
) -> Result<Value, String> {
    let ak = settings.access_key_id.trim();
    let sk = settings.access_key_secret.trim();
    if ak.is_empty() || sk.is_empty() {
        return Err("请先填写阿里云 AccessKey ID 和 AccessKey Secret。".to_string());
    }

    let region = if settings.region.trim().is_empty() {
        "cn-beijing"
    } else {
        settings.region.trim()
    };
    let host = format!("tingwu.{region}.aliyuncs.com");
    let body_bytes = body_json.as_deref().unwrap_or("").as_bytes();
    let content_sha256 = sha256_hex(body_bytes);
    let x_acs_date = Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let nonce = Uuid::new_v4().simple().to_string();

    let mut signed_map: BTreeMap<String, String> = BTreeMap::new();
    if body_json.is_some() {
        signed_map.insert(
            "content-type".to_string(),
            "application/json; charset=utf-8".to_string(),
        );
    }
    signed_map.insert("host".to_string(), host.clone());
    signed_map.insert("x-acs-action".to_string(), action.to_string());
    signed_map.insert("x-acs-content-sha256".to_string(), content_sha256.clone());
    signed_map.insert("x-acs-date".to_string(), x_acs_date.clone());
    signed_map.insert("x-acs-signature-nonce".to_string(), nonce.clone());
    signed_map.insert("x-acs-version".to_string(), "2023-09-30".to_string());

    let canonical_headers: String = signed_map
        .iter()
        .map(|(k, v)| format!("{k}:{}\n", v.trim()))
        .collect();
    let signed_headers: String = signed_map.keys().cloned().collect::<Vec<_>>().join(";");
    let canonical_query = build_canonical_query(&query);

    let canonical_request = format!(
        "{method}\n{pathname}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{content_sha256}"
    );
    let string_to_sign = format!(
        "ACS3-HMAC-SHA256\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let mut mac =
        HmacSha256::new_from_slice(sk.as_bytes()).map_err(|e| format!("签名初始化失败: {e}"))?;
    mac.update(string_to_sign.as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());

    let authorization = format!(
        "ACS3-HMAC-SHA256 Credential={ak},SignedHeaders={signed_headers},Signature={signature}"
    );

    let mut headers = HeaderMap::new();
    for (k, v) in &signed_map {
        if k == "host" {
            continue;
        }
        let name =
            HeaderName::from_bytes(k.as_bytes()).map_err(|e| format!("无效请求头 {k}: {e}"))?;
        let val = HeaderValue::from_str(v).map_err(|e| format!("无效请求头值 {k}: {e}"))?;
        headers.insert(name, val);
    }
    headers.insert(
        HeaderName::from_static("authorization"),
        HeaderValue::from_str(&authorization).map_err(|e| format!("无效鉴权头: {e}"))?,
    );
    headers.insert(
        HeaderName::from_static("accept"),
        HeaderValue::from_static("application/json"),
    );

    let url = if canonical_query.is_empty() {
        format!("https://{host}{pathname}")
    } else {
        format!("https://{host}{pathname}?{canonical_query}")
    };

    let client = shared_http_client();

    let req_method = reqwest::Method::from_bytes(method.as_bytes())
        .map_err(|e| format!("无效 HTTP 方法: {e}"))?;

    let mut req = client.request(req_method, &url).headers(headers);
    if let Some(body) = body_json {
        req = req.body(body);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("请求阿里云通义听悟失败: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取阿里云响应失败: {e}"))?;

    let parsed: Value = serde_json::from_str(&text)
        .unwrap_or_else(|_| json!({ "Code": status.as_u16().to_string(), "Message": text }));

    if !status.is_success() {
        let code = parsed
            .get("Code")
            .or_else(|| parsed.get("code"))
            .and_then(|v| v.as_str())
            .unwrap_or("HTTP_ERROR");
        let msg = parsed
            .get("Message")
            .or_else(|| parsed.get("message"))
            .and_then(|v| v.as_str())
            .unwrap_or(&text);
        return Err(format!(
            "通义听悟接口报错 (HTTP {} / {code}): {msg}",
            status.as_u16()
        ));
    }

    Ok(parsed)
}

/// Zero-cost credential check using ListTranscriptionPhrases.
pub async fn test_tingwu_connection(settings: &TingwuSettings) -> ConnectionTestResult {
    if settings.access_key_id.trim().is_empty() || settings.access_key_secret.trim().is_empty() {
        return ConnectionTestResult {
            ok: false,
            message: "请先填写阿里云 AccessKey ID 和 AccessKey Secret。".to_string(),
        };
    }
    if settings.app_key.trim().is_empty() {
        return ConnectionTestResult {
            ok: false,
            message: "请先填写通义听悟项目的 AppKey。".to_string(),
        };
    }

    match send_tingwu_roa(
        settings,
        "GET",
        "ListTranscriptionPhrases",
        "/openapi/tingwu/v2/resources/phrases",
        BTreeMap::new(),
        None,
    )
    .await
    {
        Ok(val) => {
            let code = val.get("Code").and_then(|v| v.as_str()).unwrap_or("0");
            if code != "0" {
                let msg = val
                    .get("Message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("未知错误");
                return ConnectionTestResult {
                    ok: false,
                    message: format!("通义听悟鉴权异常 ({code}): {msg}"),
                };
            }
            let phrase_count = val
                .pointer("/Data/Phrases")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
            let region = if settings.region.trim().is_empty() {
                "cn-beijing"
            } else {
                settings.region.trim()
            };
            ConnectionTestResult {
                ok: true,
                message: format!(
                    "阿里云通义听悟鉴权成功（区域：{region}，已检测到 {phrase_count} 个热词表）。"
                ),
            }
        }
        Err(e) => ConnectionTestResult {
            ok: false,
            message: e,
        },
    }
}

async fn create_realtime_task(
    settings: &TingwuSettings,
    channel: &str,
    capture_mode: &str,
    meeting_id: &str,
) -> Result<(String, String), String> {
    if settings.app_key.trim().is_empty() {
        return Err("请先在设置中填写通义听悟项目 AppKey。".to_string());
    }

    let should_diarize =
        settings.diarization_enabled && !(capture_mode == "dual" && channel == "mic");

    let mut transcription = serde_json::Map::new();
    transcription.insert("OutputLevel".to_string(), json!(2));
    transcription.insert("DiarizationEnabled".to_string(), json!(should_diarize));
    transcription.insert(
        "RealtimeDiarizationEnabled".to_string(),
        json!(should_diarize),
    );
    if should_diarize {
        transcription.insert(
            "Diarization".to_string(),
            json!({ "SpeakerCount": settings.speaker_count }),
        );
    }
    if !settings.phrase_id.trim().is_empty() {
        transcription.insert("PhraseId".to_string(), json!(settings.phrase_id.trim()));
    }

    let mut task_key = format!("{meeting_id}_{channel}_{}", Utc::now().timestamp_millis());
    task_key.truncate(64);

    let source_lang = if settings.source_language.trim().is_empty() {
        "fspk"
    } else {
        settings.source_language.trim()
    };

    let body = json!({
        "AppKey": settings.app_key.trim(),
        "Input": {
            "SourceLanguage": source_lang,
            "Format": "pcm",
            "SampleRate": 16000,
            "TaskKey": task_key,
        },
        "Parameters": {
            "Transcription": Value::Object(transcription),
        }
    });

    let mut query = BTreeMap::new();
    query.insert("type".to_string(), "realtime".to_string());

    let val = send_tingwu_roa(
        settings,
        "PUT",
        "CreateTask",
        "/openapi/tingwu/v2/tasks",
        query,
        Some(body.to_string()),
    )
    .await?;

    let code = val.get("Code").and_then(|v| v.as_str()).unwrap_or("");
    let task_id = val
        .pointer("/Data/TaskId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let join_url = val
        .pointer("/Data/MeetingJoinUrl")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    match (task_id, join_url) {
        (Some(tid), Some(url)) if !tid.is_empty() && !url.is_empty() => Ok((tid, url)),
        _ => {
            let msg = val
                .get("Message")
                .and_then(|v| v.as_str())
                .unwrap_or("未返回 MeetingJoinUrl");
            Err(format!("创建通义听悟实时任务失败 ({code}): {msg}"))
        }
    }
}

async fn stop_realtime_task(settings: &TingwuSettings, task_id: &str) {
    let mut query = BTreeMap::new();
    query.insert("operation".to_string(), "stop".to_string());
    query.insert("type".to_string(), "realtime".to_string());

    let body = json!({
        "Input": {
            "TaskId": task_id
        }
    });

    if let Err(e) = send_tingwu_roa(
        settings,
        "PUT",
        "CreateTask",
        "/openapi/tingwu/v2/tasks",
        query,
        Some(body.to_string()),
    )
    .await
    {
        eprintln!("[MeetScribe][Tingwu] Failed to stop task {task_id}: {e}");
    }
}

enum StreamCmd {
    Pcm(Vec<u8>),
    Stop(oneshot::Sender<Result<(), String>>),
}

/// Cancelling a connection attempt after CreateTask must still release its cloud task.
struct CloudTask {
    settings: TingwuSettings,
    task_id: String,
}

impl Drop for CloudTask {
    fn drop(&mut self) {
        let settings = self.settings.clone();
        let task_id = std::mem::take(&mut self.task_id);
        if !task_id.is_empty() {
            tokio::spawn(async move {
                stop_realtime_task(&settings, &task_id).await;
            });
        }
    }
}

pub struct TingwuRealtimeStream {
    cmd_tx: mpsc::Sender<StreamCmd>,
}

impl TingwuRealtimeStream {
    #[cfg(test)]
    pub(crate) fn local_sink() -> (Self, mpsc::UnboundedReceiver<Vec<u8>>) {
        let (cmd_tx, mut cmd_rx) = mpsc::channel(32);
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            while let Some(cmd) = cmd_rx.recv().await {
                match cmd {
                    StreamCmd::Pcm(bytes) => {
                        let _ = tx.send(bytes);
                    }
                    StreamCmd::Stop(reply) => {
                        let _ = reply.send(Ok(()));
                        break;
                    }
                }
            }
        });
        (Self { cmd_tx }, rx)
    }

    pub async fn start<F, E>(
        settings: TingwuSettings,
        channel: String,
        capture_mode: String,
        meeting_id: String,
        session_start: Instant,
        on_utterance: F,
        on_error: E,
    ) -> Result<Self, String>
    where
        F: Fn(TranscriptUtterance) + Send + Sync + 'static,
        E: Fn(String) + Send + Sync + 'static,
    {
        let (task_id, meeting_join_url) =
            create_realtime_task(&settings, &channel, &capture_mode, &meeting_id).await?;
        let mut task = CloudTask {
            settings,
            task_id: task_id.clone(),
        };
        let (ws_stream, _) = tokio::time::timeout(
            Duration::from_secs(10),
            tokio_tungstenite::connect_async(&meeting_join_url),
        )
        .await
        .map_err(|_| "通义听悟连接超时")?
        .map_err(|e| format!("连接通义听悟 WebSocket 失败: {e}"))?;
        let (mut ws_write, mut ws_read) = ws_stream.split();
        let ws_task_id = if task_id.len() == 32 && task_id.chars().all(|c| c.is_ascii_hexdigit()) {
            task_id.clone()
        } else {
            Uuid::new_v4().simple().to_string()
        };

        let command = |name: &str, payload: Value| {
            Message::Text(
                json!({
                    "header": {
                        "namespace": "SpeechTranscriber",
                        "name": name,
                        "appkey": task.settings.app_key.trim(),
                        "task_id": ws_task_id,
                        "message_id": Uuid::new_v4().simple().to_string(),
                    },
                    "payload": payload
                })
                .to_string(),
            )
        };
        let start_frame = command(
            "StartTranscription",
            json!({
                "format": "pcm",
                "sample_rate": 16000,
                "enable_intermediate_result": true,
                "enable_punctuation_prediction": true,
                "enable_inverse_text_normalization": true,
            }),
        );
        let stop_frame = command("StopTranscription", json!({}));
        tokio::time::timeout(Duration::from_secs(5), ws_write.send(start_frame))
            .await
            .map_err(|_| "发送 StartTranscription 超时")?
            .map_err(|e| format!("发送 StartTranscription 失败: {e}"))?;

        // No audio is accepted before an explicit TranscriptionStarted.
        let (cmd_tx, mut cmd_rx) = mpsc::channel::<StreamCmd>(32);
        let (ready_tx, ready_rx) = oneshot::channel::<Result<(), String>>();
        tokio::spawn(async move {
            let mut ready_tx = Some(ready_tx);
            let mut finish_tx = None;
            let mut speaker_seq: HashMap<String, usize> = HashMap::new();
            let mut fallback_idx = 0;
            let map_speaker = |raw: Option<String>, seq: &mut HashMap<String, usize>| {
                if capture_mode == "dual" && channel == "mic" {
                    return "me".into();
                }
                let prefix = if capture_mode == "mixed" {
                    "mix"
                } else {
                    "sys"
                };
                let cleaned = raw.unwrap_or_default().trim().to_string();
                if cleaned.is_empty() {
                    return format!("{prefix}:1");
                }
                let next_id = seq.len() + 1;
                let id = *seq.entry(cleaned).or_insert(next_id);
                format!("{prefix}:{id}")
            };
            let deadline = tokio::time::sleep(Duration::from_secs(8));
            tokio::pin!(deadline);
            let mut heartbeat = tokio::time::interval(Duration::from_secs(10));
            heartbeat.tick().await;
            let mut last_input = Instant::now();
            let mut stop_frame = Some(stop_frame);
            let result: Result<(), String> = loop {
                let outgoing = tokio::select! {
                    _ = &mut deadline, if ready_tx.is_some() || finish_tx.is_some() => {
                        break Err(if ready_tx.is_some() {"等待转写启动超时"} else {"等待转写结束超时"}.into());
                    }
                    _ = heartbeat.tick(), if finish_tx.is_none() => {
                        if last_input.elapsed() >= Duration::from_secs(30) {
                            break Err("转写连接长时间无响应".into());
                        }
                        Message::Ping(Vec::new())
                    }
                    cmd = cmd_rx.recv(), if finish_tx.is_none() => {
                        match cmd {
                            Some(StreamCmd::Pcm(chunk)) => Message::Binary(chunk),
                            Some(StreamCmd::Stop(done_tx)) => {
                                finish_tx = Some(done_tx);
                                deadline.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(5));
                                stop_frame.take().unwrap()
                            }
                            None => break Err("转写任务已取消".into()),
                        }
                    }
                    msg = ws_read.next() => {
                        last_input = Instant::now();
                        match msg {
                            Some(Ok(Message::Text(txt))) => {
                                let Ok(msg) = serde_json::from_str::<Value>(&txt) else { continue; };
                                let event = msg.pointer("/header/name").and_then(Value::as_str);
                                match event {
                                    Some("TranscriptionStarted") => {
                                        if let Some(tx) = ready_tx.take() {
                                            if tx.send(Ok(())).is_err() {
                                                break Err("转写启动已取消".into());
                                            }
                                        }
                                    }
                                    Some("TranscriptionResultChanged" | "SentenceEnd") => {
                                        if let Some(u) = parse_utterance_msg(&msg, &task_id, &channel,
                                            session_start, &mut fallback_idx, |raw| map_speaker(raw, &mut speaker_seq)) {
                                            on_utterance(u);
                                        }
                                    }
                                    Some("TaskFailed") => {
                                        let code = msg.pointer("/header/status").and_then(Value::as_i64).unwrap_or(0);
                                        let detail = msg.pointer("/header/status_text").and_then(Value::as_str).unwrap_or("TaskFailed");
                                        break Err(format!("通义听悟任务异常 ({code}): {detail}"));
                                    }
                                    Some("TranscriptionCompleted") if finish_tx.is_some() => break Ok(()),
                                    Some("TranscriptionCompleted") => break Err("转写任务提前结束".into()),
                                    _ => {}
                                }
                                continue;
                            }
                            Some(Ok(Message::Ping(payload))) => Message::Pong(payload),
                            Some(Ok(Message::Close(_))) | None => break Err("转写连接已断开".into()),
                            Some(Err(e)) => break Err(format!("通义听悟 WebSocket 异常: {e}")),
                            _ => continue,
                        }
                    }
                };
                match tokio::time::timeout(Duration::from_secs(5), ws_write.send(outgoing)).await {
                    Ok(Ok(())) => {}
                    Ok(Err(err)) => break Err(format!("发送转写数据失败: {err}")),
                    Err(_) => break Err("发送转写数据超时".into()),
                }
            };

            cmd_rx.close();
            if let Err(err) = &result {
                if let Some(tx) = ready_tx {
                    let _ = tx.send(Err(err.clone()));
                } else {
                    on_error(err.clone());
                }
            }
            let _ = tokio::time::timeout(Duration::from_millis(300), ws_write.close()).await;
            // On a normal stop, allow HTTP cleanup to complete before reporting success.
            // A failed request or offline endpoint must not stall local WAV finalization.
            let id = std::mem::take(&mut task.task_id);
            stop_realtime_task(&task.settings, &id).await;
            if let Some(tx) = finish_tx {
                let _ = tx.send(result);
            }
        });

        ready_rx.await.map_err(|_| "通义听悟连接启动意外中断。")??;
        Ok(Self { cmd_tx })
    }

    pub fn try_send_pcm(&self, chunk: Vec<u8>) -> Result<(), String> {
        self.cmd_tx
            .try_send(StreamCmd::Pcm(chunk))
            .map_err(|e| match e {
                mpsc::error::TrySendError::Full(_) => "转写连接拥塞".to_string(),
                mpsc::error::TrySendError::Closed(_) => "转写连接中断".to_string(),
            })
    }

    pub async fn send_pcm(&self, chunk: Vec<u8>) -> Result<(), String> {
        self.cmd_tx
            .send(StreamCmd::Pcm(chunk))
            .await
            .map_err(|_| "转写连接中断".into())
    }

    pub async fn finish(self) -> Result<(), String> {
        let (tx, rx) = oneshot::channel();
        self.cmd_tx
            .send(StreamCmd::Stop(tx))
            .await
            .map_err(|_| "转写连接已断开")?;
        tokio::time::timeout(Duration::from_secs(9), rx)
            .await
            .map_err(|_| "等待转写完成超时")?
            .map_err(|_| "转写任务已中断")?
    }
}

fn extract_speaker_raw(payload: &Value) -> Option<String> {
    let candidates = [
        payload.get("speaker_id"),
        payload.get("speakerId"),
        payload.get("speaker"),
        payload.pointer("/stash_result/speaker_id"),
    ];
    for item in candidates.into_iter().flatten() {
        if let Some(s) = item.as_str() {
            if !s.trim().is_empty() {
                return Some(s.trim().to_string());
            }
        } else if let Some(n) = item.as_i64() {
            return Some(n.to_string());
        } else if let Some(n) = item.as_u64() {
            return Some(n.to_string());
        }
    }
    None
}

fn parse_utterance_msg<F>(
    msg: &Value,
    task_id: &str,
    channel: &str,
    session_start: Instant,
    fallback_idx: &mut u64,
    mut map_speaker: F,
) -> Option<TranscriptUtterance>
where
    F: FnMut(Option<String>) -> String,
{
    let event_name = msg.pointer("/header/name")?.as_str()?;
    let payload = msg.get("payload")?;
    let text = payload.get("result")?.as_str()?.trim();
    if text.is_empty() {
        return None;
    }

    let is_final = event_name == "SentenceEnd";
    let index_str = payload
        .get("index")
        .or_else(|| payload.get("sentence_id"))
        .map(|v| {
            v.as_u64()
                .map(|n| n.to_string())
                .or_else(|| v.as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| {
                    *fallback_idx += 1;
                    fallback_idx.to_string()
                })
        })
        .unwrap_or_else(|| {
            *fallback_idx += 1;
            fallback_idx.to_string()
        });

    let elapsed = session_start.elapsed().as_millis() as u64;
    let start_ms = payload
        .get("begin_time")
        .and_then(|v| v.as_u64())
        .unwrap_or(elapsed);
    let end_ms = payload
        .get("time")
        .and_then(|v| v.as_u64())
        .map(|t| t.max(start_ms))
        .unwrap_or_else(|| elapsed.max(start_ms));

    let speaker_key = map_speaker(extract_speaker_raw(payload));

    Some(TranscriptUtterance {
        id: format!("{task_id}-{channel}-{index_str}"),
        channel: channel.to_string(),
        speaker_key,
        text: text.to_string(),
        start_ms,
        end_ms,
        is_final,
        created_at: Utc::now().timestamp_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_percent_encode_and_canonical_query() {
        assert_eq!(percent_encode("abc-123_456.~"), "abc-123_456.~");
        assert_eq!(percent_encode("a b+c"), "a%20b%2Bc");
        let mut q = BTreeMap::new();
        q.insert("type".to_string(), "realtime".to_string());
        q.insert("operation".to_string(), "stop".to_string());
        assert_eq!(build_canonical_query(&q), "operation=stop&type=realtime");
    }

    #[test]
    fn test_empty_sha256_matches_acs3_spec() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }
}
