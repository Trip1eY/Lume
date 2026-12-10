import { Track } from '../types';

// Frame-locked (±33ms) against reference video 2 + exact vocal echo window for "还没公映"
export const LYRICS_520HZ = `[ti:五百二十赫兹]
[ar:Capper]
[al:五百二十赫兹]
[00:00.12]<00:00.12>I <00:00.32>wanna <00:00.72>hold <00:01.00>you <00:01.20>body <00:01.44>like <00:01.66>this
[00:03.48]<00:03.48>hold <00:03.78>you <00:04.02>body <00:04.26>like <00:04.52>this
[00:05.42]<00:05.42>这<00:05.60>部<00:05.78>言<00:05.96>情<00:06.16>电<00:06.34>影 ((00:07.30-00:09.28|还没公映))
[00:09.50]<00:09.50>Shawty <00:09.84>like <00:10.04>melody <00:10.34>in <00:10.48>my <00:10.62>head
[00:11.52]<00:11.52>Replay <00:11.88>iffy <00:12.16>in <00:12.34>my <00:12.50>head
[00:13.72]<00:13.72>我<00:13.90>想<00:14.08>留<00:14.26>住<00:14.44>的<00:14.62>画<00:14.80>面
[00:15.82]<00:15.82>把<00:16.02>心<00:16.22>动<00:16.42>拍<00:16.62>成<00:16.80>胶<00:16.98>片
[00:18.24]<00:18.24>Shawty <00:18.54>like <00:18.74>melody <00:19.04>in <00:19.20>my <00:19.34>head
[00:20.16]<00:20.16>Replay <00:20.54>iffy <00:20.84>in <00:21.04>my <00:21.22>head
[00:22.42]<00:22.42>是<00:22.60>最<00:22.78>熟<00:22.96>悉<00:23.16>的<00:23.34>音<00:23.52>乐
[00:24.64]<00:24.64>我<00:24.84>却<00:25.04>不<00:25.24>熟<00:25.44>练<00:25.64>表<00:25.84>演
[00:27.25]
`;

// Frame-locked (±33ms) against reference video 1 (aligned with m4a audio start_time)
export const LYRICS_LIANGNAN = `[ti:两难]
[ar:加木]
[al:两难]
[00:00.00]<00:00.00>想<00:00.16>走<00:00.34>还<00:00.52>是<00:00.70>想<00:00.88>留
[00:02.86]<00:02.86>向<00:03.04>左<00:03.22>还<00:03.40>是<00:03.58>向<00:03.76>右
[00:05.38]<00:05.38>借<00:05.56>口<00:05.74>编<00:05.94>理<00:06.14>由
[00:07.78]<00:07.78>再<00:07.94>次<00:08.10>疑<00:08.26>问<00:08.42>着<00:08.58>祈<00:08.76>求
[00:09.90]<00:09.90>你<00:10.08>到<00:10.26>底<00:10.44>在<00:10.62>为<00:10.80>谁<00:10.98>等<00:11.16>待
[00:12.18]<00:12.18>无<00:12.36>人<00:12.54>为<00:12.72>你<00:12.90>内<00:13.08>心<00:13.26>潮<00:13.44>澎<00:13.62>湃
[00:14.96]<00:14.96>期<00:15.16>待<00:15.36>会<00:15.56>慢<00:15.78>慢<00:16.00>慢<00:16.22>来
[00:17.98]<00:17.98>慢<00:18.18>慢<00:18.38>错<00:18.58>付<00:18.78>一<00:18.98>切<00:19.18>了<00:19.38>断
[00:20.46]<00:20.46>你<00:20.66>到<00:20.86>底<00:21.06>在<00:21.24>为<00:21.42>谁<00:21.60>等<00:21.78>待
[00:23.14]<00:23.14>无<00:23.32>人<00:23.50>为<00:23.68>你<00:23.86>内<00:24.04>心<00:24.22>潮<00:24.40>澎<00:24.58>湃
[00:25.60]<00:25.60>期<00:25.80>待<00:26.00>会<00:26.20>慢<00:26.40>慢<00:26.60>慢<00:26.80>来
[00:28.18]<00:28.18>慢<00:28.38>慢<00:28.58>错<00:28.78>付<00:28.98>一<00:29.18>切 ((00:29.55-00:30.95|错付一切))
[00:31.06]<00:31.06>了<00:31.28>断
[00:33.85]
`;

export const DEMO_LYRICS_LRC = `[ti:微光潮汐]
[ar:Lume Studio]
[al:极简声景 · Demo]
[00:00.40]微风掠过静谧窗台
[00:04.00]光影落在白色纸面
[00:07.60]留白之处听见心跳 ((00:09.20-00:11.00|轻轻回响))
[00:11.20]银线随呼吸轻轻摆动
[00:14.80]无需繁复的喧嚣修饰
[00:18.40]每一字都如水墨晕开
[00:22.00]在清澈的雾气里停留 ((00:23.80-00:25.60|雾气里停留))
[00:25.80]然后慢慢散入风里
[00:28.80]直到旋律渐入尾声
[00:31.20]余韵
[00:34.50]
`;

function createProceduralCoverUrl(): string {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const bg = ctx.createRadialGradient(size * 0.52, size * 0.48, 24, size * 0.5, size * 0.5, size * 0.65);
  bg.addColorStop(0, '#4eaab8');
  bg.addColorStop(0.28, '#235c6a');
  bg.addColorStop(0.58, '#2c2520');
  bg.addColorStop(0.84, '#141110');
  bg.addColorStop(1, '#070809');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const spots: Array<[number, number, number, string]> = [
    [0.24, 0.3, 180, 'rgba(182, 134, 96, 0.34)'],
    [0.74, 0.28, 160, 'rgba(195, 162, 132, 0.25)'],
    [0.34, 0.72, 190, 'rgba(130, 178, 176, 0.26)'],
    [0.68, 0.68, 170, 'rgba(164, 128, 98, 0.28)'],
    [0.5, 0.5, 130, 'rgba(128, 218, 224, 0.35)'],
  ];
  for (const [rx, ry, rad, col] of spots) {
    const g = ctx.createRadialGradient(size * rx, size * ry, 4, size * rx, size * ry, rad);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  ctx.save();
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    const r = 34 + i * 26;
    ctx.arc(size * 0.5, size * 0.5, r, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(218, 246, 250, ${0.34 - i * 0.045})`;
    ctx.lineWidth = i === 0 ? 2.4 : 1.5;
    ctx.stroke();
  }
  ctx.restore();

  const vig = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.28, size * 0.5, size * 0.5, size * 0.62);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.68)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, size, size);

  return canvas.toDataURL('image/png');
}

function encodeWavStereo(left: Float32Array, right: Float32Array, sampleRate: number): Blob {
  const numSamples = left.length;
  const buffer = new ArrayBuffer(44 + numSamples * 4);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 4, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 4, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function createAmbientDemoWavUrl(): { url: string; duration: number } {
  const sampleRate = 22050;
  const duration = 38.0;
  const totalSamples = Math.floor(sampleRate * duration);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const chords: Array<{ start: number; dur: number; notes: number[]; bass: number }> = [
    { start: 0.0, dur: 4.0, notes: [261.63, 329.63, 392.0, 493.88, 587.33], bass: 130.81 },
    { start: 4.0, dur: 4.0, notes: [220.0, 261.63, 329.63, 392.0, 493.88], bass: 110.0 },
    { start: 8.0, dur: 4.0, notes: [174.61, 220.0, 261.63, 329.63, 440.0], bass: 87.31 },
    { start: 12.0, dur: 4.0, notes: [196.0, 246.94, 293.66, 329.63, 440.0], bass: 98.0 },
    { start: 16.0, dur: 4.0, notes: [261.63, 329.63, 392.0, 493.88, 659.25], bass: 130.81 },
    { start: 20.0, dur: 4.0, notes: [220.0, 261.63, 329.63, 440.0, 523.25], bass: 110.0 },
    { start: 24.0, dur: 4.0, notes: [174.61, 261.63, 329.63, 392.0, 523.25], bass: 87.31 },
    { start: 28.0, dur: 10.0, notes: [261.63, 329.63, 392.0, 493.88, 587.33], bass: 130.81 },
  ];

  for (const ch of chords) {
    ch.notes.forEach((freq, idx) => {
      const noteStart = ch.start + idx * 0.14;
      const noteDur = Math.min(ch.dur + 1.2, duration - noteStart);
      const startSample = Math.floor(noteStart * sampleRate);
      const endSample = Math.min(totalSamples, Math.floor((noteStart + noteDur) * sampleRate));
      const pan = -0.35 + (idx / Math.max(1, ch.notes.length - 1)) * 0.7;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);

      for (let i = startSample; i < endSample; i++) {
        const t = (i - startSample) / sampleRate;
        const env = (1 - Math.exp(-t * 28)) * Math.exp(-t * 0.62);
        const tone =
          Math.sin(2 * Math.PI * freq * t) * 0.68 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.2 * Math.exp(-t * 2.2) +
          Math.sin(2 * Math.PI * freq * 3 * t) * 0.06 * Math.exp(-t * 4.5);
        const sample = tone * env * 0.14;
        left[i] += sample * gL;
        right[i] += sample * gR;
      }
    });

    const bStart = Math.floor(ch.start * sampleRate);
    const bEnd = Math.min(totalSamples, Math.floor((ch.start + ch.dur) * sampleRate));
    for (let i = bStart; i < bEnd; i++) {
      const t = (i - bStart) / sampleRate;
      const env = (1 - Math.exp(-t * 14)) * Math.exp(-t * 0.45);
      const sub =
        Math.sin(2 * Math.PI * ch.bass * t) * 0.16 +
        Math.sin(2 * Math.PI * ch.bass * 2 * t) * 0.04;
      left[i] += sub * env;
      right[i] += sub * env;
    }
  }

  const beatSec = 0.5;
  for (let beat = 0; beat * beatSec < 32.5; beat++) {
    const tBeat = beat * beatSec;
    const isKick = beat % 4 === 0 || beat % 8 === 5;
    const isRim = beat % 4 === 2;
    const startSample = Math.floor(tBeat * sampleRate);

    if (isKick) {
      const len = Math.floor(0.24 * sampleRate);
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const pitch = 115 * Math.exp(-t * 24) + 46;
        const env = Math.exp(-t * 13);
        const v = Math.sin(2 * Math.PI * pitch * t) * env * 0.36;
        left[startSample + i] += v;
        right[startSample + i] += v;
      }
    } else if (isRim) {
      const len = Math.floor(0.08 * sampleRate);
      for (let i = 0; i < len && startSample + i < totalSamples; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 48);
        const click =
          (Math.sin(2 * Math.PI * 820 * t) * 0.5 + Math.sin(2 * Math.PI * 1490 * t) * 0.35) *
          env *
          0.16;
        left[startSample + i] += click * 0.92;
        right[startSample + i] += click * 1.08;
      }
    }
  }

  const fadeOutStart = totalSamples - Math.floor(4.0 * sampleRate);
  for (let i = 0; i < totalSamples; i++) {
    let gain = 1.0;
    if (i < sampleRate * 0.15) gain = i / (sampleRate * 0.15);
    else if (i > fadeOutStart) gain = Math.max(0, (totalSamples - i) / (totalSamples - fadeOutStart));
    left[i] = Math.tanh(left[i] * gain * 1.15);
    right[i] = Math.tanh(right[i] * gain * 1.15);
  }

  const blob = encodeWavStereo(left, right, sampleRate);
  return { url: URL.createObjectURL(blob), duration };
}

let cachedTracks: Track[] | null = null;

export function getBuiltInTracks(): Track[] {
  if (cachedTracks) return cachedTracks;

  const { url: demoWavUrl, duration: demoDuration } = createAmbientDemoWavUrl();
  const demoCoverUrl = createProceduralCoverUrl();

  cachedTracks = [
    {
      id: 'video-track-520hz',
      title: '五百二十赫兹',
      artist: 'Capper',
      album: '参考视频曲目',
      duration: 28.3,
      audioSrc: '/tracks/520hz.m4a',
      coverUrl: '/tracks/520hz_cover.png',
      lyricsRaw: LYRICS_520HZ,
    },
    {
      id: 'video-track-liangnan',
      title: '两难',
      artist: '加木',
      album: '参考视频曲目',
      duration: 38.3,
      audioSrc: '/tracks/liangnan.m4a',
      coverUrl: '/tracks/liangnan_cover.png',
      lyricsRaw: LYRICS_LIANGNAN,
    },
    {
      id: 'demo-lume-01',
      title: '微光潮汐',
      artist: 'Lume Studio',
      album: '极简声景',
      duration: demoDuration,
      audioSrc: demoWavUrl,
      coverUrl: demoCoverUrl,
      lyricsRaw: DEMO_LYRICS_LRC,
      isDemo: true,
    },
  ];
  return cachedTracks;
}
