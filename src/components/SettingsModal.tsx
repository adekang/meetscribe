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

const settingsTabs = [
  { id: 'tingwu', title: '阿里云通义听悟', Icon: Sliders },
  { id: 'llm', title: 'AI 大模型', Icon: Sparkles },
  { id: 'audio', title: '音频设备', Icon: Volume2 },
  { id: 'appearance', title: '外观与常规', Icon: Palette },
  { id: 'updates', title: '软件更新', Icon: ArrowUpCircle },
] as const;

export type SettingsTab = (typeof settingsTabs)[number]['id'];

const formStack = 'form-stack flex min-w-0 flex-col gap-3.5';
const formGrid = 'form-grid-2 grid grid-cols-1 gap-3 @lg/settings:grid-cols-2';
const field = 'field flex min-w-0 flex-col gap-1.5';
const fieldLabel = 'field-label text-[13px] font-medium text-secondary';
const checkField =
  'checkbox-field flex min-h-6 cursor-pointer items-center gap-2.5 text-[13px] text-fg [&>input]:size-4 [&>input]:shrink-0';
const revealButton =
  'secret-toggle absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-elevated hover:text-fg';

function ConnectionResult({ result }: { result: ConnectionTestResult }) {
  const Icon = result.ok ? CheckCircle2 : XCircle;
  return (
    <div
      role="status"
      className={`test-result flex w-full items-start gap-2 rounded-lg px-3 py-2 text-[13px] leading-5 wrap-anywhere ${result.ok ? 'ok bg-success-soft text-success-fg' : 'err bg-danger-soft text-danger-fg'}`}
    >
      <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>{result.message}</span>
    </div>
  );
}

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
    <div
      className="modal-backdrop fixed inset-0 z-[100] grid place-items-center bg-scrim"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="modal-dialog @container/settings flex max-h-[88vh] w-[min(700px,92vw)] flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface text-fg shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header flex shrink-0 items-center justify-between border-b border-line px-5 py-3">
          <h2 id="settings-title" className="modal-title text-base font-semibold">
            应用设置
          </h2>
          <button
            className="icon-btn-xs size-8"
            onClick={handleClose}
            title="关闭 (Esc)"
            aria-label="关闭设置"
          >
            <X size={16} />
          </button>
        </div>

        <nav
          className="modal-tabs flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-toolbar px-4 pt-1"
          aria-label="设置分类"
        >
          {settingsTabs.map(({ id, title, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              className={`modal-tab inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] transition-colors focus-visible:-outline-offset-2 ${tab === id ? 'active border-brand font-semibold text-brand-fg' : 'border-transparent text-secondary hover:border-line-strong hover:text-fg'}`}
              onClick={() => setTab(id)}
            >
              <Icon size={15} aria-hidden="true" />
              {title}
            </button>
          ))}
        </nav>

        <div
          key={tab}
          className="modal-body min-h-0 flex-auto overflow-y-auto overscroll-contain px-5 py-4"
        >
          {tab === 'updates' && (
            <UpdatePanel
              updates={updates}
              automatic={draft.autoCheckUpdates}
              onChange={(automatic) => setDraft({ ...draft, autoCheckUpdates: automatic })}
              hasUnsavedSettings={saving || JSON.stringify(draft) !== JSON.stringify(settings)}
            />
          )}
          {tab === 'tingwu' && (
            <div className={formStack}>
              <div className={formGrid}>
                <label className={field}>
                  <span className={fieldLabel}>AccessKey ID *</span>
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

                <label className={field}>
                  <span className={fieldLabel}>AccessKey Secret *</span>
                  <div className="input-secret-wrap relative min-w-0">
                    <input
                      className="input pr-10"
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
                      className={revealButton}
                      aria-label={showTingwuSecret ? '隐藏 AccessKey Secret' : '显示 AccessKey Secret'}
                      aria-pressed={showTingwuSecret}
                      onClick={() => setShowTingwuSecret((v) => !v)}
                    >
                      {showTingwuSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>
              </div>

              <div className={formGrid}>
                <label className={field}>
                  <span className={fieldLabel}>项目 AppKey *</span>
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

                <label className={field}>
                  <span className={fieldLabel}>区域</span>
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

              <div className={formGrid}>
                <label className={field}>
                  <span className={fieldLabel}>识别语种</span>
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

                <label className={field}>
                  <span className={fieldLabel}>说话人数（0 自动）</span>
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

              <div className={formGrid}>
                <label className={field}>
                  <span className={fieldLabel}>热词表 ID（可选）</span>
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

                <label className={`${checkField} align-end self-end @lg/settings:min-h-9`}>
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

              <div className="test-row flex flex-col items-start gap-2 pt-1">
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={testingTingwu}
                  onClick={handleTestTingwu}
                >
                  {testingTingwu ? '测试中...' : '测试连接'}
                </button>
                {tingwuTestResult && <ConnectionResult result={tingwuTestResult} />}
              </div>
            </div>
          )}

          {tab === 'llm' && (
            <div className={formStack}>
              <div className="preset-row flex flex-wrap items-center gap-2">
                <span className={fieldLabel}>快速预设</span>
                {LLM_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    aria-pressed={draft.llm.baseUrl === preset.baseUrl}
                    className={`preset-chip rounded-full border px-3 py-1.5 text-xs transition-colors hover:border-brand ${draft.llm.baseUrl === preset.baseUrl ? 'active border-brand bg-brand-soft font-semibold text-brand-fg' : 'border-line-strong bg-card text-secondary hover:text-fg'}`}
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

              <label className={field}>
                <span className={fieldLabel}>Base URL *</span>
                <input
                  className="input"
                  placeholder="https://api.deepseek.com/v1"
                  value={draft.llm.baseUrl}
                  onChange={(e) =>
                    setDraft({ ...draft, llm: { ...draft.llm, baseUrl: e.target.value } })
                  }
                />
              </label>

              <div className={formGrid}>
                <label className={field}>
                  <span className={fieldLabel}>API Key *</span>
                  <div className="input-secret-wrap relative min-w-0">
                    <input
                      className="input pr-10"
                      type={showLlmKey ? 'text' : 'password'}
                      placeholder="sk-..."
                      value={draft.llm.apiKey}
                      onChange={(e) =>
                        setDraft({ ...draft, llm: { ...draft.llm, apiKey: e.target.value } })
                      }
                    />
                    <button
                      type="button"
                      className={revealButton}
                      aria-label={showLlmKey ? '隐藏 API Key' : '显示 API Key'}
                      aria-pressed={showLlmKey}
                      onClick={() => setShowLlmKey((v) => !v)}
                    >
                      {showLlmKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>

                <label className={field}>
                  <span className={fieldLabel}>模型名称 *</span>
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

              <label className={field}>
                <span className={fieldLabel}>自定义纪要提示词（可选）</span>
                <textarea
                  className="textarea"
                  rows={4}
                  placeholder="留空则使用内置模板"
                  value={draft.customPrompt}
                  onChange={(e) => setDraft({ ...draft, customPrompt: e.target.value })}
                />
              </label>

              <div className="test-row flex flex-col items-start gap-2 pt-1">
                <button
                  className="btn btn-secondary btn-sm"
                  disabled={testingLlm}
                  onClick={handleTestLlm}
                >
                  {testingLlm ? '测试中...' : '测试连接'}
                </button>
                {llmTestResult && <ConnectionResult result={llmTestResult} />}
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className={formStack}>
              <div className="device-refresh-row flex items-center justify-between gap-2">
                <span className={fieldLabel}>音频设备</span>
                <button className="btn btn-ghost btn-xs" onClick={loadDevices} disabled={loadingDevices}>
                  <RefreshCw
                    size={12}
                    className={loadingDevices ? 'motion-safe:animate-spin' : undefined}
                  />
                  {loadingDevices ? '刷新中...' : '刷新'}
                </button>
              </div>

              <label className={field}>
                <span className={fieldLabel}>系统声音（参会者）</span>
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

              <label className={field}>
                <span className={fieldLabel}>麦克风（我）</span>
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

              <label className={field}>
                <span className={fieldLabel}>默认采集模式</span>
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

              <label className={checkField}>
                <input
                  type="checkbox"
                  checked={draft.saveLocalAudio}
                  onChange={(e) => setDraft({ ...draft, saveLocalAudio: e.target.checked })}
                />
                <span>同步保存本地 WAV 录音</span>
              </label>

              {draft.saveLocalAudio && (
                <div className={field}>
                  <span className={fieldLabel}>录音保存目录</span>
                  <div className="dir-picker-row flex min-w-0 flex-wrap items-center gap-2">
                    <input
                      className="input min-w-0 flex-1 basis-48"
                      aria-label="录音保存目录"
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

              <label className={checkField}>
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
            <div className={formStack}>
              <div className={field}>
                <span className={fieldLabel}>外观主题</span>
                <div className="theme-cards-grid grid grid-cols-3 gap-2.5">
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
                        aria-pressed={draft.theme === item.id}
                        className={`theme-card rounded-xl border p-3 text-left transition-colors hover:border-brand ${draft.theme === item.id ? 'active border-brand bg-brand-soft text-brand-fg ring-2 ring-brand-soft' : 'border-line-strong bg-card text-fg'}`}
                        onClick={() => handleSelectTheme(item.id)}
                      >
                        <div className="theme-card-head flex flex-col-reverse items-center justify-between gap-2 text-[13px] font-semibold @md/settings:flex-row">
                          <span>{item.label}</span>
                          <Icon size={16} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className={checkField}>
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
                <label className={checkField} key={key}>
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
                  <label className="inline-fields flex-wrap border-t border-line pt-3 text-[13px]">
                    快捷键组合
                    <select
                      className="select w-auto"
                      value={draft.shortcutShift ? 'shift' : 'base'}
                      onChange={(e) => setDraft({ ...draft, shortcutShift: e.target.value === 'shift' })}
                    >
                      <option value="base">Ctrl + Alt</option>
                      <option value="shift">Ctrl + Alt + Shift</option>
                    </select>
                  </label>
                  <div className="keys-grid grid grid-cols-1 gap-3 text-xs text-secondary @lg/settings:grid-cols-2">
                    {['R 开始或停止', 'S 暂停或继续', 'M 标记重点', 'C 悬浮字幕'].map((row) => (
                      <div key={row} className="flex flex-wrap items-center gap-2">
                        <kbd className="whitespace-nowrap rounded-md border border-line-strong bg-card px-2 py-1 font-sans font-medium text-fg">
                          Ctrl + Alt + {draft.shortcutShift && 'Shift + '}
                          {row[0]}
                        </kbd>
                        {row.slice(2)}
                      </div>
                    ))}
                  </div>
                </>
              )}
              <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
                <label className={checkField}>
                  <input
                    type="checkbox"
                    checked={draft.taskReminders}
                    onChange={(e) => setDraft({ ...draft, taskReminders: e.target.checked })}
                  />
                  <span>待办桌面提醒</span>
                </label>
                {draft.taskReminders && (
                  <div className="flex flex-wrap gap-x-5 gap-y-3 pl-6">
                    <label className={checkField}>
                      <input
                        type="checkbox"
                        checked={draft.quietWhileRecording}
                        onChange={(e) => setDraft({ ...draft, quietWhileRecording: e.target.checked })}
                      />
                      <span>录音时暂缓提醒</span>
                    </label>
                    <label className={checkField}>
                      <input
                        type="checkbox"
                        checked={draft.hideReminderText}
                        onChange={(e) => setDraft({ ...draft, hideReminderText: e.target.checked })}
                      />
                      <span>隐藏提醒中的任务标题</span>
                    </label>
                  </div>
                )}
              </fieldset>
            </div>
          )}
        </div>

        <div className="modal-footer modal-footer-end flex shrink-0 items-center justify-end gap-3 border-t border-line px-5 py-3">
          {saveError && (
            <div role="alert" className="save-error mr-auto min-w-0">
              {saveError}
            </div>
          )}
          <div className="modal-footer-actions flex shrink-0 gap-2">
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
