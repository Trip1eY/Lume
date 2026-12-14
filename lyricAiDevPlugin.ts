import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Plugin } from 'vite';
import windowsPack from './src-tauri/src/lyric_ai/manifest.json';
import macPack from './src-tauri/src/lyric_ai/manifest-macos-arm64.json';

const operations = new Set(['status', 'model', 'start', 'append', 'finish', 'cancel', 'importZip']);
const maxBytes = 2 * 1024 * 1024;
const disconnected = '本地歌词分析服务已断开，请重试';

function localRequest(req: IncomingMessage, protocol: string) {
  const { headers, socket } = req;
  const host = headers.host ?? '';
  return req.method === 'POST'
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress ?? '')
    && ['localhost', '127.0.0.1', '[::1]'].some(name => host === `${name}:${socket.localPort}`)
    && headers.origin === `${protocol}://${host}`
    && headers['x-lume-lyric-ai'] === '1'
    && headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json';
}

async function readRequest(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new Error();
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!operations.has(body?.op) || Object.keys(body).some(key => /path$/i.test(key))) throw new Error();
  return body;
}

function fail(res: ServerResponse, error: string) {
  if (res.destroyed || res.writableEnded) return;
  res.statusCode = 400;
  res.end(JSON.stringify({ error }));
}

type Reply = { id: number; value?: unknown; error?: string };

function launch(exe: string, cwd: string) {
  // stdout is reserved for NDJSON. Never print lyrics or encoded audio to the Vite console.
  const child = spawn(exe, [], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map<number, (reply: Reply) => void>();
  let nextId = 1;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    child.stdin.end();
    lines.close();
    for (const [id, complete] of pending) complete({ id, error: disconnected });
    if (child.exitCode === null) setTimeout(() => child.kill(), 1500).unref();
  }

  child.once('error', close);
  child.once('close', close);
  child.stdin.on('error', close);
  lines.on('error', close);
  lines.on('line', line => {
    try {
      const reply: Reply = JSON.parse(line);
      pending.get(reply.id)?.(reply);
    } catch {
      close();
    }
  });

  return {
    get closed() { return closed; },
    close,
    submit(request: { op: string }, res: ServerResponse) {
      if (pending.size >= 16) return fail(res, '本地歌词分析繁忙，请稍后重试');
      const id = nextId++;
      const timeout = setTimeout(() => {
        cleanup();
        fail(res, '本地歌词分析请求超时');
      }, request.op === 'finish' ? 600_000 : 60_000);
      function cleanup() {
        clearTimeout(timeout);
        pending.delete(id);
        res.off('close', cleanup);
      }
      res.once('close', cleanup);
      pending.set(id, reply => {
        cleanup();
        if (reply.error !== undefined) fail(res, reply.error);
        else res.end(JSON.stringify(reply.value ?? null));
      });
      child.stdin.write(JSON.stringify({ id, request }) + '\n');
    },
  };
}

export function lyricAiDevPlugin(): Plugin {
  return {
    name: 'lume-local-lyric-ai',
    apply: 'serve',
    configureServer(server) {
      const root = server.config.root;
      const isMac = process.platform === 'darwin';
      const supported = isMac ? process.arch === 'arm64' : process.platform === 'win32' && process.arch === 'x64';
      const manifest = isMac ? macPack : windowsPack;
      const exe = join(root, 'src-tauri', 'target', 'debug', 'examples', isMac ? 'lyric_ai_dev' : 'lyric_ai_dev.exe');
      let helper: ReturnType<typeof launch> | undefined;
      server.httpServer?.once('close', () => helper?.close());
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/api/lyric-ai') return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        try {
          if (!localRequest(req, server.config.server.https ? 'https' : 'http')) throw new Error();
          const request = await readRequest(req);
          if (res.destroyed) return;
          if (!helper || helper.closed) {
            if (!supported || !existsSync(exe)) {
              const error = !supported ? '本地歌词补全需要 Windows x64 或搭载 Apple 芯片的 Mac（macOS 14 及以上）'
                : '请在 src-tauri 目录运行 cargo build --example lyric_ai_dev --offline 后重试';
              if (request.op !== 'status') return fail(res, error);
              res.end(JSON.stringify({
                state: 'unsupported', error, path: '', received: 0,
                archive: supported ? manifest.archive.name : undefined,
                total: supported ? manifest.archive.bytes + manifest.dictionaries.reduce((sum, file) => sum + file.bytes, 0) : 0,
              }));
              return;
            }
            helper = launch(exe, root);
          }
          helper.submit(request, res);
        } catch {
          req.resume();
          fail(res, '无效的本地歌词模型请求');
        }
      });
    },
  };
}
