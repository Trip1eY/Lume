import { useEffect, useMemo, useState } from 'react';
import type { LyricLine, Track, TrackAnalysisStatus, TrackIntelligence } from '../types';
import { isTauriEnv } from '../utils/tauriBridge';
import { AnalysisPolling } from './analysisPolling';
import { matchesFullDuration, repeatedChorusRanges, validatedIntelligence } from './trackIntelligence';
import { markerCache, platformIntelligence, recordingOf, type Marker, type Recording } from './platformMarkers';

export interface AnalysisSource {
  trackId: string;
  isTrial: boolean;
  catalogDuration?: number;
  recording?: Recording;
  localPath?: string;
  preview?: TrackIntelligence;
}

const loadMarker = markerCache(async ({ platform, id }) => {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<Marker | null>('get_platform_marker', { platform, id });
  }
  if (!import.meta.env.DEV) return null;
  const response = await fetch('/api/track-marker?' + new URLSearchParams({ platform, id }), {
    credentials: 'omit', signal: AbortSignal.timeout(10_000),
  });
  return response.ok ? response.json() : null;
});

export function analysisForTrack(track: Track, isTrial: boolean, enabled: boolean): AnalysisSource {
  const source = { trackId: track.id, isTrial };
  if (isTrial) return source;
  if (track.path) return { ...source, localPath: isTauriEnv() ? track.path : undefined };
  const recording = recordingOf(track);
  const catalogDuration = track.catalogDuration;
  // Also warm the next deck. Playback never waits for metadata.
  if (enabled && recording && (!catalogDuration || matchesFullDuration(catalogDuration))) void loadMarker(recording);
  return { ...source, catalogDuration, recording };
}

interface AnalysisView {
  info: TrackIntelligence | null;
  status: TrackAnalysisStatus;
}

function resultView(info: TrackIntelligence | null): AnalysisView {
  return { info, status: info?.climaxes.length ? 'ready' : 'empty' };
}

type LocalReply = TrackIntelligence | 'waiting' | 'analyzing' | 'unavailable' | null;

export function useTrackAnalysis(
  source: AnalysisSource | null, duration: number, lines: LyricLine[], enabled: boolean,
): AnalysisView {
  const preview = useMemo(() => import.meta.env.DEV && source?.preview
    ? validatedIntelligence(source.preview, source.catalogDuration ?? duration) : null, [source, duration]);
  const [fetched, setFetched] = useState<{ recording: Recording; marker: Marker | null } | null>(null);
  const [local, setLocal] = useState<(AnalysisView & {
    source: AnalysisSource; duration: number; lines: LyricLine[];
  }) | null>(null);
  const valid = !!source && !source.isTrial && matchesFullDuration(duration, source.catalogDuration);
  const recording = enabled && valid ? source?.recording : undefined;
  useEffect(() => {
    if (!recording) return;
    let active = true;
    void loadMarker(recording).then(marker => {
      if (active) setFetched({ recording, marker });
    });
    return () => { active = false; };
  }, [recording]);

  // Late lyrics can extend the timeline, but must never start another request.
  const online = useMemo(() => recording && fetched?.recording === recording
    ? resultView(platformIntelligence(recording, fetched.marker, lines, duration, source?.catalogDuration))
    : null, [recording, fetched, lines, duration, source?.catalogDuration]);

  useEffect(() => {
    if (!enabled || !valid || !source?.localPath) return;
    let active = true;
    let timer: number | undefined;
    const polling = new AnalysisPolling();
    const request = {
      trackId: source.trackId, localPath: source.localPath, duration, isTrial: false,
      chorusRanges: repeatedChorusRanges(lines),
    };
    const poll = async () => {
      let reply: LocalReply;
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        if (!active) return;
        reply = await invoke<LocalReply>('request_track_analysis', { request });
      } catch { reply = 'unavailable'; }
      if (!active) return;
      const view: AnalysisView = reply && typeof reply === 'object'
        ? resultView(validatedIntelligence(reply, duration))
        : { info: null, status: reply ?? 'analyzing' };
      if (view.status === 'waiting' || view.status === 'analyzing') {
        const delay = polling.next(view.status, 0, performance.now());
        if (delay === null) view.status = 'unavailable';
        else timer = window.setTimeout(poll, delay);
      }
      setLocal({ ...view, source, duration, lines });
    };
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [enabled, valid, source, duration, lines]);

  if (!enabled) return { status: 'off', info: null };
  if (!source) return { status: 'idle', info: null };
  if (preview) return resultView(preview);
  if (!source.isTrial && !duration) return { status: 'waiting', info: null };
  if (!valid || !(source.localPath || recording)) return { status: 'unavailable', info: null };
  if (recording) return online ?? { status: 'waiting', info: null };
  if (local?.source === source && local.duration === duration && local.lines === lines) return local;
  return { status: 'analyzing', info: null };
}
