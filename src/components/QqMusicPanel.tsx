import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  Compass,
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
  NeteaseQuality,
  QqMusicPlaylist,
  QqMusicTrackItem,
  QqMusicUser,
  Track,
} from '../types';
import {
  QqLoginMethod,
  QqNewSongArea,
  qqmusicGetNewSongs,
  qqmusicGetPlaylists,
  qqmusicGetPlaylistTracks,
  qqmusicGetRadarSongs,
  qqmusicLogout,
  qqmusicQrCheck,
  qqmusicQrCreate,
  qqmusicSearch,
} from '../utils/qqmusicBridge';

interface QqMusicPanelProps {
  active: boolean;
  qqUser: QqMusicUser | null;
  qqLikedMids: Set<string>;
  currentTrack: Track | null;
  quality: NeteaseQuality;
  fmActive: boolean;
  fmQueue: QqMusicTrackItem[];
  onSessionRefresh: () => Promise<void>;
  onChangeQuality: (q: NeteaseQuality) => void;
  onStartQqFm: () => void;
  onToggleLikeQqSong: (item: QqMusicTrackItem) => void;
  onPlayQqTrack: (item: QqMusicTrackItem, contextList?: QqMusicTrackItem[]) => void;
  onQueueQqTracks: (items: QqMusicTrackItem[], playFirst: boolean) => void;
  onApplyQqLyricsOnly: (item: QqMusicTrackItem) => void;
}

type QqSubTab = 'playlists' | 'fm' | 'radar' | 'new' | 'search';

const QUALITIES: Array<{ value: NeteaseQuality; label: string }> = [
  { value: 'standard', label: '标准' },
  { value: 'exhigh', label: '极高' },
  { value: 'lossless', label: '无损' },
  { value: 'hires', label: 'Hi-Res' },
];

const NEW_AREAS: Array<{ key: QqNewSongArea; label: string }> = [
  { key: 'latest', label: '最新' },
  { key: 'inland', label: '内地' },
  { key: 'hk_tw', label: '港台' },
  { key: 'eu_us', label: '欧美' },
  { key: 'japan', label: '日本' },
  { key: 'korea', label: '韩国' },
];

export const QqMusicPanel: React.FC<QqMusicPanelProps> = ({
  active,
  qqUser,
  qqLikedMids,
  currentTrack,
  quality,
  fmActive,
  fmQueue,
  onSessionRefresh,
  onChangeQuality,
  onStartQqFm,
  onToggleLikeQqSong,
  onPlayQqTrack,
  onQueueQqTracks,
  onApplyQqLyricsOnly,
}) => {
  const [subTab, setSubTab] = useState<QqSubTab>('playlists');

  // Dual QR Login state (WeChat default / QQ optional)
  const [loginMethod, setLoginMethod] = useState<QqLoginMethod>('wx');
  const [qrImg, setQrImg] = useState('');
  const [qrStatus, setQrStatus] = useState('正在申请微信登录二维码...');
  const [qrExpired, setQrExpired] = useState(false);
  const qrTimerRef = useRef<number | null>(null);
  const pollBusyRef = useRef(false);

  // Content state
  const [playlists, setPlaylists] = useState<QqMusicPlaylist[]>([]);
  const [radarSongs, setRadarSongs] = useState<QqMusicTrackItem[]>([]);
  const [newArea, setNewArea] = useState<QqNewSongArea>('latest');
  const [newSongs, setNewSongs] = useState<QqMusicTrackItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<QqMusicTrackItem[]>([]);

  // Playlist drill-down
  const [openPlaylist, setOpenPlaylist] = useState<QqMusicPlaylist | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<QqMusicTrackItem[]>([]);
  const [playlistTotal, setPlaylistTotal] = useState(0);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stopQrPoll = useCallback(() => {
    if (qrTimerRef.current) {
      window.clearInterval(qrTimerRef.current);
      qrTimerRef.current = null;
    }
    pollBusyRef.current = false;
  }, []);

  const startQrLogin = useCallback(
    async (method: QqLoginMethod) => {
      stopQrPoll();
      setQrExpired(false);
      setQrImg('');
      setQrStatus(method === 'wx' ? '正在向微信开放平台申请二维码...' : '正在向 QQ 申请登录二维码...');
      setErrorMsg(null);
      try {
        const res = await qqmusicQrCreate(method);
        setQrImg(res.qrImg);
        setQrStatus(method === 'wx' ? '请使用手机微信扫一扫登录' : '请使用手机 QQ 扫一扫登录');

        qrTimerRef.current = window.setInterval(async () => {
          if (pollBusyRef.current) return;
          pollBusyRef.current = true;
          try {
            const check = await qqmusicQrCheck(res.qrKey);
            if (check.status === 0 || check.status === 3) {
              stopQrPoll();
              setQrExpired(true);
              setQrStatus(check.message || '二维码已失效，点击刷新');
            } else if (check.status === 2) {
              setQrStatus(check.message || '已扫码，请在手机上点击确认...');
            } else if (check.status === 4) {
              stopQrPoll();
              setQrStatus('登录成功！正在同步 QQ 音乐歌单与推荐...');
              await onSessionRefresh();
            }
          } catch {
            // Ignore transient polling hiccups
          } finally {
            pollBusyRef.current = false;
          }
        }, 2200);
      } catch (err) {
        setQrStatus('二维码获取失败');
        setErrorMsg(String(err));
      }
    },
    [onSessionRefresh, stopQrPoll]
  );

  useEffect(() => {
    if (active && !qqUser) {
      startQrLogin(loginMethod);
    } else {
      stopQrPoll();
    }
    return () => stopQrPoll();
  }, [active, qqUser, loginMethod, startQrLogin, stopQrPoll]);

  // Load user playlists + radar once logged in
  useEffect(() => {
    if (!qqUser) {
      setPlaylists([]);
      setRadarSongs([]);
      setOpenPlaylist(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [pls, radar] = await Promise.all([
          qqmusicGetPlaylists().catch(() => []),
          qqmusicGetRadarSongs().catch(() => []),
        ]);
        if (cancelled) return;
        setPlaylists(pls);
        setRadarSongs(radar);
      } catch {
        // Ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qqUser]);

  // Load new songs when tab opens or area changes
  useEffect(() => {
    if (!qqUser || subTab !== 'new') return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    qqmusicGetNewSongs(newArea)
      .then((list) => {
        if (!cancelled) setNewSongs(list);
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
  }, [qqUser, subTab, newArea]);

  const handleOpenPlaylist = async (pl: QqMusicPlaylist) => {
    setOpenPlaylist(pl);
    setPlaylistTracks([]);
    setPlaylistTotal(pl.trackCount);
    setLoading(true);
    setErrorMsg(null);
    try {
      const page = await qqmusicGetPlaylistTracks(pl.id, pl.dirId, 0, 50);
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
      const page = await qqmusicGetPlaylistTracks(
        openPlaylist.id,
        openPlaylist.dirId,
        playlistTracks.length,
        50
      );
      setPlaylistTracks((prev) => {
        const seen = new Set(prev.map((x) => x.mid));
        return [...prev, ...page.tracks.filter((x) => !seen.has(x.mid))];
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
      const list = await qqmusicSearch(kw);
      setSearchResults(list);
      if (list.length === 0) setErrorMsg('未找到相关 QQ 音乐曲目');
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await qqmusicLogout();
    await onSessionRefresh();
  };

  const renderSongRow = (item: QqMusicTrackItem, contextList?: QqMusicTrackItem[]) => {
    const isPlayingThis = Boolean(currentTrack?.qqMid) && currentTrack?.qqMid === item.mid;
    const isLiked = qqLikedMids.has(item.mid);
    return (
      <div
        key={`${item.mid}-${item.id}`}
        className={`cloud-result-item ${isPlayingThis ? 'is-active-row' : ''}`}
        onClick={() => onPlayQqTrack(item, contextList)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlayQqTrack(item, contextList);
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
            {item.payPlay > 0 && <span className="mini-tag tag-vip">VIP</span>}
            {item.hasFlac && <span className="mini-tag tag-qq">SQ</span>}
            {item.reason && <span className="mini-tag">{item.reason}</span>}
          </div>
          <div className="playlist-sub">
            {item.artist}
            {item.album ? ` · ${item.album}` : ''}
          </div>
        </div>
        <div className="cloud-item-actions" onClick={(e) => e.stopPropagation()}>
          {item.id > 0 && (
            <button
              className={`cloud-mini-btn ${isLiked ? 'is-liked' : ''}`}
              onClick={() => onToggleLikeQqSong(item)}
              title={isLiked ? '从我喜欢移除' : '红心喜欢'}
            >
              <Heart size={11.5} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          )}
          <button
            className="cloud-mini-btn"
            onClick={() => onQueueQqTracks([item], false)}
            title="加入播放队列"
          >
            <Plus size={12} />
          </button>
          <button
            className="cloud-mini-btn"
            onClick={() => onApplyQqLyricsOnly(item)}
            title="仅借用该曲 QRC 逐字歌词"
          >
            词
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="drawer-body cloud-panel">
      {!qqUser ? (
        <div className="qr-login-card">
          <div className="qr-login-title">扫码登录 QQ 音乐</div>
          <div className="qr-login-desc">
            支持 <b>微信 / QQ 官方扫码</b>，登录后自动同步我喜欢、歌单、猜你喜欢漫游与毫秒级 <b>QRC 逐字歌词</b>。
          </div>

          <div className="ne-quality-row" style={{ width: '100%' }}>
            <button
              className={`ne-qual-pill ${loginMethod === 'wx' ? 'is-active' : ''}`}
              onClick={() => setLoginMethod('wx')}
            >
              微信扫码
            </button>
            <button
              className={`ne-qual-pill ${loginMethod === 'qq' ? 'is-active' : ''}`}
              onClick={() => setLoginMethod('qq')}
            >
              QQ 扫码
            </button>
          </div>

          <div className="qr-frame-box">
            {qrImg ? (
              <img
                src={qrImg}
                alt="QQ音乐扫码登录二维码"
                className={`qr-img ${qrExpired ? 'is-expired' : ''}`}
              />
            ) : (
              <div className="qr-placeholder">生成中...</div>
            )}
            {qrExpired && (
              <button className="qr-refresh-overlay" onClick={() => startQrLogin(loginMethod)}>
                <RefreshCw size={16} />
                <span>点击刷新</span>
              </button>
            )}
          </div>

          <div className="qr-status-line">{qrStatus}</div>

          <button
            className="action-btn-ghost full-width-btn"
            onClick={() => startQrLogin(loginMethod)}
          >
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
                {qqUser.avatarUrl ? (
                  <img
                    src={qqUser.avatarUrl}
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
                  <span className="ne-nickname">{qqUser.nickname}</span>
                  {qqUser.vipType > 0 ? (
                    <span className="ne-vip-badge">
                      <Crown size={9.5} />
                      <span>{qqUser.vipType >= 2 ? '超级会员' : '绿钻 VIP'}</span>
                    </span>
                  ) : (
                    <span className="mini-tag tag-qq">
                      {qqUser.loginType === 1 ? '微信' : 'QQ'}
                    </span>
                  )}
                </div>
                <div className="ne-sub-stat">
                  已同步 {playlists.length} 个歌单 · QRC 逐字歌词
                </div>
              </div>
              <button className="icon-btn-subtle" onClick={handleLogout} title="退出 QQ 音乐账号">
                <LogOut size={13.5} />
              </button>
            </div>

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
              className={`ne-subtab ${subTab === 'radar' ? 'is-active' : ''}`}
              onClick={() => setSubTab('radar')}
            >
              <Compass size={12} />
              <span>雷达</span>
            </button>
            <button
              className={`ne-subtab ${subTab === 'new' ? 'is-active' : ''}`}
              onClick={() => setSubTab('new')}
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
                          onPlayQqTrack(playlistTracks[0], playlistTracks);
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

                  {!loading && playlistTracks.length === 0 && (
                    <div className="cloud-notice">该歌单暂时还没有曲目，可以在「漫游 / 新歌 / 搜索」里点红心收藏。</div>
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
                  {playlists.length === 0 && (
                    <div className="cloud-loading">正在同步你的 QQ 音乐歌单...</div>
                  )}
                  {playlists.map((pl) => (
                    <div
                      key={`${pl.id}-${pl.dirId}`}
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
                        <Music2 size={16} />
                        {pl.coverUrl && (
                          <img
                            src={pl.coverUrl}
                            alt=""
                            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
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

          {/* SUBTAB 2: QQ 猜你喜欢漫游 */}
          {subTab === 'fm' && (
            <div className="ne-section">
              <div className="fm-hero-card">
                <div className="fm-hero-top">
                  <div>
                    <div className="fm-hero-title">
                      <Sparkles size={13} />
                      <span>QQ 音乐猜你喜欢 · 私人漫游</span>
                    </div>
                    <div className="fm-hero-desc">
                      实时推送契合口味的新曲与金曲，播完自动续推下一批
                    </div>
                  </div>
                  <button className="action-btn-primary fm-launch-btn" onClick={onStartQqFm}>
                    <Play size={12} fill="currentColor" />
                    <span>{fmActive ? '换一批' : '开启漫游'}</span>
                  </button>
                </div>
              </div>

              {fmQueue.length > 0 && (
                <>
                  <div className="tweak-group-title">当前 QQ 漫游队列</div>
                  <div className="cloud-results">
                    {fmQueue.map((item) => renderSongRow(item, fmQueue))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* SUBTAB 3: 私人雷达 */}
          {subTab === 'radar' && (
            <div className="ne-section">
              <div className="ne-daily-bar">
                <div>
                  <div className="fm-hero-title">QQ 私人雷达 · {radarSongs.length} 首</div>
                  <div className="fm-hero-desc">根据听歌基因精选的专属推荐单曲</div>
                </div>
                <button
                  className="action-btn-primary ne-playall-btn"
                  disabled={radarSongs.length === 0}
                  onClick={() => {
                    if (radarSongs.length > 0) {
                      onPlayQqTrack(radarSongs[0], radarSongs);
                    }
                  }}
                >
                  <Play size={11} fill="currentColor" />
                  <span>全部播放</span>
                </button>
              </div>
              <div className="cloud-results">
                {radarSongs.length === 0 ? (
                  <div className="cloud-loading">正在加载 QQ 私人雷达...</div>
                ) : (
                  radarSongs.map((item) => renderSongRow(item, radarSongs))
                )}
              </div>
            </div>
          )}

          {/* SUBTAB 4: 新歌首发 */}
          {subTab === 'new' && (
            <div className="ne-section">
              <div className="ne-quality-row" style={{ flexWrap: 'wrap' }}>
                {NEW_AREAS.map((a) => (
                  <button
                    key={a.key}
                    className={`ne-qual-pill ${newArea === a.key ? 'is-active' : ''}`}
                    onClick={() => setNewArea(a.key)}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
              {loading && <div className="cloud-loading">正在加载 QQ 新歌首发...</div>}
              <div className="cloud-results">
                {!loading && newSongs.map((item) => renderSongRow(item, newSongs))}
              </div>
            </div>
          )}

          {/* SUBTAB 5: QQ 全曲库搜索 */}
          {subTab === 'search' && (
            <div className="ne-section">
              <form className="cloud-search-row" onSubmit={handleSearch}>
                <input
                  type="text"
                  className="cloud-input"
                  placeholder="搜 QQ 音乐歌曲 / 歌手 / 专辑..."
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

              {loading && <div className="cloud-loading">正在搜索 QQ 音乐曲库...</div>}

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
