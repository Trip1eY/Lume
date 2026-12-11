import React, { useEffect, useMemo, useRef } from 'react';
import { Disc3 } from 'lucide-react';
import { LyricLine, PaletteColors, Track, TweakSettings } from '../types';
import {
  resolveClippedTokenFilter,
  resolveLyricFontFamily,
  resolveLyricFontWeight,
  resolveLyricTextShadow,
} from '../utils/typography';

interface SpatialLyricPlaneProps {
  lines: LyricLine[];
  activeIndex: number;
  audioTimeRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  settings: TweakSettings;
  palette: PaletteColors;
  track: Track;
  worldLayerRef: React.RefObject<HTMLDivElement | null>;
  onSeek: (sec: number) => void;
}

interface TimedToken {
  text: string;
  startTime: number;
  endTime: number;
}

function tokenizeLineForSweep(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/[A-Za-z0-9'’-]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9'’-]/.test(text[j])) j++;
      while (j < text.length && text[j] === ' ') j++;
      tokens.push(text.slice(i, j));
      i = j;
    } else if (ch === ' ') {
      if (tokens.length > 0) {
        tokens[tokens.length - 1] += ' ';
      } else {
        tokens.push(' ');
      }
      i++;
    } else {
      tokens.push(ch);
      i++;
    }
  }
  return tokens;
}

function buildTimedTokens(line: LyricLine): TimedToken[] {
  if (line.words && line.words.length > 0) {
    return line.words.map((w) => ({
      text: w.text,
      startTime: w.startTime,
      endTime: Math.max(w.startTime + 0.06, w.endTime),
    }));
  }

  const rawTokens = tokenizeLineForSweep(line.text);
  if (rawTokens.length === 0) return [];

  const totalWeights = rawTokens.reduce((acc, tk) => acc + Math.max(1, tk.trim().length * 0.65 + 0.55), 0);
  const rawDur = Math.max(0.55, line.endTime - line.startTime);
  // Finish sweep gently right before the tail silence so it feels rhythmically tight
  const activeSpan = Math.min(rawDur * 0.92, Math.max(1.2, rawDur - 0.14));

  let cursor = line.startTime;
  return rawTokens.map((tk) => {
    const w = Math.max(1, tk.trim().length * 0.65 + 0.55);
    const dur = Math.max(0.06, (w / Math.max(0.01, totalWeights)) * activeSpan);
    const item: TimedToken = {
      text: tk,
      startTime: cursor,
      endTime: cursor + dur,
    };
    cursor += dur;
    return item;
  });
}

function computeThemeHighlight(palette: PaletteColors): {
  accentCss: string;
  accentGlowCss: string;
  badgeBorderCss: string;
  badgeBgCss: string;
  coverGlowCss: string;
} {
  const [r0, g0, b0] = palette.beatAccent;
  const lum = (0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0) / 255;

  if (palette.isDark) {
    // Boost dark-theme accent into a luminous, crisp jewel highlight (like cyan/mint/gold)
    const boost = lum < 0.58 ? (0.64 - lum) * 1.15 : 0.08;
    const r = Math.min(255, Math.round(r0 + (255 - r0) * boost));
    const g = Math.min(255, Math.round(g0 + (255 - g0) * boost));
    const b = Math.min(255, Math.round(b0 + (255 - b0) * boost));
    return {
      accentCss: `rgb(${r}, ${g}, ${b})`,
      accentGlowCss: `rgba(${r}, ${g}, ${b}, 0.42)`,
      badgeBorderCss: `rgba(${r}, ${g}, ${b}, 0.52)`,
      badgeBgCss: `rgba(${r}, ${g}, ${b}, 0.14)`,
      coverGlowCss: `rgba(${r0}, ${g0}, ${b0}, 0.34)`,
    };
  }

  // Light theme: deepen into a refined, high-contrast saturated ink accent
  const darken = lum > 0.36 ? 0.52 : 0.82;
  const r = Math.max(12, Math.round(r0 * darken));
  const g = Math.max(18, Math.round(g0 * darken));
  const b = Math.max(24, Math.round(b0 * darken));
  return {
    accentCss: `rgb(${r}, ${g}, ${b})`,
    accentGlowCss: `rgba(${r}, ${g}, ${b}, 0.14)`,
    badgeBorderCss: `rgba(${r}, ${g}, ${b}, 0.34)`,
    badgeBgCss: `rgba(${r}, ${g}, ${b}, 0.08)`,
    coverGlowCss: `rgba(${r0}, ${g0}, ${b0}, 0.24)`,
  };
}

export const SpatialLyricPlane: React.FC<SpatialLyricPlaneProps> = ({
  lines,
  activeIndex,
  audioTimeRef,
  isPlaying,
  settings,
  palette,
  track,
  worldLayerRef,
  onSeek,
}) => {
  const maskRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tokenRefs = useRef<Array<HTMLSpanElement | null>>([]);

  // Smooth scroll state stored in refs for 120fps zero-re-render RAF scrolling
  const scrollStateRef = useRef({
    currentY: 0,
    initialized: false,
    lastTrackId: '',
    manualOffset: 0,
    manualUntilMs: 0,
  });

  const activeLine = activeIndex >= 0 && activeIndex < lines.length ? lines[activeIndex] : null;

  const activeTokens = useMemo(() => {
    if (!activeLine) return [];
    return buildTimedTokens(activeLine);
  }, [activeLine]);

  // Keep refs in sync for the 120fps RAF loop
  const liveRef = useRef({
    activeIndex,
    activeTokens,
    revealMode: settings.lyricRevealMode,
    lyricOffsetMs: settings.lyricOffsetMs,
    trackId: track.id,
    lineCount: lines.length,
    isPlaying,
  });
  liveRef.current = {
    activeIndex,
    activeTokens,
    revealMode: settings.lyricRevealMode,
    lyricOffsetMs: settings.lyricOffsetMs,
    trackId: track.id,
    lineCount: lines.length,
    isPlaying,
  };

  // Clear stale token refs whenever the active line changes
  useEffect(() => {
    tokenRefs.current = [];
  }, [activeLine?.id, track.id]);

  // Reset scroll initialization when switching tracks
  useEffect(() => {
    scrollStateRef.current.initialized = false;
    scrollStateRef.current.manualOffset = 0;
    scrollStateRef.current.manualUntilMs = 0;
    scrollStateRef.current.lastTrackId = track.id;
  }, [track.id]);

  // 120fps unified RAF loop for silky critically-damped vertical scroll & word-by-word highlight sweep
  useEffect(() => {
    let rafId = 0;
    let lastNow = performance.now();

    const step = (now: number) => {
      rafId = requestAnimationFrame(step);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const { activeIndex: idx, activeTokens: tokens, revealMode, lyricOffsetMs, lineCount } = liveRef.current;

      // 1. Smoothly scroll the lyric column so the active line floats at ~30% from the top
      const maskEl = maskRef.current;
      const trackEl = trackRef.current;
      if (maskEl && trackEl && lineCount > 0) {
        const maskH = maskEl.clientHeight || 420;
        const focusIdx = idx >= 0 ? Math.min(idx, lineCount - 1) : 0;
        const activeEl = lineRefs.current[focusIdx];
        let baseTargetY = 0;

        if (activeEl) {
          const anchorY = maskH * 0.31;
          baseTargetY = activeEl.offsetTop + activeEl.offsetHeight * 0.5 - anchorY;
        }

        const st = scrollStateRef.current;
        if (st.manualUntilMs > 0 && now > st.manualUntilMs) {
          st.manualOffset *= Math.exp(-6.5 * dt);
          if (Math.abs(st.manualOffset) < 0.5) {
            st.manualOffset = 0;
            st.manualUntilMs = 0;
          }
        }

        const totalTrackH = trackEl.scrollHeight;
        const minScroll = -maskH * 0.28;
        const maxScroll = Math.max(minScroll, totalTrackH - maskH * 0.55);
        const targetY = Math.max(minScroll, Math.min(maxScroll, baseTargetY + st.manualOffset));

        if (!st.initialized) {
          st.currentY = targetY;
          st.initialized = true;
        } else {
          const ease = 1 - Math.exp(-8.8 * dt);
          st.currentY += (targetY - st.currentY) * ease;
        }

        trackEl.style.transform = `translate3d(0px, ${(-st.currentY).toFixed(2)}px, 0px)`;
      }

      // 2. Drive 120fps verbatim word/character highlight sweep on the active line
      if (revealMode !== 'line' && tokens.length > 0) {
        const t = audioTimeRef.current + lyricOffsetMs / 1000;
        for (let i = 0; i < tokens.length; i++) {
          const el = tokenRefs.current[i];
          if (!el) continue;
          const tk = tokens[i];
          const span = Math.max(0.05, tk.endTime - tk.startTime);
          let p = (t - tk.startTime) / span;
          if (p < 0) p = 0;
          else if (p > 1) p = 1;

          el.style.setProperty('--w-fill', `${(p * 100).toFixed(1)}%`);
          if (p > 0.04) {
            if (!el.classList.contains('is-lit')) el.classList.add('is-lit');
          } else if (el.classList.contains('is-lit')) {
            el.classList.remove('is-lit');
          }
        }
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [audioTimeRef]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (lines.length === 0) return;
    e.stopPropagation();
    const st = scrollStateRef.current;
    st.manualOffset = Math.max(-1400, Math.min(1400, st.manualOffset + e.deltaY * 0.68));
    st.manualUntilMs = performance.now() + 2600;
  };

  const handleLineClick = (startTime: number, e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    scrollStateRef.current.manualOffset = 0;
    scrollStateRef.current.manualUntilMs = 0;
    onSeek(startTime);
  };

  const themeColors = useMemo(() => computeThemeHighlight(palette), [palette]);

  // Scale multi-line font cleanly from user's fontSize slider (44 -> ~22.5px, 28 -> 17px, 68 -> 30px)
  const lineFontSize = Math.round(Math.max(17, Math.min(31, settings.fontSize * 0.51)));
  const planeDepth = Math.max(0, Math.min(1.5, settings.spatialDepth)) * 0.85;
  const fontFamily = resolveLyricFontFamily(settings.fontStyle, false);
  const baseFontWeight = resolveLyricFontWeight(settings.fontStyle, false);
  const activeFontWeight = resolveLyricFontWeight(settings.fontStyle, true);
  const lineTextShadow = resolveLyricTextShadow(settings.lyricTextEffect, palette);
  const activeTokenFilter = resolveClippedTokenFilter(settings.lyricTextEffect, palette);

  const shortQuality = useMemo(() => {
    if (!track.qualityLabel) return null;
    const trimmed = track.qualityLabel.trim();
    if (!trimmed) return null;
    if (trimmed.includes('Hi-Res') || trimmed.includes('HR')) return 'Hi-Res';
    if (trimmed.includes('SQ') || trimmed.includes('无损') || trimmed.includes('FLAC')) return 'SQ';
    if (trimmed.includes('HQ') || trimmed.includes('极高') || trimmed.includes('320')) return 'HQ';
    if (trimmed.includes('VIP')) return 'VIP';
    return trimmed.slice(0, 6);
  }, [track.qualityLabel]);

  const showSubtitleAlbum =
    Boolean(track.album) &&
    track.album.trim() !== '' &&
    track.album.trim().toLowerCase() !== track.title.trim().toLowerCase() &&
    track.album.trim() !== '本地音频';

  const rootStyle = {
    '--sp-accent': themeColors.accentCss,
    '--sp-accent-glow': themeColors.accentGlowCss,
    '--sp-badge-border': themeColors.badgeBorderCss,
    '--sp-badge-bg': themeColors.badgeBgCss,
    '--sp-cover-glow': themeColors.coverGlowCss,
    '--sp-ink': palette.inkPrimary,
    '--sp-muted': palette.inkMuted,
    '--plane-depth': planeDepth.toFixed(3),
    fontFamily,
  } as React.CSSProperties;

  return (
    <section
      className={`spatial-plane-root ${palette.isDark ? 'is-dark' : 'is-light'}`}
      style={rootStyle}
      aria-label="3D 空间歌词平面"
    >
      <div className="spatial-plane-world" ref={worldLayerRef}>
        {/* Left 3D Monolith: Elevated Album Art + Song Title & Artist directly underneath */}
        <div className="spatial-plane-left">
          <div className="spatial-plane-cover-wrap">
            <div className="spatial-plane-cover-glow" aria-hidden="true" />
            <div className={`spatial-plane-cover-frame ${isPlaying ? 'is-playing' : ''}`}>
              {track.coverUrl ? (
                <img
                  src={track.coverUrl}
                  alt={track.title}
                  className="spatial-plane-cover-img"
                  draggable={false}
                />
              ) : (
                <div
                  className="spatial-plane-cover-fallback"
                  style={{
                    background: `radial-gradient(circle at 28% 24%, rgba(${palette.beatAccent.join(',')}, 0.55), rgba(${palette.mistPrimary.join(',')}, 0.85) 62%, rgba(${palette.mistSecondary.join(',')}, 0.95))`,
                  }}
                >
                  <Disc3 size={76} strokeWidth={1.2} />
                  <span className="spatial-plane-cover-mono">{track.title.slice(0, 1) || 'L'}</span>
                </div>
              )}
              <div className="spatial-plane-cover-sheen" aria-hidden="true" />
            </div>
          </div>

          <div className="spatial-plane-meta">
            <div className="spatial-plane-title-row">
              <h1 className="spatial-plane-title" title={track.title}>
                {track.title}
              </h1>
              {shortQuality && <span className="spatial-plane-badge">{shortQuality}</span>}
            </div>
            <div
              className="spatial-plane-artist"
              title={showSubtitleAlbum ? `${track.artist} · ${track.album}` : track.artist}
            >
              <span>{track.artist || '未知歌手'}</span>
              {showSubtitleAlbum && <span className="spatial-plane-album"> · {track.album}</span>}
            </div>
          </div>
        </div>

        {/* Right 3D Lyric Plane: Neatly Aligned Multi-Line Lyrics with Top/Bottom Opacity Fade Mask */}
        <div className="spatial-plane-right">
          <div
            className="spatial-plane-mask"
            ref={maskRef}
            onWheel={handleWheel}
          >
            {lines.length === 0 ? (
              <div className="spatial-plane-empty">
                <div className="spatial-plane-empty-title">纯音乐 · 请欣赏</div>
                <div className="spatial-plane-empty-sub">当前曲目暂无同步歌词</div>
              </div>
            ) : (
              <div className="spatial-plane-track" ref={trackRef}>
                {lines.map((line, idx) => {
                  const isActive = idx === activeIndex;
                  const dist = activeIndex >= 0 ? Math.abs(idx - activeIndex) : idx;
                  const depthClass = isActive
                    ? 'is-active'
                    : dist === 1
                    ? 'is-near-1'
                    : dist === 2
                    ? 'is-near-2'
                    : 'is-far';
                  const isPast = activeIndex >= 0 && idx < activeIndex;

                  return (
                    <button
                      key={line.id}
                      type="button"
                      ref={(el) => {
                        lineRefs.current[idx] = el;
                      }}
                      className={`spatial-plane-line ${depthClass} ${isPast ? 'is-past' : ''}`}
                      style={{
                        fontSize: `${lineFontSize}px`,
                        letterSpacing: `${(settings.letterSpacing * 0.6).toFixed(3)}em`,
                        fontWeight: isActive ? activeFontWeight : baseFontWeight,
                        textShadow:
                          isActive && settings.lyricRevealMode !== 'line' ? 'none' : lineTextShadow,
                      }}
                      onClick={(e) => handleLineClick(line.startTime, e)}
                    >
                      {isActive && settings.lyricRevealMode !== 'line' ? (
                        <span
                          className="spatial-plane-active-tokens"
                          style={{
                            filter: activeTokenFilter !== 'none' ? activeTokenFilter : undefined,
                          }}
                        >
                          {activeTokens.map((tk, ti) => (
                            <span
                              key={`${line.id}_tk_${ti}`}
                              ref={(el) => {
                                tokenRefs.current[ti] = el;
                              }}
                              className="spatial-plane-token"
                            >
                              {tk.text}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span
                          className={
                            isActive ? 'spatial-plane-line-whole-active' : 'spatial-plane-line-text'
                          }
                        >
                          {line.text}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
