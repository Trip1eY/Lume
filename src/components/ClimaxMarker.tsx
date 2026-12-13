interface ClimaxMarkerProps {
  start: number;
  end: number;
  duration: number;
  time: number;
  label?: string;
  hovered?: boolean;
  crossfading?: boolean;
}

export function ClimaxMarker({ start, end, duration, time, label, hovered, crossfading }: ClimaxMarkerProps) {
  const length = end - start;
  const played = Math.max(0, Math.min(1, (time - start) / length));
  return (
    <span className="dock-climax-marker"
      role={label ? 'img' : undefined} aria-label={label && `高潮区间 ${label}`}
      data-active={!crossfading && played > 0 && played < 1 ? '' : undefined}
      data-hovered={hovered ? '' : undefined}
      style={{ left: `${100 * start / duration}%`, width: `${100 * length / duration}%` }}>
      <span className="dock-scrubber-fill" style={{ width: `${100 * played}%` }} />
    </span>
  );
}
