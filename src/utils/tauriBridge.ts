import { Track } from '../types';
import { APP_VERSION } from './changelog';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const isMacDesktop = isTauriEnv() && import.meta.env.LUME_MACOS === true;

interface RustTrackMetadata {
  id: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverPath?: string | null;
  embeddedCover?: boolean;
  lyricsRaw?: string | null;
  lyricsPath?: string | null;
}

async function rustMetaToTrack(meta: RustTrackMetadata): Promise<Track> {
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  return {
    id: meta.id,
    path: meta.path,
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    duration: meta.duration,
    audioSrc: convertFileSrc(meta.path),
    coverUrl: meta.coverPath ? convertFileSrc(meta.coverPath) : undefined,
    embeddedCover: meta.embeddedCover,
    lyricsRaw: meta.lyricsRaw ?? undefined,
    lyricsPath: meta.lyricsPath ?? undefined,
  };
}

export async function inspectNativeAudioPaths(paths: string[]): Promise<Track[]> {
  if (!isTauriEnv()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  const tracks: Track[] = [];
  for (const p of paths) {
    try {
      const meta = await invoke<RustTrackMetadata>('inspect_audio_file', { path: p });
      tracks.push(await rustMetaToTrack(meta));
    } catch (err) {
      console.warn('[tauriBridge] inspect_audio_file failed:', p, err);
    }
  }
  return tracks;
}

export async function pickAudioFilesNative(): Promise<Track[]> {
  if (!isTauriEnv()) return [];
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: true,
    title: '选择本地音频文件',
    filters: [
      {
        name: '音频文件',
        extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac', 'opus', 'webm'],
      },
    ],
  });
  if (!selected) return [];
  const paths = Array.isArray(selected) ? selected : [selected];
  return inspectNativeAudioPaths(paths);
}

export async function pickAudioFolderNative(): Promise<Track[]> {
  if (!isTauriEnv()) return [];
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const folder = await open({
    directory: true,
    multiple: false,
    title: '选择音乐文件夹',
  });
  if (!folder || Array.isArray(folder)) return [];
  const metas = await invoke<RustTrackMetadata[]>('scan_audio_folder', { folder });
  const tracks: Track[] = [];
  for (const m of metas) {
    tracks.push(await rustMetaToTrack(m));
  }
  return tracks;
}

export async function pickLyricsFileNative(): Promise<{ raw: string; path: string } | null> {
  if (!isTauriEnv()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const selected = await open({
    multiple: false,
    title: '选择歌词文件 (.lrc)',
    filters: [{ name: '歌词文件', extensions: ['lrc', 'txt'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  const raw = await invoke<string>('read_text_file', { path: selected });
  return { raw, path: selected };
}

export async function pickCoverFileNative(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const { invoke } = await import('@tauri-apps/api/core');
  const selected = await open({
    multiple: false,
    title: '选择专辑封面图片',
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  return invoke<string>('read_image_data_url', { path: selected });
}

export async function readNativeTextFile(path: string): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('read_text_file', { path });
}

export async function readNativeImageDataUrl(path: string): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('read_image_data_url', { path });
}

export interface UpdatePackageInfo {
  packagePath: string;
  currentVersion: string;
  targetVersion: string;
  releaseDate: string;
  notes: string[];
  payloadKind: 'portable_exe' | 'nsis_installer';
  payloadName: string;
  payloadSizeBytes: number;
  isNewer: boolean;
}

export async function inspectUpdatePackageNative(path: string): Promise<UpdatePackageInfo> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<UpdatePackageInfo>('inspect_update_package', { path });
}

export interface RemoteUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseDate: string;
  releaseUrl: string;
  notes: string[];
  assetName: string;
  assetSize: number;
  downloadUrl: string;
  repo: string;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number;
  percent: number;
  phase: 'connecting' | 'downloading' | 'verifying' | string;
}

export async function applyUpdatePackageNative(path: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('apply_update_package', { path });
}

export async function checkGithubUpdateNative(): Promise<RemoteUpdateInfo> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<RemoteUpdateInfo>('check_github_update');
  }
  const resp = await fetch('https://api.github.com/repos/Trip1eY/Lume/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!resp.ok) throw new Error(`GitHub Releases 检查失败 (${resp.status})`);
  const data = await resp.json();
  const latest = String(data?.tag_name || '').replace(/^v/i, '');
  const assets: any[] = Array.isArray(data?.assets) ? data.assets : [];
  const picked =
    assets.find((a) => String(a?.name || '').toLowerCase().endsWith('.zip')) ??
    assets.find((a) => String(a?.name || '').toLowerCase().endsWith('.exe'));
  const notes = String(data?.body || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- ') || l.startsWith('* '))
    .map((l) => l.slice(2).replace(/\*\*/g, '').trim())
    .filter(Boolean);
  return {
    currentVersion: APP_VERSION,
    latestVersion: latest,
    hasUpdate: false,
    releaseDate: String(data?.published_at || '').slice(0, 10),
    releaseUrl: String(data?.html_url || 'https://github.com/Trip1eY/Lume/releases'),
    notes: notes.length ? notes : ['已连接到 GitHub Releases'],
    assetName: String(picked?.name || ''),
    assetSize: Number(picked?.size || 0),
    downloadUrl: String(picked?.browser_download_url || ''),
    repo: 'Trip1eY/Lume',
  };
}

export async function downloadGithubUpdateNative(
  downloadUrl: string,
  assetName: string
): Promise<UpdatePackageInfo> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<UpdatePackageInfo>('download_github_update', {
    downloadUrl,
    assetName,
  });
}

export async function listenUpdateProgressNative(
  cb: (p: UpdateDownloadProgress) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<UpdateDownloadProgress>('lume-update-progress', (ev) => {
    if (ev.payload) cb(ev.payload);
  });
  return unlisten;
}

export async function pickUpdatePackageNative(): Promise<string | null> {
  if (!isTauriEnv()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    title: '选择 Lume 更新压缩包 (.zip) 或安装包 (.exe)',
    filters: [{ name: 'Lume 更新包', extensions: ['zip', 'exe'] }],
  });
  if (!selected || Array.isArray(selected)) return null;
  return selected;
}

// Only revoke URLs created by the browser importer. Providers and the
// development preview own their own media URLs.
const importedUrls = new Set<string>();

export function importWebUrl(file: File) {
  const url = URL.createObjectURL(file);
  importedUrls.add(url);
  return url;
}

export function releaseUnusedWebUrls(tracks: Track[], current: Track | null, decks: (string | null)[]) {
  if (!importedUrls.size) return;
  const keep = new Set([...decks, current?.audioSrc, current?.coverUrl]);
  for (const track of tracks) {
    keep.add(track.audioSrc);
    keep.add(track.coverUrl);
  }
  for (const url of importedUrls) {
    if (keep.has(url)) continue;
    URL.revokeObjectURL(url);
    importedUrls.delete(url);
  }
}

export function buildTrackFromWebFile(file: File): Track {
  const stem = file.name.replace(/\.[^/.]+$/, '');
  let title = stem;
  let artist = '本地曲目';
  const parts = stem.split(' - ');
  if (parts.length >= 2) {
    artist = parts[0].trim() || artist;
    title = parts.slice(1).join(' - ').trim() || title;
  }
  return {
    id: `web-${crypto.randomUUID()}`,
    title,
    artist,
    album: '',
    duration: 0,
    audioSrc: importWebUrl(file),
  };
}
