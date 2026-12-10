import React, { useEffect, useRef } from 'react';
import { PaletteColors, TweakSettings } from '../types';
import { audioEngine } from '../audio/audioEngine';

interface WaveformCanvasProps {
  palette: PaletteColors;
  settings: TweakSettings;
  stageScale: number;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  palette,
  settings,
  stageScale,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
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

    let cssW = canvas.clientWidth || 420;
    let cssH = canvas.clientHeight || 78;
    let curDpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const applySize = (w: number, h: number) => {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      curDpr = Math.min(window.devicePixelRatio || 1, 1.5);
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
    const pointCount = 132;
    const displayBuffer = new Float32Array(pointCount);
    const trailBuffer = new Float32Array(pointCount);

    const render = () => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) return;

      const w = cssW;
      const h = cssH;

      ctx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const st = settingsRef.current;
      const pal = paletteRef.current;
      const sc = scaleRef.current;

      if (!st.showWaveform) return;

      const { timeDomain, frequency, beatPulse, isPlaying } = audioEngine.sample();
      const centerY = h * 0.5;
      const maxAmp = h * 0.44;
      const sens = st.waveformSensitivity;
      const strokeW = st.waveformThickness * (0.88 + sc * 0.14);

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (st.waveformStyle === 'bars') {
        const barCount = 54;
        const gap = w / barCount;
        const barWidth = Math.max(1.4, strokeW * 1.15);
        ctx.fillStyle = pal.waveColor;

        for (let i = 0; i < barCount; i++) {
          const u = i / (barCount - 1);
          const mirrorU = Math.abs(u - 0.5) * 2;
          const bin = Math.min(frequency.length - 1, Math.floor(Math.pow(mirrorU, 1.35) * 90));
          const raw = isPlaying ? frequency[bin] / 255 : 0;
          const env = Math.sin(u * Math.PI);
          const height = Math.max(1.8, raw * maxAmp * 1.55 * sens * Math.pow(env, 0.72));
          const x = i * gap + gap * 0.5;

          ctx.globalAlpha = 0.22 + 0.68 * Math.pow(env, 0.55);
          ctx.beginPath();
          ctx.roundRect(x - barWidth * 0.5, centerY - height * 0.5, barWidth, height, barWidth * 0.5);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        return;
      }

      const srcLen = timeDomain.length;
      for (let i = 0; i < pointCount; i++) {
        const u = i / (pointCount - 1);
        const srcIdx = Math.min(srcLen - 1, Math.floor(u * (srcLen * 0.75)));
        let raw = isPlaying ? timeDomain[srcIdx] : 0;

        if (st.waveformStyle === 'needle') {
          const sign = raw >= 0 ? 1 : -1;
          const shaped = sign * Math.pow(Math.min(1.4, Math.abs(raw) * 2.85 * sens), 1.18);
          const windowEnv = Math.pow(Math.sin(u * Math.PI), 1.42);
          const naturalTilt = 0.78 + 0.34 * Math.exp(-Math.pow((u - 0.36) / 0.28, 2));
          raw = shaped * windowEnv * naturalTilt;
          const blend = Math.abs(raw) > Math.abs(displayBuffer[i]) ? 0.64 : 0.36;
          displayBuffer[i] += (raw - displayBuffer[i]) * blend;
        } else {
          const windowEnv = Math.pow(Math.sin(u * Math.PI), 1.6);
          raw = raw * 1.65 * sens * windowEnv;
          displayBuffer[i] += (raw - displayBuffer[i]) * 0.22;
        }
        trailBuffer[i] += (displayBuffer[i] - trailBuffer[i]) * 0.18;
      }

      const drawCurve = (buf: Float32Array, ampScale: number, smoothQuad: boolean) => {
        ctx.beginPath();
        for (let i = 0; i < pointCount; i++) {
          const x = (i / (pointCount - 1)) * w;
          const y = centerY + Math.tanh(buf[i] * 1.15) * maxAmp * ampScale;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else if (smoothQuad) {
            const px = ((i - 1) / (pointCount - 1)) * w;
            const py = centerY + Math.tanh(buf[i - 1] * 1.15) * maxAmp * ampScale;
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      };

      const isSilk = st.waveformStyle === 'silk';
      const [br, bg, bb] = pal.beatAccent;

      ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${(0.18 + beatPulse * 0.22).toFixed(3)})`;
      ctx.lineWidth = strokeW * 4.2;
      drawCurve(trailBuffer, 0.96, true);

      ctx.strokeStyle = pal.waveColor;
      ctx.globalAlpha = 0.2;
      ctx.lineWidth = Math.max(0.75, strokeW * 0.8);
      drawCurve(trailBuffer, -0.52, true);

      ctx.globalAlpha = 0.88;
      ctx.lineWidth = strokeW;
      drawCurve(displayBuffer, 1.0, isSilk);
      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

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
