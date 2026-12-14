import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  FmModeKey,
  IslandStage,
  KugouTrackItem,
  KugouUser,
  NeteaseQuality,
  NeteaseTrackItem,
  NeteaseUser,
  PlayMode,
  QqMusicTrackItem,
  QqMusicUser,
  SpatialEffectType,
  Track,
  TweakSettings,
} from './types';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './utils/presets';
import { findActiveLyricIndex, parseLrc } from './utils/lrcParser';
import { extractAlbumAccent, ExtractedAccent, resolvePalette } from './utils/colorExtract';
import { buildShotPlan, CameraPose, CinematicCameraRig } from './utils/cameraChoreography';
import {
  neteaseFmTrash,
  neteaseGetLyrics,
  neteaseGetPersonalFm,
  neteaseGetSession,
  neteaseLikeSong,
  neteaseMatchLyrics,
} from './utils/neteaseBridge';
import {
  kugouGetLyrics,
  kugouGetPersonalFm,
  kugouGetSession,
} from './utils/kugouBridge';
import {
  qqmusicGetLyrics,
  qqmusicGetPersonalFm,
  qqmusicGetSession,
  qqmusicLikeSong,
} from './utils/qqmusicBridge';
import { audioEngine } from './audio/audioEngine';
import { climaxControls, toggleClimaxMode } from './utils/dockControls';
import { analysisForTrack, useTrackAnalysis, type AnalysisSource } from './audio/useTrackAnalysis';
import { useLyricAI } from './audio/lyricAI';
import { PRELOAD_SECONDS } from './audio/crossfadePlayer';
import { mergeOnlineQueue, resolveTrackLyrics, resolveTrackSource } from './audio/trackSource';
import {
  applyUpdatePackageNative,
  buildTrackFromWebFile,
  importWebUrl,
  releaseUnusedWebUrls,
  checkGithubUpdateNative,
  downloadGithubUpdateNative,
  inspectNativeAudioPaths,
  inspectUpdatePackageNative,
  isMacDesktop,
  isTauriEnv,
  listenUpdateProgressNative,
  pickAudioFilesNative,
  pickAudioFolderNative,
  pickCoverFileNative,
  pickLyricsFileNative,
  pickUpdatePackageNative,
  readNativeImageDataUrl,
  readNativeTextFile,
  RemoteUpdateInfo,
  UpdateDownloadProgress,
  UpdatePackageInfo,
} from './utils/tauriBridge';
import { APP_VERSION } from './utils/changelog';
import { AtmosphereCanvas } from './components/AtmosphereCanvas';
import { SilkRibbonsCanvas } from './components/SilkRibbonsCanvas';
import { LyricStage } from './components/LyricStage';
import { SpatialLyricPlane } from './components/SpatialLyricPlane';
import { DynamicIslandCard } from './components/DynamicIslandCard';
import { WaveformCanvas } from './components/WaveformCanvas';
import { ControlDock } from './components/ControlDock';
import { TweakDrawer, type TweakTab } from './components/TweakDrawer';
import { PlaylistDrawer } from './components/PlaylistDrawer';
import { WindowChrome } from './components/WindowChrome';
import { UpdateModal } from './components/UpdateModal';
import { useTrackCover } from './components/useTrackCover';
import type { Showcase } from './showcase/Showcase';
import { BrandHero } from './components/BrandHero';
import { PlayerShell } from './components/PlayerShell';

const AUDIO_EXT_RE = /\.(mp3|flac|wav|m4a|ogg|aac|opus|webm)$/i;
const LYRIC_EXT_RE = /\.(lrc|txt)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const UPDATE_EXT_RE = /\.(zip|exe)$/i;
const climaxPreview = import.meta.env.DEV && !isTauriEnv() && new URLSearchParams(location.search).get('climaxPreview') === '1';

const EFFECT_CYCLE: Array<{ id: SpatialEffectType; label: string; hud: string }> = [
  { id: 'dot_matrix', label: '立体点阵', hud: '3D MATRIX' },
  { id: 'silk_ink', label: '水墨丝带', hud: 'SILK INK' },
  { id: 'starlight_field', label: '深空星域', hud: 'STARFIELD' },
  { id: 'acoustic_rings', label: '空间声环', hud: 'ORBIT RINGS' },
  { id: 'aurora_wave', label: '极光波纹', hud: 'AURORA WAVE' },
  { id: 'optical_grating', label: '流光光栅', hud: 'OPTICAL GRATING' },
  { id: 'water_ripples', label: '水镜涟漪', hud: 'WATER MIRROR' },
  { id: 'light_corridor', label: '时空光廊', hud: 'LIGHT PORTAL' },
  { id: 'none', label: '纯净留白', hud: 'PURE ZEN' },
];

const FM_MODE_LABELS: Record<FmModeKey, string> = {
  DEFAULT: '智能',
  FAMILIAR: '熟悉',
  EXPLORE: '探索',
  NIGHT_EMO: '深夜',
  FOCUS: '专注',
  CURE: '治愈',
  RELAX: '松弛',
  EXERCISE: '燃脂',
};

const INITIAL_CAMERA: CameraPose = {
  x: 0,
  y: 0,
  z: 0,
  rot: 0,
  zoom: 1,
  pitch: 0,
  yaw: 0,
  velX: 0,
  velY: 0,
  velZ: 0,
  velYaw: 0,
  velPitch: 0,
  ribbonHeadS: 0.8,
  ribbonCamS: 0.3,
  warpIntensity: 0,
};

const PLAY_MODE_LABELS: Record<PlayMode, string> = {
  list_loop: '列表循环',
  single_loop: '单曲循环',
  shuffle: '随机播放',
};

function neteaseItemToTrack(item: NeteaseTrackItem): Track {
  return {
    id: `ne-${item.id}`,
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
    catalogDuration: item.duration,
    audioSrc: '',
    coverUrl: item.coverUrl,
    neteaseId: item.id,
    neteaseFee: item.fee,
  };
}

function kugouItemToTrack(item: KugouTrackItem): Track {
  return {
    id: `kg-${item.hash.toLowerCase()}`,
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
    catalogDuration: item.duration,
    audioSrc: '',
    coverUrl: item.coverUrl,
    kugouHash: item.hash,
    kugouAudioId: item.audioId,
    kugouHqHash: item.hqHash ?? undefined,
    kugouSqHash: item.sqHash ?? undefined,
    kugouResHash: item.resHash ?? undefined,
    kugouAlbumId: item.albumId,
    kugouAlbumAudioId: item.albumAudioId,
    kugouPrivilege: item.privilege,
  };
}

function qqItemToTrack(item: QqMusicTrackItem): Track {
  return {
    id: `qq-${item.mid}`,
    title: item.title,
    artist: item.artist,
    album: item.album,
    duration: item.duration,
    catalogDuration: item.duration,
    audioSrc: '',
    coverUrl: item.coverUrl,
    qqMid: item.mid,
    qqPreviewMs: item.previewMs ?? undefined,
    qqMediaMid: item.mediaMid,
    qqSongId: item.id,
    qqVs0: item.vs0 ?? undefined,
    qqPayPlay: item.payPlay,
  };
}

type SelectionIntent = 'preload' | 'next' | 'select' | 'reconnect';
interface TrackSelection {
  id: string;
  quality: NeteaseQuality;
  intent: SelectionIntent;
  failed: boolean;
  onHandoff?: () => void;
}

export const App: React.FC<{ showcase?: Showcase }> = ({ showcase }) => {
  const isTauri = useMemo(() => isTauriEnv(), []);
  const demo = import.meta.env.DEV && !isTauri ? showcase : undefined;
  const preview = !!demo || climaxPreview;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [currentTrackId, setCurrentTrackId] = useState<string>('');
  const [settings, setSettings] = useState<TweakSettings>(() => demo?.settings ?? loadSettings());
  const [albumAccent, setAlbumAccent] = useState<ExtractedAccent | undefined>(undefined);

  // Playback state (high-frequency audioTimeRef avoids 60fps whole-App React re-renders!)
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const audioTimeRef = useRef<number>(0);
  const [duration, setDuration] = useState(0);
  const [analysisSource, setAnalysisSource] = useState<AnalysisSource | null>(null);
  const previewSource = useRef<AnalysisSource | null>(null);
  useEffect(() => {
    if (!import.meta.env.DEV || !preview) return;
    let cancelled = false;
    let url: string | undefined;
    const fixture = demo ? Promise.resolve(demo.create) :
      import('./audio/climaxPreview').then(m => m.createClimaxPreview);
    void fixture.then(create => {
      if (cancelled) return;
      const {track, info} = create();
      url = track.audioSrc;
      previewSource.current = { trackId: track.id, isTrial: false, catalogDuration: track.duration, preview: info };
      setAnalysisSource(previewSource.current);
      setTracks([track]);
    });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [demo, preview]);
  const [volume, setVolume] = useState(0.85);
  const soundingTrackRef = useRef<Track | null>(null);
  const selectionRef = useRef<TrackSelection | null>(null);
  const fmRefillRef = useRef('');
  const fmAdvanceRef = useRef('');
  const navigationRef = useRef(0);
  const stationRevisionRef = useRef(0);
  const shuffleHistoryRef = useRef<string[]>([]);
  const shuffleBagRef = useRef<string[]>([]);

  // Native NetEase Cloud Music Session & Personal FM state
  const [neteaseUser, setNeteaseUser] = useState<NeteaseUser | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [fmActive, setFmActive] = useState(false);
  const [fmMode, setFmMode] = useState<FmModeKey>('DEFAULT');
  const [fmQueue, setFmQueue] = useState<NeteaseTrackItem[]>([]);
  const fmFetchingRef = useRef<number | null>(null);

  // Native KuGou Music Session & Personal FM state
  const [kugouUser, setKugouUser] = useState<KugouUser | null>(null);
  const [kugouFmActive, setKugouFmActive] = useState(false);
  const [kugouFmQueue, setKugouFmQueue] = useState<KugouTrackItem[]>([]);
  const kugouFmFetchingRef = useRef<number | null>(null);

  // Native QQ Music Session & Guess-You-Like FM state
  const [qqUser, setQqUser] = useState<QqMusicUser | null>(null);
  const [qqLikedMids, setQqLikedMids] = useState<Set<string>>(() => new Set());
  const [qqFmActive, setQqFmActive] = useState(false);
  const [qqFmQueue, setQqFmQueue] = useState<QqMusicTrackItem[]>([]);
  const qqFmFetchingRef = useRef<number | null>(null);

  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [tweakOpen, setTweakOpen] = useState(false);
  const [tweakTab, setTweakTab] = useState<TweakTab>('visuals');
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<UpdatePackageInfo | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteUpdateInfo | null>(null);
  const [checkingRemote, setCheckingRemote] = useState(false);
  const [downloadingRemote, setDownloadingRemote] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [autoApplyCountdown, setAutoApplyCountdown] = useState<number | null>(null);
  const updateGeneration = useRef(0);
  const autoApplyCancelledRef = useRef(false);
  const autoApplyTimerRef = useRef<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isDragHover, setIsDragHover] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 960,
    h: typeof window !== 'undefined' ? window.innerHeight : 680,
  }));

  const [manualStage, setManualStage] = useState<IslandStage | null>(null);
  const manualTimersRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);

  const cameraRigRef = useRef<CinematicCameraRig>(new CinematicCameraRig());
  const cameraRef = useRef<CameraPose>({ ...INITIAL_CAMERA });
  const planeSwayRef = useRef({
    phase: 0,
    smoothEnergy: 0.1,
    smoothBeat: 0,
    smoothX: 0,
    smoothZ: 0,
    smoothYaw: 0,
    smoothPitch: 0,
  });
  const worldLayerRef = useRef<HTMLDivElement>(null);
  const islandTiltRef = useRef<HTMLDivElement>(null);
  const mouseNormRef = useRef({ x: 0, y: 0 });

  const audioInputRef = useRef<HTMLInputElement>(null);
  const lrcInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onResize = () => setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast({ message });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  // Opt in only on the web development URL. Never replace a user selection
  // that finished before the catalog request, and never start playback here.
  useEffect(() => {
    if (!import.meta.env.DEV || isTauri || preview) return;
    const ids = new URLSearchParams(location.search).get('devQueue');
    if (!ids) return;
    const controller = new AbortController();
    const { signal } = controller;
    void fetch('/api/netease/dev-queue?ids=' + encodeURIComponent(ids), { signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const items: NeteaseTrackItem[] = await response.json();
        if (!Array.isArray(items) || !items.length) throw new Error();
        const queue = items.map(neteaseItemToTrack);
        if (!signal.aborted) setTracks(current => current.length ? current : queue);
      })
      .catch(() => { if (!signal.aborted) showToast('测试队列加载失败，可从音乐中心选歌'); });
    return () => controller.abort();
  }, [isTauri, preview, showToast]);

  // Auto-load saved NetEase & KuGou sessions on startup
  const refreshNeteaseSession = useCallback(async () => {
    try {
      const info = await neteaseGetSession();
      if (info.loggedIn && info.user) {
        setNeteaseUser(info.user);
        setLikedIds(new Set(info.likedIds || []));
      } else {
        setNeteaseUser(null);
        setLikedIds(new Set());
      }
    } catch {
      // Offline or uninitialized
    }
  }, []);

  const refreshKugouSession = useCallback(async () => {
    try {
      const info = await kugouGetSession();
      if (info.loggedIn && info.user) {
        setKugouUser(info.user);
      } else {
        setKugouUser(null);
      }
    } catch {
      // Offline or uninitialized
    }
  }, []);

  const refreshQqSession = useCallback(async () => {
    try {
      const info = await qqmusicGetSession();
      if (info.loggedIn && info.user) {
        setQqUser(info.user);
        setQqLikedMids(new Set(info.likedMids || []));
      } else {
        setQqUser(null);
        setQqLikedMids(new Set());
      }
    } catch {
      // Offline or uninitialized
    }
  }, []);

  useEffect(() => {
    if (preview) return;
    refreshNeteaseSession();
    refreshKugouSession();
    refreshQqSession();
  }, [preview, refreshNeteaseSession, refreshKugouSession, refreshQqSession]);

  // Notify once right after upgrading to a new version
  useEffect(() => {
    if (demo) return;
    try {
      const prev = localStorage.getItem('lume_last_seen_version');
      if (prev && prev !== APP_VERSION) {
        showToast(`已更新至 Lume v${APP_VERSION} · 点击左上角版本号查看更新日志`);
      }
      localStorage.setItem('lume_last_seen_version', APP_VERSION);
    } catch {
      // Ignore storage errors
    }
  }, [showToast, demo]);

  const handleCancelAutoApply = useCallback(() => {
    autoApplyCancelledRef.current = true;
    if (autoApplyTimerRef.current) {
      window.clearInterval(autoApplyTimerRef.current);
      autoApplyTimerRef.current = null;
    }
    setAutoApplyCountdown(null);
  }, []);

  const invalidateUpdate = useCallback(() => {
    handleCancelAutoApply();
    setCheckingRemote(false);
    setDownloadingRemote(false);
    return ++updateGeneration.current;
  }, [handleCancelAutoApply]);

  const closeUpdate = useCallback(() => {
    invalidateUpdate();
    setUpdateModalOpen(false);
  }, [invalidateUpdate]);

  const openUpdate = useCallback(() => {
    setPendingUpdate(null);
    setUpdateError(null);
    setUpdateModalOpen(true);
  }, []);
  const closePlaylist = useCallback(() => setPlaylistOpen(false), []);
  const closeTweak = useCallback(() => setTweakOpen(false), []);

  const handleInspectUpdatePath = useCallback(async (pkgPath: string) => {
    const generation = invalidateUpdate();
    openUpdate();
    try {
      const info = await inspectUpdatePackageNative(pkgPath);
      if (generation !== updateGeneration.current) return;
      setPendingUpdate(info);
    } catch (err) {
      if (generation === updateGeneration.current) setUpdateError(String(err));
    }
  }, [invalidateUpdate, openUpdate]);

  const handlePickUpdatePackage = useCallback(async () => {
    if (!isTauri) {
      setUpdateError('离线压缩包自动更新仅在桌面版 lume-player.exe 中生效；请打开桌面程序并将 .zip 更新包拖入窗口。');
      return;
    }
    const picked = await pickUpdatePackageNative();
    if (picked) {
      await handleInspectUpdatePath(picked);
    }
  }, [isTauri, handleInspectUpdatePath]);

  const handleApplyUpdatePackage = useCallback(async () => {
    if (!pendingUpdate) return;
    setUpdateError(null);
    try {
      await applyUpdatePackageNative(pendingUpdate.packagePath);
    } catch (err) {
      setUpdateError(String(err));
    }
  }, [pendingUpdate]);

  const handleDownloadRemoteUpdate = useCallback(
    async (info: RemoteUpdateInfo, autoApply: boolean) => {
      if (!isTauri || !info.downloadUrl) return;
      const generation = invalidateUpdate();
      autoApplyCancelledRef.current = !autoApply;
      setUpdateError(null);
      setDownloadingRemote(true);
      setDownloadProgress({ downloaded: 0, total: info.assetSize || 0, percent: 0, phase: 'connecting' });
      setUpdateModalOpen(true);

      let unlisten: (() => void) | null = null;
      try {
        unlisten = await listenUpdateProgressNative((p) => {
          if (generation === updateGeneration.current) setDownloadProgress(p);
        });
        if (generation !== updateGeneration.current) return;
        const pkg = await downloadGithubUpdateNative(
          info.downloadUrl,
          info.assetName || `Lume-v${info.latestVersion}-update.zip`
        );
        if (generation !== updateGeneration.current) return;
        // Merge GitHub Release notes if ZIP manifest had only generic fallback
        const mergedPkg: UpdatePackageInfo =
          info.notes.length > 0 && pkg.notes.length <= 1
            ? { ...pkg, notes: info.notes, releaseDate: pkg.releaseDate || info.releaseDate }
            : pkg;
        setPendingUpdate(mergedPkg);
        setDownloadingRemote(false);

        if (autoApply && !autoApplyCancelledRef.current) {
          let sec = 3;
          setAutoApplyCountdown(sec);
          if (autoApplyTimerRef.current) window.clearInterval(autoApplyTimerRef.current);
          autoApplyTimerRef.current = window.setInterval(() => {
            if (generation !== updateGeneration.current) return;
            if (autoApplyCancelledRef.current) {
              if (autoApplyTimerRef.current) window.clearInterval(autoApplyTimerRef.current);
              autoApplyTimerRef.current = null;
              setAutoApplyCountdown(null);
              return;
            }
            sec -= 1;
            if (sec <= 0) {
              if (autoApplyTimerRef.current) window.clearInterval(autoApplyTimerRef.current);
              autoApplyTimerRef.current = null;
              setAutoApplyCountdown(null);
              applyUpdatePackageNative(mergedPkg.packagePath).catch((err) => {
                setUpdateError(String(err));
              });
            } else {
              setAutoApplyCountdown(sec);
            }
          }, 1000);
        }
      } catch (err) {
        if (generation !== updateGeneration.current) return;
        setDownloadingRemote(false);
        setUpdateError(String(err));
      } finally {
        if (unlisten) unlisten();
      }
    },
    [isTauri, invalidateUpdate]
  );

  const handleCheckRemoteUpdate = useCallback(
    async (silent = false) => {
      const generation = invalidateUpdate();
      setCheckingRemote(true);
      if (!silent) setUpdateError(null);
      try {
        const info = await checkGithubUpdateNative();
        if (generation !== updateGeneration.current) return;
        setRemoteUpdate(info);
        if (info.hasUpdate && info.downloadUrl) {
          showToast(`发现新版本 v${info.latestVersion}，正在自动下载更新包...`);
          if (isTauri) {
            await handleDownloadRemoteUpdate(info, true);
          } else if (!silent) {
            setUpdateModalOpen(true);
          }
        } else if (!silent) {
          showToast(`当前已是最新版本 v${info.currentVersion}`);
        }
      } catch (err) {
        if (!silent && generation === updateGeneration.current) {
          setUpdateError(String(err));
        }
      } finally {
        if (generation === updateGeneration.current) setCheckingRemote(false);
      }
    },
    [isTauri, handleDownloadRemoteUpdate, showToast, invalidateUpdate]
  );

  // The in-place updater handles Windows EXE/ZIP packages only.
  useEffect(() => {
    if (!isTauri || isMacDesktop) return;
    const generation = updateGeneration.current;
    const timer = window.setTimeout(() => {
      if (generation === updateGeneration.current) handleCheckRemoteUpdate(true);
    }, 1800);
    return () => {
      ++updateGeneration.current;
      window.clearTimeout(timer);
      if (autoApplyTimerRef.current) {
        window.clearInterval(autoApplyTimerRef.current);
        autoApplyTimerRef.current = null;
      }
    };
  }, [isTauri, handleCheckRemoteUpdate]);

  const stageScale = useMemo(() => {
    const drawerReserve =
      viewportSize.w >= 780
        ? (tweakOpen ? 320 : 0) + (playlistOpen ? 320 : 0)
        : 0;
    const availW = Math.max(460, viewportSize.w - drawerReserve);
    const availH = Math.max(400, viewportSize.h);
    const raw = Math.min(availW / 960, availH / 680);
    return Math.max(0.84, Math.min(1.52, raw));
  }, [viewportSize.w, viewportSize.h, tweakOpen, playlistOpen]);

  const currentTrackIndex = tracks.findIndex(t => t.id === currentTrackId);
  const queuedTrack = tracks[currentTrackIndex];
  const selectedTrack = queuedTrack ?? soundingTrackRef.current ?? tracks[0] ?? null;
  const cover = useTrackCover(selectedTrack);
  const currentTrack = useMemo(() => selectedTrack && cover && !selectedTrack.coverUrl
    ? { ...selectedTrack, coverUrl: cover } : selectedTrack, [selectedTrack, cover]);
  useEffect(() => {
    if (queuedTrack && soundingTrackRef.current?.id === queuedTrack.id) soundingTrackRef.current = queuedTrack;
  }, [queuedTrack]);

  const lyricLines = useMemo(
    () => (currentTrack ? parseLrc(currentTrack.lyricsRaw, duration || currentTrack.duration || 240) : []),
    [currentTrack?.lyricsRaw, duration, currentTrack?.duration]
  );
  const { controls: lyricAI, displayLines } = useLyricAI(
    currentTrack, analysisSource, duration, lyricLines, showToast
  );
  const lyricAIRef = useRef(lyricAI);
  lyricAIRef.current = lyricAI;
  const toggleLyricTiming = async () => {
    if (lyricAI.enabled) {
      lyricAI.setEnabled(false);
      showToast('已关闭卡点增强 · 使用原歌词');
      return;
    }
    if (!await lyricAI.checkReady()) {
      setTweakTab('local-ai');
      setTweakOpen(true);
      return;
    }
    lyricAI.setEnabled(true);
    showToast(lyricLines.some(line => line.words?.length)
      ? '已开启卡点增强 · 当前歌曲已有逐字歌词' : '已开启卡点增强');
  };
  const climax = climaxControls(settings);
  const { info: intelligence, status: analysisStatus } = useTrackAnalysis(
    analysisSource?.trackId === currentTrack?.id ? analysisSource : null, duration, lyricLines, climax.enabled);
  const mood = intelligence?.mood;
  const palette = useMemo(() => resolvePalette(settings.theme, albumAccent, mood), [settings.theme, albumAccent, mood]);
  useEffect(() => {
    audioEngine.climax.setResult(intelligence);
    audioEngine.climax.mode = settings.climaxMode;
  }, [analysisSource, intelligence, settings.climaxMode]);
  useEffect(() => {
    // Switching scenes mid-chorus keeps the sustained light, not the old entrance.
    audioEngine.climax.reset(true);
  }, [settings.spatialEffect, settings.showRibbons]);

  const shotPlan = useMemo(
    () =>
      buildShotPlan(
        lyricLines,
        settings.cameraSeed + (currentTrack?.id.length ?? 0) * 13,
        settings.cameraTravel,
        settings.cameraTilt,
        settings.cameraMode
      ),
    [
      lyricLines,
      settings.cameraSeed,
      settings.cameraTravel,
      settings.cameraTilt,
      settings.cameraMode,
      currentTrack?.id,
    ]
  );

  useEffect(() => {
    cameraRigRef.current.reset(shotPlan);
  }, [currentTrack?.id, settings.cameraSeed, settings.cameraMode]);

  const activeLyricIndex = useMemo(
    () => findActiveLyricIndex(lyricLines, currentTime + settings.lyricOffsetMs / 1000),
    [lyricLines, currentTime, settings.lyricOffsetMs]
  );

  const clearManualTimers = useCallback(() => {
    manualTimersRef.current.forEach((id) => window.clearTimeout(id));
    manualTimersRef.current = [];
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<TweakSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (patch.climaxMode === 'off' && prev.climaxMode !== 'off') next.lastClimaxMode = prev.climaxMode;
        saveSettings(next);
        return next;
      });
      if (patch.coverMode !== undefined) {
        clearManualTimers();
        setManualStage(null);
      }
    },
    [clearManualTimers]
  );

  const resetSettings = useCallback(() => {
    clearManualTimers();
    setManualStage(null);
    setSettings({ ...DEFAULT_SETTINGS });
    saveSettings({ ...DEFAULT_SETTINGS });
    showToast('已重置为默认参数');
  }, [clearManualTimers, showToast]);

  const cycleSpatialEffect = useCallback(() => {
    const cur = settings.showRibbons ? settings.spatialEffect : 'none';
    const idx = EFFECT_CYCLE.findIndex((e) => e.id === cur);
    const next = EFFECT_CYCLE[(idx + 1) % EFFECT_CYCLE.length];
    updateSettings({
      spatialEffect: next.id,
      showRibbons: next.id !== 'none',
    });
    showToast(`3D 空间特效：${next.label}`);
  }, [settings.showRibbons, settings.spatialEffect, updateSettings, showToast]);

  const triggerIslandPreview = useCallback(() => {
    clearManualTimers();
    const speed = Math.max(0.4, settings.morphSpeed);
    setManualStage('hidden');

    const t1 = window.setTimeout(() => setManualStage('pill'), 40);
    const t2 = window.setTimeout(() => setManualStage('square'), Math.round(680 / speed));
    const t3 = window.setTimeout(() => setManualStage('wide'), Math.round(1540 / speed));
    manualTimersRef.current = [t1, t2, t3];
  }, [clearManualTimers, settings.morphSpeed]);

  const hideIslandManual = useCallback(() => {
    clearManualTimers();
    setManualStage('hidden');
  }, [clearManualTimers]);

  const autoIslandStage: IslandStage = useMemo(() => {
    const mode = settings.coverMode;
    if (mode === 'hidden') return 'hidden';
    if (mode === 'always_card') return 'wide';
    if (mode === 'always_pill') return 'pill';

    const dur = duration || currentTrack?.duration || 0;
    const speed = Math.max(0.4, settings.morphSpeed);

    if (mode === 'intro_ending' && currentTime > 0.15 && currentTime < 3.2 && dur > 12) {
      return 'pill';
    }

    if (dur > 6) {
      const lead = Math.min(settings.endingLeadSeconds, dur <= 30 ? 4.3 : Math.max(3, dur * 0.4));
      const remaining = dur - currentTime;
      if (remaining <= lead) {
        const elapsedInEnding = (lead - remaining) * speed;
        if (elapsedInEnding < 0.6) return 'pill';
        if (elapsedInEnding < 1.38) return 'square';
        return 'wide';
      }
    }

    return 'hidden';
  }, [
    settings.coverMode,
    settings.endingLeadSeconds,
    settings.morphSpeed,
    currentTime,
    duration,
    currentTrack?.duration,
  ]);

  const isSpatialPlane = settings.lyricStageLayout === 'spatial_plane';
  const showIdleBrand = !currentTrack || (!isPlaying && currentTime < 0.08);
  const effectiveIslandStage: IslandStage = manualStage !== null ? manualStage : autoIslandStage;
  const stageIslandStage: IslandStage =
    isSpatialPlane || showIdleBrand ? 'hidden' : effectiveIslandStage;

  // Refs synced for silky 120fps physics loop
  const shotPlanRef = useRef(shotPlan);
  const linesRef = useRef(lyricLines);
  const settingsRef = useRef(settings);
  const islandStageRef = useRef(stageIslandStage);
  const stageScaleRef = useRef(stageScale);
  const activeIdxRef = useRef(activeLyricIndex);
  shotPlanRef.current = shotPlan;
  linesRef.current = lyricLines;
  settingsRef.current = settings;
  islandStageRef.current = stageIslandStage;
  stageScaleRef.current = stageScale;
  activeIdxRef.current = activeLyricIndex;

  useEffect(() => {
    let cancelled = false;
    extractAlbumAccent(currentTrack?.coverUrl).then((accent) => {
      if (!cancelled) setAlbumAccent(accent);
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.coverUrl]);

  useEffect(() => { audioEngine.setVolume(volume); }, [volume]);
  const crossfadeEnabled = settings.crossfadeEnabled === true;
  const crossfade = useSyncExternalStore(audioEngine.subscribeCrossfade, audioEngine.getCrossfadeProgress);
  useEffect(() => { audioEngine.setCrossfadeEnabled(crossfadeEnabled); }, [crossfadeEnabled]);
  useEffect(() => {
    releaseUnusedWebUrls(tracks, currentTrack, audioEngine.mediaSources);
  }, [tracks, currentTrack, crossfade]);

  const cancelSelection = useCallback(() => {
    selectionRef.current = null;
    fmAdvanceRef.current = '';
    audioEngine.cancelTransition();
  }, []);

  useEffect(() => () => {
    selectionRef.current = null;
    navigationRef.current++;
    audioEngine.clear();
    releaseUnusedWebUrls([], null, []);
  }, []);

  const replaceOnlineQueue = useCallback((mapped: Track[]) => {
    const playing = soundingTrackRef.current;
    setTracks(previous => mergeOnlineQueue(previous, mapped, playing));
  }, []);

  const selectTrack = useCallback((
    track: Track, intent: SelectionIntent = 'select',
    qualityOverride?: NeteaseQuality, onHandoff?: () => void,
  ) => {
    const immediate = intent !== 'preload';
    const quality = qualityOverride ?? settingsRef.current.neteaseQuality;
    if (immediate) {
      navigationRef.current++;
      void audioEngine.unlock().catch(() => {});
      if (!soundingTrackRef.current) setCurrentTrackId(track.id);
      if (soundingTrackRef.current?.id === track.id && !qualityOverride && !audioEngine.element.ended) {
        if (audioEngine.needsReconnect) intent = 'reconnect';
        else if (intent !== 'reconnect') {
          cancelSelection();
          if (audioEngine.element.paused) void audioEngine.play().catch(error => showToast(String(error)));
          return;
        }
      }
    }
    const previous = selectionRef.current;
    if (previous?.id === track.id && previous.quality === quality && !previous.failed &&
        (previous.intent === 'reconnect') === (intent === 'reconnect')) {
      if (immediate) {
        previous.intent = intent;
        if (onHandoff) previous.onHandoff = onHandoff;
        audioEngine.startPrepared();
      }
      return;
    }
    cancelSelection();
    const request: TrackSelection = { id: track.id, quality, intent, failed: false, onHandoff };
    selectionRef.current = request;
    const failed = (message: string) => {
      if (selectionRef.current !== request || request.failed) return;
      request.failed = true;
      if (request.intent === 'reconnect') {
        audioEngine.pause();
        setIsPlaying(false);
        showToast('恢复播放失败，请点击播放重试');
        return;
      }
      if (request.intent !== 'preload' || audioEngine.element.ended) showToast(message);
    };

    // Lyrics may arrive after the stream. Keep a manually attached lyric if the two race.
    let verbatim = false;
    void resolveTrackLyrics(track).then(lyrics => {
      if (!lyrics?.lrc.trim()) return;
      verbatim = !!lyrics.hasVerbatim;
      setTracks(list => list.map(t => t.id === track.id && !t.lyricsRaw
        ? { ...t, lyricsRaw: lyrics.lrc, translatedLyricsRaw: lyrics.translatedLrc ?? undefined } : t));
    }).catch(() => {});

    const timeout = window.setTimeout(() => failed('获取音源超时，请重试'), 15000);
    void resolveTrackSource(track, quality).then(source => {
      if (selectionRef.current !== request || request.failed) return;
      const sameTrack = soundingTrackRef.current?.id === track.id;
      const reconnect = sameTrack && request.intent === 'reconnect';
      if (reconnect && !!analysisSource?.isTrial !== !!source.trial) {
        failed('音源版本已变更');
        return;
      }
      const analysis: AnalysisSource = reconnect && analysisSource?.trackId === track.id ? analysisSource
        : preview && previewSource.current?.trackId === track.id ? { ...previewSource.current }
        : analysisForTrack(track, source.trial, climaxControls(settingsRef.current).enabled);
      const resume = reconnect ? 'reconnect' : sameTrack && qualityOverride
        ? (analysisSource?.isTrial || source.trial ? 'start' : 'position') : null;
      // Bypass an incomplete cached range only on the local Vite proxy.
      const url = import.meta.env.DEV && reconnect && source.url.startsWith('/api/media?')
        ? source.url + '&retry=' + Date.now() : source.url;
      audioEngine.prepare(url, request.intent !== 'preload', () => {
        if (selectionRef.current !== request) return;
        selectionRef.current = null;
        fmRefillRef.current = '';
        request.onHandoff?.();
        const media = audioEngine.element;
        // Keep the catalog time for display only until this deck reports its actual length.
        const length = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : 0;
        const info = { audioSrc: url, duration: length || track.duration, qualityLabel: source.label };
        soundingTrackRef.current = { ...track, ...info };
        setAnalysisSource(analysis);
        setTracks(list => list.map(t => t.id === track.id ? { ...t, ...info } : t));
        setCurrentTrackId(track.id);
        audioTimeRef.current = media.currentTime;
        setCurrentTime(media.currentTime);
        setDuration(length);
        setIsPlaying(!media.paused);
        clearManualTimers();
        setManualStage(null);
        if (reconnect) showToast('已恢复播放');
        else if (source.label) {
          const lyricFormat = track.neteaseId ? 'YRC' : track.kugouHash ? 'KRC' : 'QRC';
          showToast(`${source.trial ? '试听片段 · ' : ''}${track.title} · ${source.label}${verbatim ? ' · ' + lyricFormat + ' 逐字' : ''}`);
        }
      }, failed, sameTrack ? 0 : undefined, resume);
    }).catch((error: Error) => failed(error.message)).finally(() => window.clearTimeout(timeout));
  }, [cancelSelection, clearManualTimers, showToast, analysisSource, preview]);

  useEffect(() => {
    const recover = () => {
      const track = soundingTrackRef.current;
      const pending = selectionRef.current;
      if (!track || (pending && !pending.failed && pending.intent !== 'preload')) return;
      if (audioEngine.alreadyRetried || !(track.neteaseId || track.qqMid || track.kugouHash)) {
        cancelSelection();
        audioEngine.pause();
        setIsPlaying(false);
        showToast('播放中断，请点击播放重试');
        return;
      }
      showToast('播放中断，正在重新连接');
      selectTrack(track, 'reconnect');
    };
    audioEngine.addEventListener('playbackproblem', recover);
    return () => audioEngine.removeEventListener('playbackproblem', recover);
  }, [selectTrack, cancelSelection, showToast]);

  // Infinite Personal FM (私人漫游) batch loader
  const fetchMoreFmBatch = useCallback(
    async (mode: FmModeKey, replaceAndPlay: boolean) => {
      const revision = replaceAndPlay ? ++stationRevisionRef.current : stationRevisionRef.current;
      if (fmFetchingRef.current === revision) return;
      const navigation = replaceAndPlay ? ++navigationRef.current : navigationRef.current;
      if (replaceAndPlay) cancelSelection();
      fmFetchingRef.current = revision;
      try {
        const batch = await neteaseGetPersonalFm(mode);
        if (stationRevisionRef.current !== revision || (replaceAndPlay && navigation !== navigationRef.current)) return;
        if (batch.length === 0) {
          showToast('私人漫游暂未返回新曲目，请检查登录状态');
          return;
        }
        const mapped = batch.map(neteaseItemToTrack);
        if (replaceAndPlay) {
          setFmActive(true);
          setFmMode(mode);
          setFmQueue(batch);
          replaceOnlineQueue(mapped);
          selectTrack(mapped[0]);
          showToast(`私人漫游 · ${FM_MODE_LABELS[mode]}模式`);
        } else {
          setFmQueue((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...batch.filter((x) => !seen.has(x.id))];
          });
          setTracks((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...mapped.filter((x) => !seen.has(x.id))];
          });
        }
      } catch (err) {
        showToast(String(err));
      } finally {
        if (fmFetchingRef.current === revision) fmFetchingRef.current = null;
      }
    },
    [selectTrack, cancelSelection, showToast, replaceOnlineQueue]
  );

  const handleStartPersonalFm = useCallback(
    (mode: FmModeKey) => {
      setKugouFmActive(false);
      setQqFmActive(false);
      fetchMoreFmBatch(mode, true);
    },
    [fetchMoreFmBatch]
  );

  // Infinite KuGou Personal FM (猜你喜欢) batch loader
  const fetchMoreKugouFmBatch = useCallback(
    async (replaceAndPlay: boolean) => {
      const revision = replaceAndPlay ? ++stationRevisionRef.current : stationRevisionRef.current;
      if (kugouFmFetchingRef.current === revision) return;
      const navigation = replaceAndPlay ? ++navigationRef.current : navigationRef.current;
      if (replaceAndPlay) cancelSelection();
      kugouFmFetchingRef.current = revision;
      try {
        const batch = await kugouGetPersonalFm();
        if (stationRevisionRef.current !== revision || (replaceAndPlay && navigation !== navigationRef.current)) return;
        if (batch.length === 0) {
          showToast('酷狗私人 FM 暂未返回新曲目，请检查登录状态');
          return;
        }
        const mapped = batch.map(kugouItemToTrack);
        if (replaceAndPlay) {
          setFmActive(false);
          setQqFmActive(false);
          setKugouFmActive(true);
          setKugouFmQueue(batch);
          replaceOnlineQueue(mapped);
          selectTrack(mapped[0]);
          showToast('酷狗私人 FM · 猜你喜欢漫游');
        } else {
          setKugouFmQueue((prev) => {
            const seen = new Set(prev.map((x) => x.hash.toLowerCase()));
            return [...prev, ...batch.filter((x) => !seen.has(x.hash.toLowerCase()))];
          });
          setTracks((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...mapped.filter((x) => !seen.has(x.id))];
          });
        }
      } catch (err) {
        showToast(String(err));
      } finally {
        if (kugouFmFetchingRef.current === revision) kugouFmFetchingRef.current = null;
      }
    },
    [selectTrack, cancelSelection, showToast, replaceOnlineQueue]
  );

  const handleStartKugouFm = useCallback(() => {
    fetchMoreKugouFmBatch(true);
  }, [fetchMoreKugouFmBatch]);

  // Infinite QQ Music Guess-You-Like FM batch loader
  const fetchMoreQqFmBatch = useCallback(
    async (replaceAndPlay: boolean) => {
      const revision = replaceAndPlay ? ++stationRevisionRef.current : stationRevisionRef.current;
      if (qqFmFetchingRef.current === revision) return;
      const navigation = replaceAndPlay ? ++navigationRef.current : navigationRef.current;
      if (replaceAndPlay) cancelSelection();
      qqFmFetchingRef.current = revision;
      try {
        const batch = await qqmusicGetPersonalFm();
        if (stationRevisionRef.current !== revision || (replaceAndPlay && navigation !== navigationRef.current)) return;
        if (batch.length === 0) {
          showToast('QQ 音乐猜你喜欢暂未返回新曲目');
          return;
        }
        const mapped = batch.map(qqItemToTrack);
        if (replaceAndPlay) {
          setFmActive(false);
          setKugouFmActive(false);
          setQqFmActive(true);
          setQqFmQueue(batch);
          replaceOnlineQueue(mapped);
          selectTrack(mapped[0]);
          showToast('QQ 音乐猜你喜欢 · 私人漫游');
        } else {
          setQqFmQueue((prev) => {
            const seen = new Set(prev.map((x) => x.mid));
            return [...prev, ...batch.filter((x) => !seen.has(x.mid))];
          });
          setTracks((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...mapped.filter((x) => !seen.has(x.id))];
          });
        }
      } catch (err) {
        showToast(String(err));
      } finally {
        if (qqFmFetchingRef.current === revision) qqFmFetchingRef.current = null;
      }
    },
    [selectTrack, cancelSelection, showToast, replaceOnlineQueue]
  );

  const handleStartQqFm = useCallback(() => {
    fetchMoreQqFmBatch(true);
  }, [fetchMoreQqFmBatch]);

  const handleChangePlayMode = useCallback(
    (mode: PlayMode) => {
      cancelSelection();
      updateSettings({ playMode: mode });
      shuffleBagRef.current = [];
      showToast(`播放模式：${PLAY_MODE_LABELS[mode]}`);
    },
    [cancelSelection, updateSettings, showToast]
  );

  const handleCyclePlayMode = useCallback(() => {
    const order: PlayMode[] = ['list_loop', 'single_loop', 'shuffle'];
    const idx = order.indexOf(settings.playMode);
    const next = order[(idx + 1) % order.length];
    handleChangePlayMode(next);
  }, [settings.playMode, handleChangePlayMode]);

  const inFm = fmActive || kugouFmActive || qqFmActive;
  const advanceQueue = useCallback((reason: 'preload' | 'ended' | 'manual') => {
    if (!tracks.length) return;
    const pending = selectionRef.current;
    if (reason === 'preload' && (pending || audioEngine.mixing)) return;
    if (reason === 'ended' && pending && !pending.failed) {
      // A slow URL resolution or an already buffered successor owns this handoff.
      if (pending.intent === 'preload') pending.intent = 'next';
      audioEngine.startPrepared();
      return;
    }
    const foreground = soundingTrackRef.current?.id ?? currentTrack?.id ?? '';
    const fromId = reason === 'manual' && pending && pending.intent !== 'preload' ? pending.id : foreground;
    const index = tracks.findIndex(track => track.id === fromId);
    let next: Track | undefined;
    let onHandoff: (() => void) | undefined;
    if (inFm) {
      next = tracks[index + 1];
      if (index + 1 >= tracks.length - 1 && (fmRefillRef.current !== fromId || (!next && reason === 'manual'))) {
        fmRefillRef.current = fromId;
        if (fmActive) void fetchMoreFmBatch(fmMode, false);
        else if (kugouFmActive) void fetchMoreKugouFmBatch(false);
        else void fetchMoreQqFmBatch(false);
      }
      if (!next) {
        if (reason !== 'preload') fmAdvanceRef.current = fromId;
        return;
      }
    } else if (tracks.length === 1 || (reason !== 'manual' && settings.playMode === 'single_loop')) {
      if (reason !== 'preload') {
        cancelSelection();
        if (!soundingTrackRef.current || audioEngine.needsReconnect) selectTrack(tracks[0]);
        else {
          audioEngine.seek(0);
          void audioEngine.play().catch(error => showToast(String(error)));
          audioTimeRef.current = 0;
          setCurrentTime(0);
        }
      }
      return;
    } else if (settings.playMode === 'shuffle') {
      const ids = new Set(tracks.map(t => t.id));
      let bag = shuffleBagRef.current.filter(id => ids.has(id) && id !== fromId);
      if (!bag.length) {
        bag = tracks.map(t => t.id).filter(id => id !== fromId);
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      shuffleBagRef.current = bag;
      const chosen = bag[0];
      next = tracks.find(t => t.id === chosen);
      onHandoff = () => {
        shuffleBagRef.current = shuffleBagRef.current.filter(id => id !== chosen);
        if (foreground) shuffleHistoryRef.current = [...shuffleHistoryRef.current.slice(-63), foreground];
      };
    } else {
      next = tracks[(index + 1) % tracks.length];
    }
    if (next) selectTrack(next, reason === 'preload' ? 'preload' : 'next', undefined, onHandoff);
  }, [tracks, currentTrack?.id, settings.playMode, inFm, fmActive, kugouFmActive, fmMode,
      fetchMoreFmBatch, fetchMoreKugouFmBatch, fetchMoreQqFmBatch, selectTrack, cancelSelection, showToast]);

  const playNext = useCallback(() => advanceQueue('manual'), [advanceQueue]);

  useEffect(() => {
    const checkUpcoming = () => {
      const media = audioEngine.element;
      const foreground = soundingTrackRef.current;
      if (!foreground || media.seeking || !tracks.length) return;
      if (fmAdvanceRef.current && inFm && tracks.some((t, i) =>
        t.id === fmAdvanceRef.current && i + 1 < tracks.length)) {
        advanceQueue('manual');
      } else if (media.ended && !selectionRef.current && inFm && tracks[currentTrackIndex + 1]) {
        advanceQueue('ended');
      } else if (!media.paused && Number.isFinite(media.duration) &&
          media.duration - media.currentTime <= PRELOAD_SECONDS) {
        advanceQueue('preload');
      }
    };
    // Media events continue when the window is minimized and rendering has stopped.
    audioEngine.addEventListener('timeupdate', checkUpcoming);
    checkUpcoming();
    return () => audioEngine.removeEventListener('timeupdate', checkUpcoming);
  }, [advanceQueue, tracks, inFm, currentTrackIndex]);

  const playPrev = useCallback(() => {
    cancelSelection();
    if (audioTimeRef.current > 3) {
      audioEngine.seek(0);
      audioTimeRef.current = 0;
      setCurrentTime(0);
      return;
    }
    if (tracks.length <= 1) {
      audioEngine.seek(0);
      return;
    }
    if (settings.playMode === 'shuffle' && shuffleHistoryRef.current.length > 0) {
      const prevId = shuffleHistoryRef.current.pop();
      const found = tracks.find((t) => t.id === prevId);
      if (found) {
        selectTrack(found);
        return;
      }
    }
    const prev = tracks[(Math.max(0, currentTrackIndex) - 1 + tracks.length) % tracks.length];
    selectTrack(prev);
  }, [tracks, currentTrackIndex, settings.playMode, selectTrack, cancelSelection]);

  const handleTrashFmSong = useCallback(
    async (songId: string) => {
      try {
        await neteaseFmTrash(songId);
        showToast('已移入漫游垃圾桶，今后减少类似推荐');
      } catch {
        // Skip forward anyway
      }
      if (currentTrack?.neteaseId === songId) {
        playNext();
      }
    },
    [currentTrack?.neteaseId, playNext, showToast]
  );

  const handleToggleLikeSong = useCallback(
    async (songId: string) => {
      const nextLike = !likedIds.has(songId);
      // Optimistic UI update
      setLikedIds((prev) => {
        const s = new Set(prev);
        if (nextLike) s.add(songId);
        else s.delete(songId);
        return s;
      });
      try {
        const ok = await neteaseLikeSong(songId, nextLike);
        if (ok) {
          showToast(nextLike ? '已加入「我喜欢的音乐」' : '已取消红心喜欢');
        } else {
          throw new Error('操作未成功');
        }
      } catch {
        // Rollback on error
        setLikedIds((prev) => {
          const s = new Set(prev);
          if (nextLike) s.delete(songId);
          else s.add(songId);
          return s;
        });
        showToast('同步红心状态失败');
      }
    },
    [likedIds, showToast]
  );

  const handleToggleLikeQqSong = useCallback(
    async (item: { id: number; mid: string }) => {
      if (!item.id || !item.mid) return;
      const nextLike = !qqLikedMids.has(item.mid);
      setQqLikedMids((prev) => {
        const s = new Set(prev);
        if (nextLike) s.add(item.mid);
        else s.delete(item.mid);
        return s;
      });
      try {
        const ok = await qqmusicLikeSong(item.id, nextLike);
        if (ok) {
          showToast(nextLike ? '已加入 QQ 音乐「我喜欢」' : '已从 QQ「我喜欢」移除');
        } else {
          throw new Error('操作未成功');
        }
      } catch {
        setQqLikedMids((prev) => {
          const s = new Set(prev);
          if (nextLike) s.delete(item.mid);
          else s.add(item.mid);
          return s;
        });
        showToast('同步 QQ 红心状态失败');
      }
    },
    [qqLikedMids, showToast]
  );

  // Unified 120fps Audio Clock + True 3D Steadicam Physics Loop (throttles React state to ~10Hz!)
  useEffect(() => {
    const syncPlaying = () => setIsPlaying(!audioEngine.element.paused && !audioEngine.element.ended);
    const syncDuration = () => {
      const length = audioEngine.element.duration;
      const track = soundingTrackRef.current;
      if (!track) return;
      if (!Number.isFinite(length) || length <= 0) {
        setDuration(0);
        return;
      }
      setDuration(length);
      if (track.duration === length) return;
      setTracks(list => list.map(t => t.id === track.id ? { ...t, duration: length } : t));
    };
    audioEngine.addEventListener('durationchange', syncDuration);
    const onEnded = () => {
      if (demo) { setIsPlaying(false); setCurrentTime(audioEngine.element.duration); }
      else advanceQueue('ended');
    };
    audioEngine.addEventListener('play', syncPlaying);
    audioEngine.addEventListener('pause', syncPlaying);
    audioEngine.addEventListener('ended', onEnded);

    let rafId = 0;
    const startMs = performance.now();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let cardDim = 1;
    let lastNow = startMs;
    let lastUiSyncMs = startMs;

    const syncFrame = (now: number) => {
      rafId = requestAnimationFrame(syncFrame);
      if (document.hidden) {
        lastNow = now;
        return;
      }

      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;

      const el = audioEngine.element;
      const tAudio = el.currentTime;
      audioTimeRef.current = tAudio;

      const st = settingsRef.current;
      const adjustedTime = tAudio + st.lyricOffsetMs / 1000;
      const liveIdx = findActiveLyricIndex(linesRef.current, adjustedTime);

      // Update React state immediately on lyric change, or gently at 10Hz for progress bar — ZERO 60fps React stutter!
      if (!el.paused && (liveIdx !== activeIdxRef.current || now - lastUiSyncMs >= 95)) {
        lastUiSyncMs = now;
        setCurrentTime(tAudio);
      }

      const stage = islandStageRef.current;
      const sc = stageScaleRef.current;
      const audioFrame = audioEngine.sample();
      const analysis = audioEngine.climax.info;
      const bpm = analysis?.bpm;
      const beatPhase = bpm && bpm > 0 ? (tAudio * bpm / 60) % 1 : (audioFrame.beatPhase / (2 * Math.PI)) % 1;
      const dimTarget = stage === 'hidden' ? 1 : stage === 'pill' ? 0.36 : 0.08;
      cardDim += (dimTarget - cardDim) * (1 - Math.exp(-4 * dt));
      const realSec = (now - startMs) / 1000;

      const rigSettings =
        st.lyricStageLayout === 'spatial_plane' && st.cameraMode !== 'static'
          ? { ...st, cameraMode: 'static' as const }
          : st;

      const pose = cameraRigRef.current.step(
        dt,
        shotPlanRef.current,
        linesRef.current,
        adjustedTime,
        realSec,
        rigSettings,
        stage,
        audioFrame.energy,
        audioFrame.beatPulse,
        mouseNormRef.current.x,
        mouseNormRef.current.y,
        { beatPhase, downbeats: analysis?.downbeats, playbackTime: tAudio, climaxWeight: audioFrame.climaxWeight,
          climaxOnset: audioFrame.climaxOnset, buildup: audioFrame.buildup * audioFrame.buildupPower,
          reducedMotion: reducedMotion.matches, cardDimFactor: cardDim }
      );
      cameraRef.current = pose;

      // True 3D camera transform applied to the Lyric World Layer (includes genuine Z-dolly + yaw/pitch/roll!)
      if (worldLayerRef.current) {
        if (st.lyricStageLayout === 'spatial_plane') {
          const sway = planeSwayRef.current;
          const playing = !el.paused;
          const depthFactor = 0.45 + Math.min(1.5, st.spatialDepth) * 0.55;
          const amp = (0.38 + st.cameraTravel * 0.62) * (0.65 + Math.min(1.4, st.spatialDepth) * 0.35);

          // Beat- & energy-synced C2-continuous phase integration (silky smooth, zero jitter)
          const targetE = playing ? Math.min(1, audioFrame.energy * 1.15) : 0.04;
          sway.smoothEnergy += (targetE - sway.smoothEnergy) * (1 - Math.exp(-5.0 * dt));

          const targetB = playing ? Math.min(1, audioFrame.beatPulse * 1.25) : 0;
          const beatRate = targetB > sway.smoothBeat ? 14.0 : 4.2;
          sway.smoothBeat += (targetB - sway.smoothBeat) * (1 - Math.exp(-beatRate * dt));

          const isGlide = st.spatialPlaneMotion !== 'static';
          if (isGlide) {
            const omega = playing
              ? 0.34 + sway.smoothEnergy * 0.42 + sway.smoothBeat * 0.16
              : 0.12;
            sway.phase += omega * dt;
          }

          let targetX = 0;
          let targetZ = 0;
          let targetYaw = mouseNormRef.current.x * 1.6 * depthFactor;
          let targetPitch = -mouseNormRef.current.y * 0.9 * depthFactor;

          if (isGlide) {
            const s = Math.sin(sway.phase);
            // Pure Y-axis swivel coupled with horizontal glide (NO Z-axis roll):
            // Moving left (s < 0, X < 0) => rotateY > 0 => left side closer to screen, right side further
            // Moving right (s > 0, X > 0) => rotateY < 0 => right side closer to screen, left side further
            targetX = s * (16 + sway.smoothEnergy * 10 + sway.smoothBeat * 4) * amp;
            targetZ = sway.smoothBeat * 5.5 * depthFactor;
            targetYaw =
              -s * (5.0 + sway.smoothEnergy * 2.0 + sway.smoothBeat * 0.8) * depthFactor +
              mouseNormRef.current.x * 1.4 * depthFactor;
            targetPitch = -mouseNormRef.current.y * 0.8 * depthFactor;
          }

          const damp = 1 - Math.exp(-5.0 * dt);
          sway.smoothX += (targetX - sway.smoothX) * damp;
          sway.smoothZ += (targetZ - sway.smoothZ) * damp;
          sway.smoothYaw += (targetYaw - sway.smoothYaw) * damp;
          sway.smoothPitch += (targetPitch - sway.smoothPitch) * damp;

          // Subtle stereo depth parallax shared with background 3D spatial effects
          if (isGlide) {
            cameraRef.current = {
              ...pose,
              x: pose.x + sway.smoothX * 0.35,
              z: pose.z - sway.smoothZ * 0.3,
              yaw: pose.yaw + sway.smoothYaw * 0.35,
            };
          }

          worldLayerRef.current.style.transform = `scale(${sc.toFixed(4)}) translate3d(${sway.smoothX.toFixed(2)}px, 0px, ${sway.smoothZ.toFixed(1)}px) rotateX(${sway.smoothPitch.toFixed(3)}deg) rotateY(${sway.smoothYaw.toFixed(3)}deg)`;
        } else if (stage !== 'hidden') {
          worldLayerRef.current.style.transform = `scale(${sc.toFixed(4)}) translate3d(0px, 0px, 0px)`;
        } else if (st.cameraMode === 'static') {
          worldLayerRef.current.style.transform = `scale(${sc.toFixed(4)}) translate3d(0px, 0px, ${(-pose.z).toFixed(1)}px) rotateX(${pose.pitch.toFixed(3)}deg) rotateY(${pose.yaw.toFixed(3)}deg)`;
        } else {
          const totalScale = pose.zoom * sc;
          worldLayerRef.current.style.transform = `scale(${totalScale.toFixed(4)}) rotateZ(${(-pose.rot).toFixed(3)}deg) rotateX(${pose.pitch.toFixed(3)}deg) rotateY(${pose.yaw.toFixed(3)}deg) translate3d(${(-pose.x).toFixed(2)}px, ${(-pose.y).toFixed(2)}px, ${(-pose.z).toFixed(1)}px)`;
        }
      }

      if (islandTiltRef.current) {
        if (stage !== 'hidden' && st.spatialDepth > 0.02) {
          const cardPitch = (pose.pitch * 0.95 + Math.cos(realSec * 0.55) * 1.2) * Math.min(1.3, st.spatialDepth);
          const cardYaw = (pose.yaw * 0.95 + Math.sin(realSec * 0.45) * 1.5) * Math.min(1.3, st.spatialDepth);
          islandTiltRef.current.style.transform = `rotateX(${cardPitch.toFixed(2)}deg) rotateY(${cardYaw.toFixed(2)}deg)`;
        } else {
          islandTiltRef.current.style.transform = 'rotateX(0deg) rotateY(0deg)';
        }
      }
    };
    rafId = requestAnimationFrame(syncFrame);

    return () => {
      cancelAnimationFrame(rafId);
      audioEngine.removeEventListener('durationchange', syncDuration);
      audioEngine.removeEventListener('play', syncPlaying);
      audioEngine.removeEventListener('pause', syncPlaying);
      audioEngine.removeEventListener('ended', onEnded);
    };
  }, [advanceQueue, demo]);

  const togglePlay = useCallback(() => {
    navigationRef.current++;
    if (!currentTrack) {
      setPlaylistOpen(true);
      showToast('播放列表为空 · 请先点播在线曲目或导入本地音频');
      return;
    }
    const pending = selectionRef.current;
    if (pending && pending.intent !== 'preload' && !pending.failed && !soundingTrackRef.current) {
      cancelSelection();
    } else if (!soundingTrackRef.current || (pending?.failed && audioEngine.element.ended)) {
      selectTrack(currentTrack);
    } else if (pending?.intent === 'reconnect' && !pending.failed) {
      cancelSelection();
      audioEngine.pause();
      setIsPlaying(false);
    } else if (audioEngine.needsReconnect) {
      selectTrack(currentTrack, 'reconnect');
    } else if (audioEngine.element.paused) {
      void audioEngine.play().catch(error => showToast(String(error)));
    } else {
      cancelSelection();
      audioEngine.pause();
    }
  }, [currentTrack, selectTrack, cancelSelection, showToast]);

  const handleSeek = useCallback((t: number) => {
    navigationRef.current++;
    cancelSelection();
    audioEngine.seek(t);
    audioTimeRef.current = audioEngine.element.currentTime;
    setCurrentTime(audioTimeRef.current);
    clearManualTimers();
    setManualStage(null);
  }, [cancelSelection, clearManualTimers]);

  const handleToggleIslandButton = useCallback(() => {
    if (effectiveIslandStage === 'hidden') {
      triggerIslandPreview();
    } else {
      hideIslandManual();
    }
  }, [effectiveIslandStage, triggerIslandPreview, hideIslandManual]);

  const appendTracks = useCallback(
    (incoming: Track[], autoPlayFirst = true) => {
      if (incoming.length === 0) return;
      stationRevisionRef.current++;
      if (selectionRef.current?.intent === 'preload') cancelSelection();
      setFmActive(false);
      setKugouFmActive(false);
      setQqFmActive(false);
      setTracks((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const fresh = incoming.filter((t) => !existingIds.has(t.id));
        return [...prev, ...fresh];
      });
      if (autoPlayFirst) {
        selectTrack(incoming[0]);
      }
      showToast(`已加入 ${incoming.length} 首曲目`);
    },
    [selectTrack, cancelSelection, showToast]
  );

  const handlePlayNeteaseTrack = useCallback(
    async (item: NeteaseTrackItem, contextList?: NeteaseTrackItem[]) => {
      const isFmContext = contextList === fmQueue && fmQueue.length > 0;
      setKugouFmActive(false);
      setQqFmActive(false);
      if (!isFmContext) {
        stationRevisionRef.current++;
        setFmActive(false);
      }

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(neteaseItemToTrack);
        replaceOnlineQueue(mapped);
        const target = mapped.find((t) => t.neteaseId === item.id) ?? neteaseItemToTrack(item);
        selectTrack(target);
      } else {
        const tr = neteaseItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        selectTrack(tr);
      }
    },
    [fmQueue, selectTrack, replaceOnlineQueue]
  );

  const handlePlayKugouTrack = useCallback(
    async (item: KugouTrackItem, contextList?: KugouTrackItem[]) => {
      const isKgFmContext = contextList === kugouFmQueue && kugouFmQueue.length > 0;
      setFmActive(false);
      setQqFmActive(false);
      if (!isKgFmContext) {
        stationRevisionRef.current++;
        setKugouFmActive(false);
      }

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(kugouItemToTrack);
        replaceOnlineQueue(mapped);
        const target =
          mapped.find((t) => t.kugouHash?.toLowerCase() === item.hash.toLowerCase()) ??
          kugouItemToTrack(item);
        selectTrack(target);
      } else {
        const tr = kugouItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        selectTrack(tr);
      }
    },
    [kugouFmQueue, selectTrack, replaceOnlineQueue]
  );

  const handlePlayQqTrack = useCallback(
    async (item: QqMusicTrackItem, contextList?: QqMusicTrackItem[]) => {
      const isQqFmContext = contextList === qqFmQueue && qqFmQueue.length > 0;
      setFmActive(false);
      setKugouFmActive(false);
      if (!isQqFmContext) {
        stationRevisionRef.current++;
        setQqFmActive(false);
      }

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(qqItemToTrack);
        replaceOnlineQueue(mapped);
        const target = mapped.find((t) => t.qqMid === item.mid) ?? qqItemToTrack(item);
        selectTrack(target);
      } else {
        const tr = qqItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        selectTrack(tr);
      }
    },
    [qqFmQueue, selectTrack, replaceOnlineQueue]
  );

  const handleQueueQqTracks = useCallback(
    (items: QqMusicTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(qqItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyQqLyricsOnly = useCallback(
    async (item: QqMusicTrackItem) => {
      if (!currentTrack) {
        showToast('当前没有正在播放的曲目');
        return;
      }
      try {
        const res = await qqmusicGetLyrics(item.mid, item.id);
        if (!res.lrc.trim()) {
          showToast('该 QQ 音乐曲目暂无同步歌词');
          return;
        }
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? {
                  ...t,
                  lyricsRaw: res.lrc,
                  translatedLyricsRaw: res.translatedLrc ?? t.translatedLyricsRaw,
                  coverUrl: t.embeddedCover ? t.coverUrl : t.coverUrl || item.coverUrl,
                }
              : t
          )
        );
        showToast(`已套用 QQ《${item.title}》${res.hasVerbatim ? 'QRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack?.id, showToast]
  );

  const handleQueueKugouTracks = useCallback(
    (items: KugouTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(kugouItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyKugouLyricsOnly = useCallback(
    async (item: KugouTrackItem) => {
      if (!currentTrack) {
        showToast('当前没有正在播放的曲目');
        return;
      }
      try {
        const res = await kugouGetLyrics(
          item.hash,
          `${item.artist} - ${item.title}`,
          (item.duration || 240) * 1000,
          item.albumAudioId
        );
        if (!res.lrc.trim()) {
          showToast('该酷狗曲目暂无同步歌词');
          return;
        }
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? {
                  ...t,
                  lyricsRaw: res.lrc,
                  translatedLyricsRaw: res.translatedLrc ?? t.translatedLyricsRaw,
                  coverUrl: t.embeddedCover ? t.coverUrl : t.coverUrl || item.coverUrl,
                }
              : t
          )
        );
        showToast(`已套用酷狗《${item.title}》${res.hasVerbatim ? 'KRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack?.id, showToast]
  );

  const handleQueueNeteaseTracks = useCallback(
    (items: NeteaseTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(neteaseItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyNeteaseLyricsOnly = useCallback(
    async (item: NeteaseTrackItem) => {
      if (!currentTrack) {
        showToast('当前没有正在播放的曲目');
        return;
      }
      try {
        const res = await neteaseGetLyrics(item.id);
        if (!res.lrc.trim()) {
          showToast('该曲目暂无同步歌词');
          return;
        }
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? { ...t, lyricsRaw: res.lrc, coverUrl: t.embeddedCover ? t.coverUrl : t.coverUrl || item.coverUrl }
              : t
          )
        );
        showToast(`已套用《${item.title}》${res.hasVerbatim ? 'YRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack?.id, showToast]
  );

  const handleAutoMatchLyrics = useCallback(async () => {
    if (!currentTrack) {
      showToast('当前没有正在播放的曲目');
      return;
    }
    showToast(`正在从网易云为《${currentTrack.title}》匹配歌词...`);
    try {
      const matched = await neteaseMatchLyrics(currentTrack.title, currentTrack.artist);
      if (matched && matched.lyrics.lrc.trim()) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? { ...t, lyricsRaw: matched.lyrics.lrc, coverUrl: t.embeddedCover ? t.coverUrl : t.coverUrl || matched.track.coverUrl }
              : t
          )
        );
        showToast(`匹配成功 · 网易云${matched.lyrics.hasVerbatim ? ' YRC 逐字歌词' : ' LRC'}`);
      } else {
        showToast('未匹配到合适歌词，可在「网易云音乐 → 搜索」中手动套用');
      }
    } catch (err) {
      showToast(String(err));
    }
  }, [currentTrack?.id, currentTrack?.title, currentTrack?.artist, showToast]);

  const handleChangeQuality = useCallback(
    (q: NeteaseQuality) => {
      updateSettings({ neteaseQuality: q });
      const labels: Record<NeteaseQuality, string> = {
        standard: '标准音质',
        exhigh: '极高 320K',
        lossless: '无损 FLAC',
        hires: 'Hi-Res',
      };
      showToast(`在线音质已设为：${labels[q]}`);
      if (currentTrack && (currentTrack.neteaseId || currentTrack.kugouHash || currentTrack.qqMid)) {
        selectTrack(currentTrack, 'select', q);
      } else {
        cancelSelection();
      }
    },
    [updateSettings, currentTrack, selectTrack, cancelSelection, showToast]
  );

  const handleImportFiles = useCallback(async () => {
    if (isTauri) {
      const added = await pickAudioFilesNative();
      appendTracks(added, true);
    } else {
      audioInputRef.current?.click();
    }
  }, [isTauri, appendTracks]);

  const handleImportFolder = useCallback(async () => {
    if (isTauri) {
      const added = await pickAudioFolderNative();
      appendTracks(added, true);
    } else {
      audioInputRef.current?.click();
    }
  }, [isTauri, appendTracks]);

  const handleAttachLyrics = useCallback(async () => {
    if (!currentTrack) {
      showToast('请先添加曲目再加载歌词');
      return;
    }
    if (isTauri) {
      const res = await pickLyricsFileNative();
      if (res) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id ? { ...t, lyricsRaw: res.raw, lyricsPath: res.path } : t
          )
        );
        showToast('已为当前曲目加载歌词');
      }
    } else {
      lrcInputRef.current?.click();
    }
  }, [isTauri, currentTrack?.id, showToast]);

  const handleAttachCover = useCallback(async () => {
    if (!currentTrack) {
      showToast('请先添加曲目再替换封面');
      return;
    }
    if (isTauri) {
      const dataUrl = await pickCoverFileNative();
      if (dataUrl) {
        setTracks((prev) =>
          prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: dataUrl } : t))
        );
        showToast('已更新当前曲目封面');
      }
    } else {
      coverInputRef.current?.click();
    }
  }, [isTauri, currentTrack?.id, showToast]);

  const handleRemoveTrack = useCallback((trackId: string) => {
    if (selectionRef.current?.id === trackId) cancelSelection();
    if (soundingTrackRef.current?.id === trackId) {
      cancelSelection();
      soundingTrackRef.current = null;
      setAnalysisSource(null);
      audioEngine.clear();
      setCurrentTrackId('');
      setIsPlaying(false);
      audioTimeRef.current = 0;
      setCurrentTime(0);
      setDuration(0);
    }
    setTracks(list => list.filter(track => track.id !== trackId));
  }, [cancelSelection]);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        unlisten = await getCurrentWebview().onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setIsDragHover(true);
          } else if (payload.type === 'leave') {
            setIsDragHover(false);
          } else if (payload.type === 'drop') {
            setIsDragHover(false);
            const updatePaths = payload.paths.filter((p) => UPDATE_EXT_RE.test(p));
            if (/\.zip$/i.test(updatePaths[0] || '') && document.querySelector('.glass-drawer.is-open [data-lyric-model-panel]')) {
              const model = lyricAIRef.current;
              if (model.state === 'absent' || model.state === 'error') model.importPath(updatePaths[0]);
              else showToast('当前无法导入歌词模型');
              return;
            }
            if (updatePaths.length > 0) {
              if (isMacDesktop) {
                showToast('Mac 版请使用 DMG 安装，歌词模型 ZIP 可在「本地 AI 增强」中导入');
                return;
              }
              await handleInspectUpdatePath(updatePaths[0]);
              return;
            }
            const audioPaths = payload.paths.filter((p) => AUDIO_EXT_RE.test(p));
            const lrcPaths = payload.paths.filter((p) => LYRIC_EXT_RE.test(p));
            const imgPaths = payload.paths.filter((p) => IMAGE_EXT_RE.test(p));

            if (audioPaths.length > 0) {
              const added = await inspectNativeAudioPaths(audioPaths);
              appendTracks(added, true);
            }
            if (lrcPaths.length > 0 && currentTrack) {
              const raw = await readNativeTextFile(lrcPaths[0]);
              setTracks((prev) =>
                prev.map((t) =>
                  t.id === currentTrack.id ? { ...t, lyricsRaw: raw, lyricsPath: lrcPaths[0] } : t
                )
              );
              showToast('已载入拖入的歌词文件');
            }
            if (imgPaths.length > 0 && currentTrack) {
              const dataUrl = await readNativeImageDataUrl(imgPaths[0]);
              setTracks((prev) =>
                prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: dataUrl } : t))
              );
              showToast('已替换为拖入的封面图');
            }
          }
        });
      } catch (err) {
        console.warn('[App] native drag-drop listener error:', err);
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [isTauri, appendTracks, currentTrack?.id, showToast, handleInspectUpdatePath]);

  const onPlayerKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.isComposing || e.altKey || e.ctrlKey) return;
    if (e.metaKey) {
      if (isMacDesktop && !demo && !updateModalOpen && !e.repeat && e.code === 'KeyO') {
        e.preventDefault();
        void (e.shiftKey ? handleImportFolder() : handleImportFiles());
      }
      return;
    }
    if (demo && e.code !== 'Space' && !e.key.startsWith('Arrow')) return;
    if (demo && e.target instanceof HTMLButtonElement) return;
    if (updateModalOpen) {
      if (e.key === 'Escape') closeUpdate();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'e' || e.key === 'E') {
      cycleSpatialEffect();
    } else if (e.key === 'v' || e.key === 'V') {
      setSettings((prev) => {
        const nextLayout = prev.lyricStageLayout === 'spatial_plane' ? 'cinema' : 'spatial_plane';
        showToast(nextLayout === 'spatial_plane' ? '歌词模式：3D 平面（专属律动横移）' : '歌词模式：电影单句');
        return nextLayout === 'spatial_plane'
          ? {
              ...prev,
              lyricStageLayout: 'spatial_plane',
              cameraMode: 'static',
              spatialPlaneMotion: prev.spatialPlaneMotion || 'rhythmic_glide',
            }
          : { ...prev, lyricStageLayout: 'cinema' };
      });
    } else if (e.key === 'c' || e.key === 'C') {
      handleToggleIslandButton();
    } else if (e.key === 't' || e.key === 'T') {
      setTweakOpen((v) => !v);
    } else if (e.key === 'l' || e.key === 'L') {
      setPlaylistOpen((v) => !v);
    } else if (e.key === 'ArrowRight') {
      handleSeek(audioTimeRef.current + 5);
    } else if (e.key === 'ArrowLeft') {
      handleSeek(Math.max(0, audioTimeRef.current - 5));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setVolume((v) => Math.min(1, +(v + 0.08).toFixed(2)));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setVolume((v) => Math.max(0, +(v - 0.08).toFixed(2)));
    } else if (e.key === 'Escape') {
      setTweakOpen(false);
      setPlaylistOpen(false);
    }
  }, [togglePlay, cycleSpatialEffect, handleToggleIslandButton, handleSeek, showToast, updateModalOpen, closeUpdate, demo, handleImportFiles, handleImportFolder]);

  const handleWebDrop = async (e: React.DragEvent) => {
    const handled = e.defaultPrevented;
    e.preventDefault();
    setIsDragHover(false);
    if (isTauri || handled) return;
    const files = Array.from(e.dataTransfer.files);
    const updateFile = files.find((f) => UPDATE_EXT_RE.test(f.name));
    if (updateFile) {
      setUpdateError(`已识别到「${updateFile.name}」——离线更新需在桌面端 lume-player.exe 中将压缩包直接拖入窗口执行。`);
      setPendingUpdate(null);
      setUpdateModalOpen(true);
      return;
    }
    const audioFiles = files.filter((f) => AUDIO_EXT_RE.test(f.name));
    const lrcFile = files.find((f) => LYRIC_EXT_RE.test(f.name));
    const imgFile = files.find((f) => IMAGE_EXT_RE.test(f.name));

    let lrcText: string | undefined;
    if (lrcFile) lrcText = await lrcFile.text();

    if (audioFiles.length > 0) {
      const built = audioFiles.map((f) => {
        const tr = buildTrackFromWebFile(f);
        if (lrcText && audioFiles.length === 1) tr.lyricsRaw = lrcText;
        return tr;
      });
      appendTracks(built, true);
    } else if (lrcText && currentTrack) {
      setTracks((prev) =>
        prev.map((t) => (t.id === currentTrack.id ? { ...t, lyricsRaw: lrcText } : t))
      );
      showToast('已载入歌词文件');
    }

    if (imgFile && currentTrack) {
      const url = importWebUrl(imgFile);
      setTracks((prev) =>
        prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: url } : t))
      );
      showToast('已更新封面图片');
    }
  };

  const trackNoLabel = fmActive
    ? `FM · ${FM_MODE_LABELS[fmMode]}`
    : tracks.length > 0
    ? `${String(Math.max(1, currentTrackIndex + 1)).padStart(2, '0')} / ${String(tracks.length).padStart(2, '0')}`
    : '00 / 00';

  const activeEffectHud =
    EFFECT_CYCLE.find((e) => e.id === (settings.showRibbons ? settings.spatialEffect : 'none'))
      ?.hud ?? '3D MATRIX';

  const isCurrentLiked = Boolean(
    (currentTrack?.neteaseId && likedIds.has(currentTrack.neteaseId)) ||
      (currentTrack?.qqMid && qqLikedMids.has(currentTrack.qqMid))
  );

  return (
    <PlayerShell
      palette={palette}
      skipIntro={!!demo}
      canHideControls={settings.autoHideControls && isPlaying && !playlistOpen && !tweakOpen && !crossfade}
      onPlayerKeyDown={onPlayerKeyDown}
      className={`lume-app ${palette.isDark ? 'theme-dark' : 'theme-light'}`}
      style={{ '--stage-scale': stageScale.toFixed(3) } as React.CSSProperties}
      onMouseMove={(e) => {
        const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
        const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        mouseNormRef.current = { x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) };
      }}
      onMouseLeave={() => {
        mouseNormRef.current = { x: 0, y: 0 };
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!demo && !isTauri) setIsDragHover(true);
      }}
      onDragLeave={() => {
        if (!isTauri) setIsDragHover(false);
      }}
      onDrop={demo ? event => event.preventDefault() : handleWebDrop}
    >
      {/* Layer 1: Album-Cover Ambient Mesh + Fluid Beat-Reactive Clouds + 3D Bokeh Motes */}
      <AtmosphereCanvas
        islandStage={stageIslandStage}
        palette={palette}
        settings={settings}
        cameraRef={cameraRef}
        coverUrl={currentTrack?.coverUrl}
      />

      {/* Editorial Perimeter Framing */}
      {!demo && <>
      <div
        className={`editorial-frame ${palette.isDark ? 'is-dark' : ''}`}
        aria-hidden="true"
      >
        <div className="editorial-corner editorial-bl">
          <span className="editorial-index">{trackNoLabel}</span>
          <span className="editorial-hairline" />
          <span className="editorial-caption">{currentTrack ? currentTrack.title : 'LUME'}</span>
        </div>
        <div className="editorial-corner editorial-br">
          <span className={`editorial-pulse-dot ${isPlaying ? 'is-playing' : ''}`} />
          <span className="editorial-caption">{activeEffectHud}</span>
        </div>
      </div>

      {/* Layer 3: Frameless Top Window Chrome */}
      <WindowChrome
        isDark={palette.isDark}
        isTauri={isTauri}
        onOpenUpdate={openUpdate}
      />
      </>}

      {/* Unified Stage Viewport */}
      <div
        className={`stage-viewport ${tweakOpen ? 'has-right-drawer' : ''} ${
          playlistOpen ? 'has-left-drawer' : ''
        }`}
      >
        {/* Layer 2: True-3D Camera-Frustum Spatial Effects (Dot Matrix / Silk Ink / Starfield / Rings / Aurora / Prism) */}
        <SilkRibbonsCanvas
          palette={palette}
          settings={settings}
          lyricsRef={linesRef}
          islandStage={stageIslandStage}
          shotPlan={shotPlan}
          cameraRef={cameraRef}
          stageScale={stageScale}
        />

        {/* Idle Main-Stage Brand Display (Icon + Lume + Version; auto-hides when music plays) */}
        {!demo && <BrandHero
          variant="idle"
          isDark={palette.isDark}
          visible={showIdleBrand}
        />}

        {/* Layer 4: 3D Dynamic Island 3-Stage Morphing Album Cover Card */}
        {currentTrack && !showIdleBrand && (
          <DynamicIslandCard
            stage={stageIslandStage}
            track={currentTrack}
            settings={settings}
            palette={palette}
            stageScale={stageScale}
            tiltRef={islandTiltRef}
            onCardClick={() => {
              if (effectiveIslandStage === 'pill') setManualStage('wide');
              else hideIslandManual();
            }}
          />
        )}

        {/* Layer 5: 3D Spatial Lyric Plane OR Silky 120fps Beat-Locked Cinema Lyrics */}
        {currentTrack && !showIdleBrand && (
          isSpatialPlane ? (
            <SpatialLyricPlane
              lines={displayLines}
              activeIndex={activeLyricIndex}
              audioTimeRef={audioTimeRef}
              isPlaying={isPlaying}
              settings={settings}
              palette={palette}
              track={currentTrack}
              worldLayerRef={worldLayerRef}
              onSeek={handleSeek}
            />
          ) : (
            <LyricStage
              lines={displayLines}
              hasLocalTiming={displayLines !== lyricLines}
              activeIndex={activeLyricIndex}
              currentTime={currentTime}
              audioTimeRef={audioTimeRef}
              isPlaying={isPlaying}
              settings={settings}
              palette={palette}
              islandStage={stageIslandStage}
              track={currentTrack}
              shotPlan={shotPlan}
              worldLayerRef={worldLayerRef}
            />
          )
        )}

        {/* Layer 6: Bottom Phosphor-Trail Precision Acoustic Oscilloscope */}
        <WaveformCanvas palette={palette} settings={settings} stageScale={stageScale} />
      </div>

      {/* Layer 7: Minimalist Auto-Hiding Control Dock */}
      {demo ? (
        <demo.Controls settings={settings} setSettings={setSettings} playing={isPlaying}
          ready={!!currentTrack} time={currentTime} onToggle={togglePlay} onSeek={handleSeek}
          volume={volume} setVolume={setVolume} />
      ) : <>
      <ControlDock
        intelligence={intelligence}
        analysisStatus={analysisStatus}
        showClimaxMarkers={climax.showMarkers}
        climaxAccent={palette.climaxAccent}
        isDark={palette.isDark}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        playMode={settings.playMode}
        lyricTimingEnabled={lyricAI.enabled}
        lyricTimingHint={lyricAI.analyzing ? '正在分析，关闭将取消' : lyricAI.trackStatus}
        onToggleLyricTiming={toggleLyricTiming}
        climaxEnabled={climax.enabled}
        onToggleClimax={() => updateSettings({ climaxMode: toggleClimaxMode(settings.climaxMode, settings.lastClimaxMode) })}
        crossfadeEnabled={crossfadeEnabled}
        crossfade={crossfade}
        onToggleCrossfade={() => updateSettings({ crossfadeEnabled: !crossfadeEnabled })}
        islandStage={stageIslandStage}
        track={currentTrack}
        playlistOpen={playlistOpen}
        tweakOpen={tweakOpen}
        isLiked={isCurrentLiked}
        fmActive={fmActive || kugouFmActive || qqFmActive}
        fmModeLabel={kugouFmActive ? '酷狗 FM' : qqFmActive ? 'QQ 漫游' : FM_MODE_LABELS[fmMode]}
        onTogglePlay={togglePlay}
        onPrev={playPrev}
        onNext={playNext}
        onSeek={handleSeek}
        onVolumeChange={setVolume}
        onCyclePlayMode={handleCyclePlayMode}
        onToggleLike={
          currentTrack?.neteaseId
            ? () => handleToggleLikeSong(currentTrack.neteaseId!)
            : currentTrack?.qqMid && currentTrack?.qqSongId
            ? () => handleToggleLikeQqSong({ id: currentTrack.qqSongId!, mid: currentTrack.qqMid! })
            : undefined
        }
        onTrashFm={
          fmActive && currentTrack?.neteaseId
            ? () => handleTrashFmSong(currentTrack.neteaseId!)
            : undefined
        }
        onToggleIsland={handleToggleIslandButton}
        onTogglePlaylist={() => setPlaylistOpen((v) => !v)}
        onToggleTweak={() => setTweakOpen((v) => !v)}
        onQuickImport={handleImportFiles}
      />

      {/* Left Slide-Over: Deep NetEase, KuGou & QQ Music Hub + Play Queue */}
      <PlaylistDrawer
        open={playlistOpen}
        tracks={tracks}
        currentTrack={currentTrack}
        isDark={palette.isDark}
        neteaseUser={neteaseUser}
        kugouUser={kugouUser}
        qqUser={qqUser}
        likedIds={likedIds}
        qqLikedMids={qqLikedMids}
        neteaseQuality={settings.neteaseQuality}
        playMode={settings.playMode}
        fmActive={fmActive}
        fmMode={fmMode}
        fmQueue={fmQueue}
        kugouFmActive={kugouFmActive}
        kugouFmQueue={kugouFmQueue}
        qqFmActive={qqFmActive}
        qqFmQueue={qqFmQueue}
        onSessionRefresh={refreshNeteaseSession}
        onKugouSessionRefresh={refreshKugouSession}
        onQqSessionRefresh={refreshQqSession}
        onChangeQuality={handleChangeQuality}
        onChangePlayMode={handleChangePlayMode}
        onStartPersonalFm={handleStartPersonalFm}
        onStartKugouFm={handleStartKugouFm}
        onStartQqFm={handleStartQqFm}
        onTrashFmSong={handleTrashFmSong}
        onToggleLikeSong={handleToggleLikeSong}
        onToggleLikeQqSong={handleToggleLikeQqSong}
        onSelectTrack={selectTrack}
        onRemoveTrack={handleRemoveTrack}
        onImportFiles={handleImportFiles}
        onImportFolder={handleImportFolder}
        onAttachLyrics={handleAttachLyrics}
        onAttachCover={handleAttachCover}
        onAutoMatchLyrics={handleAutoMatchLyrics}
        onPlayNeteaseTrack={handlePlayNeteaseTrack}
        onQueueNeteaseTracks={handleQueueNeteaseTracks}
        onApplyNeteaseLyricsOnly={handleApplyNeteaseLyricsOnly}
        onPlayKugouTrack={handlePlayKugouTrack}
        onQueueKugouTracks={handleQueueKugouTracks}
        onApplyKugouLyricsOnly={handleApplyKugouLyricsOnly}
        onPlayQqTrack={handlePlayQqTrack}
        onQueueQqTracks={handleQueueQqTracks}
        onApplyQqLyricsOnly={handleApplyQqLyricsOnly}
        onClose={closePlaylist}
      />

      {/* Right Slide-Over: Fine-Tune Studio (微调工坊) */}
      <TweakDrawer
        tab={tweakTab}
        setTab={setTweakTab}
        lyricAI={lyricAI}
        open={tweakOpen}
        settings={settings}
        isDark={palette.isDark}
        onChange={updateSettings}
        onReset={resetSettings}
        onPreviewIsland={triggerIslandPreview}
        onHideIsland={hideIslandManual}
        onOpenUpdate={openUpdate}
        onClose={closeTweak}
      />

      {/* GitHub Auto-Update + Offline Drag-Drop Update Modal & Concise Changelog */}
      <UpdateModal
        open={updateModalOpen}
        isDark={palette.isDark}
        isTauri={isTauri}
        pendingPackage={pendingUpdate}
        remoteUpdate={remoteUpdate}
        checkingRemote={checkingRemote}
        downloadingRemote={downloadingRemote}
        downloadProgress={downloadProgress}
        autoApplyCountdown={autoApplyCountdown}
        updateError={updateError}
        onCheckRemote={() => handleCheckRemoteUpdate(false)}
        onDownloadRemote={handleDownloadRemoteUpdate}
        onCancelAutoApply={handleCancelAutoApply}
        onPickPackage={handlePickUpdatePackage}
        onApplyPackage={handleApplyUpdatePackage}
        onClearPending={() => {
          handleCancelAutoApply();
          setPendingUpdate(null);
          setUpdateError(null);
        }}
        onClose={closeUpdate}
      />
      </>}

      {isDragHover && (
        <div className="drag-overlay">
          <div className="drag-overlay-box">松开以导入音频 / .lrc / 封面或 ZIP 文件</div>
        </div>
      )}

      {toast && (
        <div className={`lume-toast ${palette.isDark ? 'is-dark' : ''}`} role="status">
          {toast.message}
        </div>
      )}

      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept=".mp3,.flac,.wav,.m4a,.ogg,.aac,.opus,.webm,audio/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          appendTracks(files.map(buildTrackFromWebFile), true);
          e.target.value = '';
        }}
      />
      <input
        ref={lrcInputRef}
        type="file"
        accept=".lrc,.txt"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file && currentTrack) {
            const raw = await file.text();
            setTracks((prev) =>
              prev.map((t) => (t.id === currentTrack.id ? { ...t, lyricsRaw: raw } : t))
            );
            showToast(`已加载歌词: ${file.name}`);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && currentTrack) {
            const url = importWebUrl(file);
            setTracks((prev) =>
              prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: url } : t))
            );
            showToast('已更新封面');
          }
          e.target.value = '';
        }}
      />
    </PlayerShell>
  );
};

export default App;
