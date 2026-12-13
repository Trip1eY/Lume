import type { ClimaxMood, TrackIntelligence } from '../types';

const moodLabels = { passionate: '热烈', melancholic: '忧郁', ethereal: '空灵', energetic: '活力', calm: '平静' };

export function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

export function formatClimaxInterval(section: TrackIntelligence['climaxes'][number], mood: ClimaxMood) {
  const sources = { netease: '网易云副歌', kugou: '酷狗高潮', qq: 'QQ 音乐与歌词匹配', lyrics: '重复歌词' };
  const label = section.origin ? sources[section.origin] : moodLabels[mood.label];
  return `${formatPlaybackTime(section.startTime)}–${formatPlaybackTime(section.endTime)} · ${label}`;
}
