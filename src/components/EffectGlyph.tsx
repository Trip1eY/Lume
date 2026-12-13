import type { ReactElement } from 'react';
import type { SpatialEffectType } from '../types';

const scenes: Record<SpatialEffectType, ReactElement> = {
  dot_matrix: (
    <g strokeDasharray="0.01 4">
      <path opacity=".35" d="M12 7 Q21 1 30 5 T48 5" />
      <path opacity=".55" strokeWidth="1.4" d="M10 10 Q20 3 30 8 T50 8" />
      <path opacity=".75" strokeWidth="1.7" d="M8 13 Q19 5 30 11 T52 11" />
      <path strokeWidth="2" strokeDasharray="0.01 4.5" d="M6 17 Q18 8 30 14 T54 14" />
    </g>
  ),
  silk_ink: (
    <>
      <path opacity=".45" d="M5 12 C21 23 32 -5 55 9" />
      <path opacity=".65" d="M6 10 C22 -6 35 27 54 8" />
      <path stroke="none" fill="currentColor" d="M4 13 C23 -12 35 32 56 5 C34 26 25 -15 4 13Z" />
    </>
  ),
  starlight_field: (
    <g stroke="none" fill="currentColor">
      <path d="M27 2 Q27.7 9 33 9.5 Q27.7 10 27 17 Q26.3 10 21 9.5 Q26.3 9 27 2Z" />
      <path opacity=".8" d="M41 8 Q41.4 12 45 12.5 Q41.4 13 41 17 Q40.6 13 37 12.5 Q40.6 12 41 8Z" />
      <path opacity=".6" d="M14 3 Q14.4 6 17 6.5 Q14.4 7 14 10 Q13.6 7 11 6.5 Q13.6 6 14 3Z" />
      <path stroke="currentColor" strokeWidth="1.8" d="M8 13h.1 M19 16h.1 M35 4h.1 M48 7h.1 M52 14h.1" />
    </g>
  ),
  acoustic_rings: (
    <>
      <path d="M19 10 C18 6 24 6 26 3 S31 4 34 3 S39 7 41 9 C45 14 35 17 31 17 S20 16 19 10Z" />
      <ellipse opacity=".62" cx="30" cy="10" rx="13" ry="6" transform="rotate(-20 30 10)" />
      <ellipse opacity=".42" cx="30" cy="10" rx="13" ry="6.5" transform="rotate(20 30 10)" />
    </>
  ),
  aurora_wave: (
    <>
      <path opacity=".3" d="M6 7 C17 11 18 -1 29 5 S41 1 54 5" />
      <path opacity=".55" d="M6 10 C18 14 19 0 30 8 S42 3 54 8" />
      <path d="M6 13 C19 17 20 2 31 11 S43 5 54 11" />
      <path opacity=".55" d="M6 16 C20 20 21 4 32 14 S44 7 54 14" />
    </>
  ),
  optical_grating: (
    <g strokeLinecap="butt">
      <path opacity=".22" d="M10 2v16 M14 2v16 M46 2v16 M50 2v16" />
      <path opacity=".5" strokeWidth="1.5" d="M18 2v16 M22 2v16 M38 2v16 M42 2v16" />
      <path strokeWidth="2" d="M26 2v16 M30 2v16 M34 2v16" />
      <path opacity=".5" d="M7 15 Q30 -3 53 15" />
    </g>
  ),
  water_ripples: (
    <>
      <circle cx="30" cy="4" r="1.8" fill="currentColor" stroke="none" />
      <ellipse cx="30" cy="11" rx="7" ry="1.8" />
      <path opacity=".65" d="M22 7.5 C9 9 13 15.5 30 15.5 S51 9 38 7.5" />
      <path opacity=".35" d="M13 7 C0 11 9 18.5 30 18.5 S60 11 47 7" />
    </>
  ),
  light_corridor: (
    <>
      <path opacity=".36" d="M6 1 25 7 M54 1 35 7 M6 19 25 13 M54 19 35 13" />
      <rect opacity=".48" x="11" y="2" width="38" height="16" rx="3" />
      <rect opacity=".75" x="18" y="4.5" width="24" height="11" rx="2" transform="rotate(-7 30 10)" />
      <rect x="24" y="7" width="12" height="6" rx="1.4" transform="rotate(-14 30 10)" />
    </>
  ),
  none: (
    <>
      <path opacity=".38" d="M21 3h-6v4 M39 3h6v4 M21 17h-6v-4 M39 17h6v-4" />
      <path d="M26 10h8" />
    </>
  ),
};

export function EffectGlyph({ effect }: { effect: SpatialEffectType }) {
  return (
    <svg className="effect-glyph" aria-hidden="true" width="60" height="20" viewBox="0 0 60 20"
      fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
      {scenes[effect]}
    </svg>
  );
}
