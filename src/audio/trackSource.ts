import type { NeteaseQuality, Track } from '../types';
import { formatQualityLabel, neteaseGetLyrics, neteaseGetSongUrl } from '../utils/neteaseBridge';
import { kugouGetLyrics, kugouGetSongUrl } from '../utils/kugouBridge';
import { qqmusicGetLyrics, qqmusicGetSongUrl } from '../utils/qqmusicBridge';

export function mergeOnlineQueue(previous: Track[], incoming: Track[], playing: Track | null) {
  const known = new Map(previous.map(track => [track.id, track]));
  if (playing && !known.has(playing.id)) known.set(playing.id, playing);
  return incoming.map(track => {
    const old = known.get(track.id);
    if (!old) return track;
    return {
      ...track,
      coverUrl: old.coverUrl || track.coverUrl,
      lyricsRaw: old.lyricsRaw ?? track.lyricsRaw,
      translatedLyricsRaw: old.translatedLyricsRaw ?? track.translatedLyricsRaw,
      lyricsPath: old.lyricsPath ?? track.lyricsPath,
      // Only the live deck retains its resolved source and actual duration.
      ...(track.id === playing?.id && {
        audioSrc: playing.audioSrc, duration: playing.duration, qualityLabel: playing.qualityLabel,
      }),
    };
  });
}

// Signed stream URLs are refreshed for each selection, including a selection made in advance.
export async function resolveTrackSource(track: Track, quality: NeteaseQuality, analysisOnly = false) {
  const checkStream = (format?: string | null, label?: string | null, bitrate?: number) => {
    if (analysisOnly && ((format && !/^(mp3|aac|m4a)$/i.test(format)) ||
      /无损|SQ|hi[- ]?res|lossless|flac|ape|wav|jyeffect|sky|jymaster/i.test(label || '') ||
      (bitrate && (bitrate < 1000 ? bitrate * 1000 : bitrate) > 384000))) {
      throw new Error('没有可用于补全的标准音频');
    }
  };
  if (track.neteaseId) {
    const stream = await neteaseGetSongUrl(track.neteaseId, quality);
    checkStream(stream.format, stream.level, stream.bitrate);
    if (!stream.url) throw new Error(stream.message || `《${track.title}》暂无播放版权`);
    return { url: stream.url, label: formatQualityLabel(stream.level, stream.format, stream.bitrate), trial: stream.isTrial };
  }
  if (track.kugouHash || track.qqMid) {
    const stream = track.kugouHash
      ? await kugouGetSongUrl({
          hash: track.kugouHash, hqHash: track.kugouHqHash, sqHash: track.kugouSqHash,
          resHash: track.kugouResHash, albumId: track.kugouAlbumId, albumAudioId: track.kugouAlbumAudioId,
        }, quality)
      : await qqmusicGetSongUrl({ mid: track.qqMid!, mediaMid: track.qqMediaMid, vs0: track.qqVs0 }, quality);
    checkStream(stream.format, stream.quality, stream.bitrate);
    if (!stream.url) throw new Error(stream.message || `《${track.title}》暂无播放权限`);
    return { url: stream.url, label: stream.quality || stream.format?.toUpperCase() || '标准', trial: stream.isTrial };
  }
  if (!track.audioSrc) throw new Error(`《${track.title}》缺少音频来源`);
  return { url: track.audioSrc, label: track.qualityLabel, trial: false };
}

export async function resolveTrackLyrics(track: Track) {
  if (track.lyricsRaw) return null;
  if (track.neteaseId) return neteaseGetLyrics(track.neteaseId);
  if (track.kugouHash) return kugouGetLyrics(track.kugouHash, `${track.artist} - ${track.title}`, (track.duration || 240) * 1000, track.kugouAlbumAudioId);
  if (track.qqMid) return qqmusicGetLyrics(track.qqMid, track.qqSongId);
  return null;
}
