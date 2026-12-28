import type { AppSettings, MeetingRecord, SummaryTemplate } from './types';

export interface LlmPreset {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
}

export const LLM_PRESETS: LlmPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'dashscope',
    name: '阿里云百炼 (通义千问)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
  },
  {
    id: 'volcengine',
    name: '火山方舟 (豆包)',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    models: ['doubao-1-5-pro-32k-250115', 'deepseek-v3-250324'],
  },
  {
    id: 'openai',
    name: 'OpenAI / 通用兼容接口',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o'],
  },
];

export const SUMMARY_TEMPLATES: SummaryTemplate[] = [
  {
    id: 'standard',
    name: '标准纪要',
    description: '',
    systemPrompt: `你是一位极其专业、严谨的中文会议纪要专家。请基于提供的带说话人标签的会议逐字稿，输出结构清晰、高度凝练、可直接发到团队群的 Markdown 会议纪要。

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
- 列出尚未解决、需要会后进一步跟进的问题。`,
  },
  {
    id: 'quick-recap',
    name: '会中速览',
    description: '',
    systemPrompt: `你是一位实时会议助手。用户正在开会中，希望用 30 秒迅速掌握到目前为止的会议脉络。请基于当前已有的逐字稿，用最简洁的语言输出 Markdown：

## ⚡ 刚才讲了什么（3 句话速览）
- ...

## 📌 当前正在讨论的焦点
- 简述最近几段对话正在聚焦的问题与各方态度。

## ✅ 已提到的关键结论 / 安排
- 条目式列出，重点加粗。

## 🎯 可能需要你关注或回应的点
- 如有明确提到“我”或待拍板事项，优先提醒；若无则简要说明。`,
  },
  {
    id: 'tech-review',
    name: '技术评审',
    description: '',
    systemPrompt: `你是一位资深技术产品经理 / 架构师助理。请将下方研发会议逐字稿整理为专业的技术/需求评审纪要（Markdown）：

## 1. 评审背景与范围
## 2. 方案拍板与技术选型
- 明确采纳的方案、被否决的方案及核心理由。
## 3. 需求变更与边界确认
- 列出本期做什么、明确不做（Out of Scope）的内容。
## 4. 接口、数据与排期节点
- 列出关键依赖、提测/联调/上线时间点。
## 5. 技术风险与待办跟进
- 按「风险/问题 - 负责人 - 行动项」列出。`,
  },
  {
    id: 'polish',
    name: '口语精修',
    description: '',
    systemPrompt: `你是一位专业文字编辑。请对提供的会议逐字稿进行“口语转书面语精修”：
1. 严格保留每位发言人的身份与原始意思，不增删事实，不做摘要缩写。
2. 去除“嗯、啊、那个、就是说、然后”等无意义口癖、结巴和重复词，修正明显的语音识别同音错别字（结合上下文判断）。
3. 合并同一发言人连续零碎的短句，使其通顺易读，格式保持为：
**[发言人姓名]**：精修后的发言内容。`,
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  tingwu: {
    accessKeyId: '',
    accessKeySecret: '',
    appKey: '',
    region: 'cn-beijing',
    sourceLanguage: 'fspk',
    diarizationEnabled: true,
    speakerCount: 0,
    phraseId: '',
  },
  llm: {
    providerName: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.3,
  },
  captureMode: 'dual',
  systemDeviceName: '',
  micDeviceName: '',
  saveLocalAudio: true,
  recordingsDir: '',
  autoScroll: true,
  defaultTemplateId: 'standard',
  customPrompt: '',
  micSilenceGateEnabled: false,
  theme: 'system',
  minimizeToTray: true,
  autoStart: false,
  autoCheckUpdates: true,
  taskReminders: true,
  quietWhileRecording: true,
  hideReminderText: false,
  globalShortcuts: false,
  shortcutShift: false,
  autoTitle: false,
  meetingDetection: false,
};

export const SPEAKER_PALETTE_DARK = [
  {
    bg: 'rgba(99, 102, 241, 0.16)',
    text: '#a5b4fc',
    border: 'rgba(99, 102, 241, 0.34)',
    dot: '#818cf8',
  },
  {
    bg: 'rgba(16, 185, 129, 0.15)',
    text: '#6ee7b7',
    border: 'rgba(16, 185, 129, 0.32)',
    dot: '#34d399',
  },
  {
    bg: 'rgba(245, 158, 11, 0.15)',
    text: '#fcd34d',
    border: 'rgba(245, 158, 11, 0.32)',
    dot: '#fbbf24',
  },
  {
    bg: 'rgba(236, 72, 153, 0.15)',
    text: '#f9a8d4',
    border: 'rgba(236, 72, 153, 0.32)',
    dot: '#f472b6',
  },
  { bg: 'rgba(6, 182, 212, 0.15)', text: '#67e8f9', border: 'rgba(6, 182, 212, 0.32)', dot: '#22d3ee' },
  {
    bg: 'rgba(168, 85, 247, 0.15)',
    text: '#d8b4fe',
    border: 'rgba(168, 85, 247, 0.32)',
    dot: '#c084fc',
  },
  {
    bg: 'rgba(249, 115, 22, 0.15)',
    text: '#fdba74',
    border: 'rgba(249, 115, 22, 0.32)',
    dot: '#fb923c',
  },
];

export const SPEAKER_PALETTE_LIGHT = [
  { bg: '#eef2ff', text: '#4338ca', border: '#c7d2fe', dot: '#4f46e5' },
  { bg: '#ecfdf5', text: '#047857', border: '#a7f3d0', dot: '#10b981' },
  { bg: '#fffbeb', text: '#b45309', border: '#fde68a', dot: '#d97706' },
  { bg: '#fdf2f8', text: '#be185d', border: '#fbcfe8', dot: '#db2777' },
  { bg: '#ecfeff', text: '#0e7490', border: '#a5f3fc', dot: '#0891b2' },
  { bg: '#f5f3ff', text: '#6d28d9', border: '#ddd6fe', dot: '#7c3aed' },
  { bg: '#fff7ed', text: '#c2410c', border: '#fed7aa', dot: '#ea580c' },
];

export function getSpeakerColor(speakerKey: string, resolvedTheme: 'light' | 'dark' = 'dark') {
  const palette = resolvedTheme === 'light' ? SPEAKER_PALETTE_LIGHT : SPEAKER_PALETTE_DARK;
  if (speakerKey === 'me') {
    return palette[0];
  }
  let hash = 0;
  for (let i = 0; i < speakerKey.length; i++) {
    hash = (hash * 31 + speakerKey.charCodeAt(i)) >>> 0;
  }
  return palette[1 + (hash % (palette.length - 1))];
}

export function getDefaultSpeakerName(speakerKey: string): string {
  if (speakerKey === 'me') return '我';
  if (speakerKey.startsWith('sys:')) {
    const raw = speakerKey.slice(4);
    if (!raw || raw === 'unknown') return '参会者';
    return `参会者 ${raw}`;
  }
  if (speakerKey.startsWith('mix:')) {
    const raw = speakerKey.slice(4);
    if (!raw || raw === 'unknown') return '发言人';
    return `发言人 ${raw}`;
  }
  return speakerKey || '发言人';
}

export function resolveSpeakerName(speakerKey: string, speakerNames: Record<string, string>): string {
  return speakerNames[speakerKey] || getDefaultSpeakerName(speakerKey);
}

export function formatMsToTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatTranscriptForLlm(meeting: MeetingRecord): string {
  const lines = meeting.utterances
    .filter((u) => u.text.trim().length > 0)
    .map((u) => {
      const name = resolveSpeakerName(u.speakerKey, meeting.speakerNames);
      const ts = formatMsToTimestamp(u.startMs);
      return `[${ts}] ${name}：${u.text.trim()}`;
    });
  return lines.join('\n');
}

export function exportMeetingMarkdown(meeting: MeetingRecord): string {
  const dateStr = new Date(meeting.createdAt).toLocaleString('zh-CN');
  const lines: string[] = [
    `# ${meeting.title}`,
    '',
    `- **时间**：${dateStr}`,
    `- **时长**：${formatMsToTimestamp(meeting.durationMs)}`,
    `- **发言句数**：${meeting.utterances.length}`,
    '',
  ];

  if (meeting.summaries.length > 0) {
    const latest = meeting.summaries[0];
    lines.push(`## AI 会议纪要（${latest.templateName}）`, '', latest.content.trim(), '', '---', '');
  }

  lines.push('## 完整逐字稿', '');
  for (const u of meeting.utterances) {
    if (!u.text.trim()) continue;
    const name = resolveSpeakerName(u.speakerKey, meeting.speakerNames);
    const ts = formatMsToTimestamp(u.startMs);
    lines.push(`- **[${ts}] ${name}**：${u.text.trim()}`);
  }
  lines.push('');
  return lines.join('\n');
}
