import React, { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  FolderSearch,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { UpdatePanel } from './UpdatePanel';
import type { AppUpdates } from '../shared/useAppUpdates';
import { tauriApi } from '../api/tauriApi';
import { LLM_PRESETS } from '../shared/defaults';
import type {
  AppSettings,
  AudioDeviceList,
  CaptureMode,
  ConnectionTestResult,
  SourceLanguage,
  ThemeMode,
} from '../shared/types';

export type SettingsTab = 'tingwu' | 'llm' | 'audio' | 'appearance' | 'updates';

interface SettingsModalProps {
  settings: AppSettings;
  updates: AppUpdates;
  initialTab?: SettingsTab;
  onPreviewTheme: (mode: ThemeMode) => void;
  onSave: (next: AppSettings) => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  updates,
  initialTab = 'tingwu',
  onPreviewTheme,
  onSave,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<AppSettings>(() => JSON.parse(JSON.stringify(settings)));
  const [showTingwuSecret, setShowTingwuSecret] = useState(false);
  const [showLlmKey, setShowLlmKey] = useState(false);
  const [testingTingwu, setTestingTingwu] = useState(false);
  const [tingwuTestResult, setTingwuTestResult] = useState<ConnectionTestResult | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<ConnectionTestResult | null>(null);
  const [devices, setDevices] = useState<AudioDeviceList>({ outputs: [], inputs: [] });
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [defaultRecordingsDir, setDefaultRecordingsDir] = useState('');
  const [saving, setSaving] = useState(false);

  const loadDevices = async () => {
    setLoadingDevices(true);
    try {
      const list = await tauriApi.audio.listDevices();
      setDevices(list);
    } catch {
      // ignore
    } finally {
      setLoadingDevices(false);
    }
  };

  useEffect(() => {
    void loadDevices();
    void tauriApi.meetings
      .getDefaultRecordingsDir()
      .then(setDefaultRecordingsDir)
      .catch(() => {});
  }, []);

  const handlePickRecordingsDir = async () => {
    try {
      const picked = await tauriApi.meetings.pickRecordingsDir(
        draft.recordingsDir || defaultRecordingsDir,
      );
      if (picked) {
        setDraft((prev) => ({ ...prev, recordingsDir: picked }));
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onPreviewTheme(settings.theme);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, onPreviewTheme, settings.theme]);

  const handleClose = () => {
    onPreviewTheme(settings.theme);
    onClose();
  };

  const handleSelectTheme = (mode: ThemeMode) => {
    setDraft((prev) => ({ ...prev, theme: mode }));
    onPreviewTheme(mode);
  };

  const handleTestTingwu = async () => {
    setTestingTingwu(true);
    setTingwuTestResult(null);
    try {
      const res = await tauriApi.settings.testTingwu(draft.tingwu);
      setTingwuTestResult(res);
    } catch (err) {
      setTingwuTestResult({ ok: false, message: String(err) });
    } finally {
      setTestingTingwu(false);
    }
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setLlmTestResult(null);
    try {
      const res = await tauriApi.settings.testLlm(draft.llm);
      setLlmTestResult(res);
    } catch (err) {
      setLlmTestResult({ ok: false, message: String(err) });
    } finally {
      setTestingLlm(false);
    }
  };

  const [saveError, setSaveError] = useState('');
  const handleSave = async () => {
    setSaveError('');
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch (error) {
      setSaveError(String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={handleClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">应用设置</div>
          <button className="icon-btn-xs" onClick={handleClose} title="关闭 (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            className={`modal-tab ${tab === 'tingwu' ? 'active' : ''}`}
            onClick={() => setTab('tingwu')}
          >
            <Sliders size={14} />
            阿里云通义听悟
          </button>
          <button className={`modal-tab ${tab === 'llm' ? 'active' : ''}`} onClick={() => setTab('llm')}>
            <Sparkles size={14} />
            AI 大模型
          </button>
          <button
            className={`modal-tab ${tab === 'audio' ? 'active' : ''}`}
            onClick={() => setTab('audio')}
          >
            <Volume2 size={14} />
            音频设备
          </button>
          <button
            className={`modal-tab ${tab === 'appearance' ? 'active' : ''}`}
            onClick={() => setTab('appearance')}
          >
            <Palette size={14} />
            外观与常规
          </button>
          <button
            className={tab === 'updates' ? 'modal-tab active' : 'modal-tab'}
            onClick={() => setTab('updates')}
          >
            <ArrowUpCircle size={14} aria-hidden="true" />
            软件更新
          </button>
        </div>

        <div className="modal-body">
          {tab === 'updates' && (
            <UpdatePanel
              updates={updates}
              automatic={draft.autoCheckUpdates}
              onChange={(automatic) => setDraft({ ...draft, autoCheckUpdates: automatic })}
              hasUnsavedSettings={saving || JSON.stringify(draft) !== JSON.stringify(settings)}
            />
          )}
          {tab === 'tingwu' && (
            <div className="form-stack">
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">AccessKey ID *</span>
                  <input
                    className="input"
                    placeholder="LTAI5t..."
                    value={draft.tingwu.accessKeyId}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: { ...draft.tingwu, accessKeyId: e.target.value },
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">AccessKey Secret *</span>
                  <div className="input-secret-wrap">
                    <input
                      className="input"
                      type={showTingwuSecret ? 'text' : 'password'}
                      placeholder="输入 AccessKey Secret"
                      value={draft.tingwu.accessKeySecret}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tingwu: { ...draft.tingwu, accessKeySecret: e.target.value },
                        })
                      }
                    />
                    <button
                      type="button"
                      className="secret-toggle"
                      onClick={() => setShowTingwuSecret((v) => !v)}
                    >
                      {showTingwuSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">项目 AppKey *</span>
                  <input
                    className="input"
                    placeholder="输入 AppKey"
                    value={draft.tingwu.appKey}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: { ...draft.tingwu, appKey: e.target.value },
                      })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">区域</span>
                  <select
                    className="input"
                    value={draft.tingwu.region}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: { ...draft.tingwu, region: e.target.value },
                      })
                    }
                  >
                    <option value="cn-beijing">北京 (cn-beijing)</option>
                    <option value="cn-shanghai">上海 (cn-shanghai)</option>
                  </select>
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">识别语种</span>
                  <select
                    className="input"
                    value={draft.tingwu.sourceLanguage}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: {
                          ...draft.tingwu,
                          sourceLanguage: e.target.value as SourceLanguage,
                        },
                      })
                    }
                  >
                    <option value="fspk">中英混合 (fspk)</option>
                    <option value="cn">中文普通话 (cn)</option>
                    <option value="en">英文 (en)</option>
                    <option value="yue">粤语 (yue)</option>
                    <option value="ja">日语 (ja)</option>
                    <option value="multilingual">多语种自动</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">说话人数（0 自动）</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={20}
                    value={draft.tingwu.speakerCount}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: {
                          ...draft.tingwu,
                          speakerCount: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">热词表 ID（可选）</span>
                  <input
                    className="input"
                    placeholder="PhraseId"
                    value={draft.tingwu.phraseId}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: { ...draft.tingwu, phraseId: e.target.value },
                      })
                    }
                  />
                </label>

                <label className="checkbox-field align-end">
                  <input
                    type="checkbox"
                    checked={draft.tingwu.diarizationEnabled}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        tingwu: { ...draft.tingwu, diarizationEnabled: e.target.checked },
                      })
                    }
                  />
                  <span>实时多说话人分离</span>
                </label>
              </div>

              <div className="test-row">
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={testingTingwu}
                  onClick={handleTestTingwu}
                >
                  {testingTingwu ? '测试中...' : '测试连接'}
                </button>
                {tingwuTestResult && (
                  <div className={`test-result ${tingwuTestResult.ok ? 'ok' : 'err'}`}>
                    {tingwuTestResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                    <span>{tingwuTestResult.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'llm' && (
            <div className="form-stack">
              <div className="preset-row">
                <span className="field-label">快速预设：</span>
                {LLM_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    className={`preset-chip ${draft.llm.baseUrl === preset.baseUrl ? 'active' : ''}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        llm: {
                          ...draft.llm,
                          providerName: preset.name,
                          baseUrl: preset.baseUrl,
                          model: preset.defaultModel,
                        },
                      })
                    }
                  >
                    {preset.name}
                  </button>
                ))}
              </div>

              <label className="field">
                <span className="field-label">Base URL *</span>
                <input
                  className="input"
                  placeholder="https://api.deepseek.com/v1"
                  value={draft.llm.baseUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, llm: { ...draft.llm, baseUrl: e.target.value } })
                  }
                />
              </label>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">API Key *</span>
                  <div className="input-secret-wrap">
                    <input
                      className="input"
                      type={showLlmKey ? 'text' : 'password'}
                      placeholder="sk-..."
                      value={draft.llm.apiKey}
                      onChange={(e) =>
                        setDraft({ ...draft, llm: { ...draft.llm, apiKey: e.target.value } })
                      }
                    />
                    <button
                      type="button"
                      className="secret-toggle"
                      onClick={() => setShowLlmKey((v) => !v)}
                    >
                      {showLlmKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>

                <label className="field">
                  <span className="field-label">模型名称 *</span>
                  <input
                    className="input"
                    placeholder="qwen3.8-max / deepseek-chat"
                    value={draft.llm.model}
                    onChange={(e) =>
                      setDraft({ ...draft, llm: { ...draft.llm, model: e.target.value } })
                    }
                  />
                </label>
              </div>

              <label className="field">
                <span className="field-label">自定义纪要提示词（可选）</span>
                <textarea
                  className="textarea"
                  rows={4}
                  placeholder="留空则使用内置模板"
                  value={draft.customPrompt}
                  onChange={(e) => setDraft({ ...draft, customPrompt: e.target.value })}
                />
              </label>

              <div className="test-row">
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={testingLlm}
                  onClick={handleTestLlm}
                >
                  {testingLlm ? '测试中...' : '测试连接'}
                </button>
                {llmTestResult && (
                  <div className={`test-result ${llmTestResult.ok ? 'ok' : 'err'}`}>
                    {llmTestResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                    <span>{llmTestResult.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="form-stack">
              <div className="device-refresh-row">
                <span className="field-label">音频设备</span>
                <button className="btn btn-ghost btn-xs" onClick={loadDevices} disabled={loadingDevices}>
                  <RefreshCw size={12} />
                  {loadingDevices ? '刷新中...' : '刷新'}
                </button>
              </div>

              <label className="field">
                <span className="field-label">系统声音（参会者）</span>
                <select
                  className="input"
                  value={draft.systemDeviceName}
                  onChange={(e) => setDraft({ ...draft, systemDeviceName: e.target.value })}
                >
                  <option value="">跟随系统默认播放设备</option>
                  {devices.outputs.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name} {d.isDefault ? '（默认）' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">麦克风（我）</span>
                <select
                  className="input"
                  value={draft.micDeviceName}
                  onChange={(e) => setDraft({ ...draft, micDeviceName: e.target.value })}
                >
                  <option value="">跟随系统默认麦克风</option>
                  {devices.inputs.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name} {d.isDefault ? '（默认）' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">默认采集模式</span>
                <select
                  className="input"
                  value={draft.captureMode}
                  onChange={(e) => setDraft({ ...draft, captureMode: e.target.value as CaptureMode })}
                >
                  <option value="dual">双路分离</option>
                  <option value="mixed">单路混音</option>
                  <option value="system-only">仅系统音频</option>
                </select>
              </label>

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={draft.saveLocalAudio}
                  onChange={(e) => setDraft({ ...draft, saveLocalAudio: e.target.checked })}
                />
                <span>同步保存本地 WAV 录音</span>
              </label>

              {draft.saveLocalAudio && (
                <div className="field">
                  <span className="field-label">录音保存目录</span>
                  <div className="dir-picker-row">
                    <input
                      className="input"
                      placeholder={defaultRecordingsDir || '默认目录'}
                      value={draft.recordingsDir}
                      onChange={(e) => setDraft({ ...draft, recordingsDir: e.target.value })}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handlePickRecordingsDir}
                    >
                      <FolderSearch size={14} />
                      选择目录
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        void tauriApi.meetings.openRecordingsFolder(
                          draft.recordingsDir || defaultRecordingsDir,
                        );
                      }}
                      title="打开目录"
                    >
                      <FolderOpen size={14} />
                    </button>
                    {draft.recordingsDir.trim() && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setDraft({ ...draft, recordingsDir: '' })}
                        title="恢复默认"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={draft.micSilenceGateEnabled}
                  onChange={(e) => setDraft({ ...draft, micSilenceGateEnabled: e.target.checked })}
                />
                <span>麦克风静音降噪门限</span>
              </label>
            </div>
          )}

          {tab === 'appearance' && (
            <div className="form-stack">
              <div className="field">
                <span className="field-label">外观主题</span>
                <div className="theme-cards-grid">
                  {(
                    [
                      { id: 'system', label: '跟随系统', icon: Monitor },
                      { id: 'light', label: '浅色模式', icon: Sun },
                      { id: 'dark', label: '深色模式', icon: Moon },
                    ] as Array<{
                      id: ThemeMode;
                      label: string;
                      icon: React.ComponentType<{ size?: number }>;
                    }>
                  ).map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`theme-card ${draft.theme === item.id ? 'active' : ''}`}
                        onClick={() => handleSelectTheme(item.id)}
                      >
                        <div className="theme-card-head">
                          <span>{item.label}</span>
                          <Icon size={16} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={draft.minimizeToTray}
                  onChange={(e) => setDraft({ ...draft, minimizeToTray: e.target.checked })}
                />
                <span>关闭主窗口后常驻托盘</span>
              </label>
              {(
                [
                  ['autoStart', '登录 Windows 时静默启动'],
                  ['meetingDetection', '检测到会议客户端启动时询问是否录音'],
                  ['autoTitle', '录音结束后用 AI 命名未改名的会议'],
                  ['globalShortcuts', '启用全局快捷键'],
                ] as const
              ).map(([key, label]) => (
                <label className="checkbox-field" key={key}>
                  <input
                    type="checkbox"
                    checked={draft[key]}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
              {draft.globalShortcuts && (
                <>
                  <label className="inline-fields">
                    快捷键组合
                    <select
                      value={draft.shortcutShift ? 'shift' : 'base'}
                      onChange={(e) => setDraft({ ...draft, shortcutShift: e.target.value === 'shift' })}
                    >
                      <option value="base">Ctrl + Alt</option>
                      <option value="shift">Ctrl + Alt + Shift</option>
                    </select>
                  </label>
                  <div className="keys-grid">
                    {['R 开始或停止', 'S 暂停或继续', 'M 标记重点', 'C 悬浮字幕'].map((row) => (
                      <div key={row}>
                        <kbd>
                          Ctrl + Alt + {draft.shortcutShift && 'Shift + '}
                          {row[0]}
                        </kbd>
                        {row.slice(2)}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer modal-footer-end">
          {saveError && (
            <div role="alert" className="save-error">
              {saveError}
            </div>
          )}
          <div className="modal-footer-actions">
            <button className="btn btn-ghost" onClick={handleClose}>
              取消
            </button>
            <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
