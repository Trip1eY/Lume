import React from 'react';
import { Disc3 } from 'lucide-react';
import { IslandStage, PaletteColors, Track, TweakSettings } from '../types';

interface DynamicIslandCardProps {
  stage: IslandStage;
  track: Track;
  settings: TweakSettings;
  palette: PaletteColors;
  stageScale: number;
  tiltRef: React.RefObject<HTMLDivElement | null>;
  onCardClick?: () => void;
}

export const DynamicIslandCard: React.FC<DynamicIslandCardProps> = ({
  stage,
  track,
  settings,
  palette,
  stageScale,
  tiltRef,
  onCardClick,
}) => {
  const speed = Math.max(0.4, settings.morphSpeed);
  const dropMs = Math.round(540 / speed);
  const expandVMs = Math.round(620 / speed);
  const expandHMs = Math.round(920 / speed);
  const textFadeMs = Math.round(440 / speed);

  const formattedTitle = settings.coverTitleBrackets
    ? `《${track.title.length === 2 ? `${track.title[0]} ${track.title[1]}` : track.title}》`
    : track.title;

  const isExpandedArt = stage === 'square' || stage === 'wide';
  const isWide = stage === 'wide';
  const isPill = stage === 'pill';
  const [br, bg, bb] = palette.beatAccent;

  return (
    <div
      className={`island-overlay island-stage-${stage}`}
      style={
        {
          '--island-drop-ms': `${dropMs}ms`,
          '--island-expand-v-ms': `${expandVMs}ms`,
          '--island-expand-h-ms': `${expandHMs}ms`,
          '--island-text-ms': `${textFadeMs}ms`,
          '--island-scale': `${stageScale.toFixed(3)}`,
        } as React.CSSProperties
      }
    >
      <div className="island-scale-box">
        <div ref={tiltRef} className="island-tilt-box">
          {/* Soft ambient halo radiating behind obsidian card on expanded states */}
        <div
          className={`island-ambient-halo ${isExpandedArt ? 'is-visible' : ''}`}
          style={{
            background: `radial-gradient(ellipse 68% 60% at 50% 52%, rgba(${br}, ${bg}, ${bb}, ${palette.isDark ? 0.36 : 0.42}) 0%, rgba(${br}, ${bg}, ${bb}, 0) 74%)`,
          }}
          aria-hidden="true"
        />

        <div
          className={`island-shell island-shell-${stage}`}
          onClick={onCardClick}
          role="button"
          tabIndex={stage === 'hidden' ? -1 : 0}
          aria-label="专辑封面灵动卡片"
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && onCardClick) {
              e.preventDefault();
              onCardClick();
            }
          }}
        >
          {/* Artwork morphs seamlessly from 44px pill badge -> 256px square hero cover */}
          <div className={`island-artwork-wrap ${isExpandedArt ? 'is-expanded' : ''}`}>
            {track.coverUrl ? (
              <img
                src={track.coverUrl}
                alt={track.title}
                className="island-artwork-img"
                draggable={false}
              />
            ) : (
              <div className="island-artwork-fallback">
                <Disc3 size={isExpandedArt ? 54 : 20} strokeWidth={1.3} />
              </div>
            )}
            <div className="island-artwork-gloss" />
          </div>

          {/* Stage 1 Pill Label: "正在播放" */}
          <div className={`island-pill-label ${isPill ? 'is-visible' : ''}`}>
            正在播放
          </div>

          {/* Stage 3 Wide Card Metadata: Song Title & Artist */}
          <div className={`island-meta-panel ${isWide ? 'is-visible' : ''}`}>
            <div
              className="island-meta-title"
              title={track.title}
              style={{
                fontSize:
                  formattedTitle.length >= 8
                    ? '14px'
                    : formattedTitle.length >= 6
                    ? '15.5px'
                    : '19px',
                letterSpacing: formattedTitle.length >= 6 ? '0.03em' : '0.08em',
              }}
            >
              {formattedTitle}
            </div>
            <div className="island-meta-artist" title={track.artist}>
              {track.artist}
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
