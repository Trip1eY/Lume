import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { neteaseDevPlugin } from './neteaseDevPlugin';
import { kugouDevPlugin } from './kugouDevPlugin';
import { qqmusicDevPlugin } from './qqmusicDevPlugin';
import { platformMarkerDevPlugin } from './platformMarkerDevPlugin';
import { lyricAiDevPlugin } from './lyricAiDevPlugin';

const host = process.env.TAURI_DEV_HOST;
const platform = process.env.TAURI_ENV_PLATFORM || process.platform;
const macOS = platform === 'darwin' || platform === 'macos';

export default defineConfig({
  define: { 'import.meta.env.LUME_MACOS': JSON.stringify(macOS) },
  build: macOS ? { target: 'safari16' } : {},
  plugins: [react(), lyricAiDevPlugin(), platformMarkerDevPlugin(), neteaseDevPlugin(), kugouDevPlugin(), qqmusicDevPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || '127.0.0.1',
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
