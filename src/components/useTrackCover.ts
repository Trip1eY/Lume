import { useEffect, useState } from 'react';
import type { Track } from '../types';

// Bound image reads even when a long local queue is scrolled rapidly.
const pending = new Set<() => Promise<void>>();
let active = 0;
function pump() {
  for (const task of pending) {
    if (active >= 2) break;
    pending.delete(task);
    active++;
    void task().finally(() => { active--; pump(); });
  }
}

async function thumbnail(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 80;
    canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2,
      side, side, 0, 0, 80, 80);
    return canvas.toDataURL('image/webp', 0.85);
  } finally {
    bitmap.close();
  }
}

export function useTrackCover(track: Track | null, small = false) {
  const path = track?.embeddedCover && !track.coverUrl ? track.path : undefined;
  const [loaded, setLoaded] = useState<{ path: string; url: string }>();
  useEffect(() => {
    setLoaded(undefined);
    if (!path) return;
    let cancelled = false;
    let objectUrl: string | undefined;
    const load = async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        if (cancelled) return;
        const bytes = await invoke<ArrayBuffer>('read_embedded_cover', { path });
        if (cancelled) return;
        const blob = new Blob([bytes]);
        const url = small ? await thumbnail(blob) : (objectUrl = URL.createObjectURL(blob));
        if (!cancelled) setLoaded({ path, url });
      } catch { /* keep the default cover if this file changed or cannot decode */ }
    };
    pending.add(load);
    pump();
    return () => {
      cancelled = true;
      pending.delete(load);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, small]);
  return track?.coverUrl ?? (path && loaded?.path === path ? loaded.url : undefined);
}
