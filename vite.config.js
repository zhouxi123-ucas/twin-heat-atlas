import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function copyRuntimeData() {
  let outDir;
  return {
    name: 'copy-runtime-data',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const source = path.join(ROOT, 'data');
      if (!fs.existsSync(source)) throw new Error(`缺少网页数据目录：${source}`);
      fs.cpSync(source, path.join(outDir, 'data'), { recursive: true, force: true });
    },
  };
}

// 相对 base 使 dist 可部署在 https://<user>.github.io/<repo>/ 任意子路径。
export default defineConfig({
  base: './',
  plugins: [copyRuntimeData()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    assetsInlineLimit: 0,
  },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
});
