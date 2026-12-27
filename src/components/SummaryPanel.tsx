import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, MessageSquare, Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { SUMMARY_TEMPLATES } from '../shared/defaults';
import type { MeetingRecord } from '../shared/types';
import { MarkdownView } from './MarkdownView';

interface SummaryPanelProps {
  meeting: MeetingRecord | null;
  selectedTemplateId: string;
  streamingText: string;
  isGenerating: boolean;
  summaryError: string | null;
  hasCustomPrompt: boolean;
  onSelectTemplate: (id: string) => void;
  onGenerate: (templateId: string, customQuestion?: string) => void;
  onCancel: () => void;
  onDeleteSummary: (summaryId: string) => void;
  onOpenSettings: () => void;
}

export const SummaryPanel: React.FC<SummaryPanelProps> = ({
  meeting,
  selectedTemplateId,
  streamingText,
  isGenerating,
  summaryError,
  hasCustomPrompt,
  onSelectTemplate,
  onGenerate,
  onCancel,
  onDeleteSummary,
  onOpenSettings,
}) => {
  const [activeSummaryIdx, setActiveSummaryIdx] = useState(0);
  const [question, setQuestion] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const summaries = meeting?.summaries ?? [];
  const safeIdx = Math.min(activeSummaryIdx, Math.max(0, summaries.length - 1));
  const currentEntry = summaries[safeIdx] ?? null;
  const hasTranscript = (meeting?.utterances.length ?? 0) > 0;

  useEffect(() => {
    setActiveSummaryIdx(0);
    setConfirmDeleteId(null);
  }, [meeting?.id]);

  // Smooth auto-scroll while streaming summary tokens
  useEffect(() => {
    if (isGenerating && streamingText) {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [isGenerating, streamingText]);

  const handleAsk = (customText?: string) => {
    const q = (customText ?? question).trim();
    if (!q || isGenerating || !hasTranscript) return;
    setQuestion('');
    setActiveSummaryIdx(0);
    onGenerate('qa', q);
  };

  const handleCopy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleDeleteSummary = (id: string) => {
    if (confirmDeleteId === id) {
      setConfirmDeleteId(null);
      onDeleteSummary(id);
    } else {
      setConfirmDeleteId(id);
      setTimeout(() => {
        setConfirmDeleteId((prev) => (prev === id ? null : prev));
      }, 2600);
    }
  };

  const templateOptions = [
    ...SUMMARY_TEMPLATES.map((t) => ({ id: t.id, name: t.name })),
    ...(hasCustomPrompt ? [{ id: 'custom', name: '自定义' }] : []),
  ];

  return (
    <>
      {/* Template Pills */}
      <div className="summary-controls">
        <div className="template-chips">
          {templateOptions.map((tpl) => (
            <button
              key={tpl.id}
              className={`tpl-chip ${selectedTemplateId === tpl.id ? 'active' : ''}`}
              onClick={() => onSelectTemplate(tpl.id)}
            >
              {tpl.name}
            </button>
          ))}
        </div>

        <div>
          {isGenerating ? (
            <button className="btn btn-danger btn-full" onClick={onCancel}>
              <Square size={13} fill="currentColor" />
              停止生成
            </button>
          ) : (
            <button
              className="btn btn-primary btn-full"
              disabled={!hasTranscript}
              onClick={() => {
                setActiveSummaryIdx(0);
                onGenerate(selectedTemplateId);
              }}
            >
              <Sparkles size={14} />
              生成纪要
            </button>
          )}
        </div>

        {summaryError && (
          <div className="summary-error">
            <span>{summaryError}</span>
            <button className="link-btn" onClick={onOpenSettings}>
              去配置 Key
            </button>
          </div>
        )}
      </div>

      {/* History tabs if multiple summaries exist */}
      {summaries.length > 1 && !isGenerating && (
        <div className="summary-history-bar">
          {summaries.map((s, idx) => (
            <button
              key={s.id}
              className={`history-tab ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => setActiveSummaryIdx(idx)}
              title={`${s.templateName} (${new Date(s.createdAt).toLocaleTimeString('zh-CN')})`}
            >
              {s.templateName}
            </button>
          ))}
        </div>
      )}

      {/* Summary Body */}
      <div className="summary-scroll">
        {isGenerating ? (
          <div className="summary-card streaming">
            <div className="summary-card-head">
              <span className="streaming-badge">
                <span className="live-dot-sm" />
                生成中...
              </span>
            </div>
            {streamingText ? (
              <MarkdownView content={streamingText} />
            ) : (
              <div className="summary-placeholder">正在整理...</div>
            )}
            <div ref={streamEndRef} />
          </div>
        ) : currentEntry ? (
          <div className="summary-card">
            <div className="summary-card-head">
              <div>
                <div className="summary-entry-title">
                  {currentEntry.templateId === 'qa'
                    ? currentEntry.promptLabel
                    : currentEntry.templateName}
                </div>
                <div className="summary-entry-meta">
                  {new Date(currentEntry.createdAt).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
              <div className="summary-entry-actions">
                <button
                  className="icon-btn-xs"
                  title="复制 Markdown"
                  onClick={() => handleCopy(currentEntry.id, currentEntry.content)}
                >
                  {copiedId === currentEntry.id ? <Check size={13} /> : <Copy size={13} />}
                </button>
                <button
                  className={`icon-btn-xs ${
                    confirmDeleteId === currentEntry.id ? 'confirm-danger' : 'danger-hover'
                  }`}
                  title={confirmDeleteId === currentEntry.id ? '再次点击确认删除' : '删除此条纪要'}
                  onClick={() => handleDeleteSummary(currentEntry.id)}
                >
                  {confirmDeleteId === currentEntry.id ? '确认?' : <Trash2 size={13} />}
                </button>
              </div>
            </div>
            <MarkdownView content={currentEntry.content} />
          </div>
        ) : (
          <div className="summary-empty">
            <MessageSquare size={20} className="muted" />
            <div className="summary-empty-title">暂无纪要</div>
          </div>
        )}
      </div>

      {/* Quick Meeting Q&A Section */}
      <div className="qa-section">
        <div className="qa-box">
          <input
            className="qa-input"
            placeholder="针对本次会议提问..."
            value={question}
            disabled={!hasTranscript || isGenerating}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAsk();
            }}
          />
          <button
            className="btn btn-primary btn-icon"
            disabled={!hasTranscript || isGenerating || !question.trim()}
            onClick={() => handleAsk()}
            title="发送提问"
          >
            <Send size={14} />
          </button>
        </div>
      </div>
    </>
  );
};
