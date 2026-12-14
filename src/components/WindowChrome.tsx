import React, { useState } from 'react';
import { Minus, Square, X, Pin } from 'lucide-react';
import { APP_VERSION } from '../utils/changelog';
import { isMacDesktop } from '../utils/tauriBridge';

interface WindowChromeProps {
  isDark: boolean;
  isTauri: boolean;
  onOpenUpdate: () => void;
}

export const WindowChrome: React.FC<WindowChromeProps> = ({
  isDark,
  isTauri,
  onOpenUpdate,
}) => {
  const [pinned, setPinned] = useState(false);

  const runWindowAction = async (action: 'minimize' | 'maximize' | 'close' | 'pin') => {
    if (!isTauri) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      if (action === 'minimize') await win.minimize();
      else if (action === 'maximize') await win.toggleMaximize();
      else if (action === 'close') await win.close();
      else if (action === 'pin') {
        const next = !pinned;
        await win.setAlwaysOnTop(next);
        setPinned(next);
      }
    } catch (err) {
      console.warn('[WindowChrome] window action error:', err);
    }
  };

  return (
    <header
      className={`window-chrome ${isDark ? 'is-dark' : ''} ${isMacDesktop ? 'is-mac' : ''}`}
      data-tauri-drag-region
    >
      <div className="chrome-brand" data-tauri-drag-region>
        <span className="chrome-dot" />
        <span className="chrome-name">LUME</span>
        <button
          className="chrome-ver-pill"
          onClick={onOpenUpdate}
          title={isMacDesktop ? '查看版本与更新日志' : '查看更新日志 / 拖入更新压缩包升级'}
        >
          v{APP_VERSION}
        </button>
      </div>

      <div className="chrome-drag-spacer" data-tauri-drag-region />

      {isTauri && (
        <div className="chrome-controls">
          <button
            className={`chrome-btn ${pinned ? 'is-pinned' : ''}`}
            onClick={() => runWindowAction('pin')}
            title={pinned ? '取消置顶' : '窗口置顶'}
          >
            <Pin size={12} strokeWidth={1.7} />
          </button>
          {!isMacDesktop && <>
          <button
            className="chrome-btn"
            onClick={() => runWindowAction('minimize')}
            title="最小化"
          >
            <Minus size={13} strokeWidth={1.7} />
          </button>
          <button
            className="chrome-btn"
            onClick={() => runWindowAction('maximize')}
            title="最大化 / 还原"
          >
            <Square size={10.5} strokeWidth={1.7} />
          </button>
          <button
            className="chrome-btn chrome-btn-close"
            onClick={() => runWindowAction('close')}
            title="关闭"
          >
            <X size={13.5} strokeWidth={1.7} />
          </button>
          </>}
        </div>
      )}
    </header>
  );
};
