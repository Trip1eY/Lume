import { TweakSettings } from '../types';

export const DEFAULT_SETTINGS: TweakSettings = {
  climaxMode: 'subtle',
  climaxCameraMotion: true,
  showClimaxMarkers: true,
  // Frame-calibrated & beat-snapped defaults
  coverMode: 'ending',
  endingLeadSeconds: 7,
  morphSpeed: 1.0,
  coverTitleBrackets: true,

  // Crisp, beat-locked per-character lyrics
  lyricStageLayout: 'cinema',
  lyricRevealMode: 'char',
  lyricTransition: 'spatial_zoom',
  fontSize: 44,
  letterSpacing: 0.04,
  fontStyle: 'minimal_sans',
  lyricTextEffect: 'soft',
  charStaggerMs: 95,
  charEnterDurationMs: 280,
  enterBlurPx: 11,
  enterLiftPx: 9,
  exitDurationMs: 380,
  exitBlurPx: 11,
  exitDriftPx: 12,
  lyricOffsetMs: 0,

  // Tightly synced vocal echo / tail repeat
  echoMode: 'smart',
  echoOpacity: 0.26,
  echoScale: 1.56,
  echoBlurPx: 2.0,

  // True 3D C2 spatial camera transitions
  cameraMode: 'spatial_warp',
  spatialPlaneMotion: 'rhythmic_glide',
  cameraTravel: 1.05,
  cameraTilt: 1.05,
  spatialDepth: 1.2,
  cameraSeed: 17,

  spatialEffect: 'dot_matrix',
  showRibbons: true,
  ribbonOpacity: 0.88,
  ribbonLength: 1.4,
  ribbonSpeed: 1.0,
  ribbonAmplitude: 1.05,
  ribbonAudioReact: 0.68,

  showWaveform: true,
  waveformStyle: 'needle',
  waveformSensitivity: 1.25,
  waveformWidthPct: 44,
  waveformThickness: 1.35,

  theme: 'album_glow_light',
  breathIntensity: 0.86,
  breathSpeed: 1.0,
  beatBloomIntensity: 1.08,
  autoHideControls: true,

  neteaseQuality: 'lossless',
  playMode: 'list_loop',
  crossfadeEnabled: false,
};

export interface PresetItem {
  id: string;
  name: string;
  desc: string;
  patch: Partial<TweakSettings>;
}

export const PRESETS: PresetItem[] = [
  {
    id: 'dot_gallery',
    name: '空间穿梭',
    desc: 'Z 轴纵深空间穿梭 + 3D 立体点阵 + 封面浅雾流光',
    patch: {
      theme: 'album_glow_light',
      spatialEffect: 'dot_matrix',
      showRibbons: true,
      lyricRevealMode: 'char',
      lyricTransition: 'spatial_zoom',
      spatialDepth: 1.25,
      cameraMode: 'spatial_warp',
      coverMode: 'ending',
    },
  },
  {
    id: 'album_night',
    name: '封面暗夜',
    desc: 'Apple Music 式专辑流光暗底 + 空间穿梭 + 逐字流光扫亮',
    patch: {
      theme: 'album_glow_dark',
      spatialEffect: 'dot_matrix',
      showRibbons: true,
      lyricRevealMode: 'karaoke',
      lyricTransition: 'spatial_zoom',
      spatialDepth: 1.3,
      coverMode: 'intro_ending',
      cameraMode: 'spatial_warp',
      beatBloomIntensity: 1.18,
    },
  },
  {
    id: 'original',
    name: '原版墨丝',
    desc: '天青雾白 + 3D 水墨丝带 + 雾散轻升逐字卡点',
    patch: {
      theme: 'mint_mist',
      spatialEffect: 'silk_ink',
      showRibbons: true,
      lyricRevealMode: 'char',
      lyricTransition: 'mist_rise',
      spatialDepth: 1.1,
      coverMode: 'ending',
      cameraMode: 'line_guided',
    },
  },
  {
    id: 'pure_zen',
    name: '极简整段',
    desc: '暖白纸面 + 整段胶片溶影 + 静谧无干扰舞台',
    patch: {
      theme: 'warm_paper',
      coverMode: 'hidden',
      spatialEffect: 'none',
      showRibbons: false,
      cameraMode: 'static',
      lyricRevealMode: 'line',
      lyricTransition: 'cinema_fade',
      echoMode: 'explicit',
      fontStyle: 'editorial_serif',
      letterSpacing: 0.08,
      beatBloomIntensity: 0.45,
    },
  },
];

const STORAGE_KEY = 'lume_player_settings_v6';

export function loadSettings(): TweakSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Omit<Partial<TweakSettings>, 'spatialEffect'> & {
      spatialEffect?: string;
    };
    // Seamlessly migrate retired or experimental spatial effect IDs to optical_grating
    if (
      parsed.spatialEffect === 'floating_prism' ||
      parsed.spatialEffect === 'tyndall_rays' ||
      parsed.spatialEffect === 'liquid_glass' ||
      parsed.spatialEffect === 'dot_morph'
    ) {
      parsed.spatialEffect = 'optical_grating';
    }
    return { ...DEFAULT_SETTINGS, ...(parsed as Partial<TweakSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: TweakSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
