import { useCallback, useEffect, useRef, useState } from 'react';
import { tauriApi } from '../api/tauriApi';
import type { UpdateStatus } from './types';

const CHECK_KEY = 'meetscribe-last-update-attempt';
const DAY_MS = 24 * 60 * 60 * 1000;
const api = tauriApi.updates;

function rememberCheck() {
  try {
    localStorage.setItem(CHECK_KEY, String(Date.now()));
  } catch {
    // Manual checks still work when WebView storage is disabled.
  }
}

function due() {
  try {
    const last = Number(localStorage.getItem(CHECK_KEY));
    const age = Date.now() - last;
    return !Number.isFinite(last) || age < 0 || age >= DAY_MS;
  } catch {
    // Without the persistent guard we cannot limit checks across tray restores.
    return false;
  }
}

export function useAppUpdates(automatic: boolean, blocker: string) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const attempted = useRef(false);

  // Subscribe before taking the snapshot so progress survives a destroyed/recreated main window.
  useEffect(() => {
    let active = true;
    let changed = false;
    const subscription = api.onStatus((next) => {
      if (!active) return;
      changed = true;
      setStatus(next);
      setFailure('');
    });
    void subscription
      .then(() => api.status())
      .then((next) => {
        if (active && !changed) setStatus(next);
      })
      .catch((error) => {
        if (active) setFailure(String(error));
      });
    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  const request = useCallback(async (action: () => Promise<UpdateStatus>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure('');
    try {
      setStatus(await action());
    } catch (error) {
      // Installation can be refused by the native task guard. Keep the verified package ready.
      try {
        setStatus(await api.status());
      } catch {
        /* keep the previous snapshot */
      }
      setFailure(String(error));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, []);

  const check = useCallback(() => {
    attempted.current = true;
    rememberCheck();
    void request(api.check);
  }, [request]);

  useEffect(() => {
    if (!automatic || blocker || !status || attempted.current) return;
    if (!['idle', 'current', 'error'].includes(status.phase)) return;
    const timer = window.setTimeout(() => {
      if (!attempted.current && !inFlight.current && due()) check();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [automatic, blocker, check, status]);

  const version = status?.version;
  const notice = !version
    ? ''
    : status.phase === 'ready'
      ? '更新已就绪 · v' + version
      : status.phase === 'available'
        ? '发现新版本 v' + version
        : status.phase === 'downloading'
          ? '正在下载 v' + version
          : '';

  return {
    status,
    failure,
    pending,
    check,
    blocker,
    notice,
    download() {
      if (version && status.phase === 'available') void request(() => api.download(version));
    },
    install() {
      if (!blocker && version && status.phase === 'ready') void request(() => api.install(version));
    },
  };
}

export type AppUpdates = ReturnType<typeof useAppUpdates>;
