import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, MessageSquare, Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { SUMMARY_TEMPLATES } from '../shared/defaults';
import type { MeetingRecord } from '../shared/types';
import { MarkdownView } from './MarkdownView';

const summaryCard = 'summary-card min-w-0 rounded-xl border bg-card p-3 shadow-sm @[337px]:p-3.5';
const summaryHeader =
  'summary-card-head mb-2.5 flex items-start justify-between gap-2 border-b border-line pb-2.5';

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

  // Follow streaming text without animating when reduced motion is requested.
  useEffect(() => {
    if (isGenerating && streamingText) {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      streamEndRef.current?.scrollIntoView({
        behavior: reduceMotion ? 'instant' : 'smooth',
        block: 'end',
      });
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
      <div className="summary-controls flex shrink-0 flex-col gap-3.5 border-b border-line px-2.5 py-4 @[337px]:px-4">
        <div
          className={`template-chips grid gap-1.5 ${hasCustomPrompt ? 'grid-cols-6 @[374px]:grid-cols-5' : 'grid-cols-4'}`}
          role="group"
          aria-label="纪要模板"
        >
          {templateOptions.map((tpl, index) => (
            <button
              key={tpl.id}
              aria-pressed={selectedTemplateId === tpl.id}
              className={`tpl-chip rounded-lg border border-line bg-card px-0.5 py-2 text-xs whitespace-nowrap text-secondary hover:border-line-strong hover:text-fg aria-pressed:border-brand-border aria-pressed:bg-brand-soft aria-pressed:font-semibold aria-pressed:text-brand-fg @[337px]:text-[12.5px] ${hasCustomPrompt ? (index < 3 ? 'col-span-2 @[374px]:col-span-1' : 'col-span-3 @[374px]:col-span-1') : ''} ${selectedTemplateId === tpl.id ? 'active' : ''}`}
              onClick={() => onSelectTemplate(tpl.id)}
            >
              {tpl.name}
            </button>
          ))}
        </div>

        <div>
          {isGenerating ? (
            <button className="btn btn-danger btn-full min-h-9" onClick={onCancel}>
              <Square size={13} fill="currentColor" />
              停止生成
            </button>
          ) : (
            <button
              className="btn btn-primary btn-full min-h-9"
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
          <div
            className="summary-error flex max-h-32 items-start justify-between gap-2 overflow-y-auto rounded-lg bg-danger-soft px-2.5 py-2 text-xs leading-relaxed text-danger-fg"
            role="alert"
          >
            <span className="min-w-0 wrap-anywhere">{summaryError}</span>
            <button className="link-btn shrink-0" onClick={onOpenSettings}>
              去配置 Key
            </button>
          </div>
        )}
      </div>

      {/* History tabs if multiple summaries exist */}
      {summaries.length > 1 && !isGenerating && (
        <div
          className="summary-history-bar flex shrink-0 gap-1 overflow-x-auto px-3 pt-2 pb-1 @[337px]:px-3.5"
          role="group"
          aria-label="历史纪要"
        >
          {summaries.map((s, idx) => (
            <button
              key={s.id}
              aria-pressed={idx === safeIdx}
              className={`history-tab shrink-0 rounded-md border border-transparent px-2.5 py-1.5 text-xs whitespace-nowrap text-muted hover:bg-hover hover:text-fg aria-pressed:border-line aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-fg ${idx === safeIdx ? 'active' : ''}`}
              onClick={() => setActiveSummaryIdx(idx)}
              title={`${s.templateName} (${new Date(s.createdAt).toLocaleTimeString('zh-CN')})`}
            >
              {s.templateName}
            </button>
          ))}
        </div>
      )}

      {/* Summary Body */}
      <div className="summary-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5 @[337px]:px-3.5 @[337px]:py-3">
        {isGenerating ? (
          <div className={`${summaryCard} streaming border-brand-border`}>
            <div className={summaryHeader}>
              <span
                className="streaming-badge inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-fg"
                role="status"
              >
                <span className="live-dot-sm" />
                生成中...
              </span>
            </div>
            {streamingText ? (
              <MarkdownView content={streamingText} />
            ) : (
              <div className="summary-placeholder py-3 text-[13px] text-muted">正在整理...</div>
            )}
            <div ref={streamEndRef} />
          </div>
        ) : currentEntry ? (
          <div className={`${summaryCard} border-line`}>
            <div className={summaryHeader}>
              <div className="min-w-0">
                <div className="summary-entry-title text-sm font-semibold wrap-anywhere">
                  {currentEntry.templateId === 'qa'
                    ? currentEntry.promptLabel
                    : currentEntry.templateName}
                </div>
                <div className="summary-entry-meta mt-0.5 text-xs text-muted tabular-nums">
                  {new Date(currentEntry.createdAt).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
              <div className="summary-entry-actions flex shrink-0 items-center gap-1">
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
          <div className="summary-empty flex h-full min-h-[180px] flex-col items-center justify-center gap-3 p-5 text-center text-sm text-muted">
            <MessageSquare size={20} className="muted" />
            <div className="summary-empty-title font-medium">暂无纪要</div>
          </div>
        )}
      </div>

      {/* Quick Meeting Q&A Section */}
      <div className="qa-section shrink-0 border-t border-line bg-toolbar p-2.5 @[337px]:p-3.5">
        <div className="qa-box flex min-w-0 gap-1.5">
          <input
            className="qa-input input min-w-0 flex-1 text-[13px]"
            aria-label="针对本次会议提问"
            placeholder="针对本次会议提问..."
            value={question}
            disabled={!hasTranscript || isGenerating}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAsk();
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
