import React, { useState } from 'react';
import {
  X,
  PackageCheck,
  Upload,
  Sparkles,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  CloudDownload,
  CheckCircle2,
} from 'lucide-react';
import { APP_VERSION, CHANGELOG } from '../utils/changelog';
import {
  isMacDesktop,
  RemoteUpdateInfo,
  UpdateDownloadProgress,
  UpdatePackageInfo,
} from '../utils/tauriBridge';

interface UpdateModalProps {
  open: boolean;
  isDark: boolean;
  isTauri: boolean;
  pendingPackage: UpdatePackageInfo | null;
  remoteUpdate: RemoteUpdateInfo | null;
  checkingRemote: boolean;
  downloadingRemote: boolean;
  downloadProgress: UpdateDownloadProgress | null;
  autoApplyCountdown: number | null;
  updateError: string | null;
  onCheckRemote: () => Promise<void>;
  onDownloadRemote: (info: RemoteUpdateInfo, autoApply: boolean) => Promise<void>;
  onCancelAutoApply: () => void;
  onPickPackage: () => void;
  onApplyPackage: () => Promise<void>;
  onClearPending: () => void;
  onClose: () => void;
}

function fmtMb(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  isDark,
  isTauri,
  pendingPackage,
  remoteUpdate,
  checkingRemote,
  downloadingRemote,
  downloadProgress,
  autoApplyCountdown,
  updateError,
  onCheckRemote,
  onDownloadRemote,
  onCancelAutoApply,
  onPickPackage,
  onApplyPackage,
  onClearPending,
  onClose,
}) => {
  const [applying, setApplying] = useState(false);

  if (!open) return null;

  const handleConfirmApply = async () => {
    onCancelAutoApply();
    setApplying(true);
    try {
      await onApplyPackage();
    } finally {
      setApplying(false);
    }
  };

  const pct = Math.max(0, Math.min(100, Math.round(downloadProgress?.percent ?? 0)));

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="版本更新与更新日志"
    >
      <div
        className={`update-modal ${isDark ? 'is-dark' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-title-group">
            {downloadingRemote ? (
              <CloudDownload size={15} strokeWidth={1.8} />
            ) : pendingPackage ? (
              <PackageCheck size={15} strokeWidth={1.8} />
            ) : (
              <Sparkles size={15} strokeWidth={1.7} />
            )}
            <span>
              {downloadingRemote
                ? `正在自动下载 v${remoteUpdate?.latestVersion || '新版本'}`
                : pendingPackage
                ? '更新包已就绪'
                : `Lume v${APP_VERSION} · ${isMacDesktop ? 'macOS' : '自动更新与日志'}`}
            </span>
          </div>
          <button className="icon-btn-subtle" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="update-modal-body">
          {updateError && (
            <div className="update-error-banner">
              <AlertCircle size={14} />
              <span>{updateError}</span>
            </div>
          )}

          {downloadingRemote && remoteUpdate ? (
            /* State A: Automatically Downloading Release Package from GitHub */
            <div className="update-pkg-view">
              <div className="update-ver-banner">
                <div className="update-ver-flow">
                  <span className="update-ver-chip">v{remoteUpdate.currentVersion}</span>
                  <ArrowRight size={13} />
                  <span className="update-ver-chip is-target">v{remoteUpdate.latestVersion}</span>
                  <span className="update-new-tag">自动更新</span>
                </div>
                <div className="update-pkg-meta">
                  <span>{remoteUpdate.assetName || 'GitHub Release'}</span>
                  {remoteUpdate.assetSize > 0 && <span> · {fmtMb(remoteUpdate.assetSize)}</span>}
                  {remoteUpdate.releaseDate && <span> · {remoteUpdate.releaseDate}</span>}
                </div>
              </div>

              <div className="update-progress-card">
                <div className="update-progress-head">
                  <span>
                    {downloadProgress?.phase === 'verifying'
                      ? '正在校验压缩包与程序完整性...'
                      : downloadProgress?.phase === 'downloading'
                      ? `正在从 GitHub 下载更新包 · ${pct}%`
                      : '正在连接 GitHub Releases...'}
                  </span>
                  {downloadProgress && downloadProgress.downloaded > 0 && (
                    <span className="update-progress-bytes">
                      {fmtMb(downloadProgress.downloaded)}
                      {downloadProgress.total > 0 ? ` / ${fmtMb(downloadProgress.total)}` : ''}
                    </span>
                  )}
                </div>
                <div className="update-progress-track">
                  <div
                    className={`update-progress-fill ${
                      !downloadProgress || downloadProgress.total === 0 ? 'is-indeterminate' : ''
                    }`}
                    style={{ width: `${downloadProgress?.total ? pct : 35}%` }}
                  />
                </div>
              </div>

              <div className="tweak-group-title">新版本更新内容</div>
              <ul className="changelog-bullets">
                {remoteUpdate.notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>

              <div className="update-actions">
                <button className="action-btn-ghost" onClick={onCancelAutoApply}>
                  后台下载（取消自动重启）
                </button>
              </div>
            </div>
          ) : pendingPackage ? (
            /* State B: Downloaded or Dropped Package Ready to Install */
            <div className="update-pkg-view">
              <div className="update-ver-banner">
                <div className="update-ver-flow">
                  <span className="update-ver-chip">v{pendingPackage.currentVersion}</span>
                  <ArrowRight size={13} />
                  <span className="update-ver-chip is-target">
                    {pendingPackage.targetVersion.startsWith('v')
                      ? pendingPackage.targetVersion
                      : `v${pendingPackage.targetVersion}`}
                  </span>
                  {pendingPackage.isNewer && <span className="update-new-tag">新版本</span>}
                </div>
                <div className="update-pkg-meta">
                  <span>{pendingPackage.payloadName}</span>
                  {pendingPackage.payloadSizeBytes > 0 && (
                    <span> · {fmtMb(pendingPackage.payloadSizeBytes)}</span>
                  )}
                  {pendingPackage.releaseDate && <span> · {pendingPackage.releaseDate}</span>}
                </div>
              </div>

              <div className="tweak-group-title">相对上一版本的更新内容</div>
              <ul className="changelog-bullets">
                {pendingPackage.notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>

              <div className="update-safe-note">
                {autoApplyCountdown !== null
                  ? `更新包校验通过，将在 ${autoApplyCountdown} 秒后自动静默替换并重启；你的所有微调参数与网易云/酷狗登录状态会完整保留。`
                  : '升级过程会自动保留你的所有微调参数与网易云/酷狗登录状态；点击确认后程序会静默替换并自动重启。'}
              </div>

              <div className="update-actions">
                <button
                  className="action-btn-primary"
                  disabled={applying}
                  onClick={handleConfirmApply}
                >
                  <RefreshCw size={13} className={applying ? 'spin-icon' : ''} />
                  <span>
                    {applying
                      ? '正在解压更新并重启...'
                      : autoApplyCountdown !== null
                      ? `立即更新并重启 (${autoApplyCountdown}s)`
                      : pendingPackage.payloadKind === 'nsis_installer'
                      ? '启动安装向导升级'
                      : '立即更新并重启'}
                  </span>
                </button>
                <button
                  className="action-btn-ghost"
                  disabled={applying}
                  onClick={() => {
                    onCancelAutoApply();
                    onClearPending();
                  }}
                >
                  {autoApplyCountdown !== null ? '取消自动更新' : '返回日志'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {isMacDesktop ? (
                <div className="update-drop-card">
                  <div className="update-drop-icon"><PackageCheck size={20} /></div>
                  <div className="update-drop-text">
                    <div className="update-drop-title">Mac 版手动更新</div>
                    <div className="update-drop-desc">
                      退出 Lume 后，打开与你的 Mac 芯片匹配的 DMG，将 Lume 拖入「应用程序」并替换旧版。
                    </div>
                  </div>
                </div>
              ) : <>
              <div className="update-drop-card update-cloud-card">
                <div className="update-drop-icon">
                  {remoteUpdate && !remoteUpdate.hasUpdate ? (
                    <CheckCircle2 size={17} strokeWidth={1.7} />
                  ) : (
                    <CloudDownload size={17} strokeWidth={1.7} />
                  )}
                </div>
                <div className="update-drop-text">
                  <div className="update-drop-title">
                    {checkingRemote
                      ? '正在核对 GitHub 最新版本...'
                      : remoteUpdate?.hasUpdate
                      ? `发现新版本 v${remoteUpdate.latestVersion}`
                      : remoteUpdate
                      ? `当前已是最新版本 (v${remoteUpdate.latestVersion})`
                      : 'GitHub Releases 启动自动更新'}
                  </div>
                  <div className="update-drop-desc">
                    {remoteUpdate?.hasUpdate
                      ? `仓库 Trip1eY/Lume 已发布 v${remoteUpdate.latestVersion}，点击即可自动下载并完成升级。`
                      : '每次启动自动核对 Trip1eY/Lume Releases，若版本落后将自动下载更新包完成无感升级。'}
                  </div>
                </div>
                {remoteUpdate?.hasUpdate && isTauri ? (
                  <button
                    className="action-btn-primary update-pick-btn"
                    onClick={() => onDownloadRemote(remoteUpdate, true)}
                  >
                    下载并更新
                  </button>
                ) : (
                  <button
                    className="action-btn-primary update-pick-btn"
                    disabled={checkingRemote}
                    onClick={onCheckRemote}
                  >
                    {checkingRemote ? '检查中...' : '检查更新'}
                  </button>
                )}
              </div>

              <div className="update-drop-card">
                <div className="update-drop-icon">
                  <Upload size={17} strokeWidth={1.7} />
                </div>
                <div className="update-drop-text">
                  <div className="update-drop-title">离线拖入更新压缩包（.zip）</div>
                  <div className="update-drop-desc">
                    也支持将本地 <code>.zip</code> 更新包直接拖到播放器窗口任意位置，无需联网即可一键升级。
                  </div>
                </div>
                <button
                  className="action-btn-ghost update-pick-btn"
                  onClick={onPickPackage}
                  title={isTauri ? '选择 .zip 更新包或 .exe 安装包' : '需在桌面端 lume-player.exe 使用'}
                >
                  选择压缩包
                </button>
              </div>
              </>}

              <div className="tweak-group-title">版本更新日志</div>
              <div className="changelog-list">
                {CHANGELOG.map((entry, idx) => (
                  <div key={entry.version} className="changelog-entry">
                    <div className="changelog-entry-head">
                      <span className={`changelog-ver ${idx === 0 ? 'is-latest' : ''}`}>
                        v{entry.version}
                      </span>
                      <span className="changelog-summary">{entry.summary}</span>
                      <span className="changelog-date">{entry.date}</span>
                    </div>
                    <ul className="changelog-bullets">
                      {entry.changes.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
