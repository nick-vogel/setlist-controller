import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// The dev server proxies the WebSocket and the setup screen's data to the setlist server, which
// runs on its own port.
const serverPort = process.env.SERVER_HTTP_PORT ?? '8080';

// Writes a gzipped copy beside each script and stylesheet, which the server sends to a browser that accepts gzip, so the
// playback Mac compresses nothing during a service. Gzip and not Brotli: Safari takes Brotli only over https. It reads the
// files back from the disk, since another plugin may still change the bundle before Vite writes it.
function gzipAssets(): Plugin {
  return {
    name: 'gzip-assets',
    async writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('The build names no output folder, so no gzipped copy can be written.');
      const names = Object.keys(bundle).filter((name) => /\.(js|css)$/.test(name));
      await Promise.all(names.map(async (name) => writeFile(join(dir, `${name}.gz`), gzipSync(await readFile(join(dir, name)), { level: 9 }))));
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [react(), gzipAssets()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/ws': { target: `ws://127.0.0.1:${serverPort}`, ws: true },
      '/api': { target: `http://127.0.0.1:${serverPort}` },
    },
  },
});
