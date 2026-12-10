import React, { useEffect, useMemo, useRef } from 'react';
import {
  IslandStage,
  LyricLine,
  LyricTransitionStyle,
  PaletteColors,
  Track,
  TweakSettings,
} from '../types';
import { deriveAutoTailEcho, detectSmartEcho } from '../utils/lrcParser';
import { ShotPlan } from '../utils/cameraChoreography';
import { audioEngine } from '../audio/audioEngine';

interface LyricStageProps {
  lines: LyricLine[];
  activeIndex: number;
  currentTime: number;
  audioTimeRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  settings: TweakSettings;
  palette: PaletteColors;
  islandStage: IslandStage;
  track: Track;
  shotPlan: ShotPlan;
  worldLayerRef: React.RefObject<HTMLDivElement | null>;
}

interface CharUnit {
  text: string;
  startTime: number;
  endTime: number;
}

const IS_LATIN_LINE_RE = /^[a-zA-Z0-9\s,'".!?()-]+$/;

function splitLineToChars(line: LyricLine, staggerSec: number): CharUnit[] {
  if (line.words && line.words.length > 0) {
    const units: CharUnit[] = [];
    for (const w of line.words) {
      const chars = Array.from(w.text);
      const wordDur = Math.max(0.06, w.endTime - w.startTime);
      const perChar = wordDur / Math.max(1, chars.length);
      chars.forEach((ch, idx) => {
        const st = w.startTime + idx * perChar;
        units.push({
          text: ch,
          startTime: st,
          endTime: st + Math.max(0.055, perChar),
        });
      });
    }
    return units;
  }

  const isLatin = IS_LATIN_LINE_RE.test(line.text.trim());
  const chars = Array.from(line.text);
  const lineDur = Math.max(0.65, line.endTime - line.startTime);
  const sungWindow = Math.min(lineDur * 0.78, Math.max(0.45, lineDur - 0.35));

  const weights = chars.map((ch) => {
    if (/[，。,.!?;:、]/.test(ch)) return 1.85;
    if (ch === ' ') return 0.55;
    return isLatin ? 0.52 : 1.0;
  });
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));
  const rawTotal = totalWeight * staggerSec;
  const scale = rawTotal > sungWindow ? sungWindow / rawTotal : 1.0;

  let cursor = line.startTime;
  return chars.map((ch, idx) => {
    const dur = Math.max(0.045, weights[idx] * staggerSec * scale);
    const u: CharUnit = { text: ch, startTime: cursor, endTime: cursor + dur };
    cursor += dur;
    return u;
  });
}

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function easeOutQuart(x: number): number {
  const c = clamp01(x);
  return 1 - Math.pow(1 - c, 4);
}

function easeOutQuint(x: number): number {
  const c = clamp01(x);
  return 1 - Math.pow(1 - c, 5);
}

function easeOutBack(x: number): number {
  const c = clamp01(x);
  const c1 = 1.42;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

function easeInOutSine(x: number): number {
  const c = clamp01(x);
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function getFontFamily(style: TweakSettings['fontStyle'], isLatin: boolean): string {
  if (style === 'editorial_serif' || (style === 'minimal_sans' && isLatin)) {
    return '"Georgia", "Times New Roman", "Noto Serif SC", "Songti SC", "STSong", serif';
  }
  if (style === 'ultra_light') {
    return '"PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI Light", "Microsoft YaHei", sans-serif';
  }
  return '"PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif';
}

interface EntryModel {
  key: string;
  idx: number;
  line: LyricLine;
  mode: 'active' | 'exiting';
  chars: CharUnit[];
  isLatin: boolean;
  resolvedEcho: string;
  echoStart: number;
  echoEnd: number;
  echoAngle: number;
  echoDir: 1 | -1;
}

interface TransitionValues {
  opacity: number;
  tx: number;
  ty: number;
  tz: number;
  rotY: number;
  skewX: number;
  scale: number;
  blur: number;
}

function computeEnterStyle(
  rawP: number,
  style: LyricTransitionStyle,
  enterBlur: number,
  enterLift: number,
  depth: number
): TransitionValues {
  const p = clamp01(rawP);
  const f = easeOutQuint(p);
  const o = easeOutQuart(Math.min(1, p * 1.65));

  switch (style) {
    case 'spatial_zoom':
      return {
        opacity: o,
        tx: 0,
        ty: (1 - f) * enterLift * 0.55,
        tz: -(1 - f) * 210 * Math.max(0.45, depth),
        rotY: (1 - f) * -14 * Math.max(0.4, depth),
        skewX: 0,
        scale: 0.92 + 0.08 * f,
        blur: (1 - f) * enterBlur * 0.95,
      };
    case 'ink_sweep':
      return {
        opacity: o,
        tx: (1 - f) * 28,
        ty: (1 - f) * enterLift * 0.25,
        tz: -(1 - f) * 42 * depth,
        rotY: 0,
        skewX: (1 - f) * -7.5,
        scale: 0.97 + 0.03 * f,
        blur: (1 - f) * enterBlur * 0.72,
      };
    case 'cinema_fade':
      return {
        opacity: easeInOutSine(p),
        tx: 0,
        ty: (1 - f) * 3.5,
        tz: -(1 - f) * 24 * depth,
        rotY: 0,
        skewX: 0,
        scale: 0.975 + 0.025 * f,
        blur: (1 - f) * Math.min(6, enterBlur * 0.45),
      };
    case 'float_scale': {
      const spring = easeOutBack(p);
      return {
        opacity: o,
        tx: 0,
        ty: (1 - spring) * (enterLift + 7),
        tz: -(1 - f) * 58 * depth,
        rotY: 0,
        skewX: 0,
        scale: 0.8 + 0.2 * spring,
        blur: (1 - f) * enterBlur * 0.52,
      };
    }
    case 'mist_rise':
    default:
      return {
        opacity: o,
        tx: 0,
        ty: (1 - f) * enterLift,
        tz: -(1 - f) * 84 * depth,
        rotY: (1 - f) * -8 * depth,
        skewX: 0,
        scale: 0.96 + 0.04 * f,
        blur: (1 - f) * enterBlur,
      };
  }
}

function computeExitStyle(
  exitRaw: number,
  style: LyricTransitionStyle,
  exitBlur: number,
  exitDrift: number,
  depth: number
): TransitionValues {
  const e = easeInOutSine(clamp01(exitRaw));
  const op = Math.max(0, 1 - Math.pow(e, 1.08));

  switch (style) {
    case 'spatial_zoom':
      return {
        opacity: op,
        tx: 0,
        ty: -e * exitDrift * 0.65,
        tz: e * 225 * Math.max(0.45, depth),
        rotY: e * 8 * depth,
        skewX: 0,
        scale: 1 + e * 0.04,
        blur: e * exitBlur * 1.15,
      };
    case 'ink_sweep':
      return {
        opacity: op,
        tx: -e * 34,
        ty: -e * exitDrift * 0.3,
        tz: e * 55 * depth,
        rotY: 0,
        skewX: e * 5.5,
        scale: 1,
        blur: e * exitBlur * 0.85,
      };
    case 'cinema_fade':
      return {
        opacity: op,
        tx: 0,
        ty: -e * 4,
        tz: e * 32 * depth,
        rotY: 0,
        skewX: 0,
        scale: 1 + e * 0.025,
        blur: e * Math.min(7, exitBlur * 0.5),
      };
    case 'float_scale':
      return {
        opacity: op,
        tx: 0,
        ty: -e * (exitDrift + 10),
        tz: e * 90 * depth,
        rotY: 0,
        skewX: 0,
        scale: 1 - e * 0.09,
        blur: e * exitBlur * 0.68,
      };
    case 'mist_rise':
    default:
      return {
        opacity: op,
        tx: 0,
        ty: -e * exitDrift,
        tz: e * 135 * depth,
        rotY: 0,
        skewX: 0,
        scale: 1,
        blur: e * exitBlur,
      };
  }
}

export const LyricStage: React.FC<LyricStageProps> = ({
  lines,
  activeIndex,
  currentTime,
  audioTimeRef,
  isPlaying,
  settings,
  palette,
  islandStage,
  track,
  shotPlan,
  worldLayerRef,
}) => {
  const exitSec = settings.exitDurationMs / 1000;
  const staggerSec = settings.charStaggerMs / 1000;

  const entries = useMemo<EntryModel[]>(() => {
    const adjusted = currentTime + settings.lyricOffsetMs / 1000;
    const out: EntryModel[] = [];

    const makeEntry = (idx: number, mode: 'active' | 'exiting'): EntryModel => {
      const line = lines[idx];
      const chars = splitLineToChars(line, staggerSec);
      const isLatin = IS_LATIN_LINE_RE.test(line.text.trim());
      const wp = shotPlan.waypoints[idx];

      let resolvedEcho = '';
      let echoStart = line.startTime;
      let echoEnd = line.endTime;

      if (settings.echoMode !== 'off' && islandStage === 'hidden') {
        if (settings.echoMode === 'smart') {
          // Precision musical cue: triggers ONLY on explicit ad-libs, reduplicated words (叠词), or sustained notes (拉长音)!
          const cue = detectSmartEcho(line, chars);
          if (cue) {
            resolvedEcho = cue.text;
            echoStart = cue.startTime;
            echoEnd = cue.endTime;
          }
        } else if (settings.echoMode === 'explicit') {
          if (line.echoText) {
            const cue = detectSmartEcho(line, chars);
            resolvedEcho = cue?.text ?? line.echoText;
            echoStart = cue?.startTime ?? (line.echoStartTime ?? line.startTime + (line.endTime - line.startTime) * 0.56);
            echoEnd = cue?.endTime ?? (line.echoEndTime ?? line.endTime + exitSec * 0.22);
          }
        } else if (settings.echoMode === 'always') {
          const cue = detectSmartEcho(line, chars);
          if (cue) {
            resolvedEcho = cue.text;
            echoStart = cue.startTime;
            echoEnd = cue.endTime;
          } else {
            resolvedEcho = deriveAutoTailEcho(line.text);
            const anchorIdx = Math.max(0, chars.length - 2);
            echoStart = chars[anchorIdx]?.startTime ?? line.startTime + (line.endTime - line.startTime) * 0.6;
            echoEnd = Math.max(echoStart + 1.25, line.endTime + exitSec * 0.22);
          }
        }
      }

      return {
        key: `${line.id}-${mode}`,
        idx,
        line,
        mode,
        chars,
        isLatin,
        resolvedEcho,
        echoStart,
        echoEnd,
        echoAngle: wp?.echoAngle ?? 3.4,
        echoDir: wp?.echoDir ?? 1,
      };
    };

    const prevIdx =
      activeIndex > 0
        ? activeIndex - 1
        : activeIndex === -1
        ? lines.findIndex((l) => adjusted > l.endTime && adjusted - l.endTime <= exitSec * 0.95)
        : -1;

    if (prevIdx >= 0 && lines[prevIdx]) {
      const sinceEnd = adjusted - lines[prevIdx].endTime;
      if (sinceEnd >= -0.08 && sinceEnd <= exitSec * 0.95) {
        out.push(makeEntry(prevIdx, 'exiting'));
      }
    }

    if (activeIndex >= 0 && lines[activeIndex]) {
      out.push(makeEntry(activeIndex, 'active'));
    }

    return out;
  }, [
    lines,
    activeIndex,
    Math.floor(currentTime * 4),
    settings.lyricOffsetMs,
    settings.echoMode,
    staggerSec,
    exitSec,
    islandStage,
    shotPlan,
  ]);

  const lineElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const echoElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const charElsRef = useRef<Map<string, HTMLSpanElement[]>>(new Map());
  // Dirty-state cache so already-settled characters do ZERO DOM mutations per frame!
  const charStateCacheRef = useRef<WeakMap<HTMLSpanElement, string>>(new WeakMap());

  const entriesRef = useRef(entries);
  const settingsRef = useRef(settings);
  const paletteRef = useRef(palette);
  entriesRef.current = entries;
  settingsRef.current = settings;
  paletteRef.current = palette;

  useEffect(() => {
    let rafId = 0;

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) return;

      const st = settingsRef.current;
      const pal = paletteRef.current;
      const adjustedTime = audioTimeRef.current + st.lyricOffsetMs / 1000;
      const depth = Math.max(0, st.spatialDepth);
      const enterSec = Math.max(0.14, st.charEnterDurationMs / 1000);
      const exitDur = Math.max(0.18, st.exitDurationMs / 1000);
      const revealMode = st.lyricRevealMode;
      const transStyle = st.lyricTransition;
      const { beatPulse } = audioEngine.sample();
      const cache = charStateCacheRef.current;

      const preRoll = 0.032;

      for (const entry of entriesRef.current) {
        const lineEl = lineElsRef.current.get(entry.key);
        const charEls = charElsRef.current.get(entry.key) || [];
        const echoEl = echoElsRef.current.get(entry.key);

        let exitRaw = 0;
        if (entry.mode === 'exiting') {
          const sinceEnd = Math.max(0, adjustedTime - entry.line.endTime);
          exitRaw = clamp01(0.42 + (sinceEnd / (exitDur * 0.78)) * 0.58);
        } else {
          const timeUntilEnd = entry.line.endTime - adjustedTime;
          const preWin = exitDur * 0.36;
          if (timeUntilEnd < preWin) {
            exitRaw = clamp01(1 - timeUntilEnd / preWin) * 0.42;
          }
        }

        const exitVals = computeExitStyle(exitRaw, transStyle, st.exitBlurPx, st.exitDriftPx, depth);
        const beatBreath = entry.mode === 'active' ? beatPulse * 0.009 : 0;

        // ZERO letterSpacing mutation here -> eliminates CSS layout reflow every frame!
        if (lineEl) {
          if (revealMode === 'line' || revealMode === 'karaoke') {
            const lineEnterDur = Math.max(0.28, enterSec * 1.25);
            const lineEnterP = clamp01((adjustedTime - entry.line.startTime + preRoll * 1.8) / lineEnterDur);
            const enterVals = computeEnterStyle(lineEnterP, transStyle, st.enterBlurPx, st.enterLiftPx, depth);

            const opacity = enterVals.opacity * exitVals.opacity;
            const tx = enterVals.tx + exitVals.tx;
            const ty = enterVals.ty + exitVals.ty;
            const tz = enterVals.tz + exitVals.tz;
            const rotY = enterVals.rotY + exitVals.rotY;
            const skewX = enterVals.skewX + exitVals.skewX;
            const sc = enterVals.scale * exitVals.scale * (1 + beatBreath);
            const blur = enterVals.blur + exitVals.blur;

            lineEl.style.opacity = opacity.toFixed(3);
            lineEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, ${tz.toFixed(1)}px) rotateY(${rotY.toFixed(2)}deg) skewX(${skewX.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
            lineEl.style.filter = blur > 0.25 ? `blur(${blur.toFixed(1)}px)` : 'none';
          } else {
            const sc = exitVals.scale * (1 + beatBreath);
            lineEl.style.opacity = exitVals.opacity.toFixed(3);
            lineEl.style.transform = `translate3d(${exitVals.tx.toFixed(2)}px, ${exitVals.ty.toFixed(2)}px, ${exitVals.tz.toFixed(1)}px) rotateY(${exitVals.rotY.toFixed(2)}deg) skewX(${exitVals.skewX.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
            lineEl.style.filter = exitVals.blur > 0.25 ? `blur(${exitVals.blur.toFixed(1)}px)` : 'none';
          }
        }

        // Per-character GPU-composited engine with settled-state caching!
        for (let i = 0; i < entry.chars.length; i++) {
          const el = charEls[i];
          if (!el) continue;
          const unit = entry.chars[i];

          if (revealMode === 'line') {
            const sig = `line:${pal.inkPrimary}`;
            if (cache.get(el) !== sig) {
              el.style.opacity = '1';
              el.style.transform = 'none';
              el.style.filter = 'none';
              el.style.backgroundImage = 'none';
              el.style.webkitTextFillColor = '';
              el.style.color = pal.inkPrimary;
              cache.set(el, sig);
            }
            continue;
          }

          const charDur = Math.max(0.065, unit.endTime - unit.startTime);

          if (revealMode === 'karaoke') {
            const sweepP = clamp01((adjustedTime - unit.startTime + preRoll * 0.5) / charDur);
            const isPast = adjustedTime > unit.endTime + 0.22;
            const isFuture = adjustedTime < unit.startTime - 0.06;

            if (isPast) {
              const sig = `k-done:${pal.inkPrimary}`;
              if (cache.get(el) !== sig) {
                el.style.opacity = '1';
                el.style.filter = 'none';
                el.style.backgroundImage = 'none';
                el.style.webkitTextFillColor = '';
                el.style.color = pal.inkPrimary;
                el.style.transform = 'translate3d(0px, -1px, 0px)';
                cache.set(el, sig);
              }
              continue;
            }
            if (isFuture) {
              const dimCol = pal.isDark ? 'rgba(242, 246, 255, 0.28)' : 'rgba(20, 24, 30, 0.24)';
              const sig = `k-wait:${dimCol}`;
              if (cache.get(el) !== sig) {
                el.style.opacity = '1';
                el.style.filter = 'none';
                el.style.backgroundImage = 'none';
                el.style.webkitTextFillColor = '';
                el.style.color = dimCol;
                el.style.transform = 'none';
                cache.set(el, sig);
              }
              continue;
            }

            const activeEnv = Math.sin(clamp01((adjustedTime - unit.startTime + 0.02) / (charDur + 0.18)) * Math.PI);
            const pct = (sweepP * 100).toFixed(1);
            const liftY = -activeEnv * 3.4 - sweepP * 1.0;
            const popZ = activeEnv * 22 * depth;
            const sc = 1 + activeEnv * 0.045;
            const dimCol = pal.isDark ? 'rgba(242, 246, 255, 0.28)' : 'rgba(20, 24, 30, 0.24)';

            el.style.opacity = '1';
            el.style.filter = 'none';
            el.style.backgroundImage = `linear-gradient(90deg, ${pal.inkPrimary} ${pct}%, ${dimCol} ${pct}%)`;
            el.style.backgroundClip = 'text';
            el.style.webkitBackgroundClip = 'text';
            el.style.webkitTextFillColor = 'transparent';
            el.style.transform = `translate3d(0px, ${liftY.toFixed(2)}px, ${popZ.toFixed(1)}px) scale(${sc.toFixed(4)})`;
            cache.delete(el);
          } else {
            const rawP = (adjustedTime - unit.startTime + preRoll) / enterSec;
            const isSinging = adjustedTime >= unit.startTime - 0.02 && adjustedTime <= unit.endTime + 0.14;

            if (rawP <= 0) {
              const sig = 'c-hide';
              if (cache.get(el) !== sig) {
                el.style.opacity = '0';
                el.style.filter = 'none';
                cache.set(el, sig);
              }
              continue;
            }
            if (rawP >= 1 && !isSinging) {
              const sig = `c-done:${pal.inkPrimary}`;
              if (cache.get(el) !== sig) {
                el.style.backgroundImage = 'none';
                el.style.webkitTextFillColor = '';
                el.style.color = pal.inkPrimary;
                el.style.opacity = '1';
                el.style.transform = 'none';
                el.style.filter = 'none';
                cache.set(el, sig);
              }
              continue;
            }

            const cv = computeEnterStyle(rawP, transStyle, st.enterBlurPx, st.enterLiftPx, depth);
            const sylP = clamp01((adjustedTime - unit.startTime) / charDur);
            const sylLift = isSinging ? Math.sin(sylP * Math.PI) * 2.4 : 0;
            const sylScale = isSinging ? 1 + Math.sin(sylP * Math.PI) * 0.032 : 1;

            el.style.backgroundImage = 'none';
            el.style.webkitTextFillColor = '';
            el.style.color = pal.inkPrimary;
            el.style.opacity = cv.opacity.toFixed(3);
            el.style.transform = `translate3d(${cv.tx.toFixed(2)}px, ${(cv.ty - sylLift).toFixed(2)}px, ${cv.tz.toFixed(1)}px) rotateY(${cv.rotY.toFixed(2)}deg) skewX(${cv.skewX.toFixed(2)}deg) scale(${(cv.scale * sylScale).toFixed(4)})`;
            el.style.filter = cv.blur > 0.35 ? `blur(${cv.blur.toFixed(1)}px)` : 'none';
            cache.delete(el);
          }
        }

        if (echoEl && entry.resolvedEcho) {
          const echoDur = Math.max(0.7, entry.echoEnd - entry.echoStart);
          const echoRaw = (adjustedTime - entry.echoStart) / echoDur;
          if (echoRaw > 0 && echoRaw < 1) {
            const fadeIn = Math.min(1, echoRaw / 0.14);
            const fadeOut = Math.min(1, (1 - echoRaw) / 0.24);
            const beatLift = 1 + beatPulse * 0.24;
            const echoAlpha = Math.min(
              0.6,
              easeOutQuint(fadeIn) * easeOutQuart(fadeOut) * st.echoOpacity * beatLift
            );
            const sweepT = easeInOutSine(echoRaw);
            const driftX = (-145 + sweepT * 285) * entry.echoDir;
            const driftY = 14 + Math.sin(echoRaw * Math.PI) * 9;
            const echoZ = -(270 + (1 - Math.sin(echoRaw * Math.PI)) * 65) * depth;
            const zCompensate = 1 + 0.27 * depth;
            const echoScale = zCompensate * (1 + beatPulse * 0.025);
            const blurAmt = st.echoBlurPx + (1 - Math.min(fadeIn, fadeOut)) * 5.0;

            echoEl.style.opacity = echoAlpha.toFixed(3);
            echoEl.style.filter = blurAmt > 0.3 ? `blur(${blurAmt.toFixed(1)}px)` : 'none';
            echoEl.style.transform = `translate3d(${driftX.toFixed(1)}px, ${driftY.toFixed(1)}px, ${echoZ.toFixed(1)}px) rotate(${entry.echoAngle.toFixed(2)}deg) scale(${echoScale.toFixed(4)})`;
          } else if (echoEl.style.opacity !== '0') {
            echoEl.style.opacity = '0';
          }
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [audioTimeRef]);

  const fontWeight = settings.fontStyle === 'ultra_light' ? 300 : 400;
  const shiftClass =
    islandStage === 'hidden'
      ? 'lyric-stage-center'
      : islandStage === 'pill'
      ? 'lyric-stage-below-pill'
      : 'lyric-stage-below-card';

  const hasLyrics = lines.length > 0;
  const showIdleCoverTitle =
    !hasLyrics || (entries.length === 0 && !isPlaying && currentTime < 0.25);
  const useWorldCamera = settings.cameraMode !== 'static' && islandStage === 'hidden';
  const depth = Math.max(0.2, settings.spatialDepth);

  const textShadow = palette.isDark
    ? '0 10px 34px rgba(0, 0, 0, 0.56), 0 0 24px rgba(155, 222, 248, 0.12)'
    : '0 8px 26px rgba(18, 32, 42, 0.08), 0 2px 14px rgba(255, 255, 255, 0.88)';

  return (
    <div className={`lyric-stage ${shiftClass}`}>
      {!showIdleCoverTitle ? (
        <div ref={worldLayerRef} className="lyric-world-layer">
          {entries.map((entry) => {
            const fontFamily = getFontFamily(settings.fontStyle, entry.isLatin);
            const wp = shotPlan.waypoints[entry.idx];
            const wx = useWorldCamera && wp ? wp.x : 0;
            const wy = useWorldCamera && wp ? wp.y : 0;
            // Exact CSS 3D Z match with cameraChoreography so spatial_warp flies cleanly through each lyric plane!
            const wz = useWorldCamera && wp ? wp.z * depth : 0;
            const wRot = useWorldCamera && wp ? wp.rot : 0;
            const baseTracking = entry.isLatin
              ? Math.max(0.01, settings.letterSpacing * 0.4)
              : settings.letterSpacing;

            return (
              <div
                key={entry.key}
                className="lyric-world-anchor"
                style={{
                  transform: `translate3d(${wx.toFixed(1)}px, ${wy.toFixed(1)}px, ${wz.toFixed(1)}px) rotate(${wRot.toFixed(2)}deg)`,
                }}
              >
                {entry.resolvedEcho && (
                  <div
                    ref={(el) => {
                      if (el) echoElsRef.current.set(entry.key, el);
                      else echoElsRef.current.delete(entry.key);
                    }}
                    className="lyric-tail-echo"
                    aria-hidden="true"
                    style={{
                      color: palette.inkPrimary,
                      fontFamily,
                      fontSize: `${Math.round(
                        settings.fontSize *
                          settings.echoScale *
                          (entry.resolvedEcho.length > 10
                            ? Math.max(0.68, 1 - (entry.resolvedEcho.length - 10) * 0.022)
                            : 1)
                      )}px`,
                      letterSpacing: `${(baseTracking + 0.05).toFixed(3)}em`,
                      opacity: 0,
                    }}
                  >
                    {entry.resolvedEcho}
                  </div>
                )}

                <div
                  ref={(el) => {
                    if (el) lineElsRef.current.set(entry.key, el);
                    else lineElsRef.current.delete(entry.key);
                  }}
                  className="lyric-line"
                  style={{
                    color: palette.inkPrimary,
                    fontSize: `${entry.isLatin ? Math.round(settings.fontSize * 0.88) : settings.fontSize}px`,
                    letterSpacing: `${baseTracking.toFixed(3)}em`,
                    fontFamily,
                    fontWeight,
                    textShadow,
                  }}
                >
                  {entry.chars.map((unit, cIdx) => (
                    <span
                      key={cIdx}
                      ref={(el) => {
                        let arr = charElsRef.current.get(entry.key);
                        if (!arr) {
                          arr = [];
                          charElsRef.current.set(entry.key, arr);
                        }
                        if (el) arr[cIdx] = el;
                      }}
                      className="lyric-char"
                    >
                      {unit.text === ' ' ? '\u00A0' : unit.text}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className="lyric-empty-title"
          style={{
            color: palette.inkPrimary,
            fontFamily: getFontFamily(settings.fontStyle, false),
            opacity: islandStage === 'hidden' ? 0.92 : 0,
            textShadow,
          }}
        >
          <div className="lyric-empty-song" style={{ fontSize: `${Math.round(settings.fontSize * 0.88)}px` }}>
            {track.title}
          </div>
          <div className="lyric-empty-artist" style={{ color: palette.inkMuted }}>
            {track.artist}
          </div>
        </div>
      )}
    </div>
  );
};
