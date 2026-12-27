import React, { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { GripHorizontal, Minus, Pin, PinOff, Plus, X } from 'lucide-react';
import { tauriApi } from '../api/tauriApi';
import { getSpeakerColor } from '../shared/defaults';
import { getStoredThemeMode, useResolvedTheme } from '../shared/theme';
import type { CaptionPayload, ThemeMode } from '../shared/types';

const FONT_SIZE_KEY = 'meetscribe-caption-font-size';

export const CaptionWindow: React.FC = () => {
  const [payload, setPayload] = useState<CaptionPayload>({ lines: [], isRecording: false });
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => getStoredThemeMode());
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [isFocused, setIsFocused] = useState(true);
  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(FONT_SIZE_KEY));
      if (saved >= 12 && saved <= 24) return saved;
    } catch {
      // ignore
    }
    return 15;
  });

  const shellRef = useRef<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const resolvedTheme = useResolvedTheme(themeMode);

  const handleClose = () => {
    void tauriApi.caption.close().catch(() => {
      void getCurrentWindow().close();
    });
  };

  useEffect(() => {
    document.body.classList.add('caption-mode');
    shellRef.current?.focus();

    void tauriApi.caption.getLast().then(setPayload).catch(() => {});
    void tauriApi.settings
      .get()
      .then((s) => setThemeMode(s.theme || 'system'))
      .catch(() => {});

    const unlisteners: Array<() => void> = [];
    void tauriApi.caption.onUpdate((next) => setPayload(next)).then((fn) => unlisteners.push(fn));
    void tauriApi.settings
      .onThemeChanged((mode) => setThemeMode(mode))
      .then((fn) => unlisteners.push(fn));

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    const onFocus = () => {
      setIsFocused(true);
      shellRef.current?.focus();
    };
    const onBlur = () => setIsFocused(false);

    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);

    return () => {
      document.body.classList.remove('caption-mode');
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      for (const u of unlisteners) u();
    };
  }, []);

  const changeFontSize = (delta: number) => {
    setFontSize((prev) => {
      const next = Math.max(12, Math.min(22, prev + delta));
      try {
        localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleTogglePin = async () => {
    const next = !alwaysOnTop;
    try {
      const applied = await tauriApi.caption.setAlwaysOnTop(next);
      setAlwaysOnTop(applied);
    } catch {
      // ignore
    }
  };

  // Click focuses cleanly (so Esc works immediately); dragging starts once pointer moves > 4px.
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    shellRef.current?.focus();
    setIsFocused(true);
    dragOriginRef.current = { x: e.screenX, y: e.screenY };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const dx = Math.abs(e.screenX - origin.x);
    const dy = Math.abs(e.screenY - origin.y);
    if (dx > 4 || dy > 4) {
      dragOriginRef.current = null;
      void getCurrentWindow().startDragging();
    }
  };

  const handleMouseUp = () => {
    dragOriginRef.current = null;
  };

  return (
    <div
      ref={shellRef}
      tabIndex={0}
      className={`caption-shell ${isFocused ? 'focused' : ''}`}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      <div className="caption-topbar">
        <div className="caption-title">
          <GripHorizontal size={14} className="muted" />
          <span className={`caption-dot ${payload.isRecording ? 'live' : ''}`} />
          <span>{payload.isRecording ? '实时字幕' : '悬浮字幕'}</span>
        </div>
        <div className="caption-controls">
          <button
            className={`caption-pill-btn ${alwaysOnTop ? 'pinned' : ''}`}
            onClick={handleTogglePin}
            title={alwaysOnTop ? '当前已置顶，点击取消置顶' : '当前未置顶，点击恢复置顶'}
          >
            {alwaysOnTop ? <Pin size={11.5} /> : <PinOff size={11.5} />}
            <span>{alwaysOnTop ? '取消置顶' : '恢复置顶'}</span>
          </button>

          <button
            className="caption-icon-btn"
            onClick={() => changeFontSize(-1)}
            title="缩小字幕字号"
          >
            <Minus size={12} />
          </button>
          <span className="caption-size-label">{fontSize}px</span>
          <button
            className="caption-icon-btn"
            onClick={() => changeFontSize(1)}
            title="放大字幕字号"
          >
            <Plus size={12} />
          </button>

          <button
            className="caption-pill-btn close-btn"
            onClick={handleClose}
            title="关闭悬浮字幕（按 Esc 也可直接退出）"
          >
            <X size={12} />
            <span>关闭</span>
          </button>
        </div>
      </div>

      <div className="caption-lines">
        {payload.lines.length === 0 ? (
          <div className="caption-empty">等待语音输入...</div>
        ) : (
          payload.lines.map((line) => {
            const color = getSpeakerColor(line.speakerKey, resolvedTheme);
            return (
              <div
                key={line.id}
                className={`caption-line ${line.isFinal ? '' : 'interim'}`}
                style={{ fontSize }}
              >
                <span
                  className="caption-speaker"
                  style={{ color: color.text, background: color.bg, borderColor: color.border }}
                >
                  {line.speakerName}
                </span>
                <span className="caption-text">
                  {line.text}
                  {!line.isFinal && <span className="typing-caret" />}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
