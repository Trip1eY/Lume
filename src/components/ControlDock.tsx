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
import { IslandStage, PlayMode, Track, type TrackAnalysisStatus, type TrackIntelligence } from '../types';
import { CROSSFADE_SECONDS, type CrossfadeProgress } from '../audio/crossfadePlayer';
import { usableSection } from '../audio/trackIntelligence';
import { formatClimaxInterval, formatPlaybackTime } from '../utils/playbackLabels';
import { timeAtPointer } from '../utils/dockControls';
import { ClimaxMarker } from './ClimaxMarker';

interface ControlDockProps {
  isDark: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playMode: PlayMode;
  lyricTimingEnabled: boolean;
  lyricTimingHint?: string;
  climaxEnabled: boolean;
  crossfadeEnabled: boolean;
  crossfade: CrossfadeProgress | null;
  intelligence?: TrackIntelligence | null;
  analysisStatus?: TrackAnalysisStatus;
  showClimaxMarkers?: boolean;
  climaxAccent?: [number, number, number];
  islandStage: IslandStage;
  track: Track | null;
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
  onToggleLyricTiming: () => void;
  onToggleClimax: () => void;
  onToggleCrossfade: () => void;
  onToggleLike?: () => void;
  onTrashFm?: () => void;
  onToggleIsland: () => void;
  onTogglePlaylist: () => void;
  onToggleTweak: () => void;
  onQuickImport: () => void;
}

const analysisLabels = {
  idle: '播放后分析高潮',
  waiting: '正在读取高潮区间',
  analyzing: '正在分析高潮区间',
  unavailable: '此音频暂无法分析高潮',
  empty: '暂无可靠的高潮区间',
  off: '高潮分析已关闭',
};

type ProgressRowProps = Pick<ControlDockProps,
  'track' | 'duration' | 'currentTime' | 'intelligence' | 'analysisStatus' |
  'showClimaxMarkers' | 'climaxAccent' | 'crossfade' | 'onSeek'>;

function ProgressRow({
  track, duration, currentTime, intelligence, analysisStatus, showClimaxMarkers, climaxAccent, crossfade, onSeek,
}: ProgressRowProps) {
  const safeDuration = Math.max(0.1, duration || track?.duration || 1);
  const [dragTime, setDragTime] = React.useState<number | null>(null);
  const displayTime = dragTime ?? currentTime;
  const hintId = React.useId();
  const timePreview = React.useRef<HTMLSpanElement>(null);
  const previewClock = React.useRef<HTMLSpanElement>(null);
  // Pointer targets are either a fixed section key or the unmarked rail.
  // Keyboard focus follows the slider thumb.
  const [hintTarget, setHintTarget] = React.useState<string>();
  const previewing = hintTarget !== undefined;
  const markers = React.useMemo(() => {
    if (!track || !showClimaxMarkers || !intelligence || (analysisStatus && analysisStatus !== 'ready')) return [];
    return intelligence.climaxes.flatMap(section => {
      if (!usableSection(section, safeDuration)) return [];
      const { startTime, endTime } = section;
      const end = Math.min(endTime, safeDuration);
      const interval = formatClimaxInterval({ ...section, endTime: end }, intelligence.mood);
      const label = section.origin ? interval : `${interval} · 置信度 ${Math.round(section.confidence * 100)}%`;
      return [{ key: track.id + ':' + startTime, start: startTime, end, label }];
    });
  }, [analysisStatus, intelligence, safeDuration, showClimaxMarkers, track]);
  // Only the outgoing paint lingers. Hit testing and hints use the live list.
  const [lastMarkers, setLastMarkers] = React.useState(markers);
  const folding = !showClimaxMarkers && lastMarkers.length > 0;
  React.useEffect(() => {
    if (!folding) {
      setLastMarkers(markers);
      return;
    }
    const timer = window.setTimeout(() => setLastMarkers([]), 180);
    return () => window.clearTimeout(timer);
  }, [folding, markers]);
  const status = analysisStatus ?? (intelligence ? 'ready' : 'idle');
  const analysisLabel = track && showClimaxMarkers && status !== 'ready' ? analysisLabels[status] : undefined;
  const markerAt = (time: number) => markers.find(m => time >= m.start && time < m.end);
  const hint = hintTarget === 'keyboard' ? markerAt(displayTime) : markers.find(m => m.key === hintTarget);
  const detail = hint?.label ?? analysisLabel;
  // Keep the outgoing text in place while the capsule contracts to the clock.
  const [lastDetail, setLastDetail] = React.useState('');
  React.useEffect(() => { if (detail) setLastDetail(detail); }, [detail]);
  const pct = track ? Math.max(0, Math.min(100, (displayTime / safeDuration) * 100)) : 0;
  const progressStyle = {
    '--marker-accent': climaxAccent && `rgb(${climaxAccent.join(',')})`,
    ...(crossfade && {
      '--crossfade-duration': `${crossfade.duration}s`,
      '--crossfade-from': `${crossfade.from * 100}%`,
      '--crossfade-to': `${crossfade.to * 100}%`,
    }),
  } as React.CSSProperties;

  // The moving clock and its anchor do not need a React render on each pointer event.
  const positionPreview = React.useCallback((time: number) => {
    const clock = previewClock.current;
    const label = formatPlaybackTime(time);
    if (clock && clock.textContent !== label) clock.textContent = label;
    timePreview.current?.style.setProperty('--preview-ratio', String(time / safeDuration));
  }, [safeDuration]);
  React.useLayoutEffect(() => {
    if (hintTarget === 'keyboard') positionPreview(displayTime);
  }, [hintTarget, displayTime, positionPreview]);

  // Use the same full-width coordinates for the hint, the preview and the
  // eventual seek. Only commit once on release, even for a long network stream.
  function updatePointer(event: React.PointerEvent<HTMLInputElement>, release = false) {
    if (!event.isPrimary || !track) return;
    const dragging = event.currentTarget.hasPointerCapture(event.pointerId);
    if (release && !dragging) return;
    const rail = event.currentTarget.getBoundingClientRect();
    const time = timeAtPointer(event.clientX, rail, safeDuration);
    if (release) {
      setDragTime(null);
      onSeek(time);
      if (event.pointerType === 'touch' || event.clientX < rail.left || event.clientX > rail.right ||
          event.clientY < rail.top || event.clientY > rail.bottom) {
        setHintTarget(undefined);
        return;
      }
    } else if (dragging) {
      setDragTime(time);
    }
    positionPreview(time);
    const target = markerAt(time)?.key ?? 'rail';
    if (target !== hintTarget || event.type === 'pointerdown') setHintTarget(target);
  }

  return (
    <div className="dock-progress-row">
      <span className="dock-time">{formatPlaybackTime(displayTime)}</span>
      <div className="dock-scrubber" data-crossfading={crossfade ? '' : undefined}
        data-folding={folding ? '' : undefined} style={progressStyle}>
        {(folding ? lastMarkers : markers).map(marker => (
          <ClimaxMarker key={marker.key} start={marker.start} end={marker.end} label={folding ? undefined : marker.label}
            duration={safeDuration} time={displayTime} hovered={marker === hint} crossfading={!!crossfade} />
        ))}
        <div className="dock-scrubber-track">
          <div className="dock-scrubber-fill" style={{ width: `${pct}%` }} />
          {crossfade && <span key={crossfade.start} className="dock-crossfade-light" aria-hidden="true" />}
        </div>
        <span className="dock-time-preview" ref={timePreview} id={hintId} role="tooltip"
          aria-hidden={!previewing} data-visible={previewing ? '' : undefined}>
          <span className="dock-preview-clock" ref={previewClock} />
          <span className="dock-climax-hint" aria-hidden={!detail}>
            <span>{detail ?? lastDetail}</span>
          </span>
        </span>
        <input
          type="range"
          aria-label="播放进度"
          aria-valuetext={formatPlaybackTime(displayTime)}
          aria-describedby={previewing ? hintId : undefined}
          disabled={!track}
          className="dock-scrubber-input"
          min={0}
          max={safeDuration}
          step={0.05}
          value={Math.min(displayTime, safeDuration)}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            updatePointer(event);
          }}
          onPointerEnter={updatePointer}
          onPointerMove={updatePointer}
          onPointerUp={event => updatePointer(event, true)}
          onLostPointerCapture={() => setDragTime(null)}
          onPointerLeave={event => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) setHintTarget(undefined);
          }}
          onPointerCancel={() => { setDragTime(null); setHintTarget(undefined); }}
          onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setHintTarget('keyboard'); }}
          onBlur={() => setHintTarget(undefined)}
          onKeyDown={event => { if (event.key === 'Escape') setHintTarget(undefined); }}
          onChange={event => {
            setHintTarget('keyboard');
            onSeek(event.currentTarget.valueAsNumber);
          }}
        />
      </div>
      <span className="dock-time">{track ? formatPlaybackTime(safeDuration) : '00:00'}</span>
    </div>
  );
}

export const ControlDock: React.FC<ControlDockProps> = ({
  isDark,
  isPlaying,
  currentTime,
  duration,
  volume,
  playMode,
  lyricTimingEnabled,
  lyricTimingHint,
  climaxEnabled,
  crossfadeEnabled,
  crossfade,
  intelligence,
  analysisStatus,
  showClimaxMarkers,
  climaxAccent,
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
  onToggleLyricTiming,
  onToggleClimax,
  onToggleCrossfade,
  onToggleLike,
  onTrashFm,
  onToggleIsland,
  onTogglePlaylist,
  onToggleTweak,
  onQuickImport,
}) => {
  const playModeTitle =
    playMode === 'single_loop'
      ? '单曲循环（点击切换随机播放）'
      : playMode === 'shuffle'
      ? '随机播放（点击切换列表循环）'
      : '列表循环（点击切换单曲循环）';

  return (
    <div className={`control-dock-wrap ${isDark ? 'is-dark' : ''}`}>
      <div className="control-dock">
        <ProgressRow key={track?.id} track={track} duration={duration} currentTime={currentTime}
          intelligence={intelligence} analysisStatus={analysisStatus} showClimaxMarkers={showClimaxMarkers}
          climaxAccent={climaxAccent} crossfade={crossfade} onSeek={onSeek} />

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
            <div
              className="dock-track-chip"
              title={track ? `${track.title} — ${track.artist}` : '尚未播放曲目'}
            >
              {fmActive && <span className="dock-fm-pill">漫游·{fmModeLabel || '智能'}</span>}
              {track?.qualityLabel && <span className="dock-qual-pill">{track.qualityLabel}</span>}
              <span className="dock-track-name">{track ? track.title : 'Lume'}</span>
              <span className="dock-track-sep">·</span>
              <span className="dock-track-artist">{track ? track.artist : '待播放'}</span>
            </div>
          </div>

          <div className="dock-group dock-group-center">
            <button
              type="button"
              className={`dock-icon-btn${lyricTimingEnabled ? ' is-active' : ''}`}
              aria-label="卡点增强"
              aria-pressed={lyricTimingEnabled}
              title={`${lyricTimingEnabled ? '关闭' : '开启'}卡点增强 · ${lyricTimingHint || '仅补全没有逐字歌词的歌曲'}`}
              onClick={onToggleLyricTiming}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
            >
              <span className="dock-lyric-symbol" aria-hidden="true">词</span>
            </button>

            <button
              type="button"
              className={`dock-icon-btn${climaxEnabled ? ' is-active' : ''}`}
              aria-label="高潮模式"
              aria-pressed={climaxEnabled}
              title={`${climaxEnabled ? '关闭' : '开启'}高潮模式`}
              onClick={onToggleClimax}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
            >
              <span className="dock-climax-symbol" aria-hidden="true">H</span>
            </button>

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

            <button
              type="button"
              className={`dock-icon-btn${crossfadeEnabled ? ' is-active' : ''}`}
              aria-label="平滑切歌"
              aria-pressed={crossfadeEnabled}
              title={`${crossfadeEnabled ? '关闭' : '启用'}平滑切歌（${CROSSFADE_SECONDS} 秒）`}
              onClick={onToggleCrossfade}
              onKeyDown={event => { if (event.key === ' ') event.stopPropagation(); }}
            >
              <span className="dock-crossfade-symbol" aria-hidden="true">~</span>
            </button>

            {track?.neteaseId && onToggleLike && (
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
