import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface LocalAssetEntry {
  urlPrefix: string;
  outSubdir: string;
  file: string;
  source: string;
  contentType: string;
}

const LOCAL_ASSETS: LocalAssetEntry[] = [
  {
    urlPrefix: '/tesseract',
    outSubdir: 'tesseract',
    file: 'worker.min.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js/dist/worker.min.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    urlPrefix: '/tesseract',
    outSubdir: 'tesseract',
    file: 'tesseract-core-simd-lstm.wasm.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    urlPrefix: '/tesseract',
    outSubdir: 'tesseract',
    file: 'tesseract-core-lstm.wasm.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    urlPrefix: '/tesseract',
    outSubdir: 'tesseract',
    file: 'deu.traineddata.gz',
    source: path.resolve(__dirname, 'node_modules/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz'),
    contentType: 'application/gzip',
  },
  {
    urlPrefix: '/pdfjs',
    outSubdir: 'pdfjs',
    file: 'pdf.worker.min.mjs',
    source: path.resolve(__dirname, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
    contentType: 'application/javascript; charset=utf-8',
  },
];

function selfHostLocalAssets(): Plugin {
  return {
    name: 'self-host-local-assets',
    configureServer(server) {
      for (const prefix of ['/tesseract', '/pdfjs']) {
        server.middlewares.use(prefix, (req, res, next) => {
          const cleanUrl = (req.url || '').split('?')[0].replace(/^\/+/, '');
          const match = LOCAL_ASSETS.find((a) => a.urlPrefix === prefix && a.file === cleanUrl);
          if (!match || !fs.existsSync(match.source)) {
            next();
            return;
          }
          res.setHeader('Content-Type', match.contentType);
          fs.createReadStream(match.source).pipe(res);
        });
      }
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist');
      for (const asset of LOCAL_ASSETS) {
        const targetDir = path.join(outDir, asset.outSubdir);
        fs.mkdirSync(targetDir, { recursive: true });
        if (!fs.existsSync(asset.source)) {
          throw new Error(`Missing self-hosted asset: ${asset.source}`);
        }
        fs.copyFileSync(asset.source, path.join(targetDir, asset.file));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), selfHostLocalAssets()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
