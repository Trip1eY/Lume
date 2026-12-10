import React from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  ListMusic,
  SlidersHorizontal,
  Disc3,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  Heart,
  ThumbsDown,
} from 'lucide-react';
import { IslandStage, PlayMode, Track } from '../types';

interface ControlDockProps {
  visible: boolean;
  isDark: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playMode: PlayMode;
  islandStage: IslandStage;
  track: Track;
  playlistOpen: boolean;
  tweakOpen: boolean;
  isLiked: boolean;
  fmActive: boolean;
  fmModeLabel?: string;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (v: number) => void;
  onCyclePlayMode: () => void;
  onToggleLike?: () => void;
  onTrashFm?: () => void;
  onToggleIsland: () => void;
  onTogglePlaylist: () => void;
  onToggleTweak: () => void;
  onQuickImport: () => void;
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ControlDock: React.FC<ControlDockProps> = ({
  visible,
  isDark,
  isPlaying,
  currentTime,
  duration,
  volume,
  playMode,
  islandStage,
  track,
  playlistOpen,
  tweakOpen,
  isLiked,
  fmActive,
  fmModeLabel,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onCyclePlayMode,
  onToggleLike,
  onTrashFm,
  onToggleIsland,
  onTogglePlaylist,
  onToggleTweak,
  onQuickImport,
}) => {
  const safeDuration = Math.max(0.1, duration || track.duration || 1);
  const pct = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  const playModeTitle =
    playMode === 'single_loop'
      ? '单曲循环（点击切换随机播放）'
      : playMode === 'shuffle'
      ? '随机播放（点击切换列表循环）'
      : '列表循环（点击切换单曲循环）';

  return (
    <div className={`control-dock-wrap ${visible ? 'is-visible' : ''} ${isDark ? 'is-dark' : ''}`}>
      <div className="control-dock">
        {/* Hairline Progress Bar */}
        <div className="dock-progress-row">
          <span className="dock-time">{fmt(currentTime)}</span>
          <div className="dock-scrubber">
            <div className="dock-scrubber-track">
              <div className="dock-scrubber-fill" style={{ width: `${pct}%` }} />
            </div>
            <input
              type="range"
              aria-label="播放进度"
              className="dock-scrubber-input"
              min={0}
              max={safeDuration}
              step={0.05}
              value={Math.min(currentTime, safeDuration)}
              onChange={(e) => onSeek(parseFloat(e.target.value))}
            />
          </div>
          <span className="dock-time">{fmt(safeDuration)}</span>
        </div>

        {/* Main Minimalist Controls */}
        <div className="dock-controls-row">
          <div className="dock-group dock-group-left">
            <button
              className={`dock-icon-btn ${playlistOpen ? 'is-active' : ''}`}
              onClick={onTogglePlaylist}
              title="音乐中心 / 网易云 (L)"
            >
              <ListMusic size={16} strokeWidth={1.7} />
            </button>
            <button
              className="dock-icon-btn"
              onClick={onQuickImport}
              title="导入本地音频"
            >
              <Plus size={16} strokeWidth={1.7} />
            </button>
            <div className="dock-track-chip" title={`${track.title} — ${track.artist}`}>
              {fmActive && <span className="dock-fm-pill">漫游·{fmModeLabel || '智能'}</span>}
              {track.qualityLabel && <span className="dock-qual-pill">{track.qualityLabel}</span>}
              <span className="dock-track-name">{track.title}</span>
              <span className="dock-track-sep">·</span>
              <span className="dock-track-artist">{track.artist}</span>
            </div>
          </div>

          <div className="dock-group dock-group-center">
            <button
              className={`dock-icon-btn ${playMode !== 'list_loop' ? 'is-active' : ''}`}
              onClick={onCyclePlayMode}
              title={playModeTitle}
              aria-label={playModeTitle}
            >
              {playMode === 'single_loop' ? (
                <Repeat1 size={15} strokeWidth={1.75} />
              ) : playMode === 'shuffle' ? (
                <Shuffle size={14.5} strokeWidth={1.75} />
              ) : (
                <Repeat size={15} strokeWidth={1.7} />
              )}
            </button>

            {fmActive && onTrashFm ? (
              <button className="dock-icon-btn" onClick={onTrashFm} title="不喜欢并切下一首（私人漫游垃圾桶）">
                <ThumbsDown size={14.5} strokeWidth={1.7} />
              </button>
            ) : (
              <button className="dock-icon-btn" onClick={onPrev} title="上一首">
                <SkipBack size={16} strokeWidth={1.7} />
              </button>
            )}

            <button
              className="dock-play-btn"
              onClick={onTogglePlay}
              title={isPlaying ? '暂停 (Space)' : '播放 (Space)'}
              aria-label={isPlaying ? '暂停' : '播放'}
            >
              {isPlaying ? (
                <Pause size={16} fill="currentColor" strokeWidth={1.5} />
              ) : (
                <Play size={16} fill="currentColor" strokeWidth={1.5} style={{ marginLeft: 2 }} />
              )}
            </button>

            <button className="dock-icon-btn" onClick={onNext} title="下一首">
              <SkipForward size={16} strokeWidth={1.7} />
            </button>

            {track.neteaseId && onToggleLike && (
              <button
                className={`dock-icon-btn ${isLiked ? 'is-liked-dock' : ''}`}
                onClick={onToggleLike}
                title={isLiked ? '取消红心喜欢' : '红心喜欢（同步网易云）'}
              >
                <Heart size={15} strokeWidth={1.7} fill={isLiked ? 'currentColor' : 'none'} />
              </button>
            )}

            <button
              className={`dock-icon-btn ${islandStage !== 'hidden' ? 'is-active' : ''}`}
              onClick={onToggleIsland}
              title="触发 / 收起封面灵动岛 (C)"
            >
              <Disc3 size={16} strokeWidth={1.7} />
            </button>
          </div>

          <div className="dock-group dock-group-right">
            <div className="dock-volume">
              <button
                className="dock-icon-btn"
                onClick={() => onVolumeChange(volume > 0 ? 0 : 0.85)}
                title={volume > 0 ? '静音' : '恢复音量'}
              >
                {volume <= 0.01 ? (
                  <VolumeX size={15} strokeWidth={1.7} />
                ) : (
                  <Volume2 size={15} strokeWidth={1.7} />
                )}
              </button>
              <input
                type="range"
                aria-label="音量"
                className="lume-range dock-volume-range"
                min={0}
                max={1}
                step={0.02}
                value={volume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
              />
            </div>

            <button
              className={`dock-icon-btn ${tweakOpen ? 'is-active' : ''}`}
              onClick={onToggleTweak}
              title="微调工坊 (T)"
            >
              <SlidersHorizontal size={15} strokeWidth={1.7} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
