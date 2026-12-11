import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { getBuiltInTracks } from './utils/demoTrack';
import { findActiveLyricIndex, parseLrc } from './utils/lrcParser';
import { extractAlbumAccent, ExtractedAccent, resolvePalette } from './utils/colorExtract';
import { buildShotPlan, CameraPose, CinematicCameraRig } from './utils/cameraChoreography';
import {
  formatQualityLabel,
  neteaseFmTrash,
  neteaseGetLyrics,
  neteaseGetPersonalFm,
  neteaseGetSession,
  neteaseGetSongUrl,
  neteaseLikeSong,
  neteaseMatchLyrics,
} from './utils/neteaseBridge';
import {
  kugouGetLyrics,
  kugouGetPersonalFm,
  kugouGetSession,
  kugouGetSongUrl,
} from './utils/kugouBridge';
import {
  qqmusicGetLyrics,
  qqmusicGetPersonalFm,
  qqmusicGetSession,
  qqmusicGetSongUrl,
  qqmusicLikeSong,
} from './utils/qqmusicBridge';
import { audioEngine } from './audio/audioEngine';
import {
  applyUpdatePackageNative,
  buildTrackFromWebFile,
  checkGithubUpdateNative,
  downloadGithubUpdateNative,
  inspectNativeAudioPaths,
  inspectUpdatePackageNative,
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
import { TweakDrawer } from './components/TweakDrawer';
import { PlaylistDrawer } from './components/PlaylistDrawer';
import { WindowChrome } from './components/WindowChrome';
import { UpdateModal } from './components/UpdateModal';

const AUDIO_EXT_RE = /\.(mp3|flac|wav|m4a|ogg|aac|opus|webm)$/i;
const LYRIC_EXT_RE = /\.(lrc|txt)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const UPDATE_EXT_RE = /\.(zip|exe)$/i;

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
    audioSrc: '',
    coverUrl: item.coverUrl,
    kugouHash: item.hash,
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
    audioSrc: '',
    coverUrl: item.coverUrl,
    qqMid: item.mid,
    qqMediaMid: item.mediaMid,
    qqSongId: item.id,
    qqVs0: item.vs0 ?? undefined,
    qqPayPlay: item.payPlay,
  };
}

export const App: React.FC = () => {
  const isTauri = useMemo(() => isTauriEnv(), []);
  const builtInTracks = useMemo(() => getBuiltInTracks(), []);

  const [tracks, setTracks] = useState<Track[]>(builtInTracks);
  const [currentTrackId, setCurrentTrackId] = useState<string>(builtInTracks[0].id);
  const [settings, setSettings] = useState<TweakSettings>(() => loadSettings());
  const [albumAccent, setAlbumAccent] = useState<ExtractedAccent | undefined>(undefined);

  // Playback state (high-frequency audioTimeRef avoids 60fps whole-App React re-renders!)
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const audioTimeRef = useRef<number>(0);
  const [duration, setDuration] = useState(builtInTracks[0].duration);
  const [volume, setVolume] = useState(0.85);
  const shuffleHistoryRef = useRef<string[]>([]);
  const shuffleBagRef = useRef<string[]>([]);

  // Native NetEase Cloud Music Session & Personal FM state
  const [neteaseUser, setNeteaseUser] = useState<NeteaseUser | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [fmActive, setFmActive] = useState(false);
  const [fmMode, setFmMode] = useState<FmModeKey>('DEFAULT');
  const [fmQueue, setFmQueue] = useState<NeteaseTrackItem[]>([]);
  const fmFetchingRef = useRef(false);

  // Native KuGou Music Session & Personal FM state
  const [kugouUser, setKugouUser] = useState<KugouUser | null>(null);
  const [kugouFmActive, setKugouFmActive] = useState(false);
  const [kugouFmQueue, setKugouFmQueue] = useState<KugouTrackItem[]>([]);
  const kugouFmFetchingRef = useRef(false);

  // Native QQ Music Session & Guess-You-Like FM state
  const [qqUser, setQqUser] = useState<QqMusicUser | null>(null);
  const [qqLikedMids, setQqLikedMids] = useState<Set<string>>(() => new Set());
  const [qqFmActive, setQqFmActive] = useState(false);
  const [qqFmQueue, setQqFmQueue] = useState<QqMusicTrackItem[]>([]);
  const qqFmFetchingRef = useRef(false);

  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [tweakOpen, setTweakOpen] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [pendingUpdate, setPendingUpdate] = useState<UpdatePackageInfo | null>(null);
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteUpdateInfo | null>(null);
  const [checkingRemote, setCheckingRemote] = useState(false);
  const [downloadingRemote, setDownloadingRemote] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [autoApplyCountdown, setAutoApplyCountdown] = useState<number | null>(null);
  const autoApplyCancelledRef = useRef(false);
  const autoApplyTimerRef = useRef<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [uiActive, setUiActive] = useState(true);
  const [isDragHover, setIsDragHover] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [viewportSize, setViewportSize] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 960,
    h: typeof window !== 'undefined' ? window.innerHeight : 680,
  }));

  const [manualStage, setManualStage] = useState<IslandStage | null>(null);
  const manualTimersRef = useRef<number[]>([]);
  const idleTimerRef = useRef<number | null>(null);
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

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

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
    refreshNeteaseSession();
    refreshKugouSession();
    refreshQqSession();
  }, [refreshNeteaseSession, refreshKugouSession, refreshQqSession]);

  // Notify once right after upgrading to a new version
  useEffect(() => {
    try {
      const prev = localStorage.getItem('lume_last_seen_version');
      if (prev && prev !== APP_VERSION) {
        showToast(`已更新至 Lume v${APP_VERSION} · 点击左上角版本号查看更新日志`);
      }
      localStorage.setItem('lume_last_seen_version', APP_VERSION);
    } catch {
      // Ignore storage errors
    }
  }, [showToast]);

  const handleInspectUpdatePath = useCallback(async (pkgPath: string) => {
    setUpdateError(null);
    setUpdateModalOpen(true);
    try {
      const info = await inspectUpdatePackageNative(pkgPath);
      setPendingUpdate(info);
    } catch (err) {
      setPendingUpdate(null);
      setUpdateError(String(err));
    }
  }, []);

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

  const handleCancelAutoApply = useCallback(() => {
    autoApplyCancelledRef.current = true;
    if (autoApplyTimerRef.current) {
      window.clearInterval(autoApplyTimerRef.current);
      autoApplyTimerRef.current = null;
    }
    setAutoApplyCountdown(null);
  }, []);

  const handleDownloadRemoteUpdate = useCallback(
    async (info: RemoteUpdateInfo, autoApply: boolean) => {
      if (!isTauri || !info.downloadUrl) return;
      autoApplyCancelledRef.current = !autoApply;
      setUpdateError(null);
      setDownloadingRemote(true);
      setDownloadProgress({ downloaded: 0, total: info.assetSize || 0, percent: 0, phase: 'connecting' });
      setUpdateModalOpen(true);

      let unlisten: (() => void) | null = null;
      try {
        unlisten = await listenUpdateProgressNative((p) => {
          setDownloadProgress(p);
        });
        const pkg = await downloadGithubUpdateNative(
          info.downloadUrl,
          info.assetName || `Lume-v${info.latestVersion}-update.zip`
        );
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
        setDownloadingRemote(false);
        setUpdateError(String(err));
      } finally {
        if (unlisten) unlisten();
      }
    },
    [isTauri]
  );

  const handleCheckRemoteUpdate = useCallback(
    async (silent = false) => {
      setCheckingRemote(true);
      if (!silent) setUpdateError(null);
      try {
        const info = await checkGithubUpdateNative();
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
        if (!silent) {
          setUpdateError(String(err));
        }
      } finally {
        setCheckingRemote(false);
      }
    },
    [isTauri, handleDownloadRemoteUpdate, showToast]
  );

  // Automatically check GitHub Releases (Trip1eY/Lume) on desktop startup!
  useEffect(() => {
    if (!isTauri) return;
    const timer = window.setTimeout(() => {
      handleCheckRemoteUpdate(true);
    }, 1800);
    return () => {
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

  const currentTrackIndex = useMemo(() => {
    const idx = tracks.findIndex((t) => t.id === currentTrackId);
    return idx >= 0 ? idx : 0;
  }, [tracks, currentTrackId]);

  const currentTrack = tracks[currentTrackIndex] ?? builtInTracks[0];

  const palette = useMemo(
    () => resolvePalette(settings.theme, albumAccent),
    [settings.theme, albumAccent]
  );

  const lyricLines = useMemo(
    () => parseLrc(currentTrack.lyricsRaw, duration || currentTrack.duration || 240),
    [currentTrack.lyricsRaw, duration, currentTrack.duration]
  );

  const shotPlan = useMemo(
    () =>
      buildShotPlan(
        lyricLines,
        settings.cameraSeed + currentTrack.id.length * 13,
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
      currentTrack.id,
    ]
  );

  useEffect(() => {
    cameraRigRef.current.reset(shotPlan);
  }, [currentTrack.id, settings.cameraSeed, settings.cameraMode]);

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

    const dur = duration || currentTrack.duration || 0;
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
    currentTrack.duration,
  ]);

  const isSpatialPlane = settings.lyricStageLayout === 'spatial_plane';
  const effectiveIslandStage: IslandStage = manualStage !== null ? manualStage : autoIslandStage;
  const stageIslandStage: IslandStage = isSpatialPlane ? 'hidden' : effectiveIslandStage;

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
    extractAlbumAccent(currentTrack.coverUrl).then((accent) => {
      if (!cancelled) setAlbumAccent(accent);
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack.coverUrl]);

  // Load track into audio engine
  useEffect(() => {
    if (currentTrack.audioSrc) {
      audioEngine.load(currentTrack.audioSrc);
      audioEngine.setVolume(volume);
      audioTimeRef.current = 0;
      setCurrentTime(0);
      setDuration(currentTrack.duration || 0);
      clearManualTimers();
      setManualStage(null);
    }
  }, [currentTrack.id, currentTrack.audioSrc, clearManualTimers]);

  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  // Resolve real lossless/exhigh audio stream + YRC verbatim lyrics for any NetEase track!
  const resolveAndPlayNetease = useCallback(
    async (track: Track, qualityOverride?: NeteaseQuality) => {
      if (!track.neteaseId) return;
      const qual = qualityOverride ?? settingsRef.current.neteaseQuality;
      try {
        const [streamRes, lyricRes] = await Promise.all([
          neteaseGetSongUrl(track.neteaseId, qual),
          track.lyricsRaw
            ? Promise.resolve(null)
            : neteaseGetLyrics(track.neteaseId).catch(() => null),
        ]);

        const qualLabel = formatQualityLabel(streamRes.level, streamRes.format, streamRes.bitrate);

        if (lyricRes && lyricRes.lrc.trim()) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? {
                    ...t,
                    lyricsRaw: lyricRes.lrc,
                    translatedLyricsRaw: lyricRes.translatedLrc ?? undefined,
                  }
                : t
            )
          );
        }

        if (streamRes.url) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? { ...t, audioSrc: streamRes.url!, qualityLabel: qualLabel }
                : t
            )
          );
          setCurrentTrackId(track.id);
          audioEngine.load(streamRes.url);
          audioTimeRef.current = 0;
          setCurrentTime(0);
          audioEngine.play().catch(() => {});

          if (streamRes.isTrial) {
            showToast(`试听片段 · ${track.title}（${qualLabel}）`);
          } else {
            showToast(
              `${track.title} · ${qualLabel}${lyricRes?.hasVerbatim ? ' · YRC 逐字' : ''}`
            );
          }
        } else {
          showToast(streamRes.message || `《${track.title}》暂无播放版权`);
        }
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  // Resolve real stream URL + KRC verbatim lyrics for any KuGou track!
  const resolveAndPlayKugou = useCallback(
    async (track: Track, qualityOverride?: NeteaseQuality) => {
      if (!track.kugouHash) return;
      const qual = qualityOverride ?? settingsRef.current.neteaseQuality;
      try {
        const [streamRes, lyricRes] = await Promise.all([
          kugouGetSongUrl(
            {
              hash: track.kugouHash,
              hqHash: track.kugouHqHash,
              sqHash: track.kugouSqHash,
              resHash: track.kugouResHash,
              albumId: track.kugouAlbumId,
              albumAudioId: track.kugouAlbumAudioId,
            },
            qual
          ),
          track.lyricsRaw
            ? Promise.resolve(null)
            : kugouGetLyrics(
                track.kugouHash,
                `${track.artist} - ${track.title}`,
                (track.duration || 240) * 1000,
                track.kugouAlbumAudioId
              ).catch(() => null),
        ]);

        const qualLabel = streamRes.quality || (streamRes.format ? streamRes.format.toUpperCase() : '标准');

        if (lyricRes && lyricRes.lrc.trim()) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? {
                    ...t,
                    lyricsRaw: lyricRes.lrc,
                    translatedLyricsRaw: lyricRes.translatedLrc ?? undefined,
                  }
                : t
            )
          );
        }

        if (streamRes.url) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? { ...t, audioSrc: streamRes.url!, qualityLabel: qualLabel }
                : t
            )
          );
          setCurrentTrackId(track.id);
          audioEngine.load(streamRes.url);
          audioTimeRef.current = 0;
          setCurrentTime(0);
          audioEngine.play().catch(() => {});

          if (streamRes.isTrial) {
            showToast(`酷狗试听片段 · ${track.title}${lyricRes?.hasVerbatim ? ' · KRC 逐字' : ''}`);
          } else {
            showToast(
              `${track.title} · ${qualLabel}${lyricRes?.hasVerbatim ? ' · KRC 逐字' : ''}`
            );
          }
        } else {
          showToast(streamRes.message || `《${track.title}》暂无酷狗播放权限`);
        }
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  // Resolve real stream URL + QRC verbatim lyrics for any QQ Music track!
  const resolveAndPlayQq = useCallback(
    async (track: Track, qualityOverride?: NeteaseQuality) => {
      if (!track.qqMid) return;
      const qual = qualityOverride ?? settingsRef.current.neteaseQuality;
      try {
        const [streamRes, lyricRes] = await Promise.all([
          qqmusicGetSongUrl(
            {
              mid: track.qqMid,
              mediaMid: track.qqMediaMid,
              vs0: track.qqVs0,
            },
            qual
          ),
          track.lyricsRaw
            ? Promise.resolve(null)
            : qqmusicGetLyrics(track.qqMid, track.qqSongId).catch(() => null),
        ]);

        const qualLabel = streamRes.quality || (streamRes.format ? streamRes.format.toUpperCase() : '标准');

        if (lyricRes && lyricRes.lrc.trim()) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? {
                    ...t,
                    lyricsRaw: lyricRes.lrc,
                    translatedLyricsRaw: lyricRes.translatedLrc ?? undefined,
                  }
                : t
            )
          );
        }

        if (streamRes.url) {
          setTracks((prev) =>
            prev.map((t) =>
              t.id === track.id
                ? { ...t, audioSrc: streamRes.url!, qualityLabel: qualLabel }
                : t
            )
          );
          setCurrentTrackId(track.id);
          audioEngine.load(streamRes.url);
          audioTimeRef.current = 0;
          setCurrentTime(0);
          audioEngine.play().catch(() => {});

          if (streamRes.isTrial) {
            showToast(`QQ 试听片段 · ${track.title}${lyricRes?.hasVerbatim ? ' · QRC 逐字' : ''}`);
          } else {
            showToast(
              `${track.title} · ${qualLabel}${lyricRes?.hasVerbatim ? ' · QRC 逐字' : ''}`
            );
          }
        } else {
          showToast(streamRes.message || `《${track.title}》暂无 QQ 音乐播放权限`);
        }
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  const selectTrack = useCallback(
    (track: Track, autoPlay = true) => {
      setCurrentTrackId(track.id);
      clearManualTimers();
      setManualStage(null);

      if (track.neteaseId) {
        // Always refresh signed NetEase CDN URL on track selection so links never expire!
        resolveAndPlayNetease(track);
        return;
      }

      if (track.kugouHash) {
        resolveAndPlayKugou(track);
        return;
      }

      if (track.qqMid) {
        resolveAndPlayQq(track);
        return;
      }

      if (autoPlay && track.audioSrc) {
        window.setTimeout(() => {
          audioEngine.play().catch(() => {});
        }, 50);
      }
    },
    [clearManualTimers, resolveAndPlayNetease, resolveAndPlayKugou, resolveAndPlayQq]
  );

  // Infinite Personal FM (私人漫游) batch loader
  const fetchMoreFmBatch = useCallback(
    async (mode: FmModeKey, replaceAndPlay: boolean) => {
      if (fmFetchingRef.current) return;
      fmFetchingRef.current = true;
      try {
        const batch = await neteaseGetPersonalFm(mode);
        if (batch.length === 0) {
          showToast('私人漫游暂未返回新曲目，请检查登录状态');
          return;
        }
        const mapped = batch.map(neteaseItemToTrack);
        if (replaceAndPlay) {
          setFmActive(true);
          setFmMode(mode);
          setFmQueue(batch);
          setTracks(mapped);
          setCurrentTrackId(mapped[0].id);
          await resolveAndPlayNetease(mapped[0]);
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
        fmFetchingRef.current = false;
      }
    },
    [resolveAndPlayNetease, showToast]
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
      if (kugouFmFetchingRef.current) return;
      kugouFmFetchingRef.current = true;
      try {
        const batch = await kugouGetPersonalFm();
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
          setTracks(mapped);
          setCurrentTrackId(mapped[0].id);
          await resolveAndPlayKugou(mapped[0]);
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
        kugouFmFetchingRef.current = false;
      }
    },
    [resolveAndPlayKugou, showToast]
  );

  const handleStartKugouFm = useCallback(() => {
    fetchMoreKugouFmBatch(true);
  }, [fetchMoreKugouFmBatch]);

  // Infinite QQ Music Guess-You-Like FM batch loader
  const fetchMoreQqFmBatch = useCallback(
    async (replaceAndPlay: boolean) => {
      if (qqFmFetchingRef.current) return;
      qqFmFetchingRef.current = true;
      try {
        const batch = await qqmusicGetPersonalFm();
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
          setTracks(mapped);
          setCurrentTrackId(mapped[0].id);
          await resolveAndPlayQq(mapped[0]);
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
        qqFmFetchingRef.current = false;
      }
    },
    [resolveAndPlayQq, showToast]
  );

  const handleStartQqFm = useCallback(() => {
    fetchMoreQqFmBatch(true);
  }, [fetchMoreQqFmBatch]);

  const handleChangePlayMode = useCallback(
    (mode: PlayMode) => {
      updateSettings({ playMode: mode });
      shuffleBagRef.current = [];
      showToast(`播放模式：${PLAY_MODE_LABELS[mode]}`);
    },
    [updateSettings, showToast]
  );

  const handleCyclePlayMode = useCallback(() => {
    const order: PlayMode[] = ['list_loop', 'single_loop', 'shuffle'];
    const idx = order.indexOf(settings.playMode);
    const next = order[(idx + 1) % order.length];
    handleChangePlayMode(next);
  }, [settings.playMode, handleChangePlayMode]);

  const playNext = useCallback(() => {
    if (fmActive) {
      const nextIdx = currentTrackIndex + 1;
      if (nextIdx >= tracks.length - 1) {
        fetchMoreFmBatch(fmMode, false);
      }
      if (nextIdx < tracks.length) {
        selectTrack(tracks[nextIdx], true);
      } else {
        fetchMoreFmBatch(fmMode, true);
      }
      return;
    }

    if (kugouFmActive) {
      const nextIdx = currentTrackIndex + 1;
      if (nextIdx >= tracks.length - 1) {
        fetchMoreKugouFmBatch(false);
      }
      if (nextIdx < tracks.length) {
        selectTrack(tracks[nextIdx], true);
      } else {
        fetchMoreKugouFmBatch(true);
      }
      return;
    }

    if (qqFmActive) {
      const nextIdx = currentTrackIndex + 1;
      if (nextIdx >= tracks.length - 1) {
        fetchMoreQqFmBatch(false);
      }
      if (nextIdx < tracks.length) {
        selectTrack(tracks[nextIdx], true);
      } else {
        fetchMoreQqFmBatch(true);
      }
      return;
    }

    if (tracks.length <= 1) {
      audioEngine.seek(0);
      audioTimeRef.current = 0;
      setCurrentTime(0);
      audioEngine.play().catch(() => {});
      return;
    }

    if (settings.playMode === 'shuffle') {
      // Anti-repeat Fisher-Yates shuffle bag + history stack
      const curId = tracks[currentTrackIndex]?.id;
      if (curId) {
        shuffleHistoryRef.current.push(curId);
        if (shuffleHistoryRef.current.length > 64) shuffleHistoryRef.current.shift();
      }
      const validIds = new Set(tracks.map((t) => t.id));
      let bag = shuffleBagRef.current.filter((id) => validIds.has(id) && id !== curId);
      if (bag.length === 0) {
        bag = tracks.map((t) => t.id).filter((id) => id !== curId);
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      const nextId = bag.shift();
      shuffleBagRef.current = bag;
      const picked = tracks.find((t) => t.id === nextId) ?? tracks[(currentTrackIndex + 1) % tracks.length];
      selectTrack(picked, true);
      return;
    }

    const next = tracks[(currentTrackIndex + 1) % tracks.length];
    selectTrack(next, true);
  }, [fmActive, fmMode, kugouFmActive, qqFmActive, tracks, currentTrackIndex, settings.playMode, fetchMoreFmBatch, fetchMoreKugouFmBatch, fetchMoreQqFmBatch, selectTrack]);

  const playPrev = useCallback(() => {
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
        selectTrack(found, true);
        return;
      }
    }
    const prev = tracks[(currentTrackIndex - 1 + tracks.length) % tracks.length];
    selectTrack(prev, true);
  }, [tracks, currentTrackIndex, settings.playMode, selectTrack]);

  const handleTrashFmSong = useCallback(
    async (songId: string) => {
      try {
        await neteaseFmTrash(songId);
        showToast('已移入漫游垃圾桶，今后减少类似推荐');
      } catch {
        // Skip forward anyway
      }
      if (currentTrack.neteaseId === songId) {
        playNext();
      }
    },
    [currentTrack.neteaseId, playNext, showToast]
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
    const el = audioEngine.element;
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onLoadedMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id && (!t.duration || Math.abs(t.duration - el.duration) > 2)
              ? { ...t, duration: el.duration }
              : t
          )
        );
      }
    };
    const onEnded = () => {
      if (settingsRef.current.playMode === 'single_loop' && !fmActive && !kugouFmActive && !qqFmActive) {
        audioEngine.seek(0);
        audioTimeRef.current = 0;
        setCurrentTime(0);
        audioEngine.play().catch(() => {});
      } else {
        playNext();
      }
    };

    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('loadedmetadata', onLoadedMeta);
    el.addEventListener('ended', onEnded);

    let rafId = 0;
    const startMs = performance.now();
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
        mouseNormRef.current.y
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
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('loadedmetadata', onLoadedMeta);
      el.removeEventListener('ended', onEnded);
    };
  }, [fmActive, kugouFmActive, qqFmActive, playNext, currentTrack.id]);

  const pokeUi = useCallback(() => {
    setUiActive(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      setUiActive(false);
    }, 3200);
  }, []);

  useEffect(() => {
    pokeUi();
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [pokeUi]);

  const togglePlay = useCallback(() => {
    if (!currentTrack.audioSrc && currentTrack.neteaseId) {
      resolveAndPlayNetease(currentTrack);
      return;
    }
    if (!currentTrack.audioSrc && currentTrack.kugouHash) {
      resolveAndPlayKugou(currentTrack);
      return;
    }
    if (!currentTrack.audioSrc && currentTrack.qqMid) {
      resolveAndPlayQq(currentTrack);
      return;
    }
    if (audioEngine.element.paused) {
      audioEngine.play().catch(() => {});
    } else {
      audioEngine.pause();
    }
  }, [currentTrack, resolveAndPlayNetease, resolveAndPlayKugou, resolveAndPlayQq]);

  const handleSeek = useCallback(
    (t: number) => {
      audioEngine.seek(t);
      audioTimeRef.current = t;
      setCurrentTime(t);
      clearManualTimers();
      setManualStage(null);
    },
    [clearManualTimers]
  );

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
      setFmActive(false);
      setKugouFmActive(false);
      setQqFmActive(false);
      setTracks((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const fresh = incoming.filter((t) => !existingIds.has(t.id));
        return [...prev, ...fresh];
      });
      if (autoPlayFirst) {
        selectTrack(incoming[0], true);
      }
      showToast(`已加入 ${incoming.length} 首曲目`);
    },
    [selectTrack, showToast]
  );

  const handlePlayNeteaseTrack = useCallback(
    async (item: NeteaseTrackItem, contextList?: NeteaseTrackItem[]) => {
      const isFmContext = contextList === fmQueue && fmQueue.length > 0;
      setKugouFmActive(false);
      setQqFmActive(false);
      if (!isFmContext) setFmActive(false);

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(neteaseItemToTrack);
        setTracks(mapped);
        const target = mapped.find((t) => t.neteaseId === item.id) ?? neteaseItemToTrack(item);
        setCurrentTrackId(target.id);
        await resolveAndPlayNetease(target);
      } else {
        const tr = neteaseItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        setCurrentTrackId(tr.id);
        await resolveAndPlayNetease(tr);
      }
    },
    [fmQueue, resolveAndPlayNetease]
  );

  const handlePlayKugouTrack = useCallback(
    async (item: KugouTrackItem, contextList?: KugouTrackItem[]) => {
      const isKgFmContext = contextList === kugouFmQueue && kugouFmQueue.length > 0;
      setFmActive(false);
      setQqFmActive(false);
      if (!isKgFmContext) setKugouFmActive(false);

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(kugouItemToTrack);
        setTracks(mapped);
        const target =
          mapped.find((t) => t.kugouHash?.toLowerCase() === item.hash.toLowerCase()) ??
          kugouItemToTrack(item);
        setCurrentTrackId(target.id);
        await resolveAndPlayKugou(target);
      } else {
        const tr = kugouItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        setCurrentTrackId(tr.id);
        await resolveAndPlayKugou(tr);
      }
    },
    [kugouFmQueue, resolveAndPlayKugou]
  );

  const handlePlayQqTrack = useCallback(
    async (item: QqMusicTrackItem, contextList?: QqMusicTrackItem[]) => {
      const isQqFmContext = contextList === qqFmQueue && qqFmQueue.length > 0;
      setFmActive(false);
      setKugouFmActive(false);
      if (!isQqFmContext) setQqFmActive(false);

      if (contextList && contextList.length > 0) {
        const mapped = contextList.map(qqItemToTrack);
        setTracks(mapped);
        const target = mapped.find((t) => t.qqMid === item.mid) ?? qqItemToTrack(item);
        setCurrentTrackId(target.id);
        await resolveAndPlayQq(target);
      } else {
        const tr = qqItemToTrack(item);
        setTracks((prev) => (prev.some((t) => t.id === tr.id) ? prev : [...prev, tr]));
        setCurrentTrackId(tr.id);
        await resolveAndPlayQq(tr);
      }
    },
    [qqFmQueue, resolveAndPlayQq]
  );

  const handleQueueQqTracks = useCallback(
    (items: QqMusicTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(qqItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyQqLyricsOnly = useCallback(
    async (item: QqMusicTrackItem) => {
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
                  coverUrl: t.coverUrl || item.coverUrl,
                }
              : t
          )
        );
        showToast(`已套用 QQ《${item.title}》${res.hasVerbatim ? 'QRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack.id, showToast]
  );

  const handleQueueKugouTracks = useCallback(
    (items: KugouTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(kugouItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyKugouLyricsOnly = useCallback(
    async (item: KugouTrackItem) => {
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
                  coverUrl: t.coverUrl || item.coverUrl,
                }
              : t
          )
        );
        showToast(`已套用酷狗《${item.title}》${res.hasVerbatim ? 'KRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack.id, showToast]
  );

  const handleQueueNeteaseTracks = useCallback(
    (items: NeteaseTrackItem[], playFirst: boolean) => {
      appendTracks(items.map(neteaseItemToTrack), playFirst);
    },
    [appendTracks]
  );

  const handleApplyNeteaseLyricsOnly = useCallback(
    async (item: NeteaseTrackItem) => {
      try {
        const res = await neteaseGetLyrics(item.id);
        if (!res.lrc.trim()) {
          showToast('该曲目暂无同步歌词');
          return;
        }
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? { ...t, lyricsRaw: res.lrc, coverUrl: t.coverUrl || item.coverUrl }
              : t
          )
        );
        showToast(`已套用《${item.title}》${res.hasVerbatim ? 'YRC 逐字' : ''}歌词`);
      } catch (err) {
        showToast(String(err));
      }
    },
    [currentTrack.id, showToast]
  );

  const handleAutoMatchLyrics = useCallback(async () => {
    showToast(`正在从网易云为《${currentTrack.title}》匹配歌词...`);
    try {
      const matched = await neteaseMatchLyrics(currentTrack.title, currentTrack.artist);
      if (matched && matched.lyrics.lrc.trim()) {
        setTracks((prev) =>
          prev.map((t) =>
            t.id === currentTrack.id
              ? { ...t, lyricsRaw: matched.lyrics.lrc, coverUrl: t.coverUrl || matched.track.coverUrl }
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
  }, [currentTrack.id, currentTrack.title, currentTrack.artist, showToast]);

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
      if (currentTrack.neteaseId) {
        resolveAndPlayNetease(currentTrack, q);
      } else if (currentTrack.kugouHash) {
        resolveAndPlayKugou(currentTrack, q);
      } else if (currentTrack.qqMid) {
        resolveAndPlayQq(currentTrack, q);
      }
    },
    [updateSettings, currentTrack, resolveAndPlayNetease, resolveAndPlayKugou, resolveAndPlayQq, showToast]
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
  }, [isTauri, currentTrack.id, showToast]);

  const handleAttachCover = useCallback(async () => {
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
  }, [isTauri, currentTrack.id, showToast]);

  const handleRemoveTrack = useCallback(
    (trackId: string) => {
      setTracks((prev) => {
        if (prev.length <= 1) return prev;
        const nextList = prev.filter((t) => t.id !== trackId);
        if (trackId === currentTrackId && nextList[0]) {
          setCurrentTrackId(nextList[0].id);
        }
        return nextList;
      });
    },
    [currentTrackId]
  );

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
            if (updatePaths.length > 0) {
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
            if (lrcPaths.length > 0) {
              const raw = await readNativeTextFile(lrcPaths[0]);
              setTracks((prev) =>
                prev.map((t) =>
                  t.id === currentTrack.id ? { ...t, lyricsRaw: raw, lyricsPath: lrcPaths[0] } : t
                )
              );
              showToast('已载入拖入的歌词文件');
            }
            if (imgPaths.length > 0) {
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
  }, [isTauri, appendTracks, currentTrack.id, showToast, handleInspectUpdatePath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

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
        setUpdateModalOpen(false);
        setTweakOpen(false);
        setPlaylistOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, cycleSpatialEffect, handleToggleIslandButton, handleSeek]);

  const handleWebDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragHover(false);
    if (isTauri) return;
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
    } else if (lrcText) {
      setTracks((prev) =>
        prev.map((t) => (t.id === currentTrack.id ? { ...t, lyricsRaw: lrcText } : t))
      );
      showToast('已载入歌词文件');
    }

    if (imgFile) {
      const url = URL.createObjectURL(imgFile);
      setTracks((prev) =>
        prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: url } : t))
      );
      showToast('已更新封面图片');
    }
  };

  const controlsVisible =
    !settings.autoHideControls || uiActive || !isPlaying || playlistOpen || tweakOpen;

  const trackNoLabel = fmActive
    ? `FM · ${FM_MODE_LABELS[fmMode]}`
    : `${String(currentTrackIndex + 1).padStart(2, '0')} / ${String(tracks.length).padStart(2, '0')}`;

  const activeEffectHud =
    EFFECT_CYCLE.find((e) => e.id === (settings.showRibbons ? settings.spatialEffect : 'none'))
      ?.hud ?? '3D MATRIX';

  const isCurrentLiked = Boolean(
    (currentTrack.neteaseId && likedIds.has(currentTrack.neteaseId)) ||
      (currentTrack.qqMid && qqLikedMids.has(currentTrack.qqMid))
  );

  return (
    <main
      className={`lume-app ${palette.isDark ? 'theme-dark' : 'theme-light'}`}
      style={{ '--stage-scale': stageScale.toFixed(3) } as React.CSSProperties}
      onMouseMove={(e) => {
        pokeUi();
        const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
        const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        mouseNormRef.current = { x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) };
      }}
      onMouseLeave={() => {
        mouseNormRef.current = { x: 0, y: 0 };
      }}
      onMouseDown={pokeUi}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isTauri) setIsDragHover(true);
      }}
      onDragLeave={() => {
        if (!isTauri) setIsDragHover(false);
      }}
      onDrop={handleWebDrop}
    >
      {/* Layer 1: Album-Cover Ambient Mesh + Fluid Beat-Reactive Clouds + 3D Bokeh Motes */}
      <AtmosphereCanvas
        palette={palette}
        settings={settings}
        cameraRef={cameraRef}
        coverUrl={currentTrack.coverUrl}
      />

      {/* Editorial Perimeter Framing */}
      <div
        className={`editorial-frame ${palette.isDark ? 'is-dark' : ''} ${
          controlsVisible ? 'has-dock-visible' : ''
        }`}
        aria-hidden="true"
      >
        <div className="editorial-corner editorial-bl">
          <span className="editorial-index">{trackNoLabel}</span>
          <span className="editorial-hairline" />
          <span className="editorial-caption">{currentTrack.title}</span>
        </div>
        <div className="editorial-corner editorial-br">
          <span className={`editorial-pulse-dot ${isPlaying ? 'is-playing' : ''}`} />
          <span className="editorial-caption">{activeEffectHud}</span>
        </div>
      </div>

      {/* Layer 3: Frameless Top Window Chrome */}
      <WindowChrome
        visible={controlsVisible}
        isDark={palette.isDark}
        isTauri={isTauri}
        onOpenUpdate={() => {
          setPendingUpdate(null);
          setUpdateError(null);
          setUpdateModalOpen(true);
        }}
      />

      {/* Unified Stage Viewport */}
      <div
        className={`stage-viewport ${tweakOpen ? 'has-right-drawer' : ''} ${
          playlistOpen ? 'has-left-drawer' : ''
        } ${controlsVisible ? 'has-dock' : ''}`}
      >
        {/* Layer 2: True-3D Camera-Frustum Spatial Effects (Dot Matrix / Silk Ink / Starfield / Rings / Aurora / Prism) */}
        <SilkRibbonsCanvas
          palette={palette}
          settings={settings}
          islandStage={stageIslandStage}
          shotPlan={shotPlan}
          cameraRef={cameraRef}
          stageScale={stageScale}
        />

        {/* Layer 4: 3D Dynamic Island 3-Stage Morphing Album Cover Card */}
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

        {/* Layer 5: 3D Spatial Lyric Plane OR Silky 120fps Beat-Locked Cinema Lyrics */}
        {isSpatialPlane ? (
          <SpatialLyricPlane
            lines={lyricLines}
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
            lines={lyricLines}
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
        )}

        {/* Layer 6: Bottom Phosphor-Trail Precision Acoustic Oscilloscope */}
        <WaveformCanvas palette={palette} settings={settings} stageScale={stageScale} />
      </div>

      {/* Layer 7: Minimalist Auto-Hiding Control Dock */}
      <ControlDock
        visible={controlsVisible}
        isDark={palette.isDark}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        playMode={settings.playMode}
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
          currentTrack.neteaseId
            ? () => handleToggleLikeSong(currentTrack.neteaseId!)
            : currentTrack.qqMid && currentTrack.qqSongId
            ? () => handleToggleLikeQqSong({ id: currentTrack.qqSongId!, mid: currentTrack.qqMid! })
            : undefined
        }
        onTrashFm={
          fmActive && currentTrack.neteaseId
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
        onSelectTrack={(t) => selectTrack(t, true)}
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
        onClose={() => setPlaylistOpen(false)}
      />

      {/* Right Slide-Over: Fine-Tune Studio (微调工坊) */}
      <TweakDrawer
        open={tweakOpen}
        settings={settings}
        isDark={palette.isDark}
        onChange={updateSettings}
        onReset={resetSettings}
        onPreviewIsland={triggerIslandPreview}
        onHideIsland={hideIslandManual}
        onOpenUpdate={() => {
          setPendingUpdate(null);
          setUpdateError(null);
          setUpdateModalOpen(true);
        }}
        onClose={() => setTweakOpen(false)}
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
        onClose={() => {
          handleCancelAutoApply();
          setUpdateModalOpen(false);
        }}
      />

      {isDragHover && (
        <div className="drag-overlay">
          <div className="drag-overlay-box">松开以导入音频 / .lrc / 封面，或拖入 Lume 更新压缩包 (.zip)</div>
        </div>
      )}

      {toast && <div className={`lume-toast ${palette.isDark ? 'is-dark' : ''}`}>{toast}</div>}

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
          if (file) {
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
          if (file) {
            const url = URL.createObjectURL(file);
            setTracks((prev) =>
              prev.map((t) => (t.id === currentTrack.id ? { ...t, coverUrl: url } : t))
            );
            showToast('已更新封面');
          }
          e.target.value = '';
        }}
      />
    </main>
  );
};

export default App;
