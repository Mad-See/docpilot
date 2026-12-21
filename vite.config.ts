import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const TESSERACT_ASSETS: Array<{ file: string; source: string; contentType: string }> = [
  {
    file: 'worker.min.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js/dist/worker.min.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    file: 'tesseract-core-simd-lstm.wasm.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    file: 'tesseract-core-lstm.wasm.js',
    source: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js'),
    contentType: 'application/javascript; charset=utf-8',
  },
  {
    file: 'deu.traineddata.gz',
    source: path.resolve(__dirname, 'node_modules/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz'),
    contentType: 'application/gzip',
  },
];

function selfHostTesseract(): Plugin {
  return {
    name: 'self-host-tesseract',
    configureServer(server) {
      server.middlewares.use('/tesseract', (req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0].replace(/^\/+/, '');
        const match = TESSERACT_ASSETS.find((a) => a.file === cleanUrl);
        if (!match || !fs.existsSync(match.source)) {
          next();
          return;
        }
        res.setHeader('Content-Type', match.contentType);
        fs.createReadStream(match.source).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist');
      const targetDir = path.join(outDir, 'tesseract');
      fs.mkdirSync(targetDir, { recursive: true });
      for (const asset of TESSERACT_ASSETS) {
        if (!fs.existsSync(asset.source)) {
          throw new Error(`Missing self-hosted Tesseract asset: ${asset.source}`);
        }
        fs.copyFileSync(asset.source, path.join(targetDir, asset.file));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), selfHostTesseract()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
