import { useEffect, useState } from 'react';
import type { ThemeMode } from './types';

export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'meetscribe-theme-mode';

export function getStoredThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    // ignore storage failures
  }
  return 'system';
}

export function saveStoredThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? getSystemTheme() : mode;
}

export function applyDocumentTheme(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode);
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.style.colorScheme = resolved;
  saveStoredThemeMode(mode);
  return resolved;
}

/**
 * React hook that keeps document theme & resolvedTheme synced with both
 * user selection ('system' | 'light' | 'dark') and live OS dark-mode changes.
 */
export function useResolvedTheme(themeMode: ThemeMode): ResolvedTheme {
  const [resolved, setResolved] = useState<ResolvedTheme>(() => applyDocumentTheme(themeMode));

  useEffect(() => {
    setResolved(applyDocumentTheme(themeMode));
  }, [themeMode]);

  useEffect(() => {
    if (themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setResolved(applyDocumentTheme('system'));
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themeMode]);

  return resolved;
}
