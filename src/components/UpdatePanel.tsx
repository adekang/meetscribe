import { useEffect, useState } from 'react';
import { AudioWaveform, CheckCircle2, Download, RefreshCw, RotateCw, ShieldCheck } from 'lucide-react';
import type { AppUpdates } from '../shared/useAppUpdates';

interface UpdatePanelProps {
  updates: AppUpdates;
  automatic: boolean;
  hasUnsavedSettings: boolean;
  onChange: (automatic: boolean) => void;
}

function byteSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function UpdatePanel({ updates, automatic, hasUnsavedSettings, onChange }: UpdatePanelProps) {
  const { status, failure, pending, check, download, install, blocker } = updates;
  const [confirming, setConfirming] = useState(false);
  const phase = status?.phase;
  const version = status?.version;
  const error = failure || status?.error;
  const ready = phase === 'ready';
  const downloading = phase === 'downloading';
  const checking = phase === 'checking';
  const installing = phase === 'installing';
  const available = phase === 'available';
  const total = status?.total;
  const received = status?.downloaded ?? 0;
  const percent = total && total > 0 ? Math.min(100, Math.floor((received / total) * 100)) : null;
  const reason = hasUnsavedSettings ? '设置尚未保存，请先保存后再安装。' : blocker;
  useEffect(() => {
    setConfirming(false);
  }, [version, phase, reason]);

  return (
    <section className="updates flex min-w-0 flex-col gap-4 py-1" aria-label="软件更新">
      <header className="updates-heading flex flex-wrap items-center gap-3">
        <div className="brand-icon size-11 shrink-0 rounded-xl">
          <AudioWaveform size={20} aria-hidden="true" />
        </div>
        <div className="updates-name min-w-0 flex-1">
          <h2 className="mb-0.5 text-lg font-semibold leading-tight">MeetScribe</h2>
          <span className="text-[13px] text-secondary tabular-nums">
            {status?.currentVersion ? '当前版本 v' + status.currentVersion : '正在读取版本…'}
          </span>
        </div>
        {!available && !ready && !downloading && !installing && (
          <button
            className="btn btn-primary"
            disabled={pending || checking || (!status && !failure)}
            onClick={check}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={checking ? 'update-spinner motion-safe:animate-spin' : ''}
            />
            {checking ? '检查中…' : phase === 'error' || failure ? '重新检查' : '检查更新'}
          </button>
        )}
      </header>
      <div
        className="updates-status flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-secondary empty:hidden"
        role="status"
      >
        {phase === 'current' && !error && (
          <span className="update-ok inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-success-fg">
            <CheckCircle2 size={16} />
            已是最新版本
          </span>
        )}
        {status?.checkedAt && !checking && (
          <span className="ml-auto tabular-nums">
            上次检查{' '}
            {new Date(status.checkedAt).toLocaleString('zh-CN', {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })}
          </span>
        )}
      </div>
      {error && (
        <div
          className="update-error rounded-lg bg-danger-soft px-3 py-2.5 text-[13px] text-danger-fg wrap-anywhere"
          role="alert"
        >
          {error}
        </div>
      )}
      {(available || ready || downloading || installing) && version && (
        <div className="release-details flex min-w-0 flex-col gap-3.5 rounded-xl border border-line-strong bg-card p-4">
          <div className="release-heading flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold wrap-anywhere">
              {ready || installing ? '更新已就绪' : '发现新版本'} v{version}
            </h3>
            {ready && (
              <span className="update-ok inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-success-fg">
                <ShieldCheck size={16} />
                签名已验证
              </span>
            )}
            {available && (
              <button className="btn btn-primary" onClick={download} disabled={pending}>
                <Download size={14} />
                下载更新
              </button>
            )}
          </div>
          {status.notes?.trim() && (
            <div
              className="release-notes max-h-42 min-w-0 overflow-y-auto overscroll-contain whitespace-pre-wrap pr-2 text-sm leading-6 text-secondary wrap-anywhere"
              tabIndex={0}
              aria-label="更新说明"
            >
              {status.notes}
            </div>
          )}
          {downloading && (
            <div className="download-progress flex flex-col gap-2">
              <progress
                className="block h-2 w-full accent-brand"
                aria-label="下载进度"
                max={100}
                value={percent ?? undefined}
              />
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-secondary tabular-nums"
              >
                <span>{percent === 100 ? '正在验证签名…' : '正在下载更新'}</span>
                <span>
                  {byteSize(received)}
                  {total && total > 0 ? ' / ' + byteSize(total) + ' · ' + percent + '%' : ''}
                </span>
              </div>
            </div>
          )}
          {ready && (
            <div className="install-actions flex flex-wrap items-center justify-end gap-2 [&>span]:mr-auto [&>span]:text-[13px] [&>span]:text-secondary">
              {reason ? (
                <span role="status">{reason}</span>
              ) : (
                confirming && <span>将关闭 MeetScribe，安装后自动重启。</span>
              )}
              {!reason && confirming ? (
                <>
                  <button
                    className="btn btn-ghost"
                    disabled={pending}
                    onClick={() => setConfirming(false)}
                  >
                    稍后
                  </button>
                  <button
                    className="btn btn-primary"
                    disabled={pending}
                    onClick={() => {
                      setConfirming(false);
                      install();
                    }}
                  >
                    确认安装
                  </button>
                </>
              ) : (
                <button
                  className="btn btn-primary"
                  disabled={pending || !!reason}
                  onClick={() => setConfirming(true)}
                >
                  <RotateCw size={14} />
                  安装并重启
                </button>
              )}
            </div>
          )}
          {installing && <p role="status">正在启动安装程序，更新完成后将重启。</p>}
        </div>
      )}
      <label className="checkbox-field flex cursor-pointer items-center gap-2.5 border-t border-line pt-3.5 text-[13px] text-fg">
        <input
          className="size-4 shrink-0"
          type="checkbox"
          checked={automatic}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>启动时自动检查更新</span>
      </label>
    </section>
  );
}
