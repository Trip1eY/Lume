import {
  KugouPlaylist,
  KugouSessionInfo,
  KugouTrackItem,
  KugouUser,
  NeteaseQuality,
} from '../types';
import { isTauriEnv } from './tauriBridge';

export interface KugouQrCreateResult {
  qrKey: string;
  qrUrl: string;
  qrImg?: string | null;
}

export interface KugouQrCheckResult {
  status: number;
  message: string;
  user?: KugouUser | null;
}

export interface KugouPlaylistTracksPage {
  total: number;
  tracks: KugouTrackItem[];
}

export interface KugouStreamResult {
  url?: string | null;
  quality?: string | null;
  bitrate: number;
  format?: string | null;
  isTrial: boolean;
  message?: string | null;
}

export interface KugouLyricsResult {
  lrc: string;
  translatedLrc?: string | null;
  hasVerbatim: boolean;
}

export type KugouTopTab = 'all' | 'chinese' | 'eu' | 'korea' | 'japan';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `酷狗请求失败 (${res.status})`);
  }
  return data as T;
}

export async function kugouGetSession(): Promise<KugouSessionInfo> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouSessionInfo>('kugou_get_session');
  }
  return fetchJson<KugouSessionInfo>('/api/kugou/session');
}

export async function kugouQrCreate(): Promise<KugouQrCreateResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouQrCreateResult>('kugou_qr_create');
  }
  return fetchJson<KugouQrCreateResult>('/api/kugou/qr/create');
}

export async function kugouQrCheck(qrKey: string): Promise<KugouQrCheckResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouQrCheckResult>('kugou_qr_check', { qrKey });
  }
  return fetchJson<KugouQrCheckResult>(`/api/kugou/qr/check?qrKey=${encodeURIComponent(qrKey)}`);
}

export async function kugouLogout(): Promise<void> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('kugou_logout');
    return;
  }
  await fetchJson('/api/kugou/logout', { method: 'POST' });
}

export async function kugouGetPlaylists(): Promise<KugouPlaylist[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouPlaylist[]>('kugou_get_playlists');
  }
  return fetchJson<KugouPlaylist[]>('/api/kugou/playlists');
}

export async function kugouGetPlaylistTracks(
  playlistId: string,
  page = 1,
  pagesize = 50
): Promise<KugouPlaylistTracksPage> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouPlaylistTracksPage>('kugou_get_playlist_tracks', {
      playlistId,
      page,
      pagesize,
    });
  }
  return fetchJson<KugouPlaylistTracksPage>(
    `/api/kugou/playlist/tracks?id=${encodeURIComponent(playlistId)}&page=${page}&pagesize=${pagesize}`
  );
}

export async function kugouGetDailySongs(): Promise<KugouTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouTrackItem[]>('kugou_get_daily_songs');
  }
  return fetchJson<KugouTrackItem[]>('/api/kugou/daily');
}

export async function kugouGetPersonalFm(): Promise<KugouTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouTrackItem[]>('kugou_get_personal_fm');
  }
  return fetchJson<KugouTrackItem[]>('/api/kugou/fm');
}

export async function kugouGetTopSongs(tab: KugouTopTab = 'all'): Promise<KugouTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouTrackItem[]>('kugou_get_top_songs', { tab });
  }
  return fetchJson<KugouTrackItem[]>(`/api/kugou/top?tab=${encodeURIComponent(tab)}`);
}

export async function kugouSearch(keyword: string): Promise<KugouTrackItem[]> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouTrackItem[]>('kugou_search', { keyword });
  }
  return fetchJson<KugouTrackItem[]>(`/api/kugou/search?keyword=${encodeURIComponent(keyword)}`);
}

export async function kugouGetSongUrl(
  item: {
    hash: string;
    hqHash?: string | null;
    sqHash?: string | null;
    resHash?: string | null;
    albumId?: string;
    albumAudioId?: number;
  },
  quality: NeteaseQuality
): Promise<KugouStreamResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouStreamResult>('kugou_get_song_url', {
      hash: item.hash,
      quality,
      albumId: item.albumId || null,
      albumAudioId: item.albumAudioId || null,
      hqHash: item.hqHash || null,
      sqHash: item.sqHash || null,
      resHash: item.resHash || null,
    });
  }
  const qs = new URLSearchParams({
    hash: item.hash,
    quality,
    albumId: item.albumId || '',
    albumAudioId: String(item.albumAudioId || 0),
    hqHash: item.hqHash || '',
    sqHash: item.sqHash || '',
    resHash: item.resHash || '',
  });
  return fetchJson<KugouStreamResult>(`/api/kugou/song/url?${qs.toString()}`);
}

export async function kugouGetLyrics(
  hash: string,
  keyword: string,
  durationMs: number,
  albumAudioId?: number
): Promise<KugouLyricsResult> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<KugouLyricsResult>('kugou_get_lyrics', {
      hash,
      keyword,
      durationMs: Math.round(durationMs),
      albumAudioId: albumAudioId || null,
    });
  }
  const qs = new URLSearchParams({
    hash,
    keyword,
    durationMs: String(Math.round(durationMs)),
    albumAudioId: String(albumAudioId || 0),
  });
  return fetchJson<KugouLyricsResult>(`/api/kugou/lyrics?${qs.toString()}`);
}
