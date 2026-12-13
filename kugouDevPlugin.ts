import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const APPID = 1005;
const CLIENTVER = 20489;
const SRCAPPID = 2919;
const ANDROID_SALT = 'OIlwieks28dk2k092lksi2UIkp';
const WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
const SIGNKEY_SALT = '57ae12eb6890223e355ccfcb74edf70d';
const ANDROID_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi';
const KRC_XOR_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];

const PUBLIC_RSA_PEM = `-----BEGIN PUBLIC KEY-----\nMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDIAG7QOELSYoIJvTFJhMpe1s/gbjDJX51HBNnEl5HXqTW6lQ7LC8jr9fWZTwusknp+sVGzwd40MwP6U5yDE27M/X1+UR4tvOGOqp94TJtQ1EPnWGWXngpeIW5GxoQGao1rmYWAu6oi1z9XkChrsUdC6DJE5E221wf/4WLFxwAtRQIDAQAB\n-----END PUBLIC KEY-----`;

interface StoredKugouSession {
  guid: string;
  mid: string;
  dfid: string;
  userid: number;
  token: string;
  nickname: string;
  avatarUrl: string;
  vipType: number;
  vipToken?: string;
  savedAt?: string;
}

interface DeviceId {
  guid: string;
  mid: string;
  dfid: string;
}

function sessionPath(): string {
  return path.join(os.homedir(), '.lume-player', 'kugou_session.json');
}

function devicePath(): string {
  return path.join(os.homedir(), '.lume-player', 'kugou_device.json');
}

function loadSession(): StoredKugouSession | null {
  try {
    const raw = fs.readFileSync(sessionPath(), 'utf8');
    const s = JSON.parse(raw) as StoredKugouSession;
    return s && s.token && s.userid > 0 ? s : null;
  } catch {
    return null;
  }
}

function saveSession(s: StoredKugouSession): void {
  const p = sessionPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(s, null, 2), 'utf8');
}

function md5Hex(input: string | Buffer): string {
  return crypto.createHash('md5').update(input).digest('hex');
}

function calcMid(guid: string): string {
  const hex = md5Hex(guid);
  return BigInt('0x' + hex).toString(10);
}

function signParams(params: Record<string, string | number>, body: string, salt: string): string {
  const s = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('');
  return md5Hex(`${salt}${s}${body}${salt}`);
}

function wrapProxyUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim().replace(/\{size\}/g, '480');
  if (!t.startsWith('http://') && !t.startsWith('https://')) return undefined;
  return `/api/kugou/media?url=${encodeURIComponent(t)}`;
}

async function kgReq(opts: {
  method: 'GET' | 'POST';
  url: string;
  params?: Record<string, string | number>;
  body?: unknown;
  signMode?: 'android' | 'web';
  xRouter?: string;
  contentType?: string;
  cookie?: string;
  dfid: string;
  mid: string;
  userid?: number;
  token?: string;
  clearDefault?: boolean;
  raw?: boolean;
}): Promise<any> {
  const ct = Math.floor(Date.now() / 1000);
  const all: Record<string, string | number> = opts.clearDefault
    ? {}
    : {
        dfid: opts.dfid,
        mid: opts.mid,
        uuid: '-',
        appid: APPID,
        clientver: CLIENTVER,
        clienttime: ct,
      };
  if (!opts.clearDefault) {
    if (opts.token) all.token = opts.token;
    if (opts.userid && opts.userid > 0) all.userid = opts.userid;
  }
  Object.assign(all, opts.params || {});

  let bodyStr = '';
  if (opts.body !== undefined) {
    bodyStr = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }
  const salt = opts.signMode === 'web' ? WEB_SALT : ANDROID_SALT;
  all.signature = signParams(all, bodyStr, salt);

  const u = new URL(opts.url);
  for (const [k, v] of Object.entries(all)) {
    u.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = {
    'User-Agent': ANDROID_UA,
    dfid: opts.dfid,
    clienttime: String(all.clienttime ?? ct),
    mid: opts.mid,
    'kg-rc': '1',
    'kg-thash': '5d816a0',
    'kg-rec': '1',
    'kg-rf': 'B9EDA08A64250DEFFBCADDEE00F8F25F',
  };
  if (opts.xRouter) headers['x-router'] = opts.xRouter;
  if (opts.cookie) headers['Cookie'] = opts.cookie;
  if (opts.contentType) headers['Content-Type'] = opts.contentType;
  else if (opts.body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';

  const resp = await fetch(u.toString(), {
    method: opts.method,
    headers,
    body: opts.method === 'POST' && opts.body !== undefined ? bodyStr : undefined,
  });
  const buf = Buffer.from(await resp.arrayBuffer());
  if (opts.raw) return buf;
  return JSON.parse(buf.toString('utf8'));
}

async function ensureDevice(): Promise<DeviceId> {
  const s = loadSession();
  if (s && s.dfid && s.dfid !== '-' && s.mid) {
    return { guid: s.guid, mid: s.mid, dfid: s.dfid };
  }
  try {
    const d = JSON.parse(fs.readFileSync(devicePath(), 'utf8')) as DeviceId;
    if (d && d.dfid && d.dfid !== '-' && d.mid) return d;
  } catch {}

  const guid = crypto.randomUUID();
  const mid = calcMid(guid);
  const aesStr = crypto.randomBytes(4).toString('hex').slice(0, 6);
  const md5k = md5Hex(aesStr);
  const ek = Buffer.from(md5k.slice(0, 16), 'utf8');
  const iv = Buffer.from(md5k.slice(16, 32), 'utf8');
  const devMap = {
    availableRamSize: 4983533568, availableRomSize: 48114719, availableSDSize: 48114717,
    basebandVer: '', batteryLevel: 100, batteryStatus: 3, brand: 'Redmi',
    buildSerial: 'unknown', device: 'marble', imei: guid, imsi: '',
    manufacturer: 'Xiaomi', uuid: guid,
    accelerometer: false, accelerometerValue: '', gravity: false, gravityValue: '',
    gyroscope: false, gyroscopeValue: '', light: false, lightValue: '',
    magnetic: false, magneticValue: '', orientation: false, orientationValue: '',
    pressure: false, pressureValue: '', step_counter: false, step_counterValue: '',
    temperature: false, temperatureValue: '',
  };
  const cipher = crypto.createCipheriv('aes-128-cbc', ek, iv);
  const b64 = Buffer.concat([cipher.update(JSON.stringify(devMap), 'utf8'), cipher.final()]).toString('base64');
  const pBuf = crypto.publicEncrypt(
    { key: PUBLIC_RSA_PEM, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(JSON.stringify({ aes: aesStr, uid: 0, token: '' }), 'utf8')
  );
  const raw: Buffer = await kgReq({
    method: 'POST',
    url: 'https://userservice.kugou.com/risk/v3/r_register_dev',
    params: { part: 1, platid: 1, p: pBuf.toString('hex') },
    body: b64,
    contentType: 'text/plain',
    dfid: '-',
    mid,
    raw: true,
  });
  let text = raw.toString('utf8');
  try {
    const dec = crypto.createDecipheriv('aes-128-cbc', ek, iv);
    text = Buffer.concat([dec.update(raw), dec.final()]).toString('utf8');
  } catch {}
  const parsed = JSON.parse(text);
  const dfid = parsed?.data?.dfid || '-';
  const dev = { guid, mid, dfid };
  fs.mkdirSync(path.dirname(devicePath()), { recursive: true });
  fs.writeFileSync(devicePath(), JSON.stringify(dev, null, 2), 'utf8');
  return dev;
}

function parseTrack(item: any) {
  let hash128 = item.FileHash || item.hash || item.hash_128 || '';
  let hqHash = item.HQFileHash || item.hash_320 || item['320hash'] || '';
  let sqHash = item.SQFileHash || item.hash_flac || item.sqhash || '';
  let resHash = item.ResFileHash || item.hash_high || '';
  if (Array.isArray(item.relate_goods)) {
    for (const g of item.relate_goods) {
      if (!g?.hash) continue;
      if (g.level >= 6 || g.bitrate >= 1500) resHash ||= g.hash;
      else if (g.level === 5 || g.bitrate >= 500) sqHash ||= g.hash;
      else if (g.level === 4 || g.bitrate === 320) hqHash ||= g.hash;
      else hash128 ||= g.hash;
    }
  }
  const primary = hash128 || hqHash || sqHash;
  if (!primary) return null;

  let title = String(item.SongName || item.ori_audio_name || item.songname || item.audio_name || item.name || '未知曲目').trim();
  let artist = String(
    item.SingerName ||
      item.author_name ||
      item.singername ||
      (Array.isArray(item.singerinfo) ? item.singerinfo.map((x: any) => x?.name).filter(Boolean).join(' / ') : '') ||
      ''
  ).trim();

  const sepIdx = title.indexOf(' - ');
  if (sepIdx > 0) {
    const prefix = title.slice(0, sepIdx).trim();
    const rest = title.slice(sepIdx + 3).trim();
    if (rest) {
      if (!artist) {
        artist = prefix;
        title = rest;
      } else if (prefix.toLowerCase() === artist.toLowerCase() || artist.startsWith(prefix) || prefix.includes(artist)) {
        title = rest;
      }
    }
  }
  if (!artist) artist = '未知歌手';
  title = title.replace(/<\/?em>/g, '');
  artist = artist.replace(/<\/?em>/g, '');

  const rawDur = Number(item.Duration ?? item.timelen ?? item.time_length ?? 0);
  const duration = rawDur > 3600 ? rawDur / 1000 : rawDur;
  const rawCover = item.Image || item.trans_param?.union_cover || item.sizable_cover || item.album_sizable_cover || item.cover || item.img || '';

  return {
    hash: primary,
    hqHash: hqHash || null,
    sqHash: sqHash || null,
    resHash: resHash || null,
    albumId: String(item.AlbumID ?? item.album_id ?? item.albuminfo?.id ?? ''),
    albumAudioId: Number(item.MixSongID ?? item.mixsongid ?? item.album_audio_id ?? item.audio_id ?? 0),
    audioId: Number(item.Audioid ?? item.audio_id ?? item.audioid ?? 0),
    title,
    artist,
    album: String(item.AlbumName || item.album_name || item.albuminfo?.name || ''),
    duration,
    coverUrl: wrapProxyUrl(rawCover),
    privilege: Number(item.Privilege ?? item.privilege ?? item.pay_type ?? 0),
    reason: item.rec_copy_write || item.rec_reason || item.reason || undefined,
  };
}

function fmtTs(ms: number): string {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

function decodeKrcToLrc(contentB64: string): { lrc: string; translatedLrc: string | null; hasVerbatim: boolean } {
  const raw = Buffer.from(contentB64.trim(), 'base64');
  const xored = Buffer.from(raw.subarray(4));
  for (let i = 0; i < xored.length; i++) xored[i] ^= KRC_XOR_KEY[i % 16];
  const krc = zlib.inflateSync(xored).toString('utf8').replace(/^\ufeff/, '');

  const lrcLines: string[] = [];
  const lineStarts: number[] = [];
  let hasVerbatim = false;
  let transMatrix: string[][] | null = null;

  for (const rawLine of krc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('[language:') && line.endsWith(']')) {
      try {
        const obj = JSON.parse(Buffer.from(line.slice(10, -1), 'base64').toString('utf8'));
        const t = (obj?.content || []).find((c: any) => c?.type === 1);
        if (Array.isArray(t?.lyricContent)) transMatrix = t.lyricContent;
      } catch {}
      continue;
    }
    if (line.startsWith('[offset:')) {
      lrcLines.push(line);
      continue;
    }
    const m = line.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue;
    const lineStart = Number(m[1]);
    const body = m[3];
    const wordRe = /<(\d+),(\d+),\d+>([^<]*)/g;
    let wm: RegExpExecArray | null;
    let out = `[${fmtTs(lineStart)}]`;
    let count = 0;
    let lastEnd = lineStart;
    while ((wm = wordRe.exec(body)) !== null) {
      const wOff = Number(wm[1]);
      const wDur = Math.max(40, Number(wm[2]));
      const txt = wm[3];
      if (txt) {
        const absStart = lineStart + wOff;
        out += `<${fmtTs(absStart)}>${txt}`;
        lastEnd = absStart + wDur;
        count++;
      }
    }
    if (count > 0) {
      hasVerbatim = true;
      out += `<${fmtTs(lastEnd)}>`;
      lrcLines.push(out);
      lineStarts.push(lineStart);
    } else if (body.trim()) {
      lrcLines.push(`[${fmtTs(lineStart)}]${body.trim()}`);
      lineStarts.push(lineStart);
    }
  }

  let translatedLrc: string | null = null;
  if (transMatrix) {
    const tLines: string[] = [];
    lineStarts.forEach((st, idx) => {
      const txt = (transMatrix![idx] || []).join('').trim();
      if (txt) tLines.push(`[${fmtTs(st)}]${txt}`);
    });
    if (tLines.length > 0) translatedLrc = tLines.join('\n');
  }
  return { lrc: lrcLines.join('\n'), translatedLrc, hasVerbatim };
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function kugouDevPlugin(): Plugin {
  return {
    name: 'lume-kugou-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const reqUrl = req.url || '';
        if (!reqUrl.startsWith('/api/kugou/')) return next();

        const u = new URL(reqUrl, 'http://127.0.0.1:1420');
        const p = u.pathname;

        try {
          if (p === '/api/kugou/media') {
            const target = u.searchParams.get('url') || '';
            const parsed = new URL(target);
            const h = parsed.hostname.toLowerCase();
            if (!h.endsWith('.kugou.com') && !h.endsWith('.kgimg.com') && !h.endsWith('.kugou.net') && !h.endsWith('.kgcdn.com')) {
              return sendJson(res, 403, { error: 'Host not allowed' });
            }
            const hdrs: Record<string, string> = {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              Referer: 'https://www.kugou.com/',
            };
            if (req.headers.range) hdrs.Range = String(req.headers.range);
            const up = await fetch(target, { headers: hdrs });
            res.statusCode = up.status;
            let ct = up.headers.get('content-type') || 'application/octet-stream';
            if (ct === 'application/octet-stream') {
              if (target.toLowerCase().includes('.mp3')) ct = 'audio/mpeg';
              else if (target.toLowerCase().includes('.flac')) ct = 'audio/flac';
            }
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Content-Type', ct);
            res.setHeader('Accept-Ranges', 'bytes');
            const cl = up.headers.get('content-length');
            const cr = up.headers.get('content-range');
            if (cl) res.setHeader('Content-Length', cl);
            if (cr) res.setHeader('Content-Range', cr);
            const buf = Buffer.from(await up.arrayBuffer());
            res.end(buf);
            return;
          }

          if (p === '/api/kugou/session') {
            const s = loadSession();
            if (s) {
              if (!s.vipToken || !s.vipType) {
                for (const busi of ['kugou', 'concept']) {
                  try {
                    const vr = await kgReq({
                      method: 'GET',
                      url: 'https://kugouvip.kugou.com/v1/get_union_vip',
                      params: { busi_type: busi },
                      dfid: s.dfid,
                      mid: s.mid,
                      userid: s.userid,
                      token: s.token,
                    });
                    const vd = vr?.data || {};
                    const vt = Number(vd.vip_type || 0);
                    const vtok = String(vd.vip_token || '');
                    if (vt > s.vipType) s.vipType = vt;
                    if (vtok && !s.vipToken) s.vipToken = vtok;
                    if (s.vipToken && s.vipType > 0) break;
                  } catch {}
                }
                saveSession(s);
              }
              return sendJson(res, 200, {
                loggedIn: true,
                user: {
                  userid: s.userid,
                  nickname: s.nickname,
                  avatarUrl: wrapProxyUrl(s.avatarUrl) || s.avatarUrl,
                  vipType: s.vipType,
                },
              });
            }
            return sendJson(res, 200, { loggedIn: false, user: null });
          }

          if (p === '/api/kugou/logout') {
            if (fs.existsSync(sessionPath())) fs.unlinkSync(sessionPath());
            return sendJson(res, 200, { ok: true });
          }

          if (p === '/api/kugou/qr/create') {
            const dev = await ensureDevice();
            const r = await kgReq({
              method: 'GET',
              url: 'https://login-user.kugou.com/v2/qrcode',
              params: {
                appid: 1001,
                type: 1,
                plat: 4,
                qrcode_txt: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=${APPID}&`,
                srcappid: SRCAPPID,
              },
              signMode: 'web',
              dfid: dev.dfid,
              mid: dev.mid,
            });
            const qrKey = r?.data?.qrcode || '';
            return sendJson(res, 200, {
              qrKey,
              qrUrl: `https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=1001&qrcode=${qrKey}`,
              qrImg: r?.data?.qrcode_img || null,
            });
          }

          if (p === '/api/kugou/qr/check') {
            const qrKey = u.searchParams.get('qrKey') || '';
            const dev = await ensureDevice();
            const r = await kgReq({
              method: 'GET',
              url: 'https://login-user.kugou.com/v2/get_userinfo_qrcode',
              params: { plat: 4, appid: APPID, srcappid: SRCAPPID, qrcode: qrKey },
              signMode: 'web',
              dfid: dev.dfid,
              mid: dev.mid,
            });
            const d = r?.data || {};
            const st = Number(d.status ?? 0);
            if (st === 4 && d.token && d.userid) {
              const sess: StoredKugouSession = {
                guid: dev.guid,
                mid: dev.mid,
                dfid: dev.dfid,
                userid: Number(d.userid),
                token: String(d.token),
                nickname: String(d.nickname || `酷狗用户 ${d.userid}`),
                avatarUrl: String(d.pic || ''),
                vipType: Number(d.vip_type || 0),
                vipToken: String(d.vip_token || ''),
                savedAt: new Date().toISOString(),
              };
              for (const busi of ['kugou', 'concept']) {
                try {
                  const vr = await kgReq({
                    method: 'GET',
                    url: 'https://kugouvip.kugou.com/v1/get_union_vip',
                    params: { busi_type: busi },
                    dfid: dev.dfid,
                    mid: dev.mid,
                    userid: sess.userid,
                    token: sess.token,
                  });
                  const vd = vr?.data || {};
                  const vt = Number(vd.vip_type || 0);
                  const vtok = String(vd.vip_token || '');
                  if (vt > sess.vipType) sess.vipType = vt;
                  if (vtok && !sess.vipToken) sess.vipToken = vtok;
                  if (sess.vipToken && sess.vipType > 0) break;
                } catch {}
              }
              saveSession(sess);
              return sendJson(res, 200, {
                status: 4,
                message: '酷狗登录成功',
                user: {
                  userid: sess.userid,
                  nickname: sess.nickname,
                  avatarUrl: wrapProxyUrl(sess.avatarUrl) || sess.avatarUrl,
                  vipType: sess.vipType,
                },
              });
            }
            const msg = st === 0 ? '二维码已过期，请刷新' : st === 2 ? '已扫码，请在手机确认' : '请使用手机酷狗音乐 App 扫码登录';
            return sendJson(res, 200, { status: st, message: msg, user: null });
          }

          if (p === '/api/kugou/playlists') {
            const s = loadSession();
            if (!s) return sendJson(res, 401, { error: '请先扫码登录酷狗音乐' });
            const r = await kgReq({
              method: 'POST',
              url: 'https://gateway.kugou.com/v7/get_all_list',
              params: { plat: 1 },
              body: { userid: s.userid, token: s.token, total_ver: 979, type: 2, page: 1, pagesize: 100 },
              xRouter: 'cloudlist.service.kugou.com',
              dfid: s.dfid,
              mid: s.mid,
              userid: s.userid,
              token: s.token,
            });
            const list = (r?.data?.info || [])
              .filter((x: any) => x?.global_collection_id)
              .map((x: any) => ({
                id: String(x.global_collection_id),
                listId: Number(x.listid || 0),
                name: String(x.name || '未命名歌单'),
                coverUrl: wrapProxyUrl(x.pic) || '',
                trackCount: Number(x.count || 0),
                creator: String(x.list_create_username || s.nickname),
                isLikedList: Number(x.listid) === 2 || String(x.name || '').includes('我喜欢'),
              }));
            return sendJson(res, 200, list);
          }

          if (p === '/api/kugou/playlist/tracks') {
            const s = loadSession();
            if (!s) return sendJson(res, 401, { error: '请先扫码登录酷狗音乐' });
            const id = u.searchParams.get('id') || '';
            const page = Math.max(1, Number(u.searchParams.get('page') || 1));
            const pagesize = Math.min(100, Math.max(1, Number(u.searchParams.get('pagesize') || 50)));
            const r = await kgReq({
              method: 'GET',
              url: 'https://gateway.kugou.com/pubsongs/v2/get_other_list_file_nofilt',
              params: {
                area_code: 1,
                begin_idx: (page - 1) * pagesize,
                plat: 1,
                type: 1,
                mode: 1,
                personal_switch: 1,
                extend_fields: 'abtags,hot_cmt,popularization',
                pagesize,
                global_collection_id: id,
              },
              dfid: s.dfid,
              mid: s.mid,
              userid: s.userid,
              token: s.token,
            });
            const tracks = (r?.data?.songs || []).map(parseTrack).filter(Boolean);
            return sendJson(res, 200, { total: Math.max(Number(r?.data?.count || 0), tracks.length), tracks });
          }

          if (p === '/api/kugou/daily') {
            const s = loadSession();
            if (!s) return sendJson(res, 401, { error: '请先扫码登录酷狗音乐' });
            const r = await kgReq({
              method: 'POST',
              url: 'https://gateway.kugou.com/everyday_song_recommend',
              params: { platform: 'ios' },
              xRouter: 'everydayrec.service.kugou.com',
              dfid: s.dfid,
              mid: s.mid,
              userid: s.userid,
              token: s.token,
            });
            return sendJson(res, 200, (r?.data?.song_list || []).map(parseTrack).filter(Boolean));
          }

          if (p === '/api/kugou/fm') {
            const s = loadSession();
            if (!s) return sendJson(res, 401, { error: '请先扫码登录酷狗音乐' });
            const nowMs = Date.now();
            const r = await kgReq({
              method: 'POST',
              url: 'https://gateway.kugou.com/v2/personal_recommend',
              body: {
                appid: APPID, clienttime: nowMs, mid: s.mid, action: 'play',
                recommend_source_locked: 0, song_pool_id: 0, callerid: 0, m_type: 1,
                platform: 'ios', area_code: 1, remain_songcnt: 0, clientver: CLIENTVER,
                is_overplay: 0, mode: 'normal', fakem: 'ca981cfc583a4c37f28d2d49000013c16a0a',
                key: md5Hex(`${APPID}${ANDROID_SALT}${CLIENTVER}${nowMs}`),
                userid: s.userid, kguid: s.userid, token: s.token, vip_type: s.vipType,
              },
              xRouter: 'persnfm.service.kugou.com',
              dfid: s.dfid,
              mid: s.mid,
              userid: s.userid,
              token: s.token,
            });
            return sendJson(res, 200, (r?.data?.song_list || []).map(parseTrack).filter(Boolean));
          }

          if (p === '/api/kugou/top') {
            const dev = await ensureDevice();
            const s = loadSession();
            const tab = u.searchParams.get('tab') || 'all';
            const rankMap: Record<string, number> = { all: 0, chinese: 21608, eu: 28, korea: 24045, japan: 24047 };
            const r = await kgReq({
              method: 'POST',
              url: 'https://gateway.kugou.com/musicadservice/container/v1/newsong_publish',
              body: { show_video: 1, filter_original_remarks: 1, user_id: s?.userid || 0, page: 1, pagesize: 40, rank_id: rankMap[tab] ?? 0, area_code: '1' },
              dfid: dev.dfid,
              mid: dev.mid,
              userid: s?.userid || 0,
              token: s?.token || '',
            });
            return sendJson(res, 200, (Array.isArray(r?.data) ? r.data : []).map(parseTrack).filter(Boolean));
          }

          if (p === '/api/kugou/search') {
            const dev = await ensureDevice();
            const s = loadSession();
            const kw = u.searchParams.get('keyword') || '';
            const r = await kgReq({
              method: 'GET',
              url: 'https://gateway.kugou.com/v2/search/song',
              params: { keyword: kw, page: 1, pagesize: 30, platform: 'AndroidFilter', iscorrection: 1, privilegefilter: 0, area_code: 1, dopicfull: 1 },
              xRouter: 'complexsearch.kugou.com',
              dfid: dev.dfid,
              mid: dev.mid,
              userid: s?.userid || 0,
              token: s?.token || '',
            });
            return sendJson(res, 200, (r?.data?.lists || []).map(parseTrack).filter(Boolean));
          }

          if (p === '/api/kugou/song/url') {
            const s = loadSession();
            if (!s) return sendJson(res, 401, { error: '请先扫码登录酷狗音乐' });
            const hash = u.searchParams.get('hash') || '';
            const hqHash = u.searchParams.get('hqHash') || '';
            const sqHash = u.searchParams.get('sqHash') || '';
            const resHash = u.searchParams.get('resHash') || '';
            const quality = u.searchParams.get('quality') || 'lossless';
            const albumId = Number(u.searchParams.get('albumId') || 0) || 0;
            const albumAudioId = Number(u.searchParams.get('albumAudioId') || 0) || 0;

            const attempts: Array<[string, string, string]> = [];
            const push = (h: string, q: string, l: string) => {
              if (h && !attempts.some(([eh, eq]) => eh.toLowerCase() === h.toLowerCase() && eq === q)) attempts.push([h, q, l]);
            };
            if (quality === 'hires') { push(resHash, 'high', 'Hi-Res'); push(sqHash, 'flac', '无损 FLAC'); push(hqHash, '320', '极高 320k'); push(hash, '128', '标准 128k'); }
            else if (quality === 'lossless') { push(sqHash, 'flac', '无损 FLAC'); push(hqHash, '320', '极高 320k'); push(hash, '128', '标准 128k'); }
            else if (quality === 'exhigh') { push(hqHash, '320', '极高 320k'); push(hash, '128', '标准 128k'); }
            else { push(hash, '128', '标准 128k'); push(hqHash, '320', '极高 320k'); }

            if (!s.vipToken || !s.vipType) {
              for (const busi of ['kugou', 'concept']) {
                try {
                  const vr = await kgReq({
                    method: 'GET',
                    url: 'https://kugouvip.kugou.com/v1/get_union_vip',
                    params: { busi_type: busi },
                    dfid: s.dfid,
                    mid: s.mid,
                    userid: s.userid,
                    token: s.token,
                  });
                  const vd = vr?.data || {};
                  const vt = Number(vd.vip_type || 0);
                  const vtok = String(vd.vip_token || '');
                  if (vt > s.vipType) s.vipType = vt;
                  if (vtok && !s.vipToken) s.vipToken = vtok;
                  if (s.vipToken && s.vipType > 0) break;
                } catch {}
              }
              saveSession(s);
            }

            const cookieParts = [
              `KugouID=${s.userid}`,
              `t=${s.token}`,
              `token=${s.token}`,
              `userid=${s.userid}`,
              `mid=${s.mid}`,
              `dfid=${s.dfid}`,
              `appid=${APPID}`,
            ];
            if (s.vipToken) cookieParts.push(`vip_token=${s.vipToken}`);
            if (s.vipType > 0) cookieParts.push(`vip_type=${s.vipType}`);
            const cookieHdr = cookieParts.join('; ');

            const tryFetch = async (h: string, qcode: string, freePart: number, cv: number) => {
              const lh = h.toLowerCase();
              const reqParams: Record<string, string | number> = {
                album_id: albumId, area_code: 1, hash: lh, ssa_flag: 'is_fromtrack', version: cv,
                page_id: 151369488, quality: qcode, album_audio_id: albumAudioId, behavior: 'play',
                pid: 2, cmd: 26, pidversion: 3001, IsFreePart: freePart,
                ppage_id: '463467626,350369493,788954147', cdnBackup: 1, module: '', clientver: cv,
                key: md5Hex(`${lh}${SIGNKEY_SALT}${APPID}${s.mid}${s.userid}`),
              };
              if (s.vipToken) reqParams.vip_token = s.vipToken;
              if (s.vipType > 0) reqParams.vip_type = s.vipType;
              return kgReq({
                method: 'GET',
                url: 'https://gateway.kugou.com/v5/url',
                params: reqParams,
                xRouter: 'trackercdn.kugou.com',
                cookie: cookieHdr,
                dfid: s.dfid,
                mid: s.mid,
                userid: s.userid,
                token: s.token,
              });
            };

            let trialFallback: any = null;
            for (const cv of [CLIENTVER, 11430]) {
              for (const [h, qcode, label] of attempts) {
                const r = await tryFetch(h, qcode, 0, cv);
                const rawUrl = r?.url?.[0] || r?.backupUrl?.[0];
                if (rawUrl) {
                  const isTrial = Number(r?.priv_status) === 2 || Number(r?.status) === 2;
                  const payload = {
                    url: `/api/kugou/media?url=${encodeURIComponent(rawUrl)}`,
                    quality: label,
                    bitrate: Number(r?.bitRate || 0),
                    format: r?.extName || (qcode === 'flac' ? 'flac' : 'mp3'),
                    isTrial,
                    message: isTrial ? '该曲目当前仅可播放试听片段' : null,
                  };
                  if (!isTrial) return sendJson(res, 200, payload);
                  if (!trialFallback) trialFallback = payload;
                  break;
                }
              }
            }
            if (trialFallback) return sendJson(res, 200, trialFallback);
            const trial = await tryFetch(hash, '128', 1, CLIENTVER);
            const tUrl = trial?.url?.[0];
            if (tUrl) {
              return sendJson(res, 200, {
                url: `/api/kugou/media?url=${encodeURIComponent(tUrl)}`,
                quality: '试听 128k',
                bitrate: Number(trial?.bitRate || 128000),
                format: trial?.extName || 'mp3',
                isTrial: true,
                message: '当前账号无此 VIP 曲目完整权限，已自动播放试听片段',
              });
            }
            return sendJson(res, 200, { url: null, quality: null, bitrate: 0, format: null, isTrial: false, message: '暂未获取到酷狗播放直链' });
          }

          if (p === '/api/kugou/lyrics') {
            const dev = await ensureDevice();
            const hash = u.searchParams.get('hash') || '';
            const keyword = u.searchParams.get('keyword') || '';
            const durationMs = Number(u.searchParams.get('durationMs') || 0);
            const albumAudioId = Number(u.searchParams.get('albumAudioId') || 0);
            const sr = await kgReq({
              method: 'GET',
              url: 'https://lyrics.kugou.com/v1/search',
              params: { album_audio_id: albumAudioId, appid: APPID, clientver: CLIENTVER, duration: durationMs, hash, keyword, lrctxt: 1, man: 'no' },
              clearDefault: true,
              dfid: dev.dfid,
              mid: dev.mid,
            });
            const best = sr?.candidates?.[0];
            if (!best?.id || !best?.accesskey) return sendJson(res, 200, { lrc: '', translatedLrc: null, hasVerbatim: false });
            const dl = await kgReq({
              method: 'GET',
              url: 'https://lyrics.kugou.com/download',
              params: { ver: 1, client: 'android', id: best.id, accesskey: best.accesskey, fmt: 'krc', charset: 'utf8' },
              dfid: dev.dfid,
              mid: dev.mid,
            });
            if (dl?.content) {
              if (Number(dl.contenttype) === 0) {
                return sendJson(res, 200, decodeKrcToLrc(dl.content));
              }
              return sendJson(res, 200, { lrc: Buffer.from(dl.content, 'base64').toString('utf8'), translatedLrc: null, hasVerbatim: false });
            }
            return sendJson(res, 200, { lrc: '', translatedLrc: null, hasVerbatim: false });
          }

          return sendJson(res, 404, { error: 'Unknown kugou endpoint' });
        } catch (err: any) {
          return sendJson(res, 500, { error: String(err?.message || err) });
        }
      });
    },
  };
}
