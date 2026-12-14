import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LyricLine, Track } from '../types';
import { isTauriEnv } from '../utils/tauriBridge';
import type { AnalysisSource } from './useTrackAnalysis';
import { resolveTrackSource } from './trackSource';
import { matchesFullDuration } from './trackIntelligence';
import { needsAlignment, withLyricTimings } from './lyricTiming';
import { alignmentRate, monoPcm16 } from './lyricPcm';

type ModelStatus = {
  state: 'checking' | 'absent' | 'downloading' | 'paused' | 'verifying' | 'ready' | 'error' | 'unsupported';
  path: string;
  received: number;
  total: number;
  error: string;
  archive?: string;
  canUninstall?: boolean;
};
type Action = 'download' | 'pause' | 'resume' | 'cancel' | 'uninstall' | 'retry';
export type LyricAIControls = ModelStatus & {
  enabled: boolean;
  analyzing: boolean;
  trackStatus: string;
  refresh: () => void;
  checkReady: () => Promise<boolean>;
  action: (action: Action) => void;
  setEnabled: (value: boolean) => void;
  importZip: (file: File) => void;
  importPath: (path: string) => void;
};

const preference = 'lume.lyricAlignment.enabled';
const initial: ModelStatus = { state: 'checking', path: '', received: 0, total: 0, error: '' };
type Reply = { timings?: unknown };

async function request<T = Reply>(body: Record<string, unknown>): Promise<T> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>('lyric_ai_request', { request: body });
  }
  if (!import.meta.env.DEV) throw new Error('请在桌面版使用本地模型');
  const response = await fetch('/api/lyric-ai', {
    method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Lume-Lyric-AI': '1' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '本地模型服务不可用');
  return result;
}

// Keep IPC messages bounded. The WebView never loads the inference engine or model.
async function append(id: string, blob: Blob, signal: AbortSignal) {
  const chunk = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取本地数据'));
    reader.readAsDataURL(blob);
  });
  signal.throwIfAborted();
  await request({ op: 'append', id, chunk });
}

async function sendAudio(track: Track, id: string, duration: number, signal: AbortSignal) {
  const online = Boolean(track.neteaseId || track.qqMid || track.kugouHash);
  // Request only standard audio for online alignment. Never re-fetch the playing
  // lossless/Hi-Res URL. The provider adapter also rejects quality upgrades.
  const source = online ? await resolveTrackSource(track, 'standard', true) : { url: track.audioSrc, trial: false };
  signal.throwIfAborted();
  if (source.trial || !source.url) throw new Error('无法取得完整音频');
  const response = await fetch(source.url, { signal, credentials: 'omit' });
  const limit = (online ? 32 : 192) * 1024 * 1024;
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('音频文件不可用');
  }
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Error('音频文件过大');
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  const bytes = await new Blob(parts).arrayBuffer();
  parts.length = 0;
  signal.throwIfAborted();
  const ctx = new OfflineAudioContext(1, 1, alignmentRate);
  const buffer = await ctx.decodeAudioData(bytes);
  signal.throwIfAborted();
  if (!matchesFullDuration(buffer.duration, duration)) throw new Error('音频时长不匹配');
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const step = alignmentRate * 10;
  for (let start = 0; start < buffer.length; start += step) {
    signal.throwIfAborted();
    const mono = monoPcm16(channels, start, Math.min(step, buffer.length - start));
    await append(id, new Blob([mono.buffer]), signal);
  }
}

function useModel(notify: (text: string) => void) {
  const [status, setStatus] = useState<ModelStatus>(initial);
  const [enabled, changeEnabled] = useState(() => {
    try { return localStorage.getItem(preference) === 'true'; } catch { return false; }
  });
  const setEnabled = useCallback((value: boolean) => {
    changeEnabled(value);
    try {
      if (value) localStorage.setItem(preference, 'true');
      else localStorage.removeItem(preference);
    } catch { /* session only */ }
  }, []);
  const version = useRef(0);
  const pending = useRef(false);
  const uploading = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const operate = useCallback(async (action?: Action | File | { path: string }) => {
    if (!action && uploading.current) return;
    const ticket = ++version.current;
    window.clearTimeout(timer.current);
    pending.current = action ? !['uninstall', 'cancel'].includes(String(action)) : pending.current;
    const refresh = async (status: ModelStatus) => {
      if (version.current !== ticket) return;
      setStatus({ ...initial, ...status });
      if (status.state === 'downloading' || status.state === 'verifying') {
        timer.current = window.setTimeout(() => {
          void request<ModelStatus>({ op: 'status' }).then(refresh).catch(fail);
        }, 500);
      } else if (status.state === 'ready' && pending.current) {
        pending.current = false;
        setEnabled(true);
        notify('歌词模型已就绪，已启用卡点补全');
      } else if (status.state === 'absent') {
        pending.current = false;
        setEnabled(false);
      }
    };
    const fail = (error: unknown) => {
      if (version.current !== ticket) return;
      pending.current = false;
      const message = error instanceof Error ? error.message : String(error);
      setStatus(prev => ({ ...prev, state: prev.state === 'ready' ? 'ready' : prev.total ? 'error' : 'unsupported', error: message }));
    };
    try {
      if (action instanceof File) {
        const id = crypto.randomUUID();
        const controller = new AbortController();
        uploading.current = controller;
        setStatus(prev => ({ ...prev, state: 'verifying', error: '' }));
        try {
          await request({ op: 'importZip', id, size: action.size });
          const step = 1024 * 1024;
          for (let pos = 0; pos < action.size; pos += step) {
            await append(id, action.slice(pos, pos + step), controller.signal);
          }
          await refresh(await request<ModelStatus>({ op: 'finish', id }));
        } catch (err) {
          void request({ op: 'cancel', id }).catch(() => {});
          throw err;
        } finally {
          uploading.current = null;
        }
      } else {
        const body = !action ? { op: 'status' } : typeof action === 'string'
          ? { op: 'model', action } : { op: 'importPath', path: action.path };
        const result = await request<ModelStatus>(body);
        await refresh(result);
        if (action === 'uninstall') notify('已卸载歌词模型');
        if (version.current === ticket) return result.state;
      }
    } catch (err) { fail(err); }
  }, [notify]);

  // Do not even launch the development helper for unrelated workshop tabs.
  const refresh = useCallback(() => { void operate(); }, [operate]);
  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);
  useEffect(() => () => {
    ++version.current;
    uploading.current?.abort();
    window.clearTimeout(timer.current);
  }, []);

  return useMemo(() => ({
    ...status, enabled: enabled && status.state === 'ready', setEnabled, refresh,
    checkReady: async () => status.state === 'ready' || (status.state === 'checking' && await operate() === 'ready'),
    action: (a: Action) => { void operate(a); },
    importZip: (file: File) => { void operate(file); },
    importPath: (path: string) => { void operate({ path }); },
  }), [status, enabled, setEnabled, operate, refresh]);
}

export function useLyricAI(
  track: Track | null, source: AnalysisSource | null, duration: number, lines: LyricLine[],
  notify: (text: string) => void,
) {
  const model = useModel(notify);
  const [analyzing, setAnalyzing] = useState(false);
  const [aligned, setAligned] = useState<{ source: AnalysisSource; duration: number; lines: LyricLine[]; result: LyricLine[]; count: number } | null>(null);
  // Cover art, H, transport position and volume changes must not restart analysis.
  const media = useRef(track);
  media.current = track;
  const ready = model.enabled && !!track && !track.isDemo && !!source && !source.preview &&
    track.id === source.trackId && !source.isTrial && matchesFullDuration(duration, source.catalogDuration);
  const raw = track?.lyricsRaw;
  // Keep only this song's completed alignment for instant on/off comparisons.
  const matching = model.state === 'ready' && aligned?.source === source &&
    aligned.lines === lines && aligned.duration === duration ? aligned : null;
  useEffect(() => {
    setAnalyzing(false);
    if (matching) return;
    setAligned(null);
    const song = media.current;
    if (!ready || !song || !source || !needsAlignment(lines, raw)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const id = crypto.randomUUID();
    let active = false;
    const cancel = () => {
      if (active) void request({ op: 'cancel', id }).catch(() => {});
      active = false;
    };
    const run = async () => {
      active = true;
      let reply = await request({
        op: 'start', id, track: song.id, duration,
        lines: lines.map(({ text, startTime: start, endTime: end }) => ({ text, start, end })),
      });
      if (signal.aborted) { void request({ op: 'cancel', id }).catch(() => {}); return; }
      const cached = !!reply.timings;
      if (!cached) {
        setAnalyzing(true);
        notify('正在本地分析歌词卡点 · 继续使用原歌词');
        await sendAudio(song, id, duration, signal);
        signal.throwIfAborted();
        reply = await request({ op: 'finish', id });
      }
      if (signal.aborted) return;
      active = false;
      const result = withLyricTimings(lines, reply.timings);
      if (result === lines) notify('未找到可靠的卡点，已保留原歌词');
      else {
        const count = result.filter(line => line.words?.length).length;
        setAligned({ source, duration, lines, result, count });
        if (!cached) notify(`歌词分析完成 · 已补全 ${count} 行`);
      }
    };
    // Avoid transient selections and leave the normal playback toast readable.
    const timer = window.setTimeout(() => {
      void run().catch(() => {
        cancel();
        if (!signal.aborted) notify('歌词卡点补全失败，已保留原歌词');
      }).finally(() => { if (!signal.aborted) setAnalyzing(false); });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      cancel();
    };
  }, [ready, source, lines, raw, duration, notify, matching]);

  const applied = ready ? matching : null;
  const trackStatus = useMemo(() => !model.enabled ? '' : applied
    ? `当前歌曲已补全 ${applied.count} / ${lines.length} 行。` + (applied.count < lines.length ? '其余保留原逐行时间。' : '')
    : lines.some(line => line.words?.length) ? '当前歌曲已有逐字歌词，已跳过。' : '', [model.enabled, applied, lines]);
  const controls: LyricAIControls = useMemo(() => ({ ...model, analyzing, trackStatus }), [model, analyzing, trackStatus]);
  return {
    controls,
    displayLines: applied?.result ?? lines,
  };
}
