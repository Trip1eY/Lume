import type { Track, TrackIntelligence } from '../types';

// Vite-only visual fixture with a known timeline. Never used to score a listener's music.
export function createClimaxPreview(): { track: Track; info: TrackIntelligence } {
  const duration = 60, rate = 16000;
  const buffer = new ArrayBuffer(44 + duration * rate * 2);
  const view = new DataView(buffer);
  const text = (at: number, word: string) => [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, buffer.byteLength - 44, true);
  const notes = [220, 261.63, 293.66, 329.63, 392, 329.63, 293.66, 261.63];
  for (let i = 0; i < duration * rate; i++) {
    const t = i / rate, beat = t % 0.5, hz = notes[Math.floor(t * 2) % notes.length];
    const loud = (t >= 8 && t < 22) || (t >= 36 && t < 52);
    const env = Math.min(1, beat * 80) * Math.exp(-beat * 7);
    const tone = Math.sin(2 * Math.PI * hz * beat) + (loud ? 0.35 * Math.sin(6 * Math.PI * hz * beat) : 0);
    view.setInt16(44 + i * 2, Math.round(tone * env * (loud ? 5600 : 2200)), true);
  }
  return {
    track: {
      id: 'lume-climax-preview', title: '高潮视觉预览', artist: 'Lume · 固定演示区间', album: '',
      duration, audioSrc: URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })),
      lyricsRaw: '[00:00.00]微光落下\n[00:04.00]聆听远处的回声\n[00:08.00]光穿过潮汐\n[00:14.00]星河向远方展开\n[00:22.00]在夜色中缓缓回落\n[00:29.00]远岸又亮起微光\n[00:36.00]光穿过潮汐\n[00:44.00]星河向远方展开\n[00:52.00]回到静谧的海面',
    },
    info: {
      source: 'rule', mood: { label: 'energetic', warmth: 0.45, intensity: 0.9 }, bpm: 120,
      downbeats: Array.from({length: 30}, (_, i) => i * 2),
      climaxes: [{startTime: 8, endTime: 22, confidence: 0.93, peakEnergy: 0.86},
        {startTime: 36, endTime: 52, confidence: 0.96, peakEnergy: 0.94}],
    },
  };
}
