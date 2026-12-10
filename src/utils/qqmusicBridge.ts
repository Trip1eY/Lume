import {
  NeteaseQuality,
  QqMusicPlaylist,
  QqMusicSessionInfo,
  QqMusicTrackItem,
  QqMusicUser,
} from '../types';
import { isTauriEnv } from './tauriBridge';

export type QqLoginMethod = 'wx' | 'qq';
export type QqNewSongArea = 'latest' | 'inland' | 'hk_tw' | 'eu_us' | 'japan' | 'korea';

export interface QqMusicQrCreateResult {
  qrKey: string;
  qrImg: string;
  qrUrl?: string | null;
  loginType: QqLoginMethod;
}

export interface QqMusicQrCheckResult {
  status: number;
  message: string;
  user?: QqMusicUser | null;
}

export interface QqMusicPlaylistTracksPage {
  total: number;
  tracks: QqMusicTrackItem[];
}

export interface QqMusicStreamResult {
  url?: string | null;
  quality?: string | null;
  bitrate: number;
  format?: string | null;
  isTrial: boolean;
  message?: string | null;
}

export interface QqMusicLyricsResult {
  lrc: string;
  translatedLrc?: string | null;
  hasVerbatim: boolean;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `QQ 音乐请求失败 (${res.status})`);
  }
  return data as T;
}

export async function qqmusicGetSession(): Promise<QqMusicSessionInfo> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicSessionInfo>('qqmusic_get_session');
  }
  return fetchJson<QqMusicSessionInfo>('/api/qqmusic/session');
}

export async function qqmusicQrCreate(loginType: QqLoginMethod = 'wx'): Promise<QqMusicQrCreateResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicQrCreateResult>('qqmusic_qr_create', { loginType });
  }
  return fetchJson<QqMusicQrCreateResult>(`/api/qqmusic/qr/create?type=${encodeURIComponent(loginType)}`);
}

export async function qqmusicQrCheck(qrKey: string): Promise<QqMusicQrCheckResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicQrCheckResult>('qqmusic_qr_check', { qrKey });
  }
  return fetchJson<QqMusicQrCheckResult>(`/api/qqmusic/qr/check?qrKey=${encodeURIComponent(qrKey)}`);
}

export async function qqmusicLogout(): Promise<void> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('qqmusic_logout');
    return;
  }
  await fetchJson('/api/qqmusic/logout', { method: 'POST' });
}

export async function qqmusicGetPlaylists(): Promise<QqMusicPlaylist[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicPlaylist[]>('qqmusic_get_playlists');
  }
  return fetchJson<QqMusicPlaylist[]>('/api/qqmusic/playlists');
}

export async function qqmusicGetPlaylistTracks(
  playlistId: string,
  dirId: number,
  offset = 0,
  limit = 50
): Promise<QqMusicPlaylistTracksPage> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicPlaylistTracksPage>('qqmusic_get_playlist_tracks', {
      playlistId,
      dirId,
      offset,
      limit,
    });
  }
  const qs = new URLSearchParams({
    id: playlistId,
    dirId: String(dirId),
    offset: String(offset),
    limit: String(limit),
  });
  return fetchJson<QqMusicPlaylistTracksPage>(`/api/qqmusic/playlist/tracks?${qs.toString()}`);
}

export async function qqmusicLikeSong(songId: number, like: boolean): Promise<boolean> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('qqmusic_like_song', { songId, like });
  }
  const res = await fetchJson<{ ok: boolean }>('/api/qqmusic/like', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ songId, like }),
  });
  return Boolean(res.ok);
}

export async function qqmusicGetPersonalFm(): Promise<QqMusicTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicTrackItem[]>('qqmusic_get_personal_fm');
  }
  return fetchJson<QqMusicTrackItem[]>('/api/qqmusic/fm');
}

export async function qqmusicGetRadarSongs(): Promise<QqMusicTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicTrackItem[]>('qqmusic_get_radar_songs');
  }
  return fetchJson<QqMusicTrackItem[]>('/api/qqmusic/radar');
}

export async function qqmusicGetNewSongs(area: QqNewSongArea = 'latest'): Promise<QqMusicTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicTrackItem[]>('qqmusic_get_new_songs', { area });
  }
  return fetchJson<QqMusicTrackItem[]>(`/api/qqmusic/new?area=${encodeURIComponent(area)}`);
}

export async function qqmusicSearch(keyword: string): Promise<QqMusicTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicTrackItem[]>('qqmusic_search', { keyword });
  }
  return fetchJson<QqMusicTrackItem[]>(`/api/qqmusic/search?keyword=${encodeURIComponent(keyword)}`);
}

export async function qqmusicGetSongUrl(
  item: {
    mid: string;
    mediaMid?: string | null;
    vs0?: string | null;
  },
  quality: NeteaseQuality
): Promise<QqMusicStreamResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicStreamResult>('qqmusic_get_song_url', {
      mid: item.mid,
      mediaMid: item.mediaMid || null,
      vs0: item.vs0 || null,
      quality,
    });
  }
  const qs = new URLSearchParams({
    mid: item.mid,
    mediaMid: item.mediaMid || '',
    vs0: item.vs0 || '',
    quality,
  });
  return fetchJson<QqMusicStreamResult>(`/api/qqmusic/song/url?${qs.toString()}`);
}

export async function qqmusicGetLyrics(
  songMid: string,
  songId?: number
): Promise<QqMusicLyricsResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<QqMusicLyricsResult>('qqmusic_get_lyrics', {
      songMid,
      songId: songId && songId > 0 ? songId : null,
    });
  }
  const qs = new URLSearchParams({
    mid: songMid,
    id: songId && songId > 0 ? String(songId) : '',
  });
  return fetchJson<QqMusicLyricsResult>(`/api/qqmusic/lyrics?${qs.toString()}`);
}
