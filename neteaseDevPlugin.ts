import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { Plugin } from 'vite';

const EAPI_KEY = Buffer.from('e82ckenh8dichen8', 'utf8');
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface StoredSession {
  cookie: string;
  uid: number;
  nickname: string;
  avatarUrl: string;
  vipType: number;
  savedAt?: string;
}

function sessionPath(): string {
  return path.join(os.homedir(), '.lume-player', 'netease_session.json');
}

function loadSession(): StoredSession | null {
  try {
    const raw = fs.readFileSync(sessionPath(), 'utf8');
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed && parsed.cookie ? parsed : null;
  } catch {
    return null;
  }
}

function saveSession(sess: StoredSession): void {
  const p = sessionPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(sess, null, 2), 'utf8');
}

function clearSession(): void {
  const p = sessionPath();
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

function eapiEncrypt(apiPath: string, dataObj: Record<string, unknown>): string {
  const text = JSON.stringify(dataObj);
  const message = `nobody${apiPath}use${text}md5forencrypt`;
  const digest = crypto.createHash('md5').update(message).digest('hex');
  const plain = `${apiPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const cipher = crypto.createCipheriv('aes-128-ecb', EAPI_KEY, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    .toString('hex')
    .toUpperCase();
}

async function eapiPost(
  apiPath: string,
  dataObj: Record<string, unknown>,
  cookieOverride?: string
): Promise<{ json: any; setCookies: string[] }> {
  const stored = loadSession();
  const cookieHeader =
    cookieOverride !== undefined
      ? `os=pc; appver=3.0.18.203152; ${cookieOverride}`
      : stored
      ? `os=pc; appver=3.0.18.203152; ${stored.cookie}`
      : 'os=pc; appver=3.0.18.203152;';

  const headerObj = {
    os: 'pc',
    appver: '3.0.18.203152',
    channel: 'netease',
    osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
    requestId: `${Date.now()}_${Math.floor(Math.random() * 1000)
      .toString()
      .padStart(4, '0')}`,
  };
  const payload = { ...dataObj, header: JSON.stringify(headerObj) };
  const params = eapiEncrypt(apiPath, payload);
  const url = `https://interface.music.163.com${apiPath.replace(/^\/api\//, '/eapi/')}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BROWSER_UA,
      Referer: 'https://music.163.com/',
      Cookie: cookieHeader,
    },
    body: new URLSearchParams({ params }).toString(),
  });
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const json = await res.json();
  return { json, setCookies };
}

function mergeSetCookies(setCookies: string[]): string {
  const map = new Map<string, string>();
  for (const raw of setCookies) {
    const pair = raw.split(';')[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq > 0) map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function wrapProxy(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const httpsUrl = rawUrl.replace(/^http:\/\//, 'https://');
  return `/api/media?url=${encodeURIComponent(httpsUrl)}`;
}

function parseSong(s: any) {
  if (!s || !s.id || !s.name) return null;
  const artists = (s.ar || s.artists || [])
    .map((a: any) => a?.name)
    .filter(Boolean)
    .join(' / ');
  const al = s.al || s.album || {};
  const pic = al.picUrl ? `${String(al.picUrl).replace(/^http:\/\//, 'https://')}?param=500y500` : undefined;
  return {
    id: String(s.id),
    title: String(s.name).trim(),
    artist: artists || '未知歌手',
    album: String(al.name || ''),
    duration: Number(s.dt || s.duration || 0) / 1000,
    coverUrl: wrapProxy(pic),
    fee: Number(s.fee || 0),
    reason: s.reason ? String(s.reason) : undefined,
  };
}

function fmtLrcTs(ms: number): string {
  const totalCs = Math.floor(ms / 10);
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const s = totalS % 60;
  const m = Math.floor(totalS / 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function convertYrcToEnhancedLrc(yrc: string): string | null {
  if (!yrc) return null;
  const out: string[] = [];
  for (const raw of yrc.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('[')) continue;
    const closeBr = line.indexOf(']');
    if (closeBr < 0) continue;
    const [startStr] = line.slice(1, closeBr).split(',');
    const lineStart = parseInt(startStr, 10);
    if (!Number.isFinite(lineStart)) continue;

    const body = line.slice(closeBr + 1);
    const re = /\((\d+),(\d+),\d+\)([^(]*)/g;
    let match: RegExpExecArray | null;
    let enhanced = `[${fmtLrcTs(lineStart)}]`;
    let count = 0;
    let lastEnd = lineStart;
    while ((match = re.exec(body)) !== null) {
      const ws = parseInt(match[1], 10);
      const wd = parseInt(match[2], 10);
      const txt = match[3];
      if (txt) {
        enhanced += `<${fmtLrcTs(ws)}>${txt}`;
        lastEnd = ws + Math.max(50, wd);
        count++;
      }
    }
    if (count > 0) {
      enhanced += `<${fmtLrcTs(lastEnd)}>`;
      out.push(enhanced);
    }
  }
  return out.length >= 2 ? out.join('\n') : null;
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const str = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(str);
}

async function readJsonBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function isAllowedMediaHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h.endsWith('.126.net') || h.endsWith('.163.com') || h === 'music.163.com' || h.endsWith('.126.com');
  } catch {
    return false;
  }
}

export function neteaseDevPlugin(): Plugin {
  return {
    name: 'lume-netease-dev-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || '';

        // 1. Streaming CORS-safe Media Proxy for Audio & Covers
        if (rawUrl.startsWith('/api/media')) {
          const controller = new AbortController();
          const onClose = () => {
            if (!res.writableFinished) controller.abort();
          };
          res.once('close', onClose);
          res.setHeader('Cache-Control', 'no-store');
          try {
            const parsed = new URL(rawUrl, 'http://127.0.0.1');
            const target = parsed.searchParams.get('url') || '';
            if (!isAllowedMediaHost(target)) {
              res.statusCode = 403;
              res.end('Forbidden host');
              return;
            }
            const headers: Record<string, string> = {
              'User-Agent': BROWSER_UA,
              'Accept-Encoding': 'identity',
              Referer: 'https://music.163.com/',
            };
            if (req.headers.range) headers.Range = String(req.headers.range);

            const upstream = await fetch(target, {
              method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers, signal: controller.signal,
            });
            res.statusCode = upstream.status;
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Accept-Ranges', 'bytes');
            const ct = upstream.headers.get('content-type');
            if (ct) res.setHeader('Content-Type', ct);
            const cl = upstream.headers.get('content-length');
            if (cl) res.setHeader('Content-Length', cl);
            const cr = upstream.headers.get('content-range');
            if (cr) res.setHeader('Content-Range', cr);
            if (upstream.ok) res.setHeader('Cache-Control', 'public, max-age=3600');

            if (req.method === 'HEAD' || !upstream.body) {
              res.end();
              return;
            }
            // Honour backpressure and close both ends on a truncated stream.
            await pipeline(upstream.body as ReadableStream<Uint8Array>, res);
          } catch {
            controller.abort();
            if (res.destroyed || res.writableEnded) return;
            if (res.headersSent) {
              res.destroy();
              return;
            }
            res.removeHeader('Content-Length');
            res.removeHeader('Content-Range');
            sendJson(res, 502, { error: '媒体源连接中断' });
          } finally {
            res.off('close', onClose);
          }
          return;
        }

        if (!rawUrl.startsWith('/api/netease/')) {
          next();
          return;
        }

        try {
          const parsed = new URL(rawUrl, 'http://127.0.0.1');
          const route = parsed.pathname.slice('/api/netease/'.length);

          if (route === 'session') {
            let sess = loadSession();
            if (!sess) {
              sendJson(res, 200, { loggedIn: false, user: null, likedIds: [] });
              return;
            }
            try {
              const { json: acc } = await eapiPost('/api/nuser/account/get', {}, sess.cookie);
              const prof = acc?.profile;
              if (prof?.userId) {
                sess = {
                  ...sess,
                  uid: prof.userId,
                  nickname: prof.nickname || sess.nickname,
                  avatarUrl: String(prof.avatarUrl || sess.avatarUrl || '').replace(/^http:\/\//, 'https://'),
                  vipType: acc?.account?.vipType ?? prof.vipType ?? sess.vipType,
                };
                saveSession(sess);
              }
            } catch {
              // Keep cached profile if transient error
            }
            let likedIds: string[] = [];
            try {
              const { json: likes } = await eapiPost('/api/song/like/get', { uid: sess.uid }, sess.cookie);
              likedIds = (likes?.ids || []).map((id: number) => String(id));
            } catch {
              // Ignore
            }
            sendJson(res, 200, {
              loggedIn: sess.uid > 0,
              user: {
                uid: sess.uid,
                nickname: sess.nickname,
                avatarUrl: wrapProxy(sess.avatarUrl) || '',
                vipType: sess.vipType,
              },
              likedIds,
            });
            return;
          }

          if (route === 'qr/create') {
            const { json } = await eapiPost('/api/login/qrcode/unikey', { type: 1 }, '');
            const unikey = json?.unikey;
            if (!unikey) throw new Error('获取网易云二维码 Key 失败');
            sendJson(res, 200, { unikey, qrUrl: `https://music.163.com/login?codekey=${unikey}` });
            return;
          }

          if (route === 'qr/check') {
            const unikey = parsed.searchParams.get('unikey') || '';
            const { json, setCookies } = await eapiPost(
              '/api/login/qrcode/client/login',
              { key: unikey, type: 1 },
              ''
            );
            const code = Number(json?.code || 0);
            const message = String(json?.message || '');
            if (code === 803) {
              const cookie = mergeSetCookies(setCookies);
              const { json: acc } = await eapiPost('/api/nuser/account/get', {}, cookie);
              const prof = acc?.profile || {};
              const stored: StoredSession = {
                cookie,
                uid: prof.userId || acc?.account?.id || 0,
                nickname: prof.nickname || '网易云用户',
                avatarUrl: String(prof.avatarUrl || '').replace(/^http:\/\//, 'https://'),
                vipType: acc?.account?.vipType ?? prof.vipType ?? 0,
                savedAt: new Date().toISOString(),
              };
              saveSession(stored);
              sendJson(res, 200, {
                code,
                message,
                user: {
                  uid: stored.uid,
                  nickname: stored.nickname,
                  avatarUrl: wrapProxy(stored.avatarUrl) || '',
                  vipType: stored.vipType,
                },
              });
              return;
            }
            sendJson(res, 200, { code, message, user: null });
            return;
          }

          if (route === 'logout') {
            clearSession();
            sendJson(res, 200, { ok: true });
            return;
          }

          if (route === 'playlists') {
            const sess = loadSession();
            if (!sess) throw new Error('请先扫码登录网易云账号');
            const { json } = await eapiPost('/api/user/playlist', {
              uid: sess.uid,
              limit: 60,
              offset: 0,
              includeVideo: true,
            });
            const list = (json?.playlist || []).map((p: any, idx: number) => ({
              id: String(p.id),
              name: String(p.name || '未命名歌单'),
              coverUrl: p.coverImgUrl ? wrapProxy(`${p.coverImgUrl}?param=300y300`) || '' : '',
              trackCount: Number(p.trackCount || 0),
              playCount: Number(p.playCount || 0),
              creator: String(p.creator?.nickname || ''),
              isLikedList: idx === 0 && Number(p.specialType) === 5,
            }));
            sendJson(res, 200, list);
            return;
          }

          if (route === 'recommend/playlists') {
            const { json } = await eapiPost('/api/v1/discovery/recommend/resource', {});
            const list = (json?.recommend || []).map((p: any) => ({
              id: String(p.id),
              name: String(p.name || '推荐歌单'),
              coverUrl: p.picUrl ? wrapProxy(`${p.picUrl}?param=300y300`) || '' : '',
              trackCount: Number(p.trackCount || 0),
              playCount: Number(p.playcount || 0),
              creator: String(p.creator?.nickname || '网易云推荐'),
              isLikedList: false,
              copywriter: p.copywriter ? String(p.copywriter) : undefined,
            }));
            sendJson(res, 200, list);
            return;
          }

          if (route === 'playlist/tracks') {
            const id = Number(parsed.searchParams.get('id') || '0');
            const offset = Number(parsed.searchParams.get('offset') || '0');
            const limit = Math.min(100, Number(parsed.searchParams.get('limit') || '50'));
            const { json } = await eapiPost('/api/v6/playlist/detail', { id, n: 50, s: 0 });
            const trackIds: number[] = (json?.playlist?.trackIds || []).map((t: any) => Number(t.id));
            const embedded = (json?.playlist?.tracks || []).map(parseSong).filter(Boolean);
            if (trackIds.length === 0) {
              sendJson(res, 200, { total: embedded.length, tracks: embedded.slice(offset, offset + limit) });
              return;
            }
            if (offset === 0 && limit <= embedded.length) {
              sendJson(res, 200, { total: trackIds.length, tracks: embedded.slice(0, limit) });
              return;
            }
            const pageIds = trackIds.slice(offset, offset + limit);
            if (pageIds.length === 0) {
              sendJson(res, 200, { total: trackIds.length, tracks: [] });
              return;
            }
            const { json: detail } = await eapiPost('/api/v3/song/detail', {
              c: JSON.stringify(pageIds.map((tid) => ({ id: tid }))),
            });
            sendJson(res, 200, {
              total: trackIds.length,
              tracks: (detail?.songs || []).map(parseSong).filter(Boolean),
            });
            return;
          }

          if (route === 'fm') {
            const mode = parsed.searchParams.get('mode') || 'DEFAULT';
            const payload =
              mode === 'FAMILIAR'
                ? { mode: 'FAMILIAR' }
                : mode === 'EXPLORE'
                ? { mode: 'EXPLORE' }
                : ['NIGHT_EMO', 'FOCUS', 'CURE', 'RELAX', 'EXERCISE'].includes(mode)
                ? { mode: 'SCENE_RCMD', subMode: mode }
                : { mode: 'DEFAULT' };
            const { json } = await eapiPost('/api/v1/radio/get', payload);
            sendJson(res, 200, (json?.data || []).map(parseSong).filter(Boolean));
            return;
          }

          if (route === 'fm/trash') {
            const body = await readJsonBody(req);
            const { json } = await eapiPost('/api/radio/trash/add', {
              songId: Number(body.songId),
              alg: 'RT',
              time: 25,
            });
            sendJson(res, 200, { ok: json?.code === 200 });
            return;
          }

          if (route === 'like') {
            const body = await readJsonBody(req);
            const { json } = await eapiPost('/api/radio/like', {
              alg: 'itembased',
              trackId: Number(body.songId),
              like: Boolean(body.like),
              time: 3,
            });
            sendJson(res, 200, { ok: json?.code === 200 });
            return;
          }

          if (route === 'daily') {
            const { json } = await eapiPost('/api/v3/discovery/recommend/songs', {});
            sendJson(res, 200, (json?.data?.dailySongs || []).map(parseSong).filter(Boolean));
            return;
          }

          if (route === 'similar') {
            const id = Number(parsed.searchParams.get('id') || '0');
            const { json } = await eapiPost('/api/v1/discovery/simiSong', { songid: id, limit: 12, offset: 0 });
            sendJson(res, 200, (json?.songs || []).map(parseSong).filter(Boolean));
            return;
          }

          // Reloadable web-dev queues contain only catalog IDs. Resolve the
          // stream and lyrics through normal player selection, never on page load.
          if (route === 'dev-queue') {
            const ids = [...new Set((parsed.searchParams.get('ids') || '').split(','))];
            if (ids.length > 30 || ids.some(id => !/^[1-9]\d{0,14}$/.test(id))) {
              sendJson(res, 400, { error: '曲目编号无效' });
              return;
            }
            const { json } = await eapiPost('/api/v3/song/detail', {
              c: JSON.stringify(ids.map(id => ({ id: Number(id) }))),
            });
            const tracks = (json?.songs || []).map(parseSong);
            sendJson(res, 200, ids.map(id => tracks.find((t: ReturnType<typeof parseSong>) => t?.id === id)).filter(Boolean));
            return;
          }

          if (route === 'search') {
            const kw = parsed.searchParams.get('keyword') || '';
            const { json } = await eapiPost('/api/cloudsearch/pc', {
              s: kw,
              type: 1,
              limit: 24,
              offset: 0,
              total: true,
            });
            sendJson(res, 200, (json?.result?.songs || []).map(parseSong).filter(Boolean));
            return;
          }

          if (route === 'song/url') {
            const id = Number(parsed.searchParams.get('id') || '0');
            const quality = parsed.searchParams.get('quality') || 'lossless';
            const { json } = await eapiPost('/api/song/enhance/player/url/v1', {
              ids: JSON.stringify([id]),
              level: quality,
              encodeType: 'flac',
            });
            const d = json?.data?.[0];
            if (!d || !d.url) {
              sendJson(res, 200, {
                url: null,
                level: d?.level || null,
                bitrate: 0,
                format: null,
                isTrial: false,
                message: '该曲目在网易云暂无播放版权或需单独购买数字专辑',
              });
              return;
            }
            const isTrial = Boolean(d.freeTrialInfo);
            sendJson(res, 200, {
              url: wrapProxy(d.url),
              level: d.level || quality,
              bitrate: Number(d.br || 0),
              format: d.type || 'mp3',
              isTrial,
              message: isTrial ? '当前返回试听片段（可能为付费数字专辑或非 VIP 权益）' : null,
            });
            return;
          }

          if (route === 'song/lyrics') {
            const id = Number(parsed.searchParams.get('id') || '0');
            const { json } = await eapiPost('/api/song/lyric/v1', {
              id,
              cp: false,
              tv: 0,
              lv: 0,
              rv: 0,
              kv: 0,
              yv: 0,
              ytv: 0,
              yrv: 0,
            });
            const yrc = json?.yrc?.lyric || '';
            const lrc = json?.lrc?.lyric || '';
            const tlyric = json?.tlyric?.lyric?.trim() || null;
            const enhanced = convertYrcToEnhancedLrc(yrc);
            sendJson(res, 200, {
              lrc: enhanced || lrc,
              translatedLrc: tlyric,
              hasVerbatim: Boolean(enhanced),
            });
            return;
          }

          if (route === 'match/lyrics') {
            const title = (parsed.searchParams.get('title') || '').trim();
            const artist = (parsed.searchParams.get('artist') || '').trim();
            const kw = `${title} ${artist}`.trim();
            if (!kw) {
              sendJson(res, 200, null);
              return;
            }
            const { json } = await eapiPost('/api/cloudsearch/pc', {
              s: kw,
              type: 1,
              limit: 8,
              offset: 0,
              total: true,
            });
            const candidates = (json?.result?.songs || []).map(parseSong).filter(Boolean);
            if (!candidates.length) {
              sendJson(res, 200, null);
              return;
            }
            const lt = title.toLowerCase();
            const la = artist.toLowerCase();
            candidates.sort((a: any, b: any) => {
              const score = (c: any) => {
                let s = 0;
                const ct = c.title.toLowerCase();
                const ca = c.artist.toLowerCase();
                if (ct === lt) s += 60;
                else if (ct.includes(lt) || lt.includes(ct)) s += 30;
                if (la && (ca.includes(la) || la.includes(ca))) s += 40;
                return s;
              };
              return score(b) - score(a);
            });
            const best = candidates[0];
            const { json: ljson } = await eapiPost('/api/song/lyric/v1', {
              id: Number(best.id),
              cp: false,
              tv: 0,
              lv: 0,
              rv: 0,
              kv: 0,
              yv: 0,
              ytv: 0,
              yrv: 0,
            });
            const enhanced = convertYrcToEnhancedLrc(ljson?.yrc?.lyric || '');
            const lrc = enhanced || ljson?.lrc?.lyric || '';
            sendJson(res, 200, {
              track: best,
              lyrics: {
                lrc,
                translatedLrc: ljson?.tlyric?.lyric?.trim() || null,
                hasVerbatim: Boolean(enhanced),
              },
            });
            return;
          }

          sendJson(res, 404, { error: 'Unknown NetEase endpoint' });
        } catch (err) {
          sendJson(res, 500, { error: String(err instanceof Error ? err.message : err) });
        }
      });
    },
  };
}
