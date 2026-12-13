import React, { useEffect, useRef } from 'react';
import { useStageFrameDue } from '../utils/splashTiming';
import { PaletteColors, TweakSettings } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { waterStillness } from '../utils/waterStage';

interface WaveformCanvasProps {
  palette: PaletteColors;
  settings: TweakSettings;
  stageScale: number;
}

/**
 * Draw a crisp, high-precision acoustic needle trace (sharp transient peaks).
 */
function traceNeedleWave(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  count: number,
  w: number,
  centerY: number,
  maxAmp: number,
  ampScale: number
): void {
  if (count < 2) return;
  const stepX = w / (count - 1);
  const yAt = (idx: number) => centerY + Math.tanh(buf[idx] * 1.18) * maxAmp * ampScale;

  ctx.beginPath();
  ctx.moveTo(0, yAt(0));
  for (let i = 1; i < count; i++) {
    ctx.lineTo(i * stepX, yAt(i));
  }
  ctx.stroke();
}

/**
 * Draw a C1-smooth quadratic midpoint spline through normalized buffer values.
 */
function traceSmoothWave(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  count: number,
  w: number,
  centerY: number,
  maxAmp: number,
  ampScale: number
): void {
  if (count < 2) return;
  const stepX = w / (count - 1);
  const yAt = (idx: number) => centerY + Math.tanh(buf[idx] * 1.08) * maxAmp * ampScale;

  ctx.beginPath();
  ctx.moveTo(0, yAt(0));

  for (let i = 1; i < count - 1; i++) {
    const x0 = i * stepX;
    const y0 = yAt(i);
    const x1 = (i + 1) * stepX;
    const y1 = yAt(i + 1);
    ctx.quadraticCurveTo(x0, y0, (x0 + x1) * 0.5, (y0 + y1) * 0.5);
  }

  ctx.lineTo(w, yAt(count - 1));
  ctx.stroke();
}

/**
 * Create a horizontal fade-out gradient so both ends dissolve seamlessly into the stage.
 */
function createEdgeFadeStroke(
  ctx: CanvasRenderingContext2D,
  w: number,
  r: number,
  g: number,
  b: number,
  centerAlpha: number,
  edgeAlpha = 0
): CanvasGradient {
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${edgeAlpha.toFixed(3)})`);
  grad.addColorStop(0.14, `rgba(${r}, ${g}, ${b}, ${(centerAlpha * 0.72).toFixed(3)})`);
  grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${centerAlpha.toFixed(3)})`);
  grad.addColorStop(0.86, `rgba(${r}, ${g}, ${b}, ${(centerAlpha * 0.72).toFixed(3)})`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${edgeAlpha.toFixed(3)})`);
  return grad;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  palette,
  settings,
  stageScale,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameDue = useStageFrameDue('waveform');
  const settingsRef = useRef(settings);
  const paletteRef = useRef(palette);
  const scaleRef = useRef(stageScale);

  settingsRef.current = settings;
  paletteRef.current = palette;
  scaleRef.current = stageScale;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let cssW = canvas.clientWidth || 420;
    let cssH = canvas.clientHeight || 78;
    let curDpr = Math.min(window.devicePixelRatio || 1, 2);

    const applySize = (w: number, h: number) => {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      curDpr = Math.min(window.devicePixelRatio || 1, 2);
      const tw = Math.max(1, Math.round(cssW * curDpr));
      const th = Math.max(1, Math.round(cssH * curDpr));
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
    };
    applySize(cssW, cssH);

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) applySize(rect.width, rect.height);
    });
    ro.observe(canvas);

    let rafId = 0;
    let lastNow = performance.now();
    const pointCount = 144;
    const barCount = 56;
    const primaryBuf = new Float32Array(pointCount);
    const echoBuf = new Float32Array(pointCount);
    const smoothBuf = new Float32Array(pointCount);
    const barBuf = new Float32Array(barCount);

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      if (!frameDue(now, lastNow)) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      const tSec = now * 0.001;

      const w = cssW;
      const h = cssH;

      ctx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = settingsRef.current;
      const pal = paletteRef.current;
      const sc = scaleRef.current;

      if (!st.showWaveform) return;

      const audio = audioEngine.sample();
      const { timeDomain, frequency, beatPulse, energy, isPlaying } = audio;
      ctx.globalAlpha = 1 - 0.94 * waterStillness(audio, st, reducedMotion.matches);
      const centerY = h * 0.5;
      const maxAmp = h * 0.41;
      const sens = st.waveformSensitivity;
      const strokeW = Math.max(0.9, st.waveformThickness * (0.85 + sc * 0.14));

      const [br, bg, bb] = pal.beatAccent;
      const isDark = pal.isDark;
      // Luminous jewel tint for dark backgrounds; deeper refined ink accent for light backgrounds
      const ar = isDark ? Math.min(255, Math.round(br + (255 - br) * 0.28)) : Math.max(16, Math.round(br * 0.62));
      const ag = isDark ? Math.min(255, Math.round(bg + (255 - bg) * 0.28)) : Math.max(22, Math.round(bg * 0.62));
      const ab = isDark ? Math.min(255, Math.round(bb + (255 - bb) * 0.28)) : Math.max(28, Math.round(bb * 0.62));

      const cr = isDark ? 244 : 26;
      const cg = isDark ? 248 : 32;
      const cb = isDark ? 255 : 42;

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (st.waveformStyle === 'bars') {
        const gap = w / barCount;
        const barWidth = Math.max(1.6, Math.min(3.2, strokeW * 1.25));
        const attack = 1 - Math.exp(-18 * dt);
        const release = 1 - Math.exp(-7.5 * dt);

        for (let i = 0; i < barCount; i++) {
          const u = i / (barCount - 1);
          const mirrorU = Math.abs(u - 0.5) * 2;
          const bin = Math.min(frequency.length - 1, Math.floor(Math.pow(mirrorU, 1.3) * 86));
          const env = Math.pow(Math.sin(u * Math.PI), 0.92);
          const idleRipple = (0.045 + 0.025 * Math.sin(tSec * 1.8 + u * 6.0)) * env;
          const target = isPlaying
            ? Math.max(idleRipple, (frequency[bin] / 255) * 1.38 * sens * env)
            : idleRipple;

          const rate = target > barBuf[i] ? attack : release;
          barBuf[i] += (target - barBuf[i]) * rate;

          const height = Math.max(2.0, Math.min(h * 0.84, barBuf[i] * maxAmp * 1.35));
          const x = i * gap + gap * 0.5;
          const edgeAlpha = Math.pow(Math.sin(u * Math.PI), 0.7);

          // Soft accent aura behind active bars
          ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, ${(edgeAlpha * (0.18 + beatPulse * 0.22)).toFixed(3)})`;
          ctx.beginPath();
          ctx.roundRect(
            x - barWidth * 0.95,
            centerY - height * 0.52,
            barWidth * 1.9,
            height * 1.04,
            barWidth
          );
          ctx.fill();

          // Crisp inner bar
          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${(edgeAlpha * (isDark ? 0.78 : 0.64)).toFixed(3)})`;
          ctx.beginPath();
          ctx.roundRect(x - barWidth * 0.5, centerY - height * 0.5, barWidth, height, barWidth * 0.5);
          ctx.fill();
        }
        return;
      }

      // Compute wave buffers: crisp transient needle vs. flowing silky harmonic spline
      const srcLen = timeDomain.length;
      const isSilk = st.waveformStyle === 'silk';
      const attackRate = 1 - Math.exp(-(isSilk ? 9.5 : 36) * dt);
      const decayRate = 1 - Math.exp(-(isSilk ? 4.8 : 16) * dt);
      const echoRate = 1 - Math.exp(-(isSilk ? 4.0 : 8.5) * dt);

      for (let i = 0; i < pointCount; i++) {
        const u = i / (pointCount - 1);
        const env = Math.pow(Math.sin(u * Math.PI), isSilk ? 1.45 : 1.75);
        let target = 0;

        if (isPlaying) {
          if (isSilk) {
            // Silk mode: low-frequency fluid wave (uses narrower bass/mid band + harmonic flow)
            const srcPos = u * (srcLen * 0.45);
            const idx0 = Math.min(srcLen - 1, Math.floor(srcPos));
            const idx1 = Math.min(srcLen - 1, idx0 + 1);
            const frac = srcPos - idx0;
            const sample = timeDomain[idx0] * (1 - frac) + timeDomain[idx1] * frac;
            const flow = Math.sin(u * Math.PI * 3.0 - tSec * 2.6) * (0.08 + energy * 0.14);
            target = (sample * 1.45 * sens + flow) * env;
          } else {
            // Needle mode: crisp precision acoustic spikes with natural center asymmetry
            const srcPos = u * (srcLen * 0.88);
            const idx = Math.min(srcLen - 1, Math.floor(srcPos));
            const sample = timeDomain[idx];
            const sign = sample >= 0 ? 1 : -1;
            const shaped = sign * Math.pow(Math.min(1.45, Math.abs(sample) * 2.95 * sens), 1.24);
            const naturalTilt = 0.78 + 0.36 * Math.exp(-Math.pow((u - 0.38) / 0.25, 2));
            target = shaped * env * naturalTilt;
          }
        } else {
          target = isSilk
            ? Math.sin(u * Math.PI * 2.5 + tSec * 1.1) * 0.055 * env
            : Math.sin(u * Math.PI * 6.0 + tSec * 1.6) * 0.022 * env;
        }

        const rate = Math.abs(target) > Math.abs(primaryBuf[i]) ? attackRate : decayRate;
        primaryBuf[i] += (target - primaryBuf[i]) * rate;
        echoBuf[i] += (primaryBuf[i] - echoBuf[i]) * echoRate;
      }

      if (isSilk) {
        // Multi-pass spatial smoothing for ultra-silky flowing water ribbon
        smoothBuf[0] = primaryBuf[0];
        smoothBuf[pointCount - 1] = primaryBuf[pointCount - 1];
        for (let i = 1; i < pointCount - 1; i++) {
          smoothBuf[i] =
            primaryBuf[i - 1] * 0.28 + primaryBuf[i] * 0.44 + primaryBuf[i + 1] * 0.28;
        }

        // Layer 1: Wide soft luminous bloom halo
        ctx.strokeStyle = createEdgeFadeStroke(
          ctx,
          w,
          ar,
          ag,
          ab,
          isDark ? 0.26 + beatPulse * 0.24 : 0.18 + beatPulse * 0.18
        );
        ctx.lineWidth = strokeW * 6.0;
        traceSmoothWave(ctx, echoBuf, pointCount, w, centerY, maxAmp, 0.96);

        // Layer 2: Counter-phase harmonic water ribbon
        ctx.strokeStyle = createEdgeFadeStroke(
          ctx,
          w,
          ar,
          ag,
          ab,
          isDark ? 0.38 + beatPulse * 0.2 : 0.28 + beatPulse * 0.16
        );
        ctx.lineWidth = Math.max(0.9, strokeW * 1.1);
        traceSmoothWave(ctx, echoBuf, pointCount, w, centerY, maxAmp, -0.62);

        // Layer 3: Accent mid-glow aura
        ctx.strokeStyle = createEdgeFadeStroke(
          ctx,
          w,
          ar,
          ag,
          ab,
          isDark ? 0.66 + beatPulse * 0.26 : 0.46 + beatPulse * 0.24
        );
        ctx.lineWidth = strokeW * 2.1;
        traceSmoothWave(ctx, smoothBuf, pointCount, w, centerY, maxAmp, 1.0);

        // Layer 4: Crisp luminous center filament
        ctx.strokeStyle = createEdgeFadeStroke(ctx, w, cr, cg, cb, isDark ? 0.88 : 0.7);
        ctx.lineWidth = Math.max(1.0, strokeW * 0.95);
        traceSmoothWave(ctx, smoothBuf, pointCount, w, centerY, maxAmp, 1.0);
      } else {
        // Needle mode: razor-sharp precision oscilloscope needle + subtle ghost trail
        ctx.strokeStyle = createEdgeFadeStroke(
          ctx,
          w,
          ar,
          ag,
          ab,
          isDark ? 0.2 + beatPulse * 0.22 : 0.14 + beatPulse * 0.16
        );
        ctx.lineWidth = strokeW * 2.8;
        traceNeedleWave(ctx, echoBuf, pointCount, w, centerY, maxAmp, 0.92);

        // Faint mirrored echo needle
        ctx.strokeStyle = createEdgeFadeStroke(
          ctx,
          w,
          ar,
          ag,
          ab,
          isDark ? 0.24 : 0.18
        );
        ctx.lineWidth = Math.max(0.65, strokeW * 0.65);
        traceNeedleWave(ctx, echoBuf, pointCount, w, centerY, maxAmp, -0.45);

        // Razor-crisp primary needle core
        ctx.strokeStyle = createEdgeFadeStroke(ctx, w, cr, cg, cb, isDark ? 0.94 : 0.82);
        ctx.lineWidth = Math.max(0.85, strokeW * 0.82);
        traceNeedleWave(ctx, primaryBuf, pointCount, w, centerY, maxAmp, 1.0);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [frameDue]);

  return (
    <div
      className="waveform-dock"
      style={{
        width: `${settings.waveformWidthPct}%`,
        height: `${Math.round(78 * Math.max(0.9, stageScale))}px`,
      }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="waveform-canvas" />
    </div>
  );
};
