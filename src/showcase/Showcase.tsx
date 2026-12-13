import { useEffect, useState, type ComponentType, type Dispatch, type SetStateAction } from 'react';
import { AudioLines, Columns3, Pause, Play, RotateCcw, Volume2, VolumeX, Waves } from 'lucide-react';
import { createShowcaseSound } from '../audio/showcaseSound';
import { ClimaxMarker } from '../components/ClimaxMarker';
import type { Track, TrackIntelligence, TweakSettings } from '../types';
import { DEFAULT_SETTINGS } from '../utils/presets';

interface ControlsProps {
  settings: TweakSettings;
  setSettings: Dispatch<SetStateAction<TweakSettings>>;
  playing: boolean;
  ready: boolean;
  time: number;
  onToggle: () => void;
  onSeek: (time: number) => void;
  volume: number;
  setVolume: (volume: number) => void;
}

export interface Showcase {
  settings: TweakSettings;
  create: () => { track: Track; info: TrackIntelligence };
  Controls: ComponentType<ControlsProps>;
}

const duration = 48;
const sections = [
  { startTime: 6, endTime: 16, peakEnergy: 0.78, confidence: 0.94 },
  { startTime: 26, endTime: 38, peakEnergy: 0.96, confidence: 0.97 },
];
const scenes = [
  { id: 'optical_grating', name: '流光光栅', icon: Columns3 },
  { id: 'water_ripples', name: '水镜涟漪', icon: Waves },
] as const;
const pct = (time: number) => time / duration * 100 + '%';

function Controls({ settings, setSettings, playing, ready, time, onToggle, onSeek, volume, setVolume }: ControlsProps) {
  const [auto, setAuto] = useState(true);
  const [lastVolume, setLastVolume] = useState(0.65);
  const first = time < 20.8;
  const intro = !playing && time < 0.08;
  const ended = !playing && time >= duration - 0.02;
  const selected = settings.spatialEffect;
  const cinematic = settings.climaxMode === 'cinematic';
  const veil = playing && auto && Math.abs(time - 20.8) < 0.5;

  useEffect(() => {
    if (!auto) return;
    const id = scenes[first ? 0 : 1].id;
    setSettings(value => value.spatialEffect === id ? value : { ...value, spatialEffect: id });
  }, [auto, first, setSettings]);

  function replay(start: number) {
    onSeek(start);
    if (!playing) onToggle();
  }

  return (
    <div className="study" data-intro={intro} data-veil={veil}>
      <header>
        <div className="study-brand"><b>LUME</b><span>高潮演出</span></div>
        <div className="study-tabs" role="group" aria-label="演出方式">
          <button aria-pressed={auto} onClick={() => setAuto(true)}>连播</button>
          {scenes.map(({id, name, icon: Icon}) => (
            <button key={id} aria-pressed={!auto && selected === id} data-active={selected === id}
              onClick={() => { setAuto(false); setSettings(value => ({...value, spatialEffect: id})); }}>
              <Icon size={15} strokeWidth={1.7} />{name}
            </button>
          ))}
        </div>
      </header>
      {intro ? (
        <div className="study-start">
          <div className="study-kicker">TIDAL LIGHT</div>
          <h1>潮汐</h1>
          <button className="study-play" disabled={!ready} onClick={onToggle}>
            <Play size={15} fill="currentColor" />{ready ? '播放样板' : '准备配乐中'}
          </button>
          <div className="study-note">原创配乐 · 48 秒</div>
        </div>
      ) : (
        <div className="study-bar">
          <button className="study-main" aria-label={playing ? '暂停' : '播放'}
            onClick={() => ended ? replay(0) : onToggle()}>
            {playing ? <Pause size={15} fill="currentColor" /> : ended ? <RotateCcw size={17}/> : <Play size={15} fill="currentColor" />}
          </button>
          <span className="study-clock">00:{String(Math.floor(time)).padStart(2, '0')}</span>
          <div className="study-progress">
            {sections.map(s => <ClimaxMarker key={s.startTime} start={s.startTime} end={s.endTime}
              duration={duration} time={time} />)}
            <div style={{width: pct(time)}} />
            <input type="range" min={0} max={duration} step={0.1} value={time} aria-label="播放进度"
              onChange={e => onSeek(+e.target.value)}/>
          </div>
          <span className="study-clock study-total">00:48</span>
          {sections.map((s,i) => (
            <button key={s.startTime} title={'从蓄势前重播第' + (i+1) + '段'} onClick={() => replay(s.startTime - 4)}>
              <RotateCcw size={13}/>{i ? '第二段' : '第一段'}
            </button>
          ))}
          <button className="study-intensity" title="切换演出强度" onClick={() =>
            setSettings(value => ({...value, climaxMode: cinematic ? 'subtle' : 'cinematic'}))}>
            <AudioLines size={14}/>{cinematic ? '电影感' : '轻柔'}
          </button>
          <button aria-label={volume ? '静音' : '取消静音'} onClick={() => {
            if (volume) setLastVolume(volume);
            setVolume(volume ? 0 : lastVolume);
          }}>{volume ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button>
        </div>
      )}
    </div>
  );
}

export const showcase: Showcase = {
  settings: {
    ...DEFAULT_SETTINGS, theme: 'obsidian', coverMode: 'hidden', echoMode: 'off',
    spatialEffect: 'optical_grating', climaxMode: 'cinematic', cameraMode: 'line_guided',
    cameraTravel: 0.65, cameraTilt: 0.65, autoHideControls: false,
  },
  create: () => ({
    track: {
      id: 'lume-tidal-light', title: '潮汐', artist: 'Lume', album: '', duration,
      audioSrc: URL.createObjectURL(createShowcaseSound()),
      lyricsRaw: [
        '[00:00.00]风从很远的地方来',
        '[00:03.00]把海面吹成一封信',
        '[00:06.00]光穿过我',
        '[00:09.00]散成千万个你',
        '[00:12.50]落在潮汐里',
        '[00:16.00]天色一点点沉下去',
        '[00:20.00]我闭上眼睛',
        '[00:23.00]听见海在倒数',
        '[00:26.00]光穿过我',
        '[00:29.00]这一次没有岸',
        '[00:32.00]你向我奔来',
        '[00:35.00]整片海都在回响',
        '[00:38.00]一圈又一圈',
        '[00:42.00]直到风也停了',
        '[00:45.00]只剩潮汐',
      ].join('\n'),
    },
    // Hand-timed cues for the demo recording only. Never sent to the analysis cache.
    info: {
      source: 'rule', mood: { label: 'energetic', warmth: 0.28, intensity: 0.9 }, bpm: 120,
      downbeats: Array.from({length: 24}, (_, i) => i * 2), climaxes: sections,
    },
  }),
  Controls,
};
