import {
  FmModeKey,
  NeteasePlaylist,
  NeteaseQuality,
  NeteaseSessionInfo,
  NeteaseTrackItem,
  NeteaseUser,
} from '../types';
import { isTauriEnv } from './tauriBridge';

export interface NeteaseQrCreateResult {
  unikey: string;
  qrUrl: string;
}

export interface NeteaseQrCheckResult {
  code: number;
  message: string;
  user?: NeteaseUser | null;
}

export interface NeteasePlaylistTracksPage {
  total: number;
  tracks: NeteaseTrackItem[];
}

export interface NeteaseStreamResult {
  url?: string | null;
  level?: string | null;
  bitrate: number;
  format?: string | null;
  isTrial: boolean;
  message?: string | null;
}

export interface NeteaseLyricsResult {
  lrc: string;
  translatedLrc?: string | null;
  hasVerbatim: boolean;
}

export interface NeteaseMatchResult {
  track: NeteaseTrackItem;
  lyrics: NeteaseLyricsResult;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export async function neteaseGetSession(): Promise<NeteaseSessionInfo> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseSessionInfo>('netease_get_session');
  }
  return fetchJson<NeteaseSessionInfo>('/api/netease/session');
}

export async function neteaseQrCreate(): Promise<NeteaseQrCreateResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseQrCreateResult>('netease_qr_create');
  }
  return fetchJson<NeteaseQrCreateResult>('/api/netease/qr/create');
}

export async function neteaseQrCheck(unikey: string): Promise<NeteaseQrCheckResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseQrCheckResult>('netease_qr_check', { unikey });
  }
  return fetchJson<NeteaseQrCheckResult>(`/api/netease/qr/check?unikey=${encodeURIComponent(unikey)}`);
}

export async function neteaseLogout(): Promise<void> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('netease_logout');
    return;
  }
  await fetchJson('/api/netease/logout', { method: 'POST' });
}

export async function neteaseGetPlaylists(): Promise<NeteasePlaylist[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteasePlaylist[]>('netease_get_playlists');
  }
  return fetchJson<NeteasePlaylist[]>('/api/netease/playlists');
}

export async function neteaseGetRecommendPlaylists(): Promise<NeteasePlaylist[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteasePlaylist[]>('netease_get_recommend_playlists');
  }
  return fetchJson<NeteasePlaylist[]>('/api/netease/recommend/playlists');
}

export async function neteaseGetPlaylistTracks(
  playlistId: string,
  offset = 0,
  limit = 50
): Promise<NeteasePlaylistTracksPage> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteasePlaylistTracksPage>('netease_get_playlist_tracks', {
      playlistId,
      offset,
      limit,
    });
  }
  return fetchJson<NeteasePlaylistTracksPage>(
    `/api/netease/playlist/tracks?id=${encodeURIComponent(playlistId)}&offset=${offset}&limit=${limit}`
  );
}

export async function neteaseGetPersonalFm(mode: FmModeKey): Promise<NeteaseTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseTrackItem[]>('netease_get_personal_fm', { mode });
  }
  return fetchJson<NeteaseTrackItem[]>(`/api/netease/fm?mode=${encodeURIComponent(mode)}`);
}

export async function neteaseFmTrash(songId: string): Promise<boolean> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('netease_fm_trash', { songId });
  }
  const r = await fetchJson<{ ok: boolean }>('/api/netease/fm/trash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ songId }),
  });
  return Boolean(r.ok);
}

export async function neteaseLikeSong(songId: string, like: boolean): Promise<boolean> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('netease_like_song', { songId, like });
  }
  const r = await fetchJson<{ ok: boolean }>('/api/netease/like', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ songId, like }),
  });
  return Boolean(r.ok);
}

export async function neteaseGetDailySongs(): Promise<NeteaseTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseTrackItem[]>('netease_get_daily_songs');
  }
  return fetchJson<NeteaseTrackItem[]>('/api/netease/daily');
}

export async function neteaseGetSimilarSongs(songId: string): Promise<NeteaseTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseTrackItem[]>('netease_get_similar_songs', { songId });
  }
  return fetchJson<NeteaseTrackItem[]>(`/api/netease/similar?id=${encodeURIComponent(songId)}`);
}

export async function neteaseSearch(keyword: string): Promise<NeteaseTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseTrackItem[]>('netease_search', { keyword });
  }
  return fetchJson<NeteaseTrackItem[]>(`/api/netease/search?keyword=${encodeURIComponent(keyword)}`);
}

export async function neteaseGetSongUrl(
  songId: string,
  quality: NeteaseQuality
): Promise<NeteaseStreamResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseStreamResult>('netease_get_song_url', { songId, quality });
  }
  return fetchJson<NeteaseStreamResult>(
    `/api/netease/song/url?id=${encodeURIComponent(songId)}&quality=${encodeURIComponent(quality)}`
  );
}

export async function neteaseGetLyrics(songId: string): Promise<NeteaseLyricsResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseLyricsResult>('netease_get_lyrics', { songId });
  }
  return fetchJson<NeteaseLyricsResult>(`/api/netease/song/lyrics?id=${encodeURIComponent(songId)}`);
}

export async function neteaseMatchLyrics(
  title: string,
  artist: string
): Promise<NeteaseMatchResult | null> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<NeteaseMatchResult | null>('netease_match_lyrics', { title, artist });
  }
  return fetchJson<NeteaseMatchResult | null>(
    `/api/netease/match/lyrics?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`
  );
}

export function formatQualityLabel(level?: string | null, format?: string | null, bitrate?: number): string {
  const fmt = (format || '').toUpperCase();
  if (level === 'hires') return 'Hi-Res';
  if (level === 'lossless' || fmt === 'FLAC') return 'SQ 无损';
  if (level === 'exhigh' || (bitrate && bitrate >= 300000)) return 'HQ 320K';
  return fmt || '标准';
}
