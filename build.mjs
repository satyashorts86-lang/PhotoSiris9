import * as esbuild from 'esbuild';
import fs from 'fs';
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist/ort', { recursive: true });
await esbuild.build({ entryPoints: ['src/app.js'], bundle: true, format: 'esm', splitting: true, outdir: 'dist', minify: true, target: 'es2022', chunkNames: 'chunks/[name]-[hash]', logLevel: 'warning', define: { __PS9_BUILD__: JSON.stringify(process.env.GITHUB_RUN_NUMBER ? '1.0.' + process.env.GITHUB_RUN_NUMBER + ' (' + (process.env.GITHUB_SHA || '').slice(0, 7) + ')' : 'dev') } });
for (const f of fs.readdirSync('web')) fs.copyFileSync('web/' + f, 'dist/' + f);
fs.copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'dist/ort/ort-wasm-simd-threaded.wasm');
fs.copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs', 'dist/ort/ort-wasm-simd-threaded.mjs');
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdf.worker.min.mjs');
console.log('built');
