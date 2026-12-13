import type { Plugin } from 'vite';

// Browser-only development equivalent of platform_marker.rs. Query public metadata
// without ever loading a provider session or forwarding browser cookies.
async function query(platform: string, id: string) {
  const options: RequestInit = { redirect: 'error', signal: AbortSignal.timeout(8000) };
  let url: URL;
  if (platform === 'netease' && /^\d{1,16}$/.test(id)) {
    url = new URL('https://music.163.com/api/song/chorus');
    url.searchParams.set('ids', '[' + id + ']');
    options.headers = { Referer: 'https://music.163.com/' };
  } else if (platform === 'kugou' && /^[a-f\d]{32}$/i.test(id)) {
    url = new URL('https://expendablekmrcdn.kugou.com/v1/audio_climax/audio');
    url.searchParams.set('data', JSON.stringify([{ hash: id }]));
  } else if (platform === 'qq' && /^[a-z\d]{1,32}$/i.test(id)) {
    url = new URL('https://u.y.qq.com/cgi-bin/musicu.fcg');
    options.method = 'POST';
    options.headers = { Referer: 'https://y.qq.com/', 'Content-Type': 'application/json' };
    options.body = JSON.stringify({
      comm: { ct: 24, cv: 0, format: 'json', uin: 0 },
      req_0: { module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq', param: { song_mid: id, song_type: 0 } },
    });
  } else return null;

  const response = await fetch(url, options);
  if (!response.ok) throw new Error('Marker lookup failed');
  const data = await response.json();
  if (platform === 'netease' && data?.code === 200) {
    const row = (data.chorus ?? data.data)?.find((item: { id: number }) => String(item.id) === id);
    if (row?.startTime != null && row.endTime != null) return { rangeMs: [Number(row.startTime), Number(row.endTime)] };
  }
  if (platform === 'kugou' && data?.status === 1 && data.data?.length === 1) {
    const row = data.data[0];
    if (row.start_time && row.end_time && row.audio_id) {
      return { rangeMs: [Number(row.start_time), Number(row.end_time)], audioId: Number(row.audio_id) };
    }
  }
  if (platform === 'qq' && data?.code === 0 && data.req_0?.code === 0) {
    const track = data.req_0.data?.track_info;
    const rangeMs = track?.mid === id && qqPreviewMs(track);
    if (rangeMs) return { rangeMs };
  }
  return null;
}

export function qqPreviewMs(track: any) {
  const ranges = [
    [track.file?.try_begin, track.file?.try_end],
    [track.preview?.trybegin, track.preview?.tryend],
  ];
  return ranges.find(([start, end]) => start != null && Number(end) > Number(start))?.map(Number);
}

export function platformMarkerDevPlugin(): Plugin {
  return {
    name: 'lume-platform-markers',
    configureServer(server) {
      server.middlewares.use('/api/track-marker', async (req, res) => {
        const params = new URL(req.url || '/', 'http://localhost').searchParams;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
          res.end(JSON.stringify(await query(params.get('platform') || '', params.get('id') || '')));
        } catch {
          res.statusCode = 502;
          res.end('null');
        }
      });
    },
  };
}
