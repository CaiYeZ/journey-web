import { useRef, useState } from 'react';
import {
  ArchiveRestore,
  BellRing,
  Braces,
  Cloud,
  CloudOff,
  Download,
  HardDrive,
  Info,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Unplug,
  Upload,
  Volume2
} from 'lucide-react';
import packageJson from '../../package.json';
import type { JourneyApi } from '../state/useJourney';
import { readJourneyBackup, type ImportedBackup } from '../data/backup';
import { downloadBytes, formatBytes } from '../services/downloads';
import { Dialog } from './Dialog';
import type { ToastTone } from './Toast';

interface SettingsViewProps {
  api: JourneyApi;
  notify: (text: string, tone?: ToastTone) => void;
  canInstall: boolean;
  onInstall: () => void;
}

function ToggleRow({
  icon,
  title,
  subtitle,
  checked,
  onChange
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting-row toggle-row">
      <span className="setting-icon">{icon}</span>
      <span className="setting-copy"><strong>{title}</strong><small>{subtitle}</small></span>
      <input
        className="switch-input"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch-track" aria-hidden="true"><span /></span>
    </label>
  );
}

export function SettingsView({ api, notify, canInstall, onInstall }: SettingsViewProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportedBackup | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearWord, setClearWord] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const prefs = api.preferences;

  const createBackup = async () => {
    setBusy('backup');
    try {
      const result = await api.exportBackup();
      downloadBytes(result.bytes, result.filename, 'application/zip');
      notify(`备份已生成：${result.notes} 条笔记，${result.images} 张图片`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const readImport = async (file: File) => {
    setBusy('read');
    try {
      const parsed = await readJourneyBackup(file);
      setImportFile(file);
      setPreview(parsed);
      if (parsed.warnings.length) notify(parsed.warnings.join('；'), 'info');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirmImport = async () => {
    if (!preview) return;
    setBusy('import');
    try {
      await api.importBackup(preview);
      notify(`恢复成功，共 ${preview.notes.length} 条笔记`, 'success');
      setPreview(null);
      setImportFile(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const clearUnused = async () => {
    if (!window.confirm('只清理没有被任何笔记或草稿使用的图片，不会删除笔记。继续吗？')) return;
    setBusy('clean');
    try {
      const result = await api.clearUnusedImages();
      notify(
        result.count ? `已清理 ${result.count} 张未使用图片，释放 ${formatBytes(result.bytes)}` : '没有未使用的图片',
        'success'
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const clearAll = async () => {
    if (clearWord !== 'DELETE') return;
    setBusy('clear');
    try {
      await api.clearAll();
      notify('本机数据已清除', 'success');
      setClearOpen(false);
      setClearWord('');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(null);
    }
  };

  const runSync = async () => {
    try {
      await api.syncWithDrive();
      notify('Google Drive 同步完成', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  const usageText = api.storage.usage === null ? '无法读取' : formatBytes(api.storage.usage);

  return (
    <section className="settings-view">
      <header className="view-head">
        <div>
          <p className="eyebrow">LOCAL FIRST</p>
          <h1>设置</h1>
          <p className="view-subtitle">本机优先，也可以只同步到你自己的 Google Drive。</p>
        </div>
      </header>

      <div className="settings-layout">
        <div className="settings-main">
          <section className="settings-group">
            <h2>Google Drive 同步</h2>
            <div className="settings-card">
              <div className="sync-intro">
                <span className="setting-icon"><Cloud size={20} /></span>
                <div className="setting-copy">
                  <strong>在设备之间同步笔记、评论和图片</strong>
                  <small>每台设备只写自己的快照；合并修改，删除双向同步。笔记和图片会存在你的 Google Drive 私人目录中。</small>
                </div>
                <span className={`sync-state ${api.driveConnected ? 'is-connected' : ''}`}>
                  {api.syncing ? '同步中…' : api.driveConnected ? '已连接' : '未连接'}
                </span>
              </div>
              <div className="sync-fields">
                <label className="sync-field">
                  <span>Google OAuth 客户端 ID</span>
                  <input
                    value={prefs.googleClientId}
                    onChange={(event) => api.setPreferences({ googleClientId: event.target.value })}
                    placeholder="例如 1234567890-xxxx.apps.googleusercontent.com"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={api.syncing}
                  />
                </label>
                <div className="sync-field-row">
                  <label className="sync-field">
                    <span>同步文件夹</span>
                    <input
                      value={prefs.driveFolderName}
                      onChange={(event) => api.setPreferences({ driveFolderName: event.target.value })}
                      placeholder="Journey 同步"
                      disabled={api.syncing}
                    />
                  </label>
                  <label className="sync-field">
                    <span>这台设备的名称</span>
                    <input
                      value={prefs.deviceName}
                      onChange={(event) => api.setPreferences({ deviceName: event.target.value })}
                      placeholder="我的设备"
                      maxLength={60}
                      disabled={api.syncing}
                    />
                  </label>
                </div>
              </div>
              <div className="sync-actions">
                <button type="button" className="button primary small" onClick={() => void runSync()} disabled={api.syncing}>
                  <RefreshCw size={15} className={api.syncing ? 'spin' : ''} />
                  {api.syncing ? '正在同步…' : api.driveConnected ? '立即同步' : '连接 Google Drive'}
                </button>
                {api.driveConnected && (
                  <button type="button" className="button quiet small" onClick={() => api.disconnectDrive()} disabled={api.syncing}>
                    <Unplug size={15} /> 断开连接
                  </button>
                )}
                <span className="sync-session-note">登录只在当前浏览器会话保留</span>
              </div>
              {(prefs.lastSyncSummary || prefs.lastSyncAt) && (
                <div className="sync-result">
                  {prefs.lastSyncSummary && <p>{prefs.lastSyncSummary}</p>}
                  {prefs.lastSyncAt && <span>上次同步：{new Date(prefs.lastSyncAt).toLocaleString('zh-CN')}</span>}
                  {prefs.lastSyncDevices.length > 1 && (
                    <div className="sync-devices">
                      {prefs.lastSyncDevices.map((device) => (
                        <span key={device.deviceId} className={device.isCurrent ? 'is-current' : ''}>
                          {device.deviceName || '未命名设备'}{device.isCurrent ? ' · 本机' : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {api.syncError && <p className="sync-error" role="alert">{api.syncError}</p>}
              {api.syncWarnings.length > 0 && (
                <div className="sync-warnings" role="status">
                  {api.syncWarnings.map((warning) => <p key={warning}>{warning}</p>)}
                </div>
              )}
              <details className="sync-help">
                <summary>如何获取客户端 ID？</summary>
                <ol>
                  <li>在 Google Cloud Console 启用 Google Drive API，配置 OAuth 同意屏幕。</li>
                  <li>创建“Web 应用”OAuth 客户端，把当前网页的完整地址加入“已获授权的 JavaScript 来源”。</li>
                  <li>把客户端 ID 填到上面；不需要客户端密钥。应用只申请 drive.file 权限，只能访问自己创建的文件。</li>
                </ol>
                <p>完整步骤见项目 <code>docs/google-drive-setup.md</code>。断开连接只清理本机令牌，不会删除 Drive 文件。</p>
              </details>
            </div>
          </section>

          <section className="settings-group">
            <h2>书写体验</h2>
            <div className="settings-card">
              <ToggleRow
                icon={<Volume2 size={20} />}
                title="保存音效"
                subtitle="保存笔记时播放一段很短的本地提示音"
                checked={prefs.soundEnabled}
                onChange={(checked) => api.setPreferences({ soundEnabled: checked })}
              />
              <ToggleRow
                icon={<MessageSquareText size={20} />}
                title="显示评论区"
                subtitle="在每条笔记下方显示可折叠的评论区；关闭不会删除已有评论"
                checked={prefs.showAnnotations}
                onChange={(checked) => api.setPreferences({ showAnnotations: checked })}
              />
            </div>
          </section>

          <section className="settings-group">
            <h2>数据与备份</h2>
            <div className="settings-card">
              <div className="setting-row">
                <span className="setting-icon"><HardDrive size={20} /></span>
                <span className="setting-copy">
                  <strong>本机占用</strong>
                  <small>{usageText}{api.storage.persisted ? ' · 已申请持久存储' : ' · 浏览器可能回收站点数据'}</small>
                </span>
              </div>
              <div className="setting-row action-row">
                <span className="setting-icon"><Download size={20} /></span>
                <span className="setting-copy">
                  <strong>创建完整备份</strong>
                  <small>ZIP 包含笔记、批注、时间、图片和草稿，也可交给 Android 版恢复</small>
                </span>
                <button type="button" className="button primary small" onClick={() => void createBackup()} disabled={busy !== null}>
                  {busy === 'backup' ? '正在打包…' : '创建备份'}
                </button>
              </div>
              <div className="setting-row action-row">
                <span className="setting-icon"><ArchiveRestore size={20} /></span>
                <span className="setting-copy">
                  <strong>恢复备份</strong>
                  <small>读取 Android 或 Journey 网页版的 journey_backup ZIP；先预览，再替换当前数据</small>
                </span>
                <button type="button" className="button secondary small" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
                  <Upload size={15} /> 选择 ZIP
                </button>
                <input
                  ref={fileRef}
                  className="visually-hidden"
                  type="file"
                  accept=".zip,application/zip"
                  tabIndex={-1}
                  aria-label="选择 Journey 备份"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void readImport(file);
                  }}
                />
              </div>
              <div className="setting-row action-row">
                <span className="setting-icon"><Trash2 size={20} /></span>
                <span className="setting-copy">
                  <strong>清理未使用的图片</strong>
                  <small>只清理没有被笔记或草稿引用的图片，不影响离线页面缓存</small>
                </span>
                <button type="button" className="button quiet small" onClick={() => void clearUnused()} disabled={busy !== null}>
                  {busy === 'clean' ? '正在清理…' : '清理'}
                </button>
              </div>
              {prefs.lastBackupAt && (
                <p className="settings-footnote">上次创建备份：{new Date(prefs.lastBackupAt).toLocaleString('zh-CN')}</p>
              )}
            </div>
            <p className="settings-warning">
              <CloudOff size={17} aria-hidden="true" />
              没有连接 Google Drive 时，不同设备各有自己的数据。清理浏览器站点数据、卸载应用或换域名前，请先创建备份。
            </p>
          </section>

          <section className="settings-group">
            <h2>开发者工具</h2>
            <div className="settings-card">
              <ToggleRow
                icon={<Braces size={20} />}
                title="开发者模式"
                subtitle="开启后才能修改已有笔记的创建日期和时间"
                checked={prefs.developerMode}
                onChange={(checked) => api.setPreferences({ developerMode: checked })}
              />
              <div className="setting-row action-row">
                <span className="setting-icon"><Trash2 size={20} /></span>
                <span className="setting-copy">
                  <strong>清除所有数据</strong>
                  <small>删除笔记、批注、图片、草稿和本机偏好，无法撤销</small>
                </span>
                <button type="button" className="button danger-outline small" onClick={() => { setClearOpen(true); setClearWord(''); }}>
                  清除…
                </button>
              </div>
            </div>
          </section>
        </div>

        <aside className="settings-aside">
          <div className="settings-brand-card">
            <span className="brand-seal big">J</span>
            <div>
              <h2>Journey</h2>
              <p>网页版 {packageJson.version}</p>
            </div>
          </div>
          <div className="settings-info-card">
            <h3><ShieldCheck size={18} /> 数据去了哪里</h3>
            <p>笔记和图片默认只在本浏览器的 IndexedDB 中。只有你主动连接 Google Drive 后，才会把设备快照上传到自己的 Drive；没有 Journey 账号、自建服务器或统计埋点。</p>
          </div>
          <div className="settings-info-card">
            <h3><Smartphone size={18} /> 从 Android 带来</h3>
            <p>在 Android 版设置里创建备份，再回到这里选择同一个 ZIP。需要恢复时点「恢复备份」，先看预览再确认替换。</p>
          </div>
          <div className="settings-info-card">
            <h3><Sparkles size={18} /> 安装到主屏幕</h3>
            <p>通过 HTTPS 打开网页一次后，可安装为独立应用并离线使用。</p>
            <button type="button" className="button secondary small" onClick={onInstall}>
              <BellRing size={15} /> {canInstall ? '安装 Journey' : '查看安装方法'}
            </button>
          </div>
          <p className="settings-version"><Info size={14} /> 不读取 Android 的私有数据，也不会改写备份原件。</p>
        </aside>
      </div>

      <Dialog open={preview !== null} onClose={() => { if (busy !== 'import') { setPreview(null); setImportFile(null); } }} title="恢复这个备份？">
        {preview && (
          <div className="confirm-body">
            <dl className="backup-preview">
              <div><dt>备份文件</dt><dd>{importFile?.name}</dd></div>
              <div><dt>备份时间</dt><dd>{preview.backupTime}</dd></div>
              <div><dt>笔记</dt><dd>{preview.notes.length} 条</dd></div>
              <div><dt>图片</dt><dd>{preview.imageCount} 张{preview.missingImages ? `，其中 ${preview.missingImages} 张缺失` : ''}</dd></div>
              <div><dt>新建草稿</dt><dd>{preview.draft ? '有' : '无'}</dd></div>
            </dl>
            {preview.warnings.map((warning) => <p className="preview-warning" key={warning}>{warning}</p>)}
            <p className="confirm-danger-note">
              确认后会<strong>替换</strong>本机现有的 {api.notes.length} 条笔记、图片和草稿，不会合并。建议先创建一份当前备份。
            </p>
            <div className="dialog-actions">
              <button type="button" className="button quiet" disabled={busy === 'import'} onClick={() => { setPreview(null); setImportFile(null); }}>取消</button>
              <span className="action-spacer" />
              <button type="button" className="button danger-solid" onClick={() => void confirmImport()} disabled={busy === 'import'}>
                {busy === 'import' ? '正在恢复…' : '替换并恢复'}
              </button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={clearOpen} onClose={() => { if (busy !== 'clear') setClearOpen(false); }} title="清除所有数据？">
        <div className="confirm-body">
          <p>这会删除本机的 {api.notes.length} 条笔记、全部图片、批注、草稿和本机偏好。浏览器外已经下载的备份不受影响。</p>
          <label className="delete-confirm">
            <span>请输入 <code>DELETE</code> 确认</span>
            <input autoFocus value={clearWord} onChange={(event) => setClearWord(event.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <div className="dialog-actions">
            <button type="button" className="button quiet" onClick={() => setClearOpen(false)} disabled={busy === 'clear'}>取消</button>
            <span className="action-spacer" />
            <button type="button" className="button danger-solid" onClick={() => void clearAll()} disabled={busy === 'clear' || clearWord !== 'DELETE'}>
              {busy === 'clear' ? '正在清除…' : '永久清除'}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
