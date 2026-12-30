import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** The video engine is 33 MB and Workers accepts files up to 25 MB, so it ships in parts that the browser joins. */
function ffmpegParts(): Plugin {
  return {
    name: 'ffmpeg-parts',
    apply: 'build',
    closeBundle() {
      const src = 'node_modules/@ffmpeg/core/dist/esm/',
        out = 'dist/ffmpeg/',
        wasm = readFileSync(src + 'ffmpeg-core.wasm'),
        size = 16 * 1048576,
        n = Math.ceil(wasm.length / size);
      mkdirSync(out, { recursive: true });
      writeFileSync(out + 'ffmpeg-core.js', readFileSync(src + 'ffmpeg-core.js'));
      for (let i = 0; i < n; i++) writeFileSync(`${out}core.${i}.bin`, wasm.subarray(i * size, (i + 1) * size));
      writeFileSync(out + 'parts.json', JSON.stringify({ parts: n, size: wasm.length }));
    },
  };
}
export default defineConfig({
  plugins: [react(), ffmpegParts()],
  publicDir: 'web/public',
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 900 },
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'] },
  server: { proxy: Object.fromEntries(['/api', '/mcp', '/m/', '/b/', '/l/', '/hooks/'].map((p) => [p, 'http://127.0.0.1:8787'])) },
});
