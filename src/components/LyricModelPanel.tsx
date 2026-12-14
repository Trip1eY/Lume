import { useEffect, useId, useRef, useState } from 'react';
import { AudioLines, Download, FileArchive, Pause, Play, Trash2, X } from 'lucide-react';
import type { LyricAIControls } from '../audio/lyricAI';
import './LyricModelPanel.css';

const labels: Record<LyricAIControls['state'], string> = {
  checking: '正在检查',
  absent: '未安装',
  downloading: '正在下载',
  paused: '已暂停',
  verifying: '正在校验',
  ready: '已安装',
  error: '操作失败',
  unsupported: '暂不可用',
};

const size = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
type Intent = 'download' | 'retry' | 'uninstall';

function ModelInfo({ model }: { model: LyricAIControls }) {
  return (
    <dl className="lyric-model-info">
      <dt>模型来源</dt><dd>openvpi · TIFA 1.0 ST · Q4</dd>
      <dt>推理引擎</dt><dd>tifa.cpp 0.2.0{model.archive?.includes('macos-arm64')
        ? ' · Apple 芯片 · CPU' : model.archive ? ' · 优先显卡，可回退 CPU' : ''}</dd>
      <dt>模型许可</dt><dd>CC BY-NC-SA 4.0 · 仅限非商业用途</dd>
      {model.path && <><dt>本地路径</dt><dd>{model.path}</dd></>}
    </dl>
  );
}

function ModelConfirmation({ model, intent, isDark, dismiss }: {
  model: LyricAIControls; intent: Intent; isDark: boolean; dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const remove = intent === 'uninstall';
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`update-modal lyric-model-confirm ${isDark ? 'is-dark' : ''}`}
      aria-labelledby={title}
      onCancel={dismiss}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div className="drawer-header">
        <div className="drawer-title-group" id={title}>
          <AudioLines size={16} />
          {remove ? '卸载歌词模型？' : '下载歌词卡点补全模型？'}
        </div>
        <button className="icon-btn-subtle" title="关闭" onClick={dismiss}><X size={16} /></button>
      </div>
      <div className="update-modal-body">
        {remove ? (
          <p>卸载后将使用原有歌词时间。再次开启补全时需要重新安装模型。</p>
        ) : (
          <>
            <p>
              下载 TIFA Q4、推理引擎和中英文发音词典共 {size(model.total)}。通过 SHA-256 校验后自动启用，
              仅在本机为没有逐字时间的歌曲补全卡点。
            </p>
            <ModelInfo model={model} />
          </>
        )}
        <div className="tweak-action-row">
          <button className="action-btn-ghost" onClick={dismiss}>取消</button>
          <button className="action-btn-primary" onClick={() => { dismiss(); model.action(intent); }}>
            {remove ? '确认卸载' : '下载并启用'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function LyricModelPanel({ model, isDark }: { model: LyricAIControls; isDark: boolean }) {
  const { state, total, received, enabled, analyzing, action } = model;
  useEffect(model.refresh, [model.refresh]);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const installable = state === 'absent' || state === 'error';
  const transferring = state === 'downloading' || state === 'paused';
  const status = state === 'ready' && enabled && analyzing ? '正在分析' : labels[state];
  const error = (installable && fileError) || model.error;
  const takeFile = (files: FileList | null) => {
    if (!installable || intent || !files?.length) return;
    if (files.length !== 1 || !/\.zip$/i.test(files[0].name)) {
      setFileError('请一次选择一个歌词模型 ZIP 包。');
      return;
    }
    setFileError('');
    model.importZip(files[0]);
  };

  return (
    <section
      className="tweak-section lyric-model"
      data-lyric-model-panel=""
      onDragOver={event => {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = installable ? 'copy' : 'none';
        setDragging(installable);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
      }}
      onDrop={event => {
        // Let App clear its drag overlay. defaultPrevented skips the app updater.
        event.preventDefault();
        setDragging(false);
        takeFile(event.dataTransfer.files);
      }}
      onKeyDown={event => { if (event.code === 'Space') event.stopPropagation(); }}
    >
      <div className="lyric-model-heading">
        <AudioLines size={16} />
        <h3>歌词卡点补全</h3>
        <span role="status" data-state={state}>{status}</span>
      </div>
      <p>仅补全没有逐字时间的中英文歌词。分析期间沿用原歌词，完成后自动切换。</p>
      {model.trackStatus && <p role="status">{model.trackStatus}</p>}

      {state === 'ready' && (
        <label className="tweak-toggle-row">
          <span className="tweak-label">自动补全歌词卡点</span>
          <input type="checkbox" checked={enabled} onChange={e => model.setEnabled(e.target.checked)} />
        </label>
      )}
      {(transferring || state === 'verifying') && (
        <div className="lyric-model-transfer">
          {transferring ? (
            <>
              <div className="update-progress-head">
                <span>{total > 0 ? `${Math.min(100, Math.floor(received / total * 100))}%` : '正在连接'}</span>
                <span className="update-progress-bytes">{size(received)} / {size(total)}</span>
              </div>
              <progress aria-label="歌词模型下载进度" max={total || 1} value={total ? received : undefined} />
              <div className="tweak-action-row">
                <button className="action-btn-primary" onClick={() => action(state === 'paused' ? 'resume' : 'pause')}>
                  {state === 'paused' ? <><Play size={13} />继续下载</> : <><Pause size={13} />暂停下载</>}
                </button>
                <button className="action-btn-ghost" onClick={() => action('cancel')}>取消下载</button>
              </div>
            </>
          ) : <p role="status">正在校验模型和运行库的 SHA-256…</p>}
        </div>
      )}
      {error && <div className="lyric-model-error" role="alert">{error}</div>}
      {installable && (
        <>
          <button className="action-btn-primary" disabled={!total} onClick={() => {
            setFileError('');
            setIntent(state === 'error' ? 'retry' : 'download');
          }}>
            <Download size={14} />{state === 'error' ? '重新下载' : '下载模型'} · {size(total)}
          </button>
          <input
            ref={picker} type="file" hidden accept=".zip"
            onChange={event => { takeFile(event.target.files); event.target.value = ''; }}
          />
          <button
            className={`action-btn-ghost lyric-model-import ${dragging ? 'is-dragging' : ''}`}
            onClick={() => picker.current?.click()}
          >
            <FileArchive size={14} />导入或拖入模型 ZIP
          </button>
        </>
      )}
      <div className="tweak-divider" />
      <details className="lyric-model-details">
        <summary>TIFA Q4 · 模型信息{state === 'ready' && total > 0 ? ` · 下载量 ${size(total)}` : ''}</summary>
        <ModelInfo model={model} />
        <p>支持 45 秒至 12 分钟的完整歌曲。在线歌曲首次分析会额外读取标准音质音频，仅在本机处理。</p>
        {installable && model.archive && (
          <p>离线 ZIP 根目录需包含 {model.archive}、ds-zh-pinyin-lite.txt 和 ds_cmudict-07b.txt 三个原始文件。</p>
        )}
      </details>
      {(state === 'ready' || model.canUninstall) && (
        <button className="action-btn-ghost" onClick={() => setIntent('uninstall')}>
          <Trash2 size={13} />卸载模型
        </button>
      )}
      {intent && <ModelConfirmation model={model} intent={intent} isDark={isDark} dismiss={() => setIntent(null)} />}
    </section>
  );
}
