import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Calendar,
  ChevronLeft,
  Crown,
  Flame,
  Heart,
  ListMusic,
  LogOut,
  Music2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  KugouPlaylist,
  KugouTrackItem,
  KugouUser,
  NeteaseQuality,
  Track,
} from '../types';
import {
  kugouGetDailySongs,
  kugouGetPlaylists,
  kugouGetPlaylistTracks,
  kugouGetTopSongs,
  kugouLogout,
  kugouQrCheck,
  kugouQrCreate,
  kugouSearch,
  KugouTopTab,
} from '../utils/kugouBridge';

interface KugouPanelProps {
  active: boolean;
  kugouUser: KugouUser | null;
  currentTrack: Track | null;
  quality: NeteaseQuality;
  fmActive: boolean;
  fmQueue: KugouTrackItem[];
  onSessionRefresh: () => Promise<void>;
  onChangeQuality: (q: NeteaseQuality) => void;
  onStartKugouFm: () => void;
  onPlayKugouTrack: (item: KugouTrackItem, contextList?: KugouTrackItem[]) => void;
  onQueueKugouTracks: (items: KugouTrackItem[], playFirst: boolean) => void;
  onApplyKugouLyricsOnly: (item: KugouTrackItem) => void;
}

type KugouSubTab = 'playlists' | 'fm' | 'daily' | 'top' | 'search';

const QUALITIES: Array<{ value: NeteaseQuality; label: string }> = [
  { value: 'standard', label: '标准' },
  { value: 'exhigh', label: '极高' },
  { value: 'lossless', label: '无损' },
  { value: 'hires', label: 'Hi-Res' },
];

const TOP_TABS: Array<{ key: KugouTopTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'chinese', label: '华语' },
  { key: 'eu', label: '欧美' },
  { key: 'korea', label: '韩国' },
  { key: 'japan', label: '日本' },
];

export const KugouPanel: React.FC<KugouPanelProps> = ({
  active,
  kugouUser,
  currentTrack,
  quality,
  fmActive,
  fmQueue,
  onSessionRefresh,
  onChangeQuality,
  onStartKugouFm,
  onPlayKugouTrack,
  onQueueKugouTracks,
  onApplyKugouLyricsOnly,
}) => {
  const [subTab, setSubTab] = useState<KugouSubTab>('playlists');

  // QR Login state
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrStatus, setQrStatus] = useState('正在向酷狗申请二维码...');
  const [qrExpired, setQrExpired] = useState(false);
  const qrTimerRef = useRef<number | null>(null);

  // Content state
  const [playlists, setPlaylists] = useState<KugouPlaylist[]>([]);
  const [dailySongs, setDailySongs] = useState<KugouTrackItem[]>([]);
  const [topTab, setTopTab] = useState<KugouTopTab>('all');
  const [topSongs, setTopSongs] = useState<KugouTrackItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<KugouTrackItem[]>([]);

  // Playlist drill-down
  const [openPlaylist, setOpenPlaylist] = useState<KugouPlaylist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<KugouTrackItem[]>([]);
  const [playlistPage, setPlaylistPage] = useState(1);
  const [playlistTotal, setPlaylistTotal] = useState(0);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stopQrPoll = useCallback(() => {
    if (qrTimerRef.current) {
      window.clearInterval(qrTimerRef.current);
      qrTimerRef.current = null;
    }
  }, []);

  const startQrLogin = useCallback(async () => {
    stopQrPoll();
    setQrExpired(false);
    setQrStatus('正在向酷狗申请二维码...');
    setErrorMsg(null);
    try {
      const { qrKey, qrUrl } = await kugouQrCreate();
      const dataUrl = await QRCode.toDataURL(qrUrl, {
        width: 220,
        margin: 3,
        color: { dark: '#111317', light: '#FFFFFF' },
      });
      setQrDataUrl(dataUrl);
      setQrStatus('请打开手机酷狗音乐 App 扫码登录');

      qrTimerRef.current = window.setInterval(async () => {
        try {
          const check = await kugouQrCheck(qrKey);
          if (check.status === 0) {
            stopQrPoll();
            setQrExpired(true);
            setQrStatus('二维码已过期，点击刷新重新获取');
          } else if (check.status === 2) {
            setQrStatus('已扫码，请在手机酷狗上点击确认...');
          } else if (check.status === 4) {
            stopQrPoll();
            setQrStatus('登录成功！正在同步酷狗歌单与日推...');
            await onSessionRefresh();
          }
        } catch {
          // Ignore transient polling errors
        }
      }, 2000);
    } catch (err) {
      setQrStatus('酷狗二维码获取失败');
      setErrorMsg(String(err));
    }
  }, [onSessionRefresh, stopQrPoll]);

  useEffect(() => {
    if (active && !kugouUser) {
      startQrLogin();
    } else {
      stopQrPoll();
    }
    return () => stopQrPoll();
  }, [active, kugouUser, startQrLogin, stopQrPoll]);

  // Load playlists + daily songs once logged in
  useEffect(() => {
    if (!kugouUser) {
      setPlaylists([]);
      setDailySongs([]);
      setOpenPlaylist(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [pls, daily] = await Promise.all([
          kugouGetPlaylists().catch(() => []),
          kugouGetDailySongs().catch(() => []),
        ]);
        if (cancelled) return;
        setPlaylists(pls);
        setDailySongs(daily);
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kugouUser]);

  // Load Top New Songs when Top sub-tab is opened
  useEffect(() => {
    if (!kugouUser || subTab !== 'top') return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    kugouGetTopSongs(topTab)
      .then((list) => {
        if (!cancelled) setTopSongs(list);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [kugouUser, subTab, topTab]);

  const handleOpenPlaylist = async (pl: KugouPlaylist) => {
    setOpenPlaylist(pl);
    setPlaylistTracks([]);
    setPlaylistPage(1);
    setPlaylistTotal(pl.trackCount);
    setLoading(true);
    setErrorMsg(null);
    try {
      const page = await kugouGetPlaylistTracks(pl.id, 1, 50);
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
    const nextPage = playlistPage + 1;
    setLoading(true);
    try {
      const page = await kugouGetPlaylistTracks(openPlaylist.id, nextPage, 50);
      setPlaylistPage(nextPage);
      setPlaylistTracks((prev) => {
        const seen = new Set(prev.map((x) => x.hash));
        return [...prev, ...page.tracks.filter((x) => !seen.has(x.hash))];
      });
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
      const list = await kugouSearch(kw);
      setSearchResults(list);
      if (list.length === 0) setErrorMsg('未找到相关酷狗歌曲');
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await kugouLogout();
    await onSessionRefresh();
  };

  const renderSongRow = (item: KugouTrackItem, contextList?: KugouTrackItem[]) => {
    const isPlayingThis =
      Boolean(currentTrack?.kugouHash) &&
      currentTrack?.kugouHash?.toLowerCase() === item.hash.toLowerCase();
    return (
      <div
        key={`${item.hash}-${item.albumAudioId}`}
        className={`cloud-result-item ${isPlayingThis ? 'is-active-row' : ''}`}
        onClick={() => onPlayKugouTrack(item, contextList)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlayKugouTrack(item, contextList);
          }
        }}
      >
        <div className="playlist-thumb">
          <Music2 size={14} strokeWidth={1.6} />
          {item.coverUrl && (
            <img
              src={item.coverUrl}
              alt=""
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          )}
        </div>
        <div className="playlist-meta">
          <div className="playlist-title">
            <span>{item.title}</span>
            {item.privilege >= 10 && <span className="mini-tag tag-vip">VIP</span>}
            {item.sqHash && <span className="mini-tag tag-kugou">SQ</span>}
            {item.reason && <span className="mini-tag">{item.reason}</span>}
          </div>
          <div className="playlist-sub">
            {item.artist}
            {item.album ? ` · ${item.album}` : ''}
          </div>
        </div>
        <div className="cloud-item-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className="cloud-mini-btn"
            onClick={() => onQueueKugouTracks([item], false)}
            title="加入播放队列"
          >
            <Plus size={12} />
          </button>
          <button
            className="cloud-mini-btn"
            onClick={() => onApplyKugouLyricsOnly(item)}
            title="仅借用该曲 KRC 逐字歌词"
          >
            词
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="drawer-body cloud-panel">
      {!kugouUser ? (
        <div className="qr-login-card">
          <div className="qr-login-title">扫码登录酷狗音乐</div>
          <div className="qr-login-desc">
            登录后即可畅听你的 <b>全部云歌单、我喜欢、每日推荐与猜你喜欢私人 FM</b>，并自动解锁毫秒级 KRC 逐字卡点歌词。
          </div>

          <div className="qr-frame-box">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="酷狗音乐扫码登录二维码"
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
          {/* Signed-In Profile Header + Quality Selector (matches NetEase luxury layout) */}
          <div className="ne-profile-card">
            <div className="ne-profile-row">
              <div className="ne-avatar">
                {kugouUser.avatarUrl ? (
                  <img
                    src={kugouUser.avatarUrl}
                    alt=""
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  <Music2 size={14} />
                )}
              </div>
              <div className="ne-profile-meta">
                <div className="ne-nickname-row">
                  <span className="ne-nickname">{kugouUser.nickname}</span>
                  {kugouUser.vipType > 0 ? (
                    <span className="ne-vip-badge">
                      <Crown size={9.5} />
                      <span>VIP</span>
                    </span>
                  ) : (
                    <span className="mini-tag tag-kugou">主版</span>
                  )}
                </div>
                <div className="ne-sub-stat">
                  已同步 {playlists.length} 个歌单 · KRC 逐字歌词
                </div>
              </div>
              <button className="icon-btn-subtle" onClick={handleLogout} title="退出酷狗账号">
                <LogOut size={13.5} />
              </button>
            </div>

            {/* Audio Quality Switcher */}
            <div className="ne-quality-row">
              {QUALITIES.map((q) => (
                <button
                  key={q.value}
                  className={`ne-qual-pill ${quality === q.value ? 'is-active' : ''}`}
                  onClick={() => onChangeQuality(q.value)}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          {/* 5 Sub-Tabs */}
          <div className="ne-subtabs">
            <button
              className={`ne-subtab ${subTab === 'playlists' ? 'is-active' : ''}`}
              onClick={() => {
                setSubTab('playlists');
                setOpenPlaylist(null);
              }}
            >
              <ListMusic size={12} />
              <span>歌单</span>
            </button>
            <button
              className={`ne-subtab ${subTab === 'fm' ? 'is-active' : ''}`}
              onClick={() => setSubTab('fm')}
            >
              <Radio size={12} />
              <span>漫游</span>
            </button>
            <button
              className={`ne-subtab ${subTab === 'daily' ? 'is-active' : ''}`}
              onClick={() => setSubTab('daily')}
            >
              <Calendar size={12} />
              <span>日推</span>
            </button>
            <button
              className={`ne-subtab ${subTab === 'top' ? 'is-active' : ''}`}
              onClick={() => setSubTab('top')}
            >
              <Flame size={12} />
              <span>新歌</span>
            </button>
            <button
              className={`ne-subtab ${subTab === 'search' ? 'is-active' : ''}`}
              onClick={() => setSubTab('search')}
            >
              <Search size={12} />
              <span>搜索</span>
            </button>
          </div>

          {errorMsg && <div className="cloud-error">{errorMsg}</div>}

          {/* SUBTAB 1: 我的歌单 */}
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
                          onPlayKugouTrack(playlistTracks[0], playlistTracks);
                        }
                      }}
                    >
                      <Play size={11} fill="currentColor" />
                      <span>全部播放</span>
                    </button>
                  </div>

                  {loading && playlistTracks.length === 0 && (
                    <div className="cloud-loading">正在加载酷狗歌单曲目...</div>
                  )}

                  <div className="cloud-results">
                    {playlistTracks.map((item) => renderSongRow(item, playlistTracks))}
                  </div>

                  {playlistTracks.length < playlistTotal && (
                    <button
                      className="action-btn-ghost ne-loadmore-btn"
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
                  {playlists.length === 0 && (
                    <div className="cloud-loading">正在同步你的酷狗云歌单...</div>
                  )}
                  {playlists.map((pl) => (
                    <div
                      key={pl.id}
                      className="ne-playlist-card"
                      onClick={() => handleOpenPlaylist(pl)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenPlaylist(pl);
                        }
                      }}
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

          {/* SUBTAB 2: 酷狗私人 FM / 猜你喜欢 */}
          {subTab === 'fm' && (
            <div className="ne-section">
              <div className="fm-hero-card">
                <div className="fm-hero-top">
                  <div>
                    <div className="fm-hero-title">
                      <Sparkles size={13} />
                      <span>酷狗猜你喜欢 · 私人 FM</span>
                    </div>
                    <div className="fm-hero-desc">
                      基于你的酷狗红心与听歌习惯实时推送，自动衔接下一批单曲
                    </div>
                  </div>
                  <button
                    className="action-btn-primary fm-start-btn"
                    onClick={onStartKugouFm}
                  >
                    <Play size={12} fill="currentColor" />
                    <span>{fmActive ? '换一批' : '开启漫游'}</span>
                  </button>
                </div>
              </div>

              {fmQueue.length > 0 && (
                <>
                  <div className="tweak-group-title">当前酷狗漫游队列</div>
                  <div className="cloud-results">
                    {fmQueue.map((item) => renderSongRow(item, fmQueue))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUBTAB 3: 每日推荐 */}
          {subTab === 'daily' && (
            <div className="ne-section">
              <div className="ne-section-bar">
                <div className="ne-section-title">
                  <Calendar size={13} />
                  <span>酷狗每日推荐 · {dailySongs.length} 首</span>
                </div>
                <button
                  className="action-btn-primary ne-playall-btn"
                  disabled={dailySongs.length === 0}
                  onClick={() => {
                    if (dailySongs.length > 0) {
                      onPlayKugouTrack(dailySongs[0], dailySongs);
                    }
                  }}
                >
                  <Play size={11} fill="currentColor" />
                  <span>全部播放</span>
                </button>
              </div>
              <div className="cloud-results">
                {dailySongs.length === 0 ? (
                  <div className="cloud-loading">正在加载酷狗每日推荐...</div>
                ) : (
                  dailySongs.map((item) => renderSongRow(item, dailySongs))
                )}
              </div>
            </div>
          )}

          {/* SUBTAB 4: 新歌速递 */}
          {subTab === 'top' && (
            <div className="ne-section">
              <div className="ne-quality-pills" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
                {TOP_TABS.map((t) => (
                  <button
                    key={t.key}
                    className={`ne-qual-pill ${topTab === t.key ? 'is-active' : ''}`}
                    onClick={() => setTopTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {loading && <div className="cloud-loading">正在加载酷狗新歌速递...</div>}
              <div className="cloud-results">
                {!loading && topSongs.map((item) => renderSongRow(item, topSongs))}
              </div>
            </div>
          )}

          {/* SUBTAB 5: 酷狗全曲库搜索 */}
          {subTab === 'search' && (
            <div className="ne-section">
              <form className="cloud-search-row" onSubmit={handleSearch}>
                <input
                  type="text"
                  className="cloud-input"
                  placeholder="搜酷狗歌曲 / 歌手 / 专辑..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button
                  type="submit"
                  className="cloud-icon-submit"
                  disabled={loading}
                  title="搜索"
                >
                  <Search size={13.5} />
                </button>
              </form>

              {loading && <div className="cloud-loading">正在搜索酷狗曲库...</div>}

              <div className="cloud-results">
                {!loading && searchResults.map((item) => renderSongRow(item, searchResults))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
