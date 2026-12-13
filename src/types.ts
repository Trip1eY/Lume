export interface LyricWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface LyricLine {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
  echoText?: string;
  echoStartTime?: number;
  echoEndTime?: number;
  words?: LyricWord[];
}

export type NeteaseQuality = 'standard' | 'exhigh' | 'lossless' | 'hires';

export type FmModeKey =
  | 'DEFAULT'
  | 'FAMILIAR'
  | 'EXPLORE'
  | 'NIGHT_EMO'
  | 'FOCUS'
  | 'CURE'
  | 'RELAX'
  | 'EXERCISE';

export interface NeteaseUser {
  uid: number;
  nickname: string;
  avatarUrl: string;
  vipType: number;
}

export interface NeteaseSessionInfo {
  loggedIn: boolean;
  user?: NeteaseUser | null;
  likedIds: string[];
  proxyBaseUrl?: string;
}

export interface NeteasePlaylist {
  id: string;
  name: string;
  coverUrl: string;
  trackCount: number;
  playCount?: number;
  creator?: string;
  isLikedList?: boolean;
  copywriter?: string;
}

export interface NeteaseTrackItem {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl?: string;
  fee?: number; // 1 = VIP, 4 = paid album, 8 = free/HQ
  reason?: string;
}

export interface KugouUser {
  userid: number;
  nickname: string;
  avatarUrl: string;
  vipType: number;
}

export interface KugouSessionInfo {
  loggedIn: boolean;
  user?: KugouUser | null;
  proxyBaseUrl?: string;
}

export interface KugouPlaylist {
  id: string;
  listId: number;
  name: string;
  coverUrl: string;
  trackCount: number;
  creator?: string;
  isLikedList?: boolean;
}

export interface KugouTrackItem {
  hash: string;
  audioId?: number;
  hqHash?: string | null;
  sqHash?: string | null;
  resHash?: string | null;
  albumId: string;
  albumAudioId: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl?: string;
  privilege: number;
  reason?: string;
}

export interface QqMusicUser {
  musicid: string;
  nickname: string;
  avatarUrl: string;
  vipType: number; // 0 = 普通, 1 = 绿钻, 2 = 超级会员
  loginType: number; // 1 = 微信, 2 = QQ
}

export interface QqMusicSessionInfo {
  loggedIn: boolean;
  user?: QqMusicUser | null;
  likedMids: string[];
  proxyBaseUrl?: string;
}

export interface QqMusicPlaylist {
  id: string;
  dirId: number;
  name: string;
  coverUrl: string;
  trackCount: number;
  creator?: string;
  isLikedList?: boolean;
}

export interface QqMusicTrackItem {
  id: number;
  previewMs?: [number, number] | null;
  mid: string;
  mediaMid: string;
  vs0?: string | null;
  title: string;
  artist: string;
  album: string;
  albumMid: string;
  duration: number;
  coverUrl?: string;
  payPlay: number;
  hasFlac: boolean;
  has320: boolean;
  reason?: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  catalogDuration?: number;
  audioSrc: string;
  path?: string;
  coverUrl?: string;
  embeddedCover?: boolean;
  lyricsRaw?: string;
  translatedLyricsRaw?: string;
  lyricsPath?: string;
  isDemo?: boolean;
  neteaseId?: string;
  neteaseFee?: number;
  kugouHash?: string;
  kugouAudioId?: number;
  kugouHqHash?: string;
  kugouSqHash?: string;
  kugouResHash?: string;
  kugouAlbumId?: string;
  kugouAlbumAudioId?: number;
  kugouPrivilege?: number;
  qqMid?: string;
  qqPreviewMs?: [number, number];
  qqMediaMid?: string;
  qqSongId?: number;
  qqVs0?: string;
  qqPayPlay?: number;
  qualityLabel?: string;
}

export type CoverDisplayMode =
  | 'ending'
  | 'intro_ending'
  | 'always_card'
  | 'always_pill'
  | 'hidden';

export type ThemeMode =
  | 'mint_mist'
  | 'album_glow_light'
  | 'album_glow_dark'
  | 'album_mist'
  | 'warm_paper'
  | 'obsidian';

export type WaveformStyle = 'needle' | 'silk' | 'bars';

export type FontStyle =
  | 'minimal_sans'
  | 'ultra_light'
  | 'editorial_serif'
  | 'bold_modern'
  | 'classic_kai'
  | 'rounded_soft';

export type LyricTextEffect = 'soft' | 'float_shadow' | 'extrude_3d' | 'neon_glow';

export type IslandStage = 'hidden' | 'pill' | 'square' | 'wide';

export type CameraMode = 'spatial_warp' | 'line_guided' | 'random_drift' | 'static';

export type PlayMode = 'list_loop' | 'single_loop' | 'shuffle';

export type EchoMode = 'smart' | 'explicit' | 'always' | 'off';

export type ClimaxMode = 'off' | 'subtle' | 'cinematic';
export type TrackAnalysisStatus = 'idle' | 'waiting' | 'analyzing' | 'unavailable' | 'empty' | 'ready' | 'off';
export interface ClimaxMood {
  label: 'passionate' | 'melancholic' | 'ethereal' | 'energetic' | 'calm';
  warmth: number;
  intensity: number;
}

export type ClimaxSection = { startTime: number; endTime: number } & (
  | { origin?: undefined; confidence: number; peakEnergy: number }
  | { origin: 'netease' | 'kugou' | 'qq' | 'lyrics'; confidence?: never; peakEnergy?: never }
);

export interface TrackIntelligence {
  source: 'rule' | 'local_ai' | 'platform';
  mood: ClimaxMood;
  bpm?: number;
  downbeats?: number[];
  climaxes: ClimaxSection[];
  vocalTimeline?: Array<[number, number]>;
}

export type LyricRevealMode = 'char' | 'karaoke' | 'line';

export type LyricStageLayout = 'cinema' | 'spatial_plane';

export type SpatialPlaneMotion = 'rhythmic_glide' | 'static';

export type LyricTransitionStyle =
  | 'mist_rise'
  | 'spatial_zoom'
  | 'ink_sweep'
  | 'cinema_fade'
  | 'float_scale';

export type SpatialEffectType =
  | 'dot_matrix'
  | 'silk_ink'
  | 'starlight_field'
  | 'acoustic_rings'
  | 'aurora_wave'
  | 'optical_grating'
  | 'water_ripples'
  | 'light_corridor'
  | 'none';

export interface TweakSettings {
  climaxMode: ClimaxMode;
  lastClimaxMode?: Exclude<ClimaxMode, 'off'>;
  climaxCameraMotion: boolean;
  showClimaxMarkers: boolean;
  // Cover & Dynamic Island
  coverMode: CoverDisplayMode;
  endingLeadSeconds: number;
  morphSpeed: number;
  coverTitleBrackets: boolean;

  // Lyrics Typography, Stage Layout, Reveal Mode & Enter/Exit Transitions
  lyricStageLayout: LyricStageLayout;
  lyricRevealMode: LyricRevealMode;
  lyricTransition: LyricTransitionStyle;
  fontSize: number;
  letterSpacing: number;
  fontStyle: FontStyle;
  lyricTextEffect: LyricTextEffect;
  charStaggerMs: number;
  charEnterDurationMs: number;
  enterBlurPx: number;
  enterLiftPx: number;
  exitDurationMs: number;
  exitBlurPx: number;
  exitDriftPx: number;
  lyricOffsetMs: number;

  // Subtle Lyric Tail Echo / Repeat Overlay
  echoMode: EchoMode;
  echoOpacity: number;
  echoScale: number;
  echoBlurPx: number;

  // True 3D Line-Guided Virtual Camera Motion & Spatial Depth
  cameraMode: CameraMode;
  spatialPlaneMotion: SpatialPlaneMotion;
  cameraTravel: number;
  cameraTilt: number;
  spatialDepth: number;
  cameraSeed: number;

  // 3D Spatial Background Visual Effects
  spatialEffect: SpatialEffectType;
  showRibbons: boolean;
  ribbonOpacity: number;
  ribbonLength: number;
  ribbonSpeed: number;
  ribbonAmplitude: number;
  ribbonAudioReact: number;

  // Bottom Oscilloscope Waveform
  showWaveform: boolean;
  waveformStyle: WaveformStyle;
  waveformSensitivity: number;
  waveformWidthPct: number;
  waveformThickness: number;

  // Atmospheric Beat-Reactive & Album-Cover Glow Background
  theme: ThemeMode;
  breathIntensity: number;
  breathSpeed: number;
  beatBloomIntensity: number;
  autoHideControls: boolean;

  // NetEase Audio Quality & Playback Loop/Shuffle Mode
  neteaseQuality: NeteaseQuality;
  playMode: PlayMode;
  crossfadeEnabled: boolean;
}

export interface PaletteColors {
  climaxAccent?: [number, number, number];
  /** Background only, from ice blue (-1) to amber (+1). */
  climaxTemperature?: number;
  bgBase: string;
  mistPrimary: [number, number, number];
  mistSecondary: [number, number, number];
  beatAccent: [number, number, number];
  vignette: [number, number, number];
  inkPrimary: string;
  inkMuted: string;
  ribbonMain: [number, number, number];
  ribbonSub: [number, number, number];
  waveColor: string;
  isDark: boolean;
  albumAmbient?: 'light' | 'dark';
}
