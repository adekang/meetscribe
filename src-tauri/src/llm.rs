use crate::models::{ConnectionTestResult, LlmSettings, MeetingRecord, SummaryEntry};
use crate::storage::format_transcript_text;
use chrono::{Local, TimeZone, Utc};
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;
use uuid::Uuid;

fn shared_llm_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(2)
            .build()
            .expect("failed to build shared LLM HTTP client")
    })
}

fn normalize_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

/// Short, non-streaming completions used for titles and structured task extraction.
pub async fn library_completion(
    llm: &LlmSettings,
    prompt: &str,
    transcript: &str,
) -> Result<String, String> {
    if llm.api_key.trim().is_empty() {
        return Err("请先在设置中配置 AI 大模型".into());
    }
    let defaults = LlmSettings::default();
    let base = if llm.base_url.trim().is_empty() {
        &defaults.base_url
    } else {
        &llm.base_url
    };
    let model = if llm.model.trim().is_empty() {
        &defaults.model
    } else {
        &llm.model
    };
    let response = shared_llm_client()
        .post(normalize_completions_url(base))
        .timeout(Duration::from_secs(90))
        .bearer_auth(llm.api_key.trim())
        .json(&json!({
            "model": model.trim(),
            "temperature": 0.1,
            "stream": false,
            "messages": [
                {"role":"system","content":prompt},
                {"role":"user","content":transcript}
            ]
        }))
        .send()
        .await
        .map_err(|e| format!("无法连接 AI 服务：{e}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "AI 服务返回错误（HTTP {}）",
            response.status().as_u16()
        ));
    }
    let body = response
        .json::<Value>()
        .await
        .map_err(|_| "无法解析 AI 返回结果")?;
    body.pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "AI 未返回有效内容".into())
}

fn template_prompt(template_id: &str) -> (&'static str, &'static str, &'static str) {
    match template_id {
        "quick-recap" => (
            "会中 30 秒速览（走神救星）",
            "开会中途一键快速补课：到现在聊了啥、当前在聊什么、跟我有什么关系",
            r#"你是一位实时会议助手。用户正在开会中，希望用 30 秒迅速掌握到目前为止的会议脉络。请基于当前已有的逐字稿，用最简洁的语言输出 Markdown：

## ⚡ 刚才讲了什么（3 句话速览）
- ...

## 📌 当前正在讨论的焦点
- 简述最近几段对话正在聚焦的问题与各方态度。

## ✅ 已提到的关键结论 / 安排
- 条目式列出，重点加粗。

## 🎯 可能需要你关注或回应的点
- 如有明确提到“我”或待拍板事项，优先提醒；若无则简要说明。"#,
        ),
        "tech-review" => (
            "需求 / 技术评审纪要",
            "聚焦方案选型、架构决策、接口变更、排期与风险评估",
            r#"你是一位资深技术产品经理 / 架构师助理。请将下方研发会议逐字稿整理为专业的技术/需求评审纪要（Markdown）：

## 1. 评审背景与范围
## 2. 方案拍板与技术选型
- 明确采纳的方案、被否决的方案及核心理由。
## 3. 需求变更与边界确认
- 列出本期做什么、明确不做（Out of Scope）的内容。
## 4. 接口、数据与排期节点
- 列出关键依赖、提测/联调/上线时间点。
## 5. 技术风险与待办跟进
- 按「风险/问题 - 负责人 - 行动项」列出。"#,
        ),
        "polish" => (
            "逐字稿口语精修",
            "保留发言人结构，去除口癖冗余词与重复断句，整理成干净书面稿",
            r#"你是一位专业文字编辑。请对提供的会议逐字稿进行“口语转书面语精修”：
1. 严格保留每位发言人的身份与原始意思，不增删事实，不做摘要缩写。
2. 去除“嗯、啊、那个、就是说、然后”等无意义口癖、结巴和重复词，修正明显的语音识别同音错别字（结合上下文判断）。
3. 合并同一发言人连续零碎的短句，使其通顺易读，格式保持为：
**[发言人姓名]**：精修后的发言内容。"#,
        ),
        _ => (
            "标准会议纪要",
            "核心结论、分议题讨论、Action Items 待办清单与遗留风险",
            r#"你是一位极其专业、严谨的中文会议纪要专家。请基于提供的带说话人标签的会议逐字稿，输出结构清晰、高度凝练、可直接发到团队群的 Markdown 会议纪要。

严格遵守以下要求：
1. 仅基于逐字稿中的真实信息整理，绝不编造未提及的结论、数字或人名。
2. 保留关键决策、数据、时间节点以及对应负责人。
3. 使用以下结构输出：
## 一、会议核心概览
（2-3 句话概括本次会议的背景、核心目标和最终结论）

## 二、核心决议（已拍板）
- 列出已经达成一致的决定，注明关键背景。

## 三、分议题讨论要点
### 1. [议题名称]
- 提炼各方核心观点（注明关键发言人）、讨论脉络与结论。

## 四、待办事项（Action Items）
| 事项内容 | 负责人 | 截止时间/节点 | 备注 |
| :--- | :--- | :--- | :--- |
（若逐字稿未明确截止时间，填写“待确认”）

## 五、遗留问题与风险
- 列出尚未解决、需要会后进一步跟进的问题。"#,
        ),
    }
}

pub async fn stream_meeting_summary<F>(
    llm: &LlmSettings,
    meeting: &MeetingRecord,
    template_id: &str,
    custom_question: Option<String>,
    custom_prompt: Option<String>,
    mut on_delta: F,
) -> Result<SummaryEntry, String>
where
    F: FnMut(String),
{
    if llm.api_key.trim().is_empty() {
        return Err(
            "请先在「设置 → AI 大模型」中填写 API Key（支持 DeepSeek / 百炼 / OpenAI 兼容接口）。"
                .to_string(),
        );
    }

    let transcript = format_transcript_text(meeting);
    if transcript.trim().is_empty() {
        return Err(
            "当前会议还没有逐字稿内容，请先开始录音转写（或运行模拟会议演示）。".to_string(),
        );
    }

    let question = custom_question
        .map(|q| q.trim().to_string())
        .filter(|q| !q.is_empty());

    let (system_prompt, template_name, prompt_label, resolved_tpl_id) = if let Some(ref q) =
        question
    {
        (
            "你是一位精准的会议分析助手。请严格根据用户提供的会议逐字稿内容回答问题，给出清晰的要点、依据和对应发言人；如果逐字稿中没有提及，请明确告知未提及，不要编造。".to_string(),
            "会议问答".to_string(),
            q.clone(),
            "qa".to_string(),
        )
    } else if template_id == "custom" {
        let p = custom_prompt
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| template_prompt("standard").2.to_string());
        (
            p,
            "自定义模板".to_string(),
            "自定义提示词".to_string(),
            "custom".to_string(),
        )
    } else {
        let (name, desc, sys) = template_prompt(template_id);
        (
            sys.to_string(),
            name.to_string(),
            desc.to_string(),
            template_id.to_string(),
        )
    };

    let date_str = Local
        .timestamp_millis_opt(meeting.created_at)
        .single()
        .map(|dt| dt.format("%Y-%m-%d %H:%M:%S").to_string())
        .unwrap_or_default();

    let user_msg = if let Some(ref q) = question {
        format!(
            "会议标题：{}\n\n【会议逐字稿】\n{}\n\n【我的问题】\n{}",
            meeting.title, transcript, q
        )
    } else {
        format!(
            "会议标题：{}\n记录时间：{}\n\n【会议逐字稿】\n{}",
            meeting.title, date_str, transcript
        )
    };

    let base_url = if llm.base_url.trim().is_empty() {
        "https://api.deepseek.com/v1"
    } else {
        llm.base_url.trim()
    };
    let url = normalize_completions_url(base_url);
    let model = if llm.model.trim().is_empty() {
        "deepseek-chat"
    } else {
        llm.model.trim()
    };

    let client = shared_llm_client();

    let resp = client
        .post(&url)
        .bearer_auth(llm.api_key.trim())
        .json(&json!({
            "model": model,
            "temperature": llm.temperature,
            "stream": true,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_msg }
            ]
        }))
        .send()
        .await
        .map_err(|e| format!("请求大模型 API 失败: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        let preview: String = body.chars().take(300).collect();
        return Err(format!("大模型 API 返回错误 (HTTP {status}): {preview}"));
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut full_content = String::new();

    while let Some(chunk_res) = stream.next().await {
        let bytes = chunk_res.map_err(|e| format!("读取流式响应中断: {e}"))?;
        let text = String::from_utf8_lossy(&bytes);
        buffer.push_str(&text);

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);

            if line.is_empty() || !line.starts_with("data:") {
                continue;
            }
            let data = line[5..].trim();
            if data == "[DONE]" {
                continue;
            }
            if let Ok(parsed) = serde_json::from_str::<Value>(data) {
                if let Some(delta) = parsed
                    .pointer("/choices/0/delta/content")
                    .and_then(|v| v.as_str())
                {
                    if !delta.is_empty() {
                        full_content.push_str(delta);
                        on_delta(delta.to_string());
                    }
                }
            }
        }
    }

    if full_content.trim().is_empty() {
        return Err("大模型未返回有效文本，请检查模型名称与 API 配置。".to_string());
    }

    let short_id = &Uuid::new_v4().simple().to_string()[..6];
    Ok(SummaryEntry {
        id: format!("sum-{}-{short_id}", Utc::now().timestamp_millis()),
        template_id: resolved_tpl_id,
        template_name,
        prompt_label,
        content: full_content.trim().to_string(),
        created_at: Utc::now().timestamp_millis(),
        model: model.to_string(),
    })
}

pub async fn test_llm_connection(llm: &LlmSettings) -> ConnectionTestResult {
    if llm.api_key.trim().is_empty() {
        return ConnectionTestResult {
            ok: false,
            message: "请先填写 LLM API Key。".to_string(),
        };
    }

    let base_url = if llm.base_url.trim().is_empty() {
        "https://api.deepseek.com/v1"
    } else {
        llm.base_url.trim()
    };
    let url = normalize_completions_url(base_url);
    let model = if llm.model.trim().is_empty() {
        "deepseek-chat"
    } else {
        llm.model.trim()
    };

    let client = shared_llm_client();

    match client
        .post(&url)
        .timeout(Duration::from_secs(20))
        .bearer_auth(llm.api_key.trim())
        .json(&json!({
            "model": model,
            "max_tokens": 16,
            "messages": [{ "role": "user", "content": "回复 OK" }]
        }))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                let preview: String = text.chars().take(200).collect();
                return ConnectionTestResult {
                    ok: false,
                    message: format!("HTTP {}: {preview}", status.as_u16()),
                };
            }
            let reply = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| {
                    v.pointer("/choices/0/message/content")
                        .and_then(|c| c.as_str())
                        .map(|s| s.trim().to_string())
                })
                .unwrap_or_else(|| "OK".to_string());
            let preview: String = reply.chars().take(32).collect();
            ConnectionTestResult {
                ok: true,
                message: format!("连接成功（模型 {model} 响应：{preview}）"),
            }
        }
        Err(e) => ConnectionTestResult {
            ok: false,
            message: format!("连接失败：{e}"),
        },
    }
}
