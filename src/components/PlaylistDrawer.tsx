import React, { useCallback, useEffect, useState } from 'react';
import { useTrackCover } from './useTrackCover';
import { useQrPolling } from './useQrPolling';
import QRCode from 'qrcode';
import {
  X,
  FolderOpen,
  FileAudio,
  FileText,
  Image as ImageIcon,
  Music2,
  Trash2,
  Search,
  Radio,
  Plus,
  Play,
  Sparkles,
  RefreshCw,
  Heart,
  LogOut,
  ChevronLeft,
  Compass,
  Calendar,
  ListMusic,
  Crown,
  ThumbsDown,
} from 'lucide-react';
import {
  FmModeKey,
  KugouTrackItem,
  KugouUser,
  NeteasePlaylist,
  NeteaseQuality,
  NeteaseTrackItem,
  NeteaseUser,
  PlayMode,
  QqMusicTrackItem,
  QqMusicUser,
  Track,
} from '../types';
import {
  neteaseGetDailySongs,
  neteaseGetPlaylists,
  neteaseGetPlaylistTracks,
  neteaseGetRecommendPlaylists,
  neteaseGetSimilarSongs,
  neteaseLogout,
  neteaseQrCheck,
  neteaseQrCreate,
  neteaseSearch,
} from '../utils/neteaseBridge';
import { KugouPanel } from './KugouPanel';
import { QqMusicPanel } from './QqMusicPanel';

interface PlaylistDrawerProps {
  open: boolean;
  tracks: Track[];
  currentTrack: Track | null;
  isDark: boolean;
  neteaseUser: NeteaseUser | null;
  kugouUser: KugouUser | null;
  qqUser: QqMusicUser | null;
  likedIds: Set<string>;
  qqLikedMids: Set<string>;
  neteaseQuality: NeteaseQuality;
  playMode: PlayMode;
  fmActive: boolean;
  fmMode: FmModeKey;
  fmQueue: NeteaseTrackItem[];
  kugouFmActive: boolean;
  kugouFmQueue: KugouTrackItem[];
  qqFmActive: boolean;
  qqFmQueue: QqMusicTrackItem[];
  onSessionRefresh: () => Promise<void>;
  onKugouSessionRefresh: () => Promise<void>;
  onQqSessionRefresh: () => Promise<void>;
  onChangeQuality: (q: NeteaseQuality) => void;
  onChangePlayMode: (mode: PlayMode) => void;
  onStartPersonalFm: (mode: FmModeKey) => void;
  onStartKugouFm: () => void;
  onStartQqFm: () => void;
  onTrashFmSong: (songId: string) => void;
  onToggleLikeSong: (songId: string) => void;
  onToggleLikeQqSong: (item: QqMusicTrackItem) => void;
  onSelectTrack: (track: Track) => void;
  onRemoveTrack: (trackId: string) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onAttachLyrics: () => void;
  onAttachCover: () => void;
  onAutoMatchLyrics: () => void;
  onPlayNeteaseTrack: (item: NeteaseTrackItem, replaceQueueWith?: NeteaseTrackItem[]) => void;
  onQueueNeteaseTracks: (items: NeteaseTrackItem[], playFirst: boolean) => void;
  onApplyNeteaseLyricsOnly: (item: NeteaseTrackItem) => void;
  onPlayKugouTrack: (item: KugouTrackItem, replaceQueueWith?: KugouTrackItem[]) => void;
  onQueueKugouTracks: (items: KugouTrackItem[], playFirst: boolean) => void;
  onApplyKugouLyricsOnly: (item: KugouTrackItem) => void;
  onPlayQqTrack: (item: QqMusicTrackItem, replaceQueueWith?: QqMusicTrackItem[]) => void;
  onQueueQqTracks: (items: QqMusicTrackItem[], playFirst: boolean) => void;
  onApplyQqLyricsOnly: (item: QqMusicTrackItem) => void;
  onClose: () => void;
}

type LeftTab = 'netease' | 'kugou' | 'qq' | 'queue';
type NeteaseSubTab = 'fm' | 'playlists' | 'daily' | 'radar' | 'search';

const FM_MODES: Array<{ key: FmModeKey; label: string; desc: string }> = [
  { key: 'DEFAULT', label: '智能默认', desc: '综合听歌口味实时漫游' },
  { key: 'FAMILIAR', label: '熟悉旋律', desc: '更多你常听与偏爱的熟悉单曲' },
  { key: 'EXPLORE', label: '探索未知', desc: '跳出舒适圈发现小众宝藏' },
  { key: 'NIGHT_EMO', label: '深夜 emo', desc: '静谧走心的夜间氛围歌单' },
  { key: 'FOCUS', label: '专注工作', desc: '适合沉浸编码与阅读的节奏' },
  { key: 'CURE', label: '温柔治愈', desc: '轻柔放松的情绪抚慰' },
  { key: 'RELAX', label: '松弛慢调', desc: '慵懒舒缓的午后律动' },
  { key: 'EXERCISE', label: '律动燃脂', desc: '强节拍高能量运动推荐' },
];

const QUALITIES: Array<{ value: NeteaseQuality; label: string }> = [
  { value: 'standard', label: '标准' },
  { value: 'exhigh', label: '极高' },
  { value: 'lossless', label: '无损' },
  { value: 'hires', label: 'Hi-Res' },
];

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function QueueCover({ track }: { track: Track }) {
  const url = useTrackCover(track, true);
  return (
    <div className="playlist-thumb">
      {url ? <img loading="lazy" decoding="async" src={url} alt="" /> : <Music2 size={14} strokeWidth={1.6} />}
    </div>
  );
}

type QueueProps = Pick<PlaylistDrawerProps, 'currentTrack' | 'onSelectTrack' | 'onRemoveTrack'> & { all: Track[] };

const QueueList = React.memo(function QueueList({ all, currentTrack, onSelectTrack, onRemoveTrack }: QueueProps) {
  // 50px item + 4px gap. Keep a small overscan for keyboard focus and fast scrolling.
  const rowHeight = 54;
  const listRef = React.useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const [visible, setVisible] = useState(14);
  React.useLayoutEffect(() => {
    const el = listRef.current!;
    const measure = () => setVisible(Math.ceil(el.clientHeight / rowHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
    setFirst(Math.floor(event.currentTarget.scrollTop / rowHeight));
  };
  const start = Math.max(0, Math.min(first, all.length - visible) - 4);
  const end = Math.min(all.length, start + visible + 9);
  const tracks = all.slice(start, end);
  return (
    <div className="drawer-body playlist-list" ref={listRef} onScroll={onScroll}>
      {tracks.length === 0 && (
        <div className="playlist-drop-hint" style={{ marginTop: 18 }}>
          播放队列为空 · 点击上方导入本地音频，或切换到「网易 / 酷狗 / QQ」点播曲目
        </div>
      )}
      {start > 0 && <div style={{ flex: `0 0 ${start * rowHeight - 4}px` }} />}
      {tracks.map((track) => {
        const isActive = Boolean(currentTrack && track.id === currentTrack.id);
        return (
          <div
            key={track.id}
            className={`playlist-item ${isActive ? 'is-active' : ''}`}
            onClick={() => onSelectTrack(track)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectTrack(track);
              }
            }}
          >
            <QueueCover track={track} />
            <div className="playlist-meta">
              <div className="playlist-title">
                <span>{track.title}</span>
                {track.neteaseId && <span className="mini-tag tag-netease">网易</span>}
                {track.kugouHash && <span className="mini-tag tag-kugou">酷狗</span>}
                {track.qqMid && <span className="mini-tag tag-qq">QQ</span>}
                {track.qualityLabel && <span className="mini-tag tag-vip">{track.qualityLabel}</span>}
                {track.isDemo && <span className="mini-tag">演示</span>}
                {track.lyricsRaw && <span className="mini-tag">LRC</span>}
              </div>
              <div className="playlist-sub">{track.artist}</div>
            </div>
            <div className="playlist-right">
              <span className="playlist-dur">{formatDuration(track.duration)}</span>
              <button
                className="playlist-del"
                title="移出队列"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveTrack(track.id);
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        );
      })}

      {end < all.length && <div style={{ flex: `0 0 ${(all.length - end) * rowHeight - 4}px` }} />}
      <div className="playlist-drop-hint">
        支持拖入本地音频 / .lrc / 封面，或切到「网易 / 酷狗 / QQ」直连歌单与私人漫游
      </div>
    </div>
  );
});

export const PlaylistDrawer = React.memo(function PlaylistDrawer({
  open,
  tracks,
  currentTrack,
  isDark,
  neteaseUser,
  kugouUser,
  qqUser,
  likedIds,
  qqLikedMids,
  neteaseQuality,
  playMode,
  fmActive,
  fmMode,
  fmQueue,
  kugouFmActive,
  kugouFmQueue,
  qqFmActive,
  qqFmQueue,
  onSessionRefresh,
  onKugouSessionRefresh,
  onQqSessionRefresh,
  onChangeQuality,
  onChangePlayMode,
  onStartPersonalFm,
  onStartKugouFm,
  onStartQqFm,
  onTrashFmSong,
  onToggleLikeSong,
  onToggleLikeQqSong,
  onSelectTrack,
  onRemoveTrack,
  onImportFiles,
  onImportFolder,
  onAttachLyrics,
  onAttachCover,
  onAutoMatchLyrics,
  onPlayNeteaseTrack,
  onQueueNeteaseTracks,
  onApplyNeteaseLyricsOnly,
  onPlayKugouTrack,
  onQueueKugouTracks,
  onApplyKugouLyricsOnly,
  onPlayQqTrack,
  onQueueQqTracks,
  onApplyQqLyricsOnly,
  onClose,
}: PlaylistDrawerProps) {
  const [tab, setTab] = useState<LeftTab>('netease');
  const [subTab, setSubTab] = useState<NeteaseSubTab>('fm');

  // QR Login state
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrStatus, setQrStatus] = useState<string>('正在生成网易云二维码...');
  const [qrExpired, setQrExpired] = useState(false);
  const { beginQr, stopQrPoll } = useQrPolling();

  // NetEase content state
  const [userPlaylists, setUserPlaylists] = useState<NeteasePlaylist[]>([]);
  const [recPlaylists, setRecPlaylists] = useState<NeteasePlaylist[]>([]);
  const [dailySongs, setDailySongs] = useState<NeteaseTrackItem[]>([]);
  const [similarSongs, setSimilarSongs] = useState<NeteaseTrackItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NeteaseTrackItem[]>([]);

  // Active opened playlist drill-down
  const [openPlaylist, setOpenPlaylist] = useState<NeteasePlaylist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<NeteaseTrackItem[]>([]);
  const [playlistTotal, setPlaylistTotal] = useState(0);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const startQrLogin = useCallback(async () => {
    const { signal, poll } = beginQr();
    setQrDataUrl('');
    setQrExpired(false);
    setQrStatus('正在向网易云申请二维码...');
    setErrorMsg(null);
    try {
      const { unikey, qrUrl } = await neteaseQrCreate();
      if (signal.aborted) return;
      const dataUrl = await QRCode.toDataURL(qrUrl, {
        width: 210,
        margin: 2,
        color: { dark: '#111317', light: '#FFFFFF' },
      });
      if (signal.aborted) return;
      setQrDataUrl(dataUrl);
      setQrStatus('请打开手机网易云音乐 App 扫码登录');

      poll(async () => {
        const check = await neteaseQrCheck(unikey);
        if (signal.aborted) return;
        if (check.code === 800) {
          stopQrPoll();
          setQrExpired(true);
          setQrStatus('二维码已过期，点击刷新重新获取');
        } else if (check.code === 802) {
          setQrStatus('已扫码，请在手机端点击确认登录...');
        } else if (check.code === 803) {
          stopQrPoll();
          setQrStatus('登录成功！正在同步你的歌单与私人漫游...');
          await onSessionRefresh();
        }
      }, 2000);
    } catch (err) {
      if (signal.aborted) return;
      setQrStatus('二维码获取失败');
      setErrorMsg(String(err));
    }
  }, [onSessionRefresh, beginQr, stopQrPoll]);

  // Auto-generate QR when drawer opens in NetEase tab while logged out
  useEffect(() => {
    if (open && tab === 'netease' && !neteaseUser) {
      startQrLogin();
    }
    return stopQrPoll;
  }, [open, tab, neteaseUser, startQrLogin, stopQrPoll]);

  // Auto-load NetEase user playlists, daily recommendations & radar when logged in
  useEffect(() => {
    if (!neteaseUser) {
      setUserPlaylists([]);
      setRecPlaylists([]);
      setDailySongs([]);
      setOpenPlaylist(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [pls, daily, recs] = await Promise.all([
          neteaseGetPlaylists().catch(() => []),
          neteaseGetDailySongs().catch(() => []),
          neteaseGetRecommendPlaylists().catch(() => []),
        ]);
        if (cancelled) return;
        setUserPlaylists(pls);
        setDailySongs(daily);
        setRecPlaylists(recs);
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [neteaseUser]);

  // Load similar songs when Radar tab is open and a NetEase track is playing
  useEffect(() => {
    if (!neteaseUser || subTab !== 'radar' || !currentTrack?.neteaseId) return;
    let cancelled = false;
    neteaseGetSimilarSongs(currentTrack.neteaseId)
      .then((list) => {
        if (!cancelled) setSimilarSongs(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [neteaseUser, subTab, currentTrack?.neteaseId]);

  const handleOpenPlaylist = async (pl: NeteasePlaylist) => {
    setOpenPlaylist(pl);
    setPlaylistTracks([]);
    setPlaylistTotal(pl.trackCount);
    setLoading(true);
    setErrorMsg(null);
    try {
      const page = await neteaseGetPlaylistTracks(pl.id, 0, 50);
      setPlaylistTracks(page.tracks);
      setPlaylistTotal(page.total);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLoadMorePlaylist = async () => {
    if (!openPlaylist || loading || playlistTracks.length >= playlistTotal) return;
    setLoading(true);
    try {
      const page = await neteaseGetPlaylistTracks(openPlaylist.id, playlistTracks.length, 50);
      setPlaylistTracks((prev) => [...prev, ...page.tracks]);
      setPlaylistTotal(page.total);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const kw = searchQuery.trim();
    if (!kw) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await neteaseSearch(kw);
      setSearchResults(list);
      if (list.length === 0) setErrorMsg('未找到相关歌曲');
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await neteaseLogout();
    await onSessionRefresh();
  };

  const renderSongRow = (item: NeteaseTrackItem, contextList?: NeteaseTrackItem[], showTrash = false) => {
    const isLiked = likedIds.has(item.id);
    const isPlayingThis = Boolean(currentTrack?.neteaseId && currentTrack.neteaseId === item.id);
    return (
      <div
        key={item.id}
        className={`cloud-result-item ${isPlayingThis ? 'is-active-row' : ''}`}
        onClick={() => onPlayNeteaseTrack(item, contextList)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlayNeteaseTrack(item, contextList);
          }
        }}
      >
        <div className="playlist-thumb">
          {item.coverUrl ? <img src={item.coverUrl} alt="" /> : <Music2 size={14} strokeWidth={1.6} />}
        </div>
        <div className="playlist-meta">
          <div className="playlist-title">
            <span>{item.title}</span>
            {item.fee === 1 && <span className="mini-tag tag-vip">VIP</span>}
            {item.reason && <span className="mini-tag">{item.reason}</span>}
          </div>
          <div className="playlist-sub">
            {item.artist}
            {item.album ? ` · ${item.album}` : ''}
          </div>
        </div>
        <div className="cloud-item-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className={`cloud-mini-btn ${isLiked ? 'is-liked' : ''}`}
            onClick={() => onToggleLikeSong(item.id)}
            title={isLiked ? '取消喜欢' : '红心喜欢'}
          >
            <Heart size={11.5} fill={isLiked ? 'currentColor' : 'none'} />
          </button>
          {showTrash ? (
            <button
              className="cloud-mini-btn"
              onClick={() => onTrashFmSong(item.id)}
              title="不喜欢（移入漫游垃圾桶）"
            >
              <ThumbsDown size={11} />
            </button>
          ) : (
            <>
              <button
                className="cloud-mini-btn"
                onClick={() => onQueueNeteaseTracks([item], false)}
                title="加入播放队列"
              >
                <Plus size={12} />
              </button>
              <button
                className="cloud-mini-btn"
                onClick={() => onApplyNeteaseLyricsOnly(item)}
                title="仅借用该曲逐字歌词"
              >
                词
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside
      className={`glass-drawer glass-drawer-left ${open ? 'is-open' : ''} ${isDark ? 'is-dark' : ''}`}
      aria-label="网易云音乐与播放队列"
    >
      <div className="drawer-header">
        <div className="drawer-title-group">
          <Music2 size={15} strokeWidth={1.7} />
          <span>音乐中心</span>
          {(fmActive || kugouFmActive || qqFmActive) && (
            <span className="drawer-live-dot" title="私人漫游播放中" />
          )}
        </div>
        <button className="icon-btn-subtle" onClick={onClose} title="关闭面板">
          <X size={16} />
        </button>
      </div>

      {/* Clean 4-Tab Switcher: NetEase + KuGou + QQ Music + Play Queue */}
      <div className="left-drawer-tabs left-drawer-tabs-4">
        <button
          className={`tweak-tab ${tab === 'netease' ? 'is-active' : ''}`}
          onClick={() => setTab('netease')}
        >
          <span>网易</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'kugou' ? 'is-active' : ''}`}
          onClick={() => setTab('kugou')}
        >
          <span>酷狗</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'qq' ? 'is-active' : ''}`}
          onClick={() => setTab('qq')}
        >
          <span>QQ</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'queue' ? 'is-active' : ''}`}
          onClick={() => setTab('queue')}
        >
          <span>队列 {tracks.length}</span>
        </button>
      </div>

      {/* TAB 1: DEEP NETEASE CLOUD MUSIC */}
      {tab === 'netease' && (
        <div className="drawer-body cloud-panel">
          {!neteaseUser ? (
            /* Live Scannable QR Login Card */
            <div className="qr-login-card">
              <div className="qr-login-title">扫码登录网易云音乐</div>
              <div className="qr-login-desc">
                登录后即可直接无损播放你的 <b>全部歌单、我喜欢的音乐、私人漫游与每日推荐</b>，自动匹配 YRC 逐字歌词。
              </div>

              <div className="qr-frame-box">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="网易云扫码登录二维码"
                    className={`qr-img ${qrExpired ? 'is-expired' : ''}`}
                  />
                ) : (
                  <div className="qr-placeholder">生成中...</div>
                )}
                {qrExpired && (
                  <button className="qr-refresh-overlay" onClick={startQrLogin}>
                    <RefreshCw size={16} />
                    <span>点击刷新</span>
                  </button>
                )}
              </div>

              <div className="qr-status-line">{qrStatus}</div>

              <button className="action-btn-ghost full-width-btn" onClick={startQrLogin}>
                <RefreshCw size={12.5} />
                <span>重新生成二维码</span>
              </button>

              {errorMsg && <div className="cloud-error">{errorMsg}</div>}
            </div>
          ) : (
            <>
              {/* Signed-In Profile Header + Quality Selector */}
              <div className="ne-profile-card">
                <div className="ne-profile-row">
                  <div className="ne-avatar">
                    {neteaseUser.avatarUrl ? (
                      <img src={neteaseUser.avatarUrl} alt="" />
                    ) : (
                      <Music2 size={14} />
                    )}
                  </div>
                  <div className="ne-profile-meta">
                    <div className="ne-nickname-row">
                      <span className="ne-nickname">{neteaseUser.nickname}</span>
                      {neteaseUser.vipType > 0 && (
                        <span className="ne-vip-badge">
                          <Crown size={9.5} />
                          <span>黑胶 VIP</span>
                        </span>
                      )}
                    </div>
                    <div className="ne-sub-stat">
                      已同步 {userPlaylists.length} 个歌单 · {likedIds.size} 首红心
                    </div>
                  </div>
                  <button
                    className="icon-btn-subtle"
                    onClick={handleLogout}
                    title="退出并切换账号"
                  >
                    <LogOut size={13.5} />
                  </button>
                </div>

                {/* Audio Quality Switcher */}
                <div className="ne-quality-row">
                  {QUALITIES.map((q) => (
                    <button
                      key={q.value}
                      className={`ne-qual-pill ${neteaseQuality === q.value ? 'is-active' : ''}`}
                      onClick={() => onChangeQuality(q.value)}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5 Deep NetEase Feature Sub-Tabs */}
              <div className="ne-subtabs">
                <button
                  className={`ne-subtab ${subTab === 'fm' ? 'is-active' : ''}`}
                  onClick={() => {
                    setSubTab('fm');
                    setOpenPlaylist(null);
                  }}
                >
                  <Radio size={11.5} />
                  <span>漫游</span>
                </button>
                <button
                  className={`ne-subtab ${subTab === 'playlists' ? 'is-active' : ''}`}
                  onClick={() => setSubTab('playlists')}
                >
                  <ListMusic size={11.5} />
                  <span>歌单</span>
                </button>
                <button
                  className={`ne-subtab ${subTab === 'daily' ? 'is-active' : ''}`}
                  onClick={() => {
                    setSubTab('daily');
                    setOpenPlaylist(null);
                  }}
                >
                  <Calendar size={11.5} />
                  <span>日推</span>
                </button>
                <button
                  className={`ne-subtab ${subTab === 'radar' ? 'is-active' : ''}`}
                  onClick={() => setSubTab('radar')}
                >
                  <Compass size={11.5} />
                  <span>雷达</span>
                </button>
                <button
                  className={`ne-subtab ${subTab === 'search' ? 'is-active' : ''}`}
                  onClick={() => {
                    setSubTab('search');
                    setOpenPlaylist(null);
                  }}
                >
                  <Search size={11.5} />
                  <span>搜索</span>
                </button>
              </div>

              {errorMsg && <div className="cloud-error">{errorMsg}</div>}

              {/* SUBTAB 1: 私人漫游 (Personal FM + All Modes) */}
              {subTab === 'fm' && (
                <div className="ne-section">
                  <div className="fm-hero-card">
                    <div className="fm-hero-top">
                      <div>
                        <div className="fm-hero-title">私人漫游 · Personal FM</div>
                        <div className="fm-hero-desc">
                          {FM_MODES.find((m) => m.key === fmMode)?.desc}
                        </div>
                      </div>
                      <button
                        className="action-btn-primary fm-launch-btn"
                        onClick={() => onStartPersonalFm(fmMode)}
                      >
                        <Play size={12} fill="currentColor" />
                        <span>{fmActive ? '换一批' : '开始漫游'}</span>
                      </button>
                    </div>

                    <div className="fm-mode-grid">
                      {FM_MODES.map((m) => (
                        <button
                          key={m.key}
                          className={`fm-mode-chip ${fmMode === m.key ? 'is-active' : ''}`}
                          onClick={() => onStartPersonalFm(m.key)}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {fmQueue.length > 0 && (
                    <>
                      <div className="tweak-group-title">当前漫游批次（播完自动续推）</div>
                      <div className="cloud-results">
                        {fmQueue.map((item) => renderSongRow(item, fmQueue, true))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* SUBTAB 2: 我的歌单 (User Playlists + Full Paginated Drilldown) */}
              {subTab === 'playlists' && (
                <div className="ne-section">
                  {openPlaylist ? (
                    <>
                      <div className="ne-drill-head">
                        <button
                          className="icon-btn-subtle"
                          onClick={() => setOpenPlaylist(null)}
                          title="返回歌单列表"
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <div className="ne-drill-title" title={openPlaylist.name}>
                          <span>{openPlaylist.name}</span>
                          <small>{playlistTotal} 首</small>
                        </div>
                        <button
                          className="action-btn-primary ne-playall-btn"
                          disabled={playlistTracks.length === 0}
                          onClick={() => {
                            if (playlistTracks.length > 0) {
                              onPlayNeteaseTrack(playlistTracks[0], playlistTracks);
                            }
                          }}
                        >
                          <Play size={11} fill="currentColor" />
                          <span>全部播放</span>
                        </button>
                      </div>

                      {loading && playlistTracks.length === 0 && (
                        <div className="cloud-loading">正在加载歌单曲目...</div>
                      )}

                      <div className="cloud-results">
                        {playlistTracks.map((item) => renderSongRow(item, playlistTracks))}
                      </div>

                      {playlistTracks.length < playlistTotal && (
                        <button
                          className="action-btn-ghost full-width-btn"
                          disabled={loading}
                          onClick={handleLoadMorePlaylist}
                        >
                          {loading
                            ? '加载中...'
                            : `加载更多 (${playlistTracks.length} / ${playlistTotal})`}
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="ne-playlist-list">
                      {userPlaylists.map((pl) => (
                        <div
                          key={pl.id}
                          className="ne-playlist-card"
                          onClick={() => handleOpenPlaylist(pl)}
                          role="button"
                          tabIndex={0}
                        >
                          <div className="ne-pl-cover">
                            {pl.coverUrl ? <img src={pl.coverUrl} alt="" /> : <Music2 size={16} />}
                            {pl.isLikedList && (
                              <span className="ne-pl-heart-badge">
                                <Heart size={9} fill="currentColor" />
                              </span>
                            )}
                          </div>
                          <div className="playlist-meta">
                            <div className="playlist-title">
                              <span>{pl.name}</span>
                            </div>
                            <div className="playlist-sub">
                              {pl.trackCount} 首{pl.creator ? ` · ${pl.creator}` : ''}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SUBTAB 3: 每日推荐 30 首 */}
              {subTab === 'daily' && (
                <div className="ne-section">
                  <div className="ne-daily-bar">
                    <div>
                      <div className="fm-hero-title">每日歌曲推荐</div>
                      <div className="fm-hero-desc">根据你的音乐口味每日 6:00 更新</div>
                    </div>
                    <button
                      className="action-btn-primary ne-playall-btn"
                      disabled={dailySongs.length === 0}
                      onClick={() => {
                        if (dailySongs.length > 0) {
                          onPlayNeteaseTrack(dailySongs[0], dailySongs);
                        }
                      }}
                    >
                      <Play size={11} fill="currentColor" />
                      <span>播放日推</span>
                    </button>
                  </div>

                  <div className="cloud-results">
                    {dailySongs.length === 0 ? (
                      <div className="cloud-loading">正在加载每日推荐...</div>
                    ) : (
                      dailySongs.map((item) => renderSongRow(item, dailySongs))
                    )}
                  </div>
                </div>
              )}

              {/* SUBTAB 4: 私人雷达 & 推荐歌单 + 当前歌曲相似推荐 */}
              {subTab === 'radar' && (
                <div className="ne-section">
                  {openPlaylist ? (
                    <>
                      <div className="ne-drill-head">
                        <button
                          className="icon-btn-subtle"
                          onClick={() => setOpenPlaylist(null)}
                          title="返回雷达推荐"
                        >
                          <ChevronLeft size={16} />
                        </button>
                        <div className="ne-drill-title" title={openPlaylist.name}>
                          <span>{openPlaylist.name}</span>
                          <small>{playlistTotal} 首</small>
                        </div>
                        <button
                          className="action-btn-primary ne-playall-btn"
                          disabled={playlistTracks.length === 0}
                          onClick={() => {
                            if (playlistTracks.length > 0) {
                              onPlayNeteaseTrack(playlistTracks[0], playlistTracks);
                            }
                          }}
                        >
                          <Play size={11} fill="currentColor" />
                          <span>全部播放</span>
                        </button>
                      </div>
                      <div className="cloud-results">
                        {playlistTracks.map((item) => renderSongRow(item, playlistTracks))}
                      </div>
                    </>
                  ) : (
                    <>
                      {similarSongs.length > 0 && (
                        <>
                          <div className="tweak-group-title">
                            与《{currentTrack?.title ?? '当前曲目'}》风格相似
                          </div>
                          <div className="cloud-results">
                            {similarSongs.slice(0, 5).map((item) => renderSongRow(item, similarSongs))}
                          </div>
                          <div className="tweak-divider" />
                        </>
                      )}

                      <div className="tweak-group-title">私人雷达 · 专属推荐歌单</div>
                      <div className="ne-playlist-list">
                        {recPlaylists.map((pl) => (
                          <div
                            key={pl.id}
                            className="ne-playlist-card"
                            onClick={() => handleOpenPlaylist(pl)}
                            role="button"
                            tabIndex={0}
                          >
                            <div className="ne-pl-cover">
                              {pl.coverUrl ? <img src={pl.coverUrl} alt="" /> : <Compass size={16} />}
                            </div>
                            <div className="playlist-meta">
                              <div className="playlist-title">
                                <span>{pl.name}</span>
                              </div>
                              <div className="playlist-sub">
                                {pl.copywriter || `${pl.trackCount} 首`}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* SUBTAB 5: 云端搜索 */}
              {subTab === 'search' && (
                <div className="ne-section">
                  <form className="cloud-search-row" onSubmit={handleSearch}>
                    <input
                      type="text"
                      className="cloud-input"
                      placeholder="搜网易云歌曲 / 歌手 / 专辑..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <button type="submit" className="cloud-icon-submit" disabled={loading} title="搜索">
                      <Search size={13.5} />
                    </button>
                  </form>

                  {loading && <div className="cloud-loading">正在搜索网易云曲库...</div>}

                  <div className="cloud-results">
                    {!loading && searchResults.map((item) => renderSongRow(item, searchResults))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: KUGOU MUSIC (MAIN EDITION) */}
      {tab === 'kugou' && (
        <KugouPanel
          active={open && tab === 'kugou'}
          kugouUser={kugouUser}
          currentTrack={currentTrack}
          quality={neteaseQuality}
          fmActive={kugouFmActive}
          fmQueue={kugouFmQueue}
          onSessionRefresh={onKugouSessionRefresh}
          onChangeQuality={onChangeQuality}
          onStartKugouFm={onStartKugouFm}
          onPlayKugouTrack={onPlayKugouTrack}
          onQueueKugouTracks={onQueueKugouTracks}
          onApplyKugouLyricsOnly={onApplyKugouLyricsOnly}
        />
      )}

      {/* TAB 3: QQ MUSIC (WECHAT / QQ QR + QRC VERBATIM LYRICS) */}
      {tab === 'qq' && (
        <QqMusicPanel
          active={open && tab === 'qq'}
          qqUser={qqUser}
          qqLikedMids={qqLikedMids}
          currentTrack={currentTrack}
          quality={neteaseQuality}
          fmActive={qqFmActive}
          fmQueue={qqFmQueue}
          onSessionRefresh={onQqSessionRefresh}
          onChangeQuality={onChangeQuality}
          onStartQqFm={onStartQqFm}
          onToggleLikeQqSong={onToggleLikeQqSong}
          onPlayQqTrack={onPlayQqTrack}
          onQueueQqTracks={onQueueQqTracks}
          onApplyQqLyricsOnly={onApplyQqLyricsOnly}
        />
      )}

      {/* TAB 4: CURRENT PLAY QUEUE & LOCAL FILES */}
      {tab === 'queue' && (
        <>
          <div className="playlist-import-bar">
            <button className="import-pill" onClick={onImportFiles}>
              <FileAudio size={13} />
              <span>导入音频</span>
            </button>
            <button className="import-pill" onClick={onImportFolder}>
              <FolderOpen size={13} />
              <span>导入文件夹</span>
            </button>
          </div>

          <div className="playlist-attach-bar">
            <button className="attach-link" onClick={onAutoMatchLyrics} title="从网易云自动匹配逐字歌词">
              <Sparkles size={12} />
              <span>匹配网易云歌词</span>
            </button>
            <button className="attach-link" onClick={onAttachLyrics}>
              <FileText size={12} />
              <span>本地 .lrc</span>
            </button>
            <button className="attach-link" onClick={onAttachCover}>
              <ImageIcon size={12} />
              <span>封面</span>
            </button>
          </div>

          <div className="queue-playmode-bar">
            {(
              [
                { value: 'list_loop', label: '列表循环' },
                { value: 'single_loop', label: '单曲循环' },
                { value: 'shuffle', label: '随机播放' },
              ] as const
            ).map((pm) => (
              <button
                key={pm.value}
                className={`ne-qual-pill ${playMode === pm.value ? 'is-active' : ''}`}
                onClick={() => onChangePlayMode(pm.value)}
              >
                {pm.label}
              </button>
            ))}
          </div>

          <QueueList all={tracks} currentTrack={currentTrack} onSelectTrack={onSelectTrack}
            onRemoveTrack={onRemoveTrack} />
        </>
      )}
    </aside>
  );
});
