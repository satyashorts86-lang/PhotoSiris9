// AI tools: on-device (inpaint, upscale, restore, skin, enhance, background) + Hugging Face cloud generation
import { mkCanvas, ctx2d } from './core.js';
import { inpaint } from './inpaint.js';
import { unsharp, surfaceBlur, gblur, FX } from './fx.js';
import { autoLevels, ADJ } from './adjust.js';

const getD = cv => ctx2d(cv).getImageData(0, 0, cv.width, cv.height);

// --- content-aware fill: layer canvas + mask canvas (alpha>127 = fill) ---
export async function contentAwareFill(layerCv, maskCv, progress, opt = {}) {
  const W = layerCv.width, H = layerCv.height, md = getD(maskCv).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (md[(y * W + x) * 4 + 3] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return false;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, m = opt.margin || Math.max(24, Math.round(Math.max(bw, bh) * 1.2));
  // long thin areas (text strips) take their texture from across the strip, not from far along it
  const mX = opt.margin && bw > bh * 2 ? Math.max(16, Math.round(bh * .5)) : m, mY = opt.margin && bh > bw * 2 ? Math.max(16, Math.round(bw * .5)) : m;
  const rx = Math.max(0, x0 - mX), ry = Math.max(0, y0 - mY), rw = Math.min(W, x1 + mX + 1) - rx, rh = Math.min(H, y1 + mY + 1) - ry;
  const MAX = opt.max || 420, s = Math.min(1, MAX / Math.max(rw, rh));
  const ww = Math.max(8, Math.round(rw * s)), hh = Math.max(8, Math.round(rh * s));
  const work = mkCanvas(ww, hh), wc = ctx2d(work); wc.imageSmoothingQuality = 'high'; wc.drawImage(layerCv, rx, ry, rw, rh, 0, 0, ww, hh);
  const mk = mkCanvas(ww, hh), mc = ctx2d(mk); mc.drawImage(maskCv, rx, ry, rw, rh, 0, 0, ww, hh);
  const im = wc.getImageData(0, 0, ww, hh), mm = mc.getImageData(0, 0, ww, hh).data, hole = new Uint8Array(ww * hh);
  for (let i = 0; i < ww * hh; i++) hole[i] = mm[i * 4 + 3] > 20 ? 1 : 0;
  // also fill transparent pixels inside hole region
  await new Promise(r => setTimeout(r, 20));
  inpaint(im, hole, progress);
  wc.putImageData(im, 0, 0);
  // paste back (upscaled) through a slightly feathered mask
  const fill = mkCanvas(W, H), fc = ctx2d(fill); fc.imageSmoothingQuality = 'high'; fc.drawImage(work, 0, 0, ww, hh, rx, ry, rw, rh);
  if (s < 1) { // restore fine grain lost by upscaling
    const n = FX.addNoise.fn(fill, { a: 2, mono: true }); fc.clearRect(0, 0, W, H); fc.drawImage(n, 0, 0);
  }
  fc.globalCompositeOperation = 'destination-in'; fc.filter = 'blur(1.2px)'; fc.drawImage(maskCv, 0, 0); fc.filter = 'none';
  const lc = ctx2d(layerCv); lc.drawImage(fill, 0, 0);
  return true;
}

// --- upscale (classic, on device): light denoise -> stepwise high-quality resample with detail recovery
//     -> edge-preserving clean-up of halos -> optional "enhance" (levels, colour, micro-contrast) ---
export const UPSCALE_MAX_PX = () => { const C = window.Capacitor; return (C && C.isNativePlatform && C.isNativePlatform()) ? 40e6 : 100e6; };
export function upscale(src, factor, detail = 60, enhance = false) {
  // clean JPEG/sensor noise first, otherwise sharpening multiplies it
  let cur = surfaceBlur(src, 1, 10);
  let f = factor;
  while (f > 1.001) {
    const k = Math.min(2, f), n = mkCanvas(Math.round(cur.width * k), Math.round(cur.height * k)), c = ctx2d(n);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cur, 0, 0, n.width, n.height);
    cur = unsharp(n, detail, 1.2 * k, 1); f /= k;
  }
  cur = surfaceBlur(cur, 1.5, 6);
  if (enhance) {
    const x = ctx2d(cur), im = x.getImageData(0, 0, cur.width, cur.height);
    autoLevels(im.data); ADJ.vibrance.fn(im.data, { v: 18, s: 0 }); ADJ.shadowsHighlights.fn(im.data, { sh: 10, hi: 6 });
    x.putImageData(im, 0, 0);
    cur = unsharp(cur, 35, 0.8, 2);
  }
  return cur;
}

// --- enhance quality (same size): denoise -> supersample with detail recovery -> colour/levels -> back to
//     the original size -> final micro-sharpening. level 2 = мягко, 4 = сильно ---
export function enhanceQuality(src, level = 2) {
  const w = src.width, h = src.height, strong = level >= 4;
  const k = Math.max(1, Math.min(strong ? 4 : 2, Math.sqrt((UPSCALE_MAX_PX() / 2) / (w * h))));
  // 1) edge-preserving denoise (JPEG blocks, sensor grain) — so sharpening below has nothing bad to amplify
  let cur = surfaceBlur(src, strong ? 2.5 : 1.5, strong ? 22 : 14);
  // 2) supersample: work at k× size, recover edges there (threshold ignores remaining grain)
  let f = k;
  while (f > 1.05) {
    const s = Math.min(2, f), n = mkCanvas(Math.round(cur.width * s), Math.round(cur.height * s)), c = ctx2d(n);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(cur, 0, 0, n.width, n.height);
    cur = unsharp(n, strong ? 60 : 40, 1.5 * s, 5); f /= s;
  }
  // 3) back to the original size (averaging removes halos/aliasing), gentle colour and light balance
  const o = mkCanvas(w, h), ox = ctx2d(o); ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high'; ox.drawImage(cur, 0, 0, w, h);
  const im = ox.getImageData(0, 0, w, h);
  autoLevels(im.data); ADJ.vibrance.fn(im.data, { v: strong ? 18 : 10, s: 0 }); ADJ.shadowsHighlights.fn(im.data, { sh: strong ? 14 : 8, hi: strong ? 8 : 5 });
  ox.putImageData(im, 0, 0);
  // 4) fine micro-contrast, only on real edges
  return unsharp(o, strong ? 45 : 30, 0.9, 4);
}

// --- restore old photo ---
export function restorePhoto(src, p) {
  let c = FX.dust.fn(src, { r: 2, t: 18 });
  c = surfaceBlur(c, 2 + p.denoise / 25, 8 + p.denoise / 3);
  const x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height);
  autoLevels(im.data);
  if (p.color) ADJ.vibrance.fn(im.data, { v: 35, s: 8 });
  ADJ.shadowsHighlights.fn(im.data, { sh: 20, hi: 10 });
  x.putImageData(im, 0, 0);
  return unsharp(c, p.sharp, 1.4, 2);
}

// --- skin smoothing: frequency-separation style on skin-tone mask ---
export function skinSmooth(src, amount) {
  const sm = surfaceBlur(src, 4 + amount / 10, 10 + amount / 2), a = getD(src), b = getD(sm), d = a.data, k = amount / 100;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], bl = d[i + 2];
    const skin = r > 80 && g > 40 && bl > 20 && r > g && r > bl && (r - Math.min(g, bl)) > 12 && Math.abs(r - g) > 10 ? 1 : 0;
    if (!skin) continue; for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * (1 - k) + b.data[i + c] * k;
  }
  const o = mkCanvas(src.width, src.height); ctx2d(o).putImageData(a, 0, 0); return o;
}

// --- auto enhance ---
export function autoEnhance(src) {
  const c = mkCanvas(src.width, src.height), x = ctx2d(c); x.drawImage(src, 0, 0);
  const im = x.getImageData(0, 0, c.width, c.height); autoLevels(im.data); ADJ.vibrance.fn(im.data, { v: 25, s: 0 }); ADJ.shadowsHighlights.fn(im.data, { sh: 15, hi: 8 });
  x.putImageData(im, 0, 0); return unsharp(c, 60, 1.2, 2);
}

// --- background removal / subject selection: RMBG-1.4 (ONNX) in the browser ---
let ortSession = null;
const MODEL_URL = 'https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model_quantized.onnx';
async function getModelBytes(progress) {
  const cacheName = 'ps9-models';
  try { const cache = await caches.open(cacheName); const hit = await cache.match(MODEL_URL); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch (e) { }
  const r = await fetch(MODEL_URL); if (!r.ok) throw new Error('Не удалось скачать модель (' + r.status + ')');
  const total = +r.headers.get('content-length') || 44e6, reader = r.body.getReader(), parts = []; let got = 0;
  for (; ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; progress && progress(got / total); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  try { const cache = await caches.open(cacheName); await cache.put(MODEL_URL, new Response(buf)); } catch (e) { }
  return buf;
}
// Mask cleanup: fill holes inside the subject (dark clothes often get speckles) and drop small islands in the background.
export function cleanMask(d, W, H) {
  const N = W * H, b = new Uint8Array(N); for (let i = 0; i < N; i++) b[i] = d[i * 4 + 3] > 110 ? 1 : 0;
  // background reachable from the border
  const reach = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
  const push = i => { if (!b[i] && !reach[i]) { reach[i] = 1; q[qt++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); } for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (qh < qt) { const i = q[qh++], x = i % W; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < N - W) push(i + W); }
  // label connected areas of one kind (subject pixels, or enclosed holes)
  const lab = new Int32Array(N), sizes = [0]; let L = 0;
  const label = test => { const first = L + 1; for (let s = 0; s < N; s++) { if (lab[s] || !test(s)) continue; L++; let n = 0; qh = qt = 0; q[qt++] = s; lab[s] = L;
    while (qh < qt) { const i = q[qh++], x = i % W; n++; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1]) if (j >= 0 && !lab[j] && test(j)) { lab[j] = L; q[qt++] = j; } }
    sizes.push(n); } return first; };
  const subj0 = label(i => b[i] === 1), hole0 = label(i => !b[i] && !reach[i]);
  let big = 0, area = 0; for (let k = subj0; k < hole0; k++) { big = Math.max(big, sizes[k]); area += sizes[k]; }
  for (let i = 0; i < N; i++) {
    const k = lab[i], a = i * 4 + 3; if (!k) continue;
    if (k < hole0) { if (sizes[k] < big * .02) d[a] = 0; }        // tiny island in the background -> remove
    else if (sizes[k] < area * .015) d[a] = 255;                 // small hole inside the subject -> fill
  }
}
export async function subjectMask(src, progress) {
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('ort/', location.href).href;
  if (!ortSession) { const bytes = await getModelBytes(progress); ortSession = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] }); }
  const S = 1024, t = mkCanvas(S, S), tc = ctx2d(t); tc.drawImage(src, 0, 0, S, S);
  const d = tc.getImageData(0, 0, S, S).data, f = new Float32Array(3 * S * S);
  for (let i = 0; i < S * S; i++) { f[i] = d[i * 4] / 255 - .5; f[S * S + i] = d[i * 4 + 1] / 255 - .5; f[2 * S * S + i] = d[i * 4 + 2] / 255 - .5; }
  const input = new ort.Tensor('float32', f, [1, 3, S, S]);
  const out = await ortSession.run({ [ortSession.inputNames[0]]: input });
  const o = out[ortSession.outputNames[0]].data;
  let mn = 1e9, mx = -1e9; for (const v of o) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const m = mkCanvas(S, S), mc = ctx2d(m), mi = mc.createImageData(S, S);
  for (let i = 0; i < S * S; i++) { mi.data[i * 4 + 3] = (o[i] - mn) / (mx - mn || 1) * 255; }
  cleanMask(mi.data, S, S);
  mc.putImageData(mi, 0, 0);
  const full = mkCanvas(src.width, src.height), fc = ctx2d(full); fc.imageSmoothingQuality = 'high'; fc.drawImage(m, 0, 0, src.width, src.height);
  return full;
}

// --- Image generation: Hugging Face / ChatGPT (OpenAI) / free Pollinations, with automatic fallback ---
export function hfToken() { return localStorage.getItem('ps9_hf_token') || ''; }
export function imgSource() { return localStorage.getItem('ps9_img_src') || 'auto'; }
export function gptKey() { return localStorage.getItem('ps9_as_gptKey') || ''; }
const isNative = () => { const C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); };
async function b64ToCanvas(b64, type) {
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return blobToCanvas(new Blob([u], { type: type || 'image/png' }));
}
async function blobToCanvas(blob) { const bmp = await createImageBitmap(blob); const c = mkCanvas(bmp.width, bmp.height); ctx2d(c).drawImage(bmp, 0, 0); return c; }
async function hfImage(prompt, w, h) {
  const tok = hfToken(); if (!tok) throw new Error('нет ключа hf_');
  const model = localStorage.getItem('ps9_hf_model') || 'black-forest-labs/FLUX.1-schnell';
  const W = Math.min(1024, Math.round(w / 16) * 16 || 1024), Hh = Math.min(1024, Math.round(h / 16) * 16 || 1024);
  const r = await fetch('https://router.huggingface.co/hf-inference/models/' + model, {
    method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Accept: 'image/png' },
    body: JSON.stringify({ inputs: prompt, parameters: { width: W, height: Hh } }),
  });
  if (!r.ok) { let t = ''; try { t = await r.text(); } catch (e) { } throw new Error(r.status === 402 ? 'закончились кредиты (402)' : r.status + ' ' + t.slice(0, 150)); }
  return blobToCanvas(await r.blob());
}
async function openaiImage(prompt, w, h) {
  const key = gptKey(); if (!key) throw new Error('нет ключа OpenAI (Помощник ИИ → настройки → ChatGPT)');
  const size = w > h * 1.2 ? '1536x1024' : h > w * 1.2 ? '1024x1536' : '1024x1024';
  const url = 'https://api.openai.com/v1/images/generations', headers = { 'content-type': 'application/json', Authorization: 'Bearer ' + key };
  const models = [localStorage.getItem('ps9_img_oamodel') || 'gpt-image-2.5-flare', 'gpt-image-2', 'gpt-image-1'].filter((m, i, a) => a.indexOf(m) === i);
  let last = '';
  for (const model of models) {
    const body = { model, prompt, size, n: 1 };
    let status, j;
    if (isNative()) { const { CapacitorHttp } = await import('@capacitor/core'); const r = await CapacitorHttp.post({ url, headers, data: body, connectTimeout: 30000, readTimeout: 240000 }); status = r.status; j = r.data; if (typeof j === 'string') { try { j = JSON.parse(j); } catch { j = { error: { message: j } }; } } }
    else if (window.ps9desktop && window.ps9desktop.httpPost) { const r = await window.ps9desktop.httpPost(url, headers, JSON.stringify(body)); status = r.status; try { j = JSON.parse(r.text); } catch { j = { error: { message: r.text } }; } }
    else { const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) }); status = r.status; j = await r.json().catch(() => ({})); }
    const b64 = j && j.data && j.data[0] && j.data[0].b64_json;
    if (status >= 200 && status < 300 && b64) return b64ToCanvas(b64);
    last = status + ' ' + ((j && j.error && j.error.message) || '').slice(0, 150);
    if (!(status === 404 || (status === 400 && /model/i.test(last)))) break; // try an older model only if this one is unknown
  }
  throw new Error(last);
}
async function freeImage(prompt, w, h) {
  const k = Math.min(1, 1024 / Math.max(w, h)), W = Math.max(256, Math.round(w * k)), H = Math.max(256, Math.round(h * k));
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=' + W + '&height=' + H + '&nologo=true&model=flux&seed=' + Math.floor(Math.random() * 1e9);
  for (let attempt = 0; attempt < 3; attempt++) {
    let status, canvas = null;
    if (isNative()) {
      const { CapacitorHttp } = await import('@capacitor/core');
      const r = await CapacitorHttp.get({ url, responseType: 'blob', connectTimeout: 30000, readTimeout: 180000 });
      status = r.status; if (status === 200 && typeof r.data === 'string') canvas = await b64ToCanvas(r.data, 'image/jpeg');
    } else { const r = await fetch(url); status = r.status; if (r.ok) canvas = await blobToCanvas(await r.blob()); }
    if (canvas) return canvas;
    if (status !== 429 && status < 500) throw new Error('ошибка ' + status);
    await new Promise(r => setTimeout(r, 16000)); // free tier: about one picture per 15 s
  }
  throw new Error('сервис перегружен, попробуйте позже');
}
const GEN = { hf: ['Hugging Face', hfImage], openai: ['ChatGPT', openaiImage], free: ['Бесплатный', freeImage] };
export async function textToImage(prompt, w, h, onStage) {
  const src = imgSource();
  const order = src !== 'auto' ? [src] : [...(hfToken() ? ['hf'] : []), ...(gptKey() ? ['openai'] : []), 'free'];
  const errs = [];
  for (const id of order) {
    const [name, fn] = GEN[id];
    try { if (onStage) onStage(name); return await fn(prompt, w, h); } catch (e) { console.warn('generator ' + id, e); errs.push(name + ': ' + e.message); }
  }
  throw new Error('Не удалось сгенерировать. ' + errs.join(' · '));
}
export const hfTextToImage = textToImage;
// generative fill: generate for the selection box, colour-match to surroundings and blend through feathered selection
export async function generativeFill(layerCv, selCv, box, prompt) {
  const gen = await hfTextToImage(prompt + ', photorealistic, seamless, matching lighting', Math.max(256, box.w), Math.max(256, box.h));
  const W = layerCv.width, H = layerCv.height, g = mkCanvas(W, H), gc = ctx2d(g);
  gc.imageSmoothingQuality = 'high'; gc.drawImage(gen, box.x, box.y, box.w, box.h);
  // colour match: shift mean colour of generated patch to mean of the ring around the selection
  const ring = mkCanvas(W, H), rc = ctx2d(ring); rc.filter = 'blur(12px)'; rc.drawImage(selCv, 0, 0); rc.filter = 'none'; rc.globalCompositeOperation = 'destination-out'; rc.drawImage(selCv, 0, 0);
  const L = getD(layerCv).data, R = getD(ring).data, G = getD(g), gd = G.data, S = getD(selCv).data;
  const m1 = [0, 0, 0], m2 = [0, 0, 0]; let n1 = 0, n2 = 0;
  for (let i = 0; i < L.length; i += 4) { if (R[i + 3] > 20) { for (let c = 0; c < 3; c++) m1[c] += L[i + c]; n1++; } if (S[i + 3] > 127 && gd[i + 3]) { for (let c = 0; c < 3; c++) m2[c] += gd[i + c]; n2++; } }
  if (n1 && n2) { const sh = m1.map((v, c) => (v / n1 - m2[c] / n2) * .5); for (let i = 0; i < gd.length; i += 4) for (let c = 0; c < 3; c++) gd[i + c] = Math.max(0, Math.min(255, gd[i + c] + sh[c])); gc.putImageData(G, 0, 0); }
  gc.globalCompositeOperation = 'destination-in'; gc.filter = 'blur(4px)'; gc.drawImage(selCv, 0, 0); gc.filter = 'none';
  ctx2d(layerCv).drawImage(g, 0, 0);
}

// --- watermark removal (photo) ---
// Most watermarks are semi-transparent: pixel = a*C + (1-a)*photo, with C white (or black). Then the photo under
// the letters can be recovered exactly by reversing that blend — no invented content. Opaque marks are inpainted.
const morph = (src, w, h, k, isMax) => { const n = w * h, t = new Float32Array(n), o = new Float32Array(n);
  for (let y = 0; y < h; y++) { const row = y * w; for (let x = 0; x < w; x++) { let v = isMax ? -1e9 : 1e9; const a = Math.max(0, x - k), b = Math.min(w - 1, x + k); for (let xx = a; xx <= b; xx++) { const q = src[row + xx]; if (isMax ? q > v : q < v) v = q; } t[row + x] = v; } }
  for (let y = 0; y < h; y++) { const a = Math.max(0, y - k), b = Math.min(h - 1, y + k); for (let x = 0; x < w; x++) { let v = isMax ? -1e9 : 1e9; for (let yy = a; yy <= b; yy++) { const q = t[yy * w + x]; if (isMax ? q > v : q < v) v = q; } o[y * w + x] = v; } } return o; };
function otsuSplit(d, n) {
  const hist = new Float64Array(256); for (let i = 0; i < n; i++) hist[Math.min(255, Math.max(0, d[i] | 0))]++; let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, T = 0; for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; T = i; } }
  let mu = 0, sd = 0; for (let i = 0; i < n; i++) mu += d[i]; mu /= n; for (let i = 0; i < n; i++) sd += (d[i] - mu) ** 2; sd = Math.sqrt(sd / n) || 1;
  let f = 0, fc = 0, g = 0, gc = 0; for (let i = 0; i < n; i++) if (d[i] > T) { f += d[i]; fc++; } else { g += d[i]; gc++; }
  return { T, cover: fc / n, sep: fc && gc ? (f / fc - g / gc) / sd : 0 };
}
function dilate(m, w, h, R) { const g = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) for (let dy = -R; dy <= R; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < w && dx * dx + dy * dy <= R * R) g[yy * w + xx] = 1; } } return g; }
// analyse one box: { kind: 'unblend'|'fill'|'box', ... }
function analyseBox(srcCv, r) {
  const w = r.w, h = r.h, n = w * h, ax = ctx2d(srcCv), im = ax.getImageData(r.x, r.y, w, h), da = im.data;
  const mn = new Float32Array(n), mxx = new Float32Array(n);
  for (let i = 0; i < n; i++) { const j = i * 4; mn[i] = Math.min(da[j], da[j + 1], da[j + 2]); mxx[i] = Math.max(da[j], da[j + 1], da[j + 2]); }
  const k = Math.max(2, Math.min(20, Math.round(Math.min(w, h) / 8)));
  const op = morph(morph(mn, w, h, k, false), w, h, k, true), cl = morph(morph(mxx, w, h, k, true), w, h, k, false);
  const Dw = new Float32Array(n), Db = new Float32Array(n); for (let i = 0; i < n; i++) { Dw[i] = mn[i] - op[i]; Db[i] = cl[i] - mxx[i]; }
  const sw = otsuSplit(Dw, n), sb = otsuSplit(Db, n), white = sw.sep >= sb.sep, D = white ? Dw : Db, st = white ? sw : sb;
  if (!(st.sep > 1.6 && st.T >= 14 && st.cover > .005 && st.cover < .5)) return { kind: 'box', im };
  const core = new Uint8Array(n), ap = new Float32Array(n), al = [];
  for (let i = 0; i < n; i++) { ap[i] = white ? D[i] / Math.max(8, 255 - op[i]) : D[i] / Math.max(8, cl[i]); if (D[i] > st.T) { core[i] = 1; al.push(ap[i]); } }
  al.sort((a, b) => a - b); const alpha = al[Math.floor(al.length * .6)] || 1;
  return { kind: 'fill', sep: st.sep, white, alpha, core, ap, D, T: st.T, k, im, w, h };
}
export async function removeWatermark(layerCv, rects, precise = true, progress) {
  const W = layerCv.width, H = layerCv.height;
  const buildMask = (strict) => {
    const mask = mkCanvas(W, H), fx = ctx2d(mask); let boxes = 0, any = false, thin = 1e9;
    for (const r0 of rects) {
      const r = { x: Math.max(0, Math.floor(r0.x)), y: Math.max(0, Math.floor(r0.y)) }; r.w = Math.min(W, Math.ceil(r0.x + r0.w)) - r.x; r.h = Math.min(H, Math.ceil(r0.y + r0.h)) - r.y;
      if (r.w < 3 || r.h < 3) continue; thin = Math.min(thin, r.w, r.h);
      const A = precise ? analyseBox(layerCv, r) : { kind: 'box' };
      if (A.kind === 'box') { if (strict) continue; fx.fillStyle = '#000'; fx.fillRect(r.x, r.y, r.w, r.h); boxes++; any = true; continue; }
      const { w, h, core, k } = A, n = w * h, near = dilate(core, w, h, Math.max(2, Math.round(k * (A.sep > 2.3 ? .6 : .3))));
      const mc = mkCanvas(w, h), mcx = ctx2d(mc), id = mcx.createImageData(w, h); for (let i = 0; i < n; i++) if (near[i]) id.data[i * 4 + 3] = 255;
      mcx.putImageData(id, 0, 0); fx.drawImage(mc, r.x, r.y); any = true;
    }
    return { mask, boxes, any, thin };
  };
  const first = buildMask(false); if (!first.any) throw new Error('Обведите водяной знак рамкой');
  // watermark strips: take texture from close around (not from far objects) and work at higher resolution
  const opt = { max: 900, margin: Math.max(24, Math.round(first.thin * 1.6)) };
  await contentAwareFill(layerCv, first.mask, progress, opt);
  if (precise && !first.boxes) { const again = buildMask(true); if (again.any) await contentAwareFill(layerCv, again.mask, progress, opt); }
  return first.boxes ? 'Водяной знак убран' : 'Водяной знак убран (стёрты только буквы/логотип)';
}
