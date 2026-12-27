import { useEffect, useState } from 'react';
import { AudioWaveform, CheckCircle2, Download, RefreshCw, RotateCw, ShieldCheck } from 'lucide-react';
import type { AppUpdates } from '../shared/useAppUpdates';
import './updates.css';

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
    <section className="updates" aria-label="软件更新">
      <header className="updates-heading">
        <div className="brand-icon">
          <AudioWaveform size={20} aria-hidden="true" />
        </div>
        <div className="updates-name">
          <h2>MeetScribe</h2>
          <span>{status?.currentVersion ? '当前版本 v' + status.currentVersion : '正在读取版本…'}</span>
        </div>
        {!available && !ready && !downloading && !installing && (
          <button
            className="btn btn-primary"
            disabled={pending || checking || (!status && !failure)}
            onClick={check}
          >
            <RefreshCw size={14} aria-hidden="true" className={checking ? 'update-spinner' : ''} />
            {checking ? '检查中…' : phase === 'error' || failure ? '重新检查' : '检查更新'}
          </button>
        )}
      </header>
      <div className="updates-status" role="status">
        {phase === 'current' && !error && (
          <span className="update-ok">
            <CheckCircle2 size={16} />
            已是最新版本
          </span>
        )}
        {status?.checkedAt && !checking && (
          <span>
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
        <div className="update-error" role="alert">
          {error}
        </div>
      )}
      {(available || ready || downloading || installing) && version && (
        <div className="release-details">
          <div className="release-heading">
            <h3>
              {ready || installing ? '更新已就绪' : '发现新版本'} v{version}
            </h3>
            {ready && (
              <span className="update-ok">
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
            <div className="release-notes" tabIndex={0} aria-label="更新说明">
              {status.notes}
            </div>
          )}
          {downloading && (
            <div className="download-progress">
              <progress aria-label="下载进度" max={100} value={percent ?? undefined} />
              <div role="status">
                <span>{percent === 100 ? '正在验证签名…' : '正在下载更新'}</span>
                <span>
                  {byteSize(received)}
                  {total && total > 0 ? ' / ' + byteSize(total) + ' · ' + percent + '%' : ''}
                </span>
              </div>
            </div>
          )}
          {ready && (
            <div className="install-actions">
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
      <label className="checkbox-field">
        <input type="checkbox" checked={automatic} onChange={(e) => onChange(e.target.checked)} />
        <span>启动时自动检查更新</span>
      </label>
    </section>
  );
}
