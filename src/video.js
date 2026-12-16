import { needFont } from './fonts.js';
// PhotoSiris9 — video mode: a timeline editor inside PS9 (video, photo, text and music clips; MP4 export).
// Everything works on the phone, in the Windows app and in the browser; the AI assistant controls it through A.video.agent.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { mkCanvas, ctx2d, composite } from './core.js';
import { docFromCanvas, download } from './io.js';

let A, ws, pv, pctx, tl, playing = false, t = 0, raf = 0, sel = null, zoom = 60, lastTick = 0, busyExport = false;
const $ = s => document.querySelector(s);
const h = html => { const x = document.createElement('template'); x.innerHTML = html.trim(); return x.content.firstChild; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = s => { s = Math.max(0, s); const m = Math.floor(s / 60), x = s - m * 60; return `${m}:${x.toFixed(1).padStart(4, '0')}`; };

// ---------------- project ----------------
export const LANES = [['v1', 'Видео'], ['v2', 'Наложение'], ['tx', 'Текст'], ['au', 'Музыка']];
const FORMATS = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] };
const media = new Map(); // id -> { id, kind, name, url, file, dur, w, h, thumb, el?, audio? }
let P = newProject();
function newProject() { return { format: '9:16', w: 1080, h: 1920, fps: 30, clips: [] }; }
const hist = [], redoS = [];
function snap() { return JSON.stringify(P); }
function commit(before) { hist.push(before); if (hist.length > 80) hist.shift(); redoS.length = 0; refresh(); }
function undo() { if (!hist.length) return false; redoS.push(snap()); P = JSON.parse(hist.pop()); fixSel(); refresh(); return true; }
function redo() { if (!redoS.length) return false; hist.push(snap()); P = JSON.parse(redoS.pop()); fixSel(); refresh(); return true; }
function fixSel() { if (sel && !P.clips.find(c => c.id === sel)) sel = null; }
export const duration = () => P.clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0);
const clip = id => P.clips.find(c => c.id === id);
const laneOf = c => c.lane;
const active = (time, lanes) => P.clips.filter(c => (!lanes || lanes.includes(c.lane)) && time >= c.start - 1e-6 && time < c.start + c.dur - 1e-6);
const srcTime = (c, time) => c.in + (time - c.start) * (c.speed || 1);
function laneEnd(lane) { return P.clips.filter(c => c.lane === lane).reduce((m, c) => Math.max(m, c.start + c.dur), 0); }

// ---------------- media loading ----------------
async function addMediaFile(file) {
  const kind = file.type.startsWith('video') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name) ? 'video' : file.type.startsWith('audio') || /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(file.name) ? 'audio' : 'image';
  const id = uid(), url = URL.createObjectURL(file), m = { id, kind, name: file.name, url, file };
  if (kind === 'video') {
    const v = document.createElement('video'); v.preload = 'auto'; v.muted = true; v.playsInline = true; v.src = url;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('Видео не открывается: ' + file.name)); });
    m.dur = isFinite(v.duration) ? v.duration : 10; m.w = v.videoWidth; m.h = v.videoHeight;
    try { await seekEl(v, Math.min(0.5, m.dur / 2)); m.thumb = thumbOf(v, m.w, m.h); } catch { }
  } else if (kind === 'audio') {
    const a = document.createElement('audio'); a.preload = 'auto'; a.src = url;
    await new Promise((res, rej) => { a.onloadedmetadata = res; a.onerror = () => rej(new Error('Звук не открывается: ' + file.name)); });
    m.dur = isFinite(a.duration) ? a.duration : 10;
  } else {
    const img = new Image(); img.src = url; await img.decode().catch(() => { throw new Error('Изображение не открывается: ' + file.name); });
    m.img = img; m.w = img.naturalWidth; m.h = img.naturalHeight; m.dur = 4; m.thumb = thumbOf(img, m.w, m.h);
  }
  media.set(id, m); return m;
}
function addMediaCanvas(c, name) {
  const id = uid(), url = c.toDataURL('image/png'), img = new Image(); img.src = url;
  const m = { id, kind: 'image', name, url, img, w: c.width, h: c.height, dur: 4, thumb: thumbOf(c, c.width, c.height) }; media.set(id, m); return m;
}
function thumbOf(src, w, hh) { const k = 96 / Math.max(w, hh), c = mkCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(hh * k))); ctx2d(c).drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .7); }
function seekEl(el, time) {
  return new Promise(res => {
    if (Math.abs(el.currentTime - time) < 0.01 && el.readyState >= 2) return res();
    const done = () => { el.removeEventListener('seeked', done); clearTimeout(to); res(); }, to = setTimeout(done, 1500);
    el.addEventListener('seeked', done); el.currentTime = time;
  });
}
// every visual/audio clip gets its own element, so the same file can be used by several clips
const els = new Map();
function elFor(c) {
  let e = els.get(c.id); const m = media.get(c.media);
  if (!m) return null;
  if (e && e._src === m.url) return e;
  if (m.kind === 'image') return null;
  e = document.createElement(m.kind === 'video' ? 'video' : 'audio'); e.preload = 'auto'; e.playsInline = true; e.src = m.url; e._src = m.url; e.crossOrigin = 'anonymous';
  els.set(c.id, e); return e;
}
function dropEls() { for (const [id, e] of els) if (!clip(id)) { e.pause(); e.removeAttribute('src'); e.load(); els.delete(id); } }

// ---------------- adding clips ----------------
export async function addFiles(files, at) {
  const before = snap(); let added = 0;
  for (const f of files) {
    try {
      const m = await addMediaFile(f);
      const lane = m.kind === 'audio' ? 'au' : (at && at.lane) || 'v1';
      const start = at && at.start != null ? at.start : laneEnd(lane);
      P.clips.push({ id: uid(), lane, media: m.id, name: m.name, kind: m.kind, start, in: 0, dur: m.dur, srcDur: m.kind === 'image' ? null : m.dur, speed: 1, volume: 1, fit: 'cover', filter: {}, fadeIn: 0, fadeOut: 0 });
      added++;
      if (P.clips.length === 1 && m.kind !== 'audio' && m.w && m.h) setFormat(m.w >= m.h * 1.2 ? '16:9' : m.h >= m.w * 1.2 ? '9:16' : '1:1', true);
    } catch (e) { A.toast(e.message, 5000); }
  }
  if (added) commit(before);
  return added;
}
export function addText(str, o = {}) {
  const before = snap(), c = { id: uid(), lane: 'tx', kind: 'text', name: str.slice(0, 24), start: o.start != null ? +o.start : t, dur: +o.dur || 3, in: 0, speed: 1, volume: 0,
    text: { str, color: o.color || '#ffffff', size: +o.size || 90, y: o.y != null ? +o.y : 80, bg: o.bg || '', font: o.font || 'Inter', bold: o.bold !== false }, filter: {}, fadeIn: .2, fadeOut: .2 };
  P.clips.push(c); sel = c.id; commit(before); return c;
}
function setFormat(f, quiet) { if (!FORMATS[f]) throw new Error('Формат: 9:16, 16:9, 1:1 или 4:5'); const before = snap(); P.format = f;[P.w, P.h] = FORMATS[f]; if (!quiet) commit(before); else refresh(); }

// ---------------- editing ----------------
function split(id, at) {
  const c = clip(id); if (!c) throw new Error('Нет клипа ' + id);
  if (at <= c.start + 0.05 || at >= c.start + c.dur - 0.05) throw new Error('Точка разреза должна быть внутри клипа');
  const before = snap(), d = at - c.start, n = JSON.parse(JSON.stringify(c));
  n.id = uid(); n.start = at; n.dur = c.dur - d; n.in = c.in + d * (c.speed || 1); n.fadeIn = 0; c.dur = d; c.fadeOut = 0;
  P.clips.push(n); commit(before); return n;
}
function del(id) { const before = snap(), i = P.clips.findIndex(c => c.id === id); if (i < 0) throw new Error('Нет клипа ' + id); const [c] = P.clips.splice(i, 1); closeGap(c); if (sel === id) sel = null; commit(before); dropEls(); }
function closeGap(c) { if (c.lane !== 'v1') return; for (const o of P.clips) if (o.lane === 'v1' && o.start >= c.start + c.dur - 1e-3) o.start = Math.max(0, o.start - c.dur); }
function setSpeed(id, s) {
  const c = clip(id); if (!c || c.kind === 'text' || c.kind === 'image') throw new Error('Скорость меняется только у видео и звука');
  const before = snap(), old = c.speed || 1, ns = clamp(+s, .25, 4), srcLen = c.dur * old; c.speed = ns;
  const nd = srcLen / ns, diff = nd - c.dur; c.dur = nd;
  if (c.lane === 'v1') for (const o of P.clips) if (o !== c && o.lane === 'v1' && o.start >= c.start + 1e-3) o.start += diff;
  commit(before);
}
function trim(id, o) {
  const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const before = snap();
  const maxSrc = c.srcDur;
  if (o.in != null && c.kind !== 'text' && c.kind !== 'image') { const ni = clamp(+o.in, 0, maxSrc ? maxSrc - .1 : 1e9); c.in = ni; }
  if (o.dur != null) { let nd = Math.max(.1, +o.dur); if (maxSrc) nd = Math.min(nd, (maxSrc - c.in) / (c.speed || 1)); c.dur = nd; }
  if (o.start != null) c.start = Math.max(0, +o.start);
  commit(before);
}
const FILTER_KEYS = ['brightness', 'contrast', 'saturation', 'hue', 'blur', 'grayscale', 'sepia', 'warmth', 'vignette'];
const PRESETS = {
  'Нет': {}, 'Яркий': { brightness: 8, contrast: 15, saturation: 30 }, 'Тёплый': { warmth: 35, saturation: 10 }, 'Холодный': { warmth: -35, contrast: 8 },
  'Кино': { contrast: 25, saturation: -20, vignette: 45 }, 'Ч/Б': { grayscale: 100, contrast: 20 }, 'Сепия': { sepia: 80, contrast: 5 }, 'Винтаж': { sepia: 35, saturation: -25, contrast: -10, vignette: 35 },
  'Мягкий': { brightness: 6, contrast: -15, saturation: -8 }, 'Неон': { saturation: 80, contrast: 25, hue: 15 },
};
function setFilter(id, f, replace) {
  const c = clip(id); if (!c || c.kind === 'audio') throw new Error('Фильтр применяется к видео, фото или тексту');
  const before = snap(); const nf = replace ? {} : { ...c.filter };
  for (const [k, v] of Object.entries(f || {})) if (FILTER_KEYS.includes(k)) { const n = +v; if (n) nf[k] = clamp(n, -100, k === 'blur' ? 40 : 100); else delete nf[k]; }
  c.filter = nf; commit(before);
}
function cssFilter(f) {
  if (!f) return 'none'; const a = [];
  if (f.brightness) a.push(`brightness(${1 + f.brightness / 100})`); if (f.contrast) a.push(`contrast(${1 + f.contrast / 100})`);
  if (f.saturation) a.push(`saturate(${1 + f.saturation / 100})`); if (f.hue) a.push(`hue-rotate(${f.hue * 1.8}deg)`);
  if (f.grayscale) a.push(`grayscale(${f.grayscale / 100})`); if (f.sepia) a.push(`sepia(${f.sepia / 100})`); if (f.blur) a.push(`blur(${f.blur}px)`);
  return a.length ? a.join(' ') : 'none';
}

// ---------------- rendering ----------------
function placement(c, m, W, H) {
  const sw = m.w, sh = m.h, k = c.fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh), dw = sw * k * (c.scale || 1), dh = sh * k * (c.scale || 1);
  return { dx: (W - dw) / 2 + (c.x || 0) * W / 100, dy: (H - dh) / 2 + (c.y || 0) * H / 100, dw, dh };
}
// ---------------- moving-object masks (tracked over the clip) ----------------
function rectAt(mk, st) {
  const K = mk.keys; if (!K || !K.length) return null; if (st <= K[0].t) return K[0]; if (st >= K[K.length - 1].t) return K[K.length - 1];
  let i = 1; while (i < K.length && K[i].t < st) i++; const a = K[i - 1], b = K[i], f = (st - a.t) / ((b.t - a.t) || 1);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f, h: a.h + (b.h - a.h) * f };
}
function maskEffect(x, mode, X, Y, w, h, color) {
  const cw = x.canvas.width, ch = x.canvas.height; if (w < 2 || h < 2) return;
  x.save(); x.beginPath(); x.roundRect(X, Y, w, h, Math.min(w, h) * .25); x.clip();
  if (mode === 'color') { x.fillStyle = color || '#000'; x.fillRect(X, Y, w, h); }
  else if (mode === 'blur' || mode === 'pixel') {
    const n = mode === 'blur' ? 10 : 14, s = mkCanvas(Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n))), sx = ctx2d(s);
    sx.drawImage(x.canvas, X, Y, w, h, 0, 0, s.width, s.height); x.imageSmoothingEnabled = mode === 'blur'; x.drawImage(s, X, Y, w, h); x.imageSmoothingEnabled = true;
    if (mode === 'blur') { x.filter = `blur(${Math.max(2, Math.min(w, h) / 10)}px)`; x.drawImage(s, X, Y, w, h); x.filter = 'none'; }
  } else {
    // erase: fill the hole from its surroundings (push-pull pyramid), stable from frame to frame
    const m = Math.max(w, h) * .45 + 4, bx = Math.max(0, Math.floor(X - m)), by = Math.max(0, Math.floor(Y - m)), bw = Math.min(cw, Math.ceil(X + w + m)) - bx, bh = Math.min(ch, Math.ceil(Y + h + m)) - by;
    if (bw > 2 && bh > 2) {
      const S = Math.min(1, 128 / Math.max(bw, bh)), a = mkCanvas(Math.max(2, Math.round(bw * S)), Math.max(2, Math.round(bh * S))), ax = ctx2d(a);
      ax.drawImage(x.canvas, bx, by, bw, bh, 0, 0, a.width, a.height); ax.clearRect((X - bx) * S - 1, (Y - by) * S - 1, w * S + 2, h * S + 2);
      const lv = [a]; while (lv[lv.length - 1].width > 2 || lv[lv.length - 1].height > 2) { const p = lv[lv.length - 1], q = mkCanvas(Math.max(1, p.width >> 1), Math.max(1, p.height >> 1)); ctx2d(q).drawImage(p, 0, 0, q.width, q.height); lv.push(q); }
      { // the coarsest level must be fully opaque, otherwise the hole stays see-through
        const top = lv[lv.length - 1], tx = top.getContext('2d', { willReadFrequently: true }), id = tx.getImageData(0, 0, top.width, top.height), d = id.data; let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        for (let i = 0; i < d.length; i += 4) { if (d[i + 3] === 0 && n) { d[i] = r / n; d[i + 1] = g / n; d[i + 2] = b / n; } d[i + 3] = 255; }
        tx.putImageData(id, 0, 0);
      }
      for (let i = lv.length - 2; i >= 0; i--) { const L = ctx2d(lv[i]); L.globalCompositeOperation = 'destination-over'; L.drawImage(lv[i + 1], 0, 0, lv[i].width, lv[i].height); L.globalCompositeOperation = 'source-over'; }
      x.drawImage(a, 0, 0, a.width, a.height, bx, by, bw, bh);
    }
  }
  x.restore();
}
function applyMasks(x, c, st, pl) {
  for (const mk of c.masks || []) { const r = rectAt(mk, st); if (!r) continue; const X = pl.dx + r.x * pl.dw, Y = pl.dy + r.y * pl.dh, W = r.w * pl.dw, H = r.h * pl.dh; if (mk.mode === 'wm') { const pm = pmCanvas(mk); if (pm) wmEffect(x, X, Y, W, H, pm); } else maskEffect(x, mk.mode, X, Y, W, H, mk.color); }
}
function drawClip(x, c, time, W, H, scale) {
  const m = media.get(c.media), f = c.filter || {};
  let alpha = 1; const lt = time - c.start; if (c.fadeIn && lt < c.fadeIn) alpha = lt / c.fadeIn; if (c.fadeOut && c.dur - lt < c.fadeOut) alpha = Math.min(alpha, (c.dur - lt) / c.fadeOut);
  x.save(); x.globalAlpha = clamp(alpha, 0, 1);
  if (c.kind === 'text') { drawText(x, c.text, W, H); x.restore(); return; }
  const src = m && (m.kind === 'image' ? m.img : els.get(c.id)); if (!src) { x.restore(); return; }
  const sw = m.w || src.videoWidth || src.naturalWidth, sh = m.h || src.videoHeight || src.naturalHeight; if (!sw || !sh) { x.restore(); return; }
  const k = c.fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh), dw = sw * k * (c.scale || 1), dh = sh * k * (c.scale || 1);
  const dx = (W - dw) / 2 + (c.x || 0) * W / 100, dy = (H - dh) / 2 + (c.y || 0) * H / 100;
  x.filter = cssFilter(scale !== 1 && f.blur ? { ...f, blur: f.blur * scale } : f);
  x.drawImage(src, dx, dy, dw, dh); x.filter = 'none';
  if (c.masks && c.masks.length) applyMasks(x, c, c.kind === 'video' ? srcTime(c, time) : 0, { dx, dy, dw, dh });
  if (f.warmth) { x.globalCompositeOperation = 'soft-light'; x.globalAlpha *= Math.abs(f.warmth) / 100 * .6; x.fillStyle = f.warmth > 0 ? '#ff9a3c' : '#3c8cff'; x.fillRect(dx, dy, dw, dh); }
  if (f.vignette) { x.globalCompositeOperation = 'source-over'; x.globalAlpha = clamp(alpha, 0, 1) * Math.abs(f.vignette) / 100; const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .3, W / 2, H / 2, Math.hypot(W, H) / 2); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, f.vignette > 0 ? '#000' : '#fff'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  x.restore();
}
function drawText(x, tx, W, H) {
  needFont(tx.font);
  const size = tx.size * Math.min(W, H) / 1080; x.font = `${tx.bold ? 800 : 500} ${size}px "${tx.font}", system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const lines = String(tx.str).split('\n'), lh = size * 1.2, y0 = tx.y / 100 * H - (lines.length - 1) * lh / 2;
  if (tx.bg) { const w = Math.max(...lines.map(l => x.measureText(l).width)) + size; x.fillStyle = tx.bg; x.beginPath(); x.roundRect(W / 2 - w / 2, y0 - lh / 2 - size * .15, w, lh * lines.length + size * .3, size * .3); x.fill(); }
  lines.forEach((l, i) => { const y = y0 + i * lh; x.lineWidth = size * .12; x.strokeStyle = 'rgba(0,0,0,.55)'; x.lineJoin = 'round'; if (!tx.bg) x.strokeText(l, W / 2, y); x.fillStyle = tx.color; x.fillText(l, W / 2, y); });
}
function renderFrame(x, time, W, H, scale = 1) {
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  for (const lane of ['v1', 'v2', 'tx']) for (const c of active(time, [lane])) drawClip(x, c, time, W, H, scale);
}
async function syncEls(time, exact) {
  const jobs = [];
  for (const c of P.clips) {
    if (c.kind !== 'video' && c.kind !== 'audio') continue;
    const e = elFor(c); if (!e) continue; const on = time >= c.start && time < c.start + c.dur;
    if (!on) { if (!e.paused) e.pause(); continue; }
    const st = srcTime(c, time);
    if (exact) { if (!e.paused) e.pause(); jobs.push(seekEl(e, st)); }
    else {
      e.playbackRate = c.speed || 1; e.muted = !(c.volume > 0); e.volume = clamp(c.volume ?? 1, 0, 1);
      if (Math.abs(e.currentTime - st) > 0.25) e.currentTime = st;
      if (e.paused) e.play().catch(() => { });
    }
  }
  if (jobs.length) await Promise.all(jobs);
}
let drawPending = false;
async function showAt(time) {
  t = clamp(time, 0, Math.max(duration(), 0)); paintHead();
  if (drawPending) return; drawPending = true;
  try { await syncEls(t, true); renderFrame(pctx, t, pv.width, pv.height, pv.width / P.w); } finally { drawPending = false; }
}
function loop(now) {
  raf = requestAnimationFrame(loop); if (!playing) return;
  const dt = (now - lastTick) / 1000; lastTick = now; t += dt;
  if (t >= duration()) { t = duration(); stop(); showAt(t); return; }
  syncEls(t, false); renderFrame(pctx, t, pv.width, pv.height, pv.width / P.w); paintHead();
}
function play() { if (!P.clips.length) return; if (t >= duration() - .05) t = 0; playing = true; lastTick = performance.now(); ws.querySelector('.vplay').innerHTML = ICON.pause; }
function stop() { playing = false; for (const e of els.values()) e.pause(); if (ws) ws.querySelector('.vplay').innerHTML = ICON.play; }

// ---------------- object tracking ----------------
// rect: normalized to the source frame (0..1) at source time st. Template matching on small grey frames, forward and backward.
async function trackObject(c, st, rect, onProgress) {
  const m = media.get(c.media); if (!m || m.kind !== 'video') return [{ t: 0, ...rect }];
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = m.url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Не удалось прочитать видео')); });
  const FW = 240, FH = Math.max(8, Math.round(m.h * FW / m.w)), cv = mkCanvas(FW, FH), cx = cv.getContext('2d', { willReadFrequently: true });
  const gray = async t => { await seekEl(v, t); cx.drawImage(v, 0, 0, FW, FH); const d = cx.getImageData(0, 0, FW, FH).data, g = new Float32Array(FW * FH); for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11; return g; };
  const tw = Math.max(6, Math.round(rect.w * FW)), th = Math.max(6, Math.round(rect.h * FH));
  const patch = (g, px, py) => { const p = new Float32Array(tw * th); for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) { const X = clamp(px + x, 0, FW - 1), Y = clamp(py + y, 0, FH - 1); p[y * tw + x] = g[Y * FW + X]; } return p; };
  // zero-mean normalized cross-correlation: robust to flat areas and lighting changes (higher = better)
  const zm = T => { let m = 0; for (const v of T) m += v; m /= T.length; const Z = new Float32Array(T.length); let e = 0; for (let i = 0; i < T.length; i++) { Z[i] = T[i] - m; e += Z[i] * Z[i]; } Z.e = Math.sqrt(e) || 1; return Z; };
  const score = (g, Z, px, py, step) => {
    if (px < 0 || py < 0 || px + tw > FW || py + th > FH) return Infinity;
    let si = 0, si2 = 0, st = 0, sz = 0, sz2 = 0, n = 0;
    for (let y = 0; y < th; y += step) { const row = (py + y) * FW + px, tr = y * tw; for (let x = 0; x < tw; x += step) { const v = g[row + x], z = Z[tr + x]; si += v; si2 += v * v; st += z * v; sz += z; sz2 += z * z; n++; } }
    const mi = si / n, cov = st - mi * sz, varI = si2 - si * mi, varZ = sz2 - sz * sz / n;
    return -cov / Math.sqrt((varI + n * 4) * (varZ + 1e-6)); // +n*4: flat areas never win
  };
  const search = (g, T, ox, oy) => {
    const R = Math.max(6, Math.round(Math.max(tw, th) * .5)); let best = [ox, oy], bs = Infinity;
    const Z = zm(T);
    for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) { const s = score(g, Z, ox + dx, oy + dy, 2); if (s < bs) { bs = s; best = [ox + dx, oy + dy]; } }
    const [cx0, cy0] = best; bs = Infinity;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const s = score(g, Z, cx0 + dx, cy0 + dy, 1); if (s < bs) { bs = s; best = [cx0 + dx, cy0 + dy]; } }
    return bs === Infinity ? [ox, oy] : best;
  };
  const lo = c.in, hi = Math.min(m.dur || 1e9, c.in + c.dur * (c.speed || 1)), len = hi - lo, step = clamp(len / 600, 1 / 8, 1 / 3);
  const sx = clamp(Math.round(rect.x * FW), 0, FW - tw), sy = clamp(Math.round(rect.y * FH), 0, FH - th), g0 = await gray(clamp(st, lo, hi)), T0 = patch(g0, sx, sy);
  const keys = [{ t: st, x: rect.x, y: rect.y, w: rect.w, h: rect.h }], totalSteps = Math.max(1, Math.ceil(len / step)); let done = 0;
  for (const dir of [1, -1]) {
    let T = T0, px = sx, py = sy;
    for (let t2 = st + dir * step; t2 >= lo - 1e-3 && t2 <= hi + 1e-3; t2 += dir * step) {
      const g = await gray(clamp(t2, lo, hi - .01)); [px, py] = search(g, T, px, py);
      const P = patch(g, px, py); for (let i = 0; i < T.length; i++) T[i] = T[i] * .85 + P[i] * .15;
      keys.push({ t: t2, x: px / FW, y: py / FH, w: rect.w, h: rect.h });
      if (++done % 4 === 0) { onProgress && onProgress(done / totalSteps); await new Promise(r => setTimeout(r, 0)); }
    }
  }
  v.removeAttribute('src'); v.load();
  keys.sort((a, b) => a.t - b.t);
  // light smoothing against jitter
  const sm = keys.map((k, i) => { const a = keys[Math.max(0, i - 1)], b = keys[Math.min(keys.length - 1, i + 1)]; return { ...k, x: (a.x + k.x * 2 + b.x) / 4, y: (a.y + k.y * 2 + b.y) / 4 }; });
  return sm.map(k => ({ t: +k.t.toFixed(3), x: +k.x.toFixed(4), y: +k.y.toFixed(4), w: +k.w.toFixed(4), h: +k.h.toFixed(4) }));
}

// ---------------- static watermarks (logo / text burned into every frame) ----------------
// A watermark does not move while the picture under it does: its edges survive in the average of many frames,
// the edges of the real picture average away. That gives a per-pixel mask of the watermark strokes.
const pmCache = new Map();
function pmCanvas(mk) {
  const c = pmCache.get(mk.id); if (c) return c.ready ? c : null;
  const ph = { ready: false }; pmCache.set(mk.id, ph);
  const img = new Image(); img.onload = () => { const cv = mkCanvas(img.width, img.height); ctx2d(cv).drawImage(img, 0, 0); cv.ready = true; pmCache.set(mk.id, cv); if (!playing && ws) showAt(t); }; img.src = mk.pm;
  return null;
}
function wmEffect(x, X, Y, w, h, pm) {
  const cw = x.canvas.width, ch = x.canvas.height; if (w < 2 || h < 2) return;
  const m = Math.max(w, h) * .2 + 8, bx = Math.max(0, Math.floor(X - m)), by = Math.max(0, Math.floor(Y - m)), bw = Math.min(cw, Math.ceil(X + w + m)) - bx, bh = Math.min(ch, Math.ceil(Y + h + m)) - by;
  if (bw < 3 || bh < 3) return;
  const S = Math.min(1, 360 / Math.max(bw, bh)), a = mkCanvas(Math.max(2, Math.round(bw * S)), Math.max(2, Math.round(bh * S))), ax = ctx2d(a);
  ax.drawImage(x.canvas, bx, by, bw, bh, 0, 0, a.width, a.height);
  ax.globalCompositeOperation = 'destination-out'; ax.drawImage(pm, (X - bx) * S, (Y - by) * S, w * S, h * S); ax.globalCompositeOperation = 'source-over';
  const lv = [a]; while (lv[lv.length - 1].width > 2 || lv[lv.length - 1].height > 2) { const p = lv[lv.length - 1], q = mkCanvas(Math.max(1, p.width >> 1), Math.max(1, p.height >> 1)); ctx2d(q).drawImage(p, 0, 0, q.width, q.height); lv.push(q); }
  { const top = lv[lv.length - 1], tx = top.getContext('2d', { willReadFrequently: true }), id = tx.getImageData(0, 0, top.width, top.height), d = id.data; let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] === 0 && n) { d[i] = r / n; d[i + 1] = g / n; d[i + 2] = b / n; } d[i + 3] = 255; } tx.putImageData(id, 0, 0); }
  for (let i = lv.length - 2; i >= 0; i--) { const L = ctx2d(lv[i]); L.globalCompositeOperation = 'destination-over'; L.drawImage(lv[i + 1], 0, 0, lv[i].width, lv[i].height); L.globalCompositeOperation = 'source-over'; }
  // put back only where the watermark was (soft edge), the rest of the frame stays untouched
  const o = mkCanvas(a.width, a.height), ox = ctx2d(o); ox.drawImage(a, 0, 0);
  ox.globalCompositeOperation = 'destination-in'; ox.filter = `blur(${Math.max(.6, 1.2 * S)}px)`; ox.drawImage(pm, (X - bx) * S, (Y - by) * S, w * S, h * S); ox.filter = 'none';
  x.drawImage(o, 0, 0, o.width, o.height, bx, by, bw, bh);
}
// sample frames of the clip; returns [{x,y,w,h (0..1 of source), pm (dataURL mask of that box)}]
async function detectWatermark(c, onlyRect, onProgress) {
  const m = media.get(c.media); if (!m || m.kind !== 'video') throw new Error('Автопоиск водяного знака работает на видео. На фото обведите его рамкой');
  const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.src = m.url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Не удалось прочитать видео')); });
  const FW = 360, FH = Math.max(8, Math.round(m.h * FW / m.w)), n = FW * FH, cv = mkCanvas(FW, FH), cx = cv.getContext('2d', { willReadFrequently: true });
  const lo = c.in, hi = Math.min(m.dur || 1e9, c.in + c.dur * (c.speed || 1)), N = clamp(Math.round((hi - lo) * 2), 8, 24);
  const sum = new Float32Array(n), sum2 = new Float32Array(n), sumE = new Float32Array(n), g = new Float32Array(n);
  const edges = (L, out) => { for (let y = 1; y < FH - 1; y++) for (let x = 1; x < FW - 1; x++) { const k = y * FW + x; const gx = L[k + 1 - FW] + 2 * L[k + 1] + L[k + 1 + FW] - L[k - 1 - FW] - 2 * L[k - 1] - L[k - 1 + FW], gy = L[k - 1 + FW] + 2 * L[k + FW] + L[k + 1 + FW] - L[k - 1 - FW] - 2 * L[k - FW] - L[k + 1 - FW]; out[k] = Math.hypot(gx, gy); } return out; };
  const E = new Float32Array(n);
  try {
    for (let i = 0; i < N; i++) {
      await seekEl(v, clamp(lo + (hi - lo) * (i + .5) / N, lo, hi - .02)); cx.drawImage(v, 0, 0, FW, FH);
      const d = cx.getImageData(0, 0, FW, FH).data; for (let j = 0, q = 0; j < n; j++, q += 4) { g[j] = d[q] * .3 + d[q + 1] * .59 + d[q + 2] * .11; sum[j] += g[j]; sum2[j] += g[j] * g[j]; }
      edges(g, E); for (let j = 0; j < n; j++) sumE[j] += E[j];
      onProgress && onProgress((i + 1) / N); await new Promise(r => setTimeout(r, 0));
    }
  } finally { v.removeAttribute('src'); v.load(); }
  const mean = new Float32Array(n); for (let j = 0; j < n; j++) mean[j] = sum[j] / N;
  const Em = edges(mean, new Float32Array(n));
  // a pixel belongs to a watermark edge when its edge is just as strong in the average frame as in single frames
  const cand = new Uint8Array(n); let total = 0;
  const R0 = onlyRect ? { x0: Math.floor(onlyRect.x * FW), y0: Math.floor(onlyRect.y * FH), x1: Math.ceil((onlyRect.x + onlyRect.w) * FW), y1: Math.ceil((onlyRect.y + onlyRect.h) * FH) } : null;
  const minE = onlyRect ? 24 : 48;
  for (let y = 2; y < FH - 2; y++) for (let x = 2; x < FW - 2; x++) {
    if (R0 && (x < R0.x0 || x >= R0.x1 || y < R0.y0 || y >= R0.y1)) continue;
    const k = y * FW + x, ea = sumE[k] / N; if (Em[k] > minE && Em[k] > ea * .72) { cand[k] = 1; total++; }
  }
  // grow strokes so letters are covered (outline, shadow, inner part of thick letters)
  const grow = (src, R) => { const o = new Uint8Array(n); for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) if (src[y * FW + x]) for (let dy = -R; dy <= R; dy++) { const yy = y + dy; if (yy < 0 || yy >= FH) continue; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < FW) o[yy * FW + xx] = 1; } } return o; };
  const fine = grow(cand, 2), group = grow(cand, 7);
  // connected groups -> boxes
  const lab = new Int32Array(n), boxes = []; let id = 0;
  for (let k0 = 0; k0 < n; k0++) {
    if (!group[k0] || lab[k0]) continue; id++; const st = [k0]; lab[k0] = id; let x0 = FW, y0 = FH, x1 = 0, y1 = 0, cnt = 0, strokes = 0;
    while (st.length) { const k = st.pop(), x = k % FW, y = (k / FW) | 0; cnt++; if (cand[k]) strokes++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const nk of [k - 1, k + 1, k - FW, k + FW]) if (nk >= 0 && nk < n && group[nk] && !lab[nk] && Math.abs((nk % FW) - x) <= 1) { lab[nk] = id; st.push(nk); } }
    boxes.push({ x0, y0, x1, y1, cnt, strokes });
  }
  const frameArea = n;
  let keep = boxes.filter(b => b.strokes >= (onlyRect ? 4 : 18) && (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) < frameArea * (onlyRect ? 1 : .2));
  if (!onlyRect && keep.reduce((a, b) => a + (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1), 0) > frameArea * .3)
    throw new Error('Картинка в видео почти не двигается — водяной знак не отличить от фона. Обведите его рамкой вручную');
  if (onlyRect && !keep.length) return [{ x: onlyRect.x, y: onlyRect.y, w: onlyRect.w, h: onlyRect.h, pm: null }];
  return keep.map(b => {
    const x0 = Math.max(0, b.x0 - 2), y0 = Math.max(0, b.y0 - 2), w = Math.min(FW, b.x1 + 3) - x0, h = Math.min(FH, b.y1 + 3) - y0;
    const mc = mkCanvas(w, h), mx = ctx2d(mc), idt = mx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fine[(y0 + y) * FW + x0 + x] && lab[(y0 + y) * FW + x0 + x] === boxes.indexOf(b) + 1 || fine[(y0 + y) * FW + x0 + x] && R0) idt.data[(y * w + x) * 4 + 3] = 255;
    mx.putImageData(idt, 0, 0);
    return { x: x0 / FW, y: y0 / FH, w: w / FW, h: h / FH, pm: mc.toDataURL('image/png') };
  });
}
export async function removeWatermark(clipId, outRect) {
  const c = clip(clipId); if (!c || c.kind !== 'video') throw new Error('Выберите видеоклип');
  A.busy('Ищу водяной знак… 0%');
  try {
    const rect = outRect ? (() => { const px = outRect.w * .08 + 4, py = outRect.h * .08 + 4; return outToSrc(c, { x: outRect.x - px, y: outRect.y - py, w: outRect.w + px * 2, h: outRect.h + py * 2 }); })() : null;
    const found = await detectWatermark(c, rect, f => A.busy('Ищу водяной знак… ' + Math.round(f * 100) + '%'));
    if (!found.length) throw new Error('Водяной знак не найден. Обведите его рамкой — PS9 сотрёт точно по буквам');
    const before = snap(); c.masks = c.masks || [];
    for (const f of found) c.masks.push(f.pm ? { id: uid(), mode: 'wm', pm: f.pm, keys: [{ t: 0, x: f.x, y: f.y, w: f.w, h: f.h }] } : { id: uid(), mode: 'erase', keys: [{ t: 0, x: f.x, y: f.y, w: f.w, h: f.h }] });
    commit(before); return found.length;
  } finally { A.busy(null); }
}
// output-frame rect (pixels of P.w×P.h) -> source-normalized rect for clip c
function outToSrc(c, r) {
  const m = media.get(c.media), pl = placement(c, m, P.w, P.h);
  const x0 = clamp((r.x - pl.dx) / pl.dw, 0, 1), y0 = clamp((r.y - pl.dy) / pl.dh, 0, 1), x1 = clamp((r.x + r.w - pl.dx) / pl.dw, 0, 1), y1 = clamp((r.y + r.h - pl.dy) / pl.dh, 0, 1);
  return { x: x0, y: y0, w: Math.max(.01, x1 - x0), h: Math.max(.01, y1 - y0) };
}
export async function hideObject(clipId, outRect, mode = 'erase', color) {
  const c = clip(clipId); if (!c || (c.kind !== 'video' && c.kind !== 'image')) throw new Error('Объект можно скрыть только на видео или фото');
  if (t < c.start || t >= c.start + c.dur) await showAt(c.start + .01);
  const px = outRect.w * .14 + 6, py = outRect.h * .14 + 6; outRect = { x: outRect.x - px, y: outRect.y - py, w: outRect.w + px * 2, h: outRect.h + py * 2 }; // a little margin around the object
  const st = c.kind === 'video' ? srcTime(c, t) : 0, rect = outToSrc(c, outRect);
  A.busy('Отслеживаю объект… 0%');
  try {
    const keys = await trackObject(c, st, rect, f => A.busy('Отслеживаю объект… ' + Math.round(f * 100) + '%'));
    const before = snap(); c.masks = c.masks || []; c.masks.push({ id: uid(), mode, color: color || '#000000', keys }); commit(before);
    return keys.length;
  } finally { A.busy(null); }
}

// ---------------- export ----------------
async function pickVideoCodec(w, hh, br = 8e6, fr = P.fps) {
  for (const codec of ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f']) { try { const c = { codec, width: w, height: hh, bitrate: br, framerate: fr }; if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, mux: 'avc' }; } catch { } }
  for (const codec of ['vp09.00.51.08', 'vp09.00.40.08', 'vp8']) { try { const c = { codec, width: w, height: hh, bitrate: br, framerate: fr }; if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, mux: codec.startsWith('vp09') ? 'vp9' : null }; } catch { } }
  return null;
}
async function pickAudioCodec() {
  for (const [codec, mux] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) { try { const c = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }; if ((await AudioEncoder.isConfigSupported(c)).supported) return { c, mux }; } catch { } }
  return null;
}
const audioCache = new Map();
async function decodeAudio(m) {
  if (audioCache.has(m.id)) return audioCache.get(m.id);
  let buf = null;
  try { const ab = await (m.file ? m.file.arrayBuffer() : fetch(m.url).then(r => r.arrayBuffer())); const ctx = new OfflineAudioContext(2, 48000, 48000); buf = await ctx.decodeAudioData(ab); } catch { buf = null; }
  audioCache.set(m.id, buf); return buf;
}
async function mixAudio(total) {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * 48000)), 48000); let any = false;
  for (const c of P.clips) {
    if ((c.kind !== 'video' && c.kind !== 'audio') || !(c.volume > 0)) continue;
    const m = media.get(c.media); if (!m) continue; const b = await decodeAudio(m); if (!b) continue;
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; s.playbackRate.value = c.speed || 1;
    g.gain.setValueAtTime(0, c.start); g.gain.linearRampToValueAtTime(c.volume, c.start + Math.max(.01, c.fadeIn || .01));
    g.gain.setValueAtTime(c.volume, Math.max(c.start + .02, c.start + c.dur - Math.max(.01, c.fadeOut || .01))); g.gain.linearRampToValueAtTime(0, c.start + c.dur);
    s.connect(g).connect(ctx.destination); s.start(c.start, c.in, c.dur * (c.speed || 1)); any = true;
  }
  return any ? ctx.startRendering() : null;
}
// ---- quality enhancement for upscaled export: sharpening (SVG convolution) + a little contrast/colour ----
function sharpFilter(up) {
  const id = 'ps9sharp' + up; if (!document.getElementById(id)) {
    const a = up >= 4 ? .55 : .38, k = [0, -a, 0, -a, 1 + 4 * a, -a, 0, -a, 0].map(v => +v.toFixed(3)).join(' ');
    const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    d.innerHTML = `<svg width="0" height="0"><filter id="${id}" color-interpolation-filters="sRGB"><feConvolveMatrix order="3" kernelMatrix="${k}" preserveAlpha="true" edgeMode="duplicate"/></filter></svg>`;
    document.body.appendChild(d);
  }
  return `url(#${id}) contrast(1.05) saturate(1.08)`;
}
// recommended bitrate for a size and frame rate (≈ what phone editors use)
export function recBitrate(W, H, fps) { return Math.min(60e6, Math.max(3e6, 10e6 * (W * H) / (1920 * 1080) * Math.sqrt(fps / 30))); }
async function fitEncoder(k0, fps, brMul) {
  // largest supported size not above P × k0 (encoders usually stop at 4K)
  for (let k = k0; ; k = k > 1 && k - .25 < 1 ? 1 : k - .25) {
    const W = Math.round(P.w * k / 2) * 2, H = Math.round(P.h * k / 2) * 2, br = Math.min(80e6, recBitrate(W, H, fps) * brMul);
    const vc = await pickVideoCodec(W, H, br, fps); if (vc && vc.mux) return { W, H, vc, k, br };
    if (k <= Math.min(1, k0) || k <= .25) return null;
  }
}
export async function exportVideo(onProgress, opt = {}) {
  if (busyExport) throw new Error('Экспорт уже идёт'); const total = duration(); if (total <= 0) throw new Error('Таймлайн пуст — добавьте видео или фото');
  if (typeof VideoEncoder === 'undefined') throw new Error('Это устройство не поддерживает кодирование видео (WebCodecs). Обновите Android System WebView или Chrome.');
  busyExport = true; stop();
  const k0 = +opt.k || (+opt.up || 1), fps = +opt.fps || P.fps, fit = await fitEncoder(k0, fps, +opt.brMul || 1); if (!fit) { busyExport = false; throw new Error('Нет подходящего видеокодека на этом устройстве'); }
  const { W, H, vc, k: realK } = fit; if (opt.onSize) opt.onSize(W, H, realK);
  const audio = await mixAudio(total), ac = audio ? await pickAudioCodec() : null;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', video: { codec: vc.mux, width: W, height: H, frameRate: fps }, ...(ac ? { audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: 48000 } } : {}) });
  let err = null;
  const venc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } }); venc.configure(vc.c);
  const cv = mkCanvas(W, H), x = ctx2d(cv), frames = Math.ceil(total * fps);
  const enh = opt.enhance != null ? !!opt.enhance : k0 > 1, smooth = !!opt.smooth, flt = enh ? sharpFilter(realK >= 3 ? 4 : 2) : '';
  // smooth = frame blending ("optical flow"-like): output frame = mix of this and the next rendered frame
  const raw = mkCanvas(W, H), rx = ctx2d(raw), nxt = smooth ? mkCanvas(W, H) : null, nx = nxt ? ctx2d(nxt) : null;
  for (const c of [x, rx, nx]) if (c) { c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; }
  const draw = async (cx, time) => { await syncEls(Math.min(time, Math.max(0, total - 1e-3)), true); renderFrame(cx, time, W, H, W / P.w); };
  try {
    for (let f = 0; f < frames; f++) {
      if (err) throw err;
      const time = f / fps;
      await draw(rx, time); if (smooth) await draw(nx, time + .5 / fps);
      x.filter = flt || 'none'; x.globalAlpha = 1; x.drawImage(raw, 0, 0);
      if (smooth) { x.globalAlpha = .5; x.drawImage(nxt, 0, 0); x.globalAlpha = 1; }
      x.filter = 'none';
      const vf = new VideoFrame(cv, { timestamp: Math.round(time * 1e6), duration: Math.round(1e6 / fps) });
      venc.encode(vf, { keyFrame: f % (fps * 2) === 0 }); vf.close();
      while (venc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 5));
      if (f % 5 === 0) { onProgress && onProgress(f / frames * (ac ? .9 : 1)); await new Promise(r => setTimeout(r, 0)); }
    }
    await venc.flush();
    if (ac && audio) {
      const aenc = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: e => { err = e; } }); aenc.configure(ac.c);
      const L = audio.getChannelData(0), R = audio.getChannelData(1), N = 4800;
      for (let i = 0; i < audio.length; i += N) {
        const n = Math.min(N, audio.length - i), data = new Float32Array(n * 2); data.set(L.subarray(i, i + n), 0); data.set(R.subarray(i, i + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / 48000 * 1e6), data });
        aenc.encode(ad); ad.close();
      }
      await aenc.flush(); onProgress && onProgress(1);
    }
    if (err) throw err;
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally { busyExport = false; try { venc.close(); } catch { } }
}

// ---------------- UI ----------------
const I = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICON = {
  play: I('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'), pause: I('<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>'),
  back: I('<path d="M15 5l-7 7 7 7"/>'), undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'), redo: I('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  spark: I('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  export: I('<path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/>'),
  add: I('<path d="M12 5v14M5 12h14"/>'), split: I('<path d="M12 3v18"/><path d="M5 8l4 4-4 4M19 8l-4 4 4 4"/>'), del: I('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  speed: I('<path d="M12 13l4-4"/><path d="M3.5 18a9 9 0 1117 0"/>'), vol: I('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>'),
  fx: I('<circle cx="9" cy="9" r="5"/><circle cx="15" cy="9" r="5"/><circle cx="12" cy="15" r="5"/>'), text: I('<path d="M5 6V4h14v2"/><path d="M12 4v16"/><path d="M9 20h6"/>'),
  fmt: I('<rect x="6" y="3" width="12" height="18" rx="2"/>'), dup: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>'),
  photo: I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-6-6-9 8"/>'), fade: I('<path d="M3 20L12 4l9 16"/>'), fit: I('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 12h8M12 8v8"/>'),
  obj: I('<rect x="4" y="4" width="16" height="16" rx="3" stroke-dasharray="3 2"/><path d="M9 9l6 6M15 9l-6 6"/>'),
  music: I('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
};
function build() {
  ws = h(`<section id="vws">
    <div class="vtop">
      <button class="mb" data-a="close" title="Выйти из видео">${ICON.back}</button><span class="vt">Видео</span><span class="sp"></span>
      <button class="mb" data-a="undo" title="Отменить">${ICON.undo}</button><button class="mb" data-a="redo" title="Повторить">${ICON.redo}</button>
      <button class="mb ai" data-a="assist" title="Помощник ИИ">${ICON.spark}</button>
      <button class="vexp" data-a="export">${ICON.export}<span>Экспорт</span></button>
    </div>
    <div class="vstage"><canvas class="vpv"></canvas><div class="vempty"><p>Добавьте видео, фото или музыку — они появятся на таймлайне.</p><button class="btn pri vaddb">+ Добавить медиа</button></div></div>
    <div class="vtrans"><button class="vplay">${ICON.play}</button><span class="vtime">0:00.0 / 0:00.0</span><span class="sp"></span><button class="vz" data-z="-">−</button><button class="vz" data-z="+">+</button></div>
    <div class="vtl"><div class="vlanes"></div><div class="vscroll"><div class="vinner"><div class="vruler"></div><div class="vtracks"></div><div class="vhead"></div></div></div></div>
    <div class="vpanel"></div>
    <nav class="vtools"></nav>
    <input type="file" class="vfile" multiple hidden accept="video/*,image/*,audio/*,.mp4,.mov,.webm,.mkv,.mp3,.wav,.ogg,.m4a">
  </section>`);
  document.body.appendChild(ws);
  pv = ws.querySelector('.vpv'); pctx = pv.getContext('2d'); tl = ws.querySelector('.vscroll');
  ws.querySelectorAll('.vtop [data-a]').forEach(b => b.onclick = () => topAct(b.dataset.a));
  ws.querySelector('.vplay').onclick = () => playing ? stop() : play();
  ws.querySelectorAll('.vz').forEach(b => b.onclick = () => { zoom = clamp(zoom * (b.dataset.z === '+' ? 1.5 : 1 / 1.5), 8, 400); paintTimeline(); });
  const fi = ws.querySelector('.vfile'); fi.onchange = async () => { const f = [...fi.files]; fi.value = ''; if (!f.length) return; A.busy('Загрузка медиа…'); try { await addFiles(f, pendingAdd); } finally { A.busy(null); pendingAdd = null; } };
  ws.querySelector('.vaddb').onclick = () => pickFiles();
  // timeline: tap the ruler or empty space to move the playhead
  ws.querySelector('.vruler').onpointerdown = e => { stop(); const r = ws.querySelector('.vinner').getBoundingClientRect(); const move = ev => showAt((ev.clientX - r.left) / zoom); move(e); const el = e.currentTarget; el.setPointerCapture(e.pointerId); el.onpointermove = move; el.onpointerup = () => el.onpointermove = null; };
  ws.querySelector('.vtracks').addEventListener('pointerdown', e => { if (e.target.classList.contains('vtracks') || e.target.classList.contains('vlane')) { sel = null; stop(); const r = ws.querySelector('.vinner').getBoundingClientRect(); showAt((e.clientX - r.left) / zoom); refresh(); } });
  ws.addEventListener('keydown', e => e.stopPropagation());
  new ResizeObserver(() => fitPreview()).observe(ws.querySelector('.vstage'));
  bindPreviewDraw();
  raf = requestAnimationFrame(loop);
}
let pendingAdd = null, objMode = 'erase', objRect = null;
// drawing the object frame on the preview (only while the "Скрыть объект" panel is open)
function bindPreviewDraw() {
  const st = ws.querySelector('.vstage'), box = h('<div class="vsel"></div>'); st.appendChild(box);
  pv.style.touchAction = 'none';
  pv.onpointerdown = e => {
    if (panel !== 'obj' || !sel) return; e.preventDefault(); stop();
    const r = pv.getBoundingClientRect(), k = P.w / r.width, x0 = e.clientX, y0 = e.clientY; pv.setPointerCapture(e.pointerId);
    const upd = ev => { const ax = Math.min(x0, ev.clientX), ay = Math.min(y0, ev.clientY), bx = Math.max(x0, ev.clientX), by = Math.max(y0, ev.clientY);
      objRect = { x: (clamp(ax, r.left, r.right) - r.left) * k, y: (clamp(ay, r.top, r.bottom) - r.top) * k, w: (clamp(bx, r.left, r.right) - clamp(ax, r.left, r.right)) * k, h: (clamp(by, r.top, r.bottom) - clamp(ay, r.top, r.bottom)) * k }; paintSel(); };
    pv.onpointermove = upd; pv.onpointerup = ev => { pv.onpointermove = null; upd(ev); if (objRect.w < 8 || objRect.h < 8) objRect = null; paintSel(); renderPanel(); };
  };
}
function paintSel() {
  const box = ws.querySelector('.vsel'); if (!box) return;
  if (!objRect || panel !== 'obj') { box.style.display = 'none'; return; }
  const r = pv.getBoundingClientRect(), sr = ws.querySelector('.vstage').getBoundingClientRect(), k = r.width / P.w;
  Object.assign(box.style, { display: 'block', left: (r.left - sr.left + objRect.x * k) + 'px', top: (r.top - sr.top + objRect.y * k) + 'px', width: objRect.w * k + 'px', height: objRect.h * k + 'px' });
}
function pickFiles(at) { pendingAdd = at || null; ws.querySelector('.vfile').click(); }
async function topAct(a) {
  if (a === 'close') { close(); return; }
  if (a === 'undo') { stop(); undo(); showAt(t); }
  if (a === 'redo') { stop(); redo(); showAt(t); }
  if (a === 'assist') A.openAssistant();
  if (a === 'export') doExport();
}
const RES = [[480, '480p'], [720, '720p'], [1080, '1080p'], [1440, '2K'], [2160, '4K'], [4320, '8K']];
const FPSS = [24, 25, 30, 50, 60];
let EXP = { res: 1080, fps: 30, smooth: false, enhance: true, br: 1 };
try { EXP = { ...EXP, ...JSON.parse(localStorage.getItem('ps9_vexp') || '{}') }; } catch { }
function exportSettings() {
  return new Promise(res => {
    const m = document.querySelector('#modal'); m.innerHTML = '';
    const d = document.createElement('div'); d.className = 'dlg vq';
    const base = Math.min(P.w, P.h), total = duration();
    d.innerHTML = `<div class="dh">Экспорт видео</div><div class="db">
      <div class="vqh"><b>Разрешение</b><span class="vqs r"></span></div>
      <input type="range" class="rs" min="0" max="${RES.length - 1}" step="1"><div class="vqt">${RES.map(r => `<span>${r[1]}</span>`).join('')}</div>
      <div class="vqh"><b>Частота кадров</b><span class="vqs f"></span></div>
      <input type="range" class="fs" min="0" max="${FPSS.length - 1}" step="1"><div class="vqt">${FPSS.map(f => `<span>${f}</span>`).join('')}</div>
      <label class="vqsw"><span><b>Плавность (оптический поток)</b><small>Дорисовывает промежуточные кадры — движение плавнее при 50–60 fps</small></span><input type="checkbox" class="sm"></label>
      <label class="vqsw"><span><b>✨ Улучшить качество</b><small>Резкость, контраст и сочный цвет — особенно при апскейле в 2K/4K</small></span><input type="checkbox" class="en"></label>
      <div class="vqh"><b>Битрейт</b><span class="vqs b"></span></div>
      <input type="range" class="bs" min="0" max="2" step="1"><div class="vqt"><span>Низкий</span><span>Рекомендуется</span><span>Высокий</span></div>
      <div class="vqsize"></div>
      </div><div class="df"><button class="btn cancel">Отмена</button><button class="btn pri ok">Экспорт</button></div>`;
    m.appendChild(d); m.classList.add('on');
    const q = c => d.querySelector(c), rs = q('.rs'), fs = q('.fs'), bs = q('.bs');
    rs.value = Math.max(0, RES.findIndex(r => r[0] === EXP.res)); fs.value = Math.max(0, FPSS.indexOf(EXP.fps)); bs.value = [.5, 1, 2].indexOf(EXP.br) < 0 ? 1 : [.5, 1, 2].indexOf(EXP.br);
    q('.sm').checked = EXP.smooth; q('.en').checked = EXP.enhance;
    const upd = () => {
      const [short, name] = RES[+rs.value], k = short / base, W = Math.round(P.w * k / 2) * 2, H = Math.round(P.h * k / 2) * 2, fps = FPSS[+fs.value], bm = [.5, 1, 2][+bs.value];
      q('.r').textContent = W + '×' + H + (k > 1.01 ? ' · апскейл ×' + (Math.round(k * 10) / 10) : '');
      q('.f').textContent = fps >= 50 ? 'Плавное воспроизведение' : fps + ' кадров в секунду';
      const br = Math.min(80e6, recBitrate(W, H, fps) * bm); q('.b').textContent = (br / 1e6).toFixed(0) + ' Мбит/с';
      q('.vqsize').textContent = 'Примерный размер файла: ' + Math.max(1, Math.round((br + 160000) * total / 8 / 1048576)) + ' МБ' + (k > 2.01 ? ' · 8K телефон может не потянуть — тогда возьмём максимум' : '');
      return { res: short, k, fps, smooth: q('.sm').checked, enhance: q('.en').checked, br: bm };
    };
    rs.oninput = fs.oninput = bs.oninput = upd; upd();
    const close = v => { m.classList.remove('on'); m.innerHTML = ''; res(v); };
    q('.cancel').onclick = () => close(null);
    q('.ok').onclick = () => { const v = upd(); EXP = { res: v.res, fps: v.fps, smooth: v.smooth, enhance: v.enhance, br: v.br }; localStorage.setItem('ps9_vexp', JSON.stringify(EXP)); close(v); };
  });
}
async function doExport(o) {
  if (!o) o = await exportSettings(); if (!o) return false;
  try {
    let label = o.k > 1.01 ? 'Апскейл и экспорт' : 'Экспорт видео';
    A.busy(label + '… 0%');
    const blob = await exportVideo(p => A.busy(label + '… ' + Math.round(p * 100) + '%'), { k: o.k, fps: o.fps, smooth: o.smooth, enhance: o.enhance, brMul: o.br, onSize: (W, H, k) => { label = 'Экспорт ' + W + '×' + H + ' ' + (o.fps || P.fps) + ' fps'; if (k < o.k - .01) A.toast('Телефон поддерживает максимум ' + W + '×' + H + ' — экспортирую в этом размере', 5000); } });
    A.busy(null); await download(blob, 'PS9-video-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.mp4'); return true;
  } catch (e) { A.busy(null); console.error(e); A.toast('Экспорт не удался: ' + (e.message || e), 7000); return false; }
}
function fitPreview() {
  const st = ws.querySelector('.vstage'), W = st.clientWidth - 16, H = st.clientHeight - 16; if (W <= 0 || H <= 0) return;
  const k = Math.min(W / P.w, H / P.h), dpr = devicePixelRatio || 1;
  pv.style.width = Math.round(P.w * k) + 'px'; pv.style.height = Math.round(P.h * k) + 'px';
  pv.width = Math.max(2, Math.round(P.w * k * dpr)); pv.height = Math.max(2, Math.round(P.h * k * dpr));
  showAt(t);
}
function paintHead() {
  if (!ws) return; ws.querySelector('.vhead').style.left = t * zoom + 'px';
  ws.querySelector('.vtime').textContent = fmt(t) + ' / ' + fmt(duration());
  if (playing) { const sc = tl, x = t * zoom; if (x > sc.scrollLeft + sc.clientWidth - 40 || x < sc.scrollLeft) sc.scrollLeft = x - 40; }
}
function paintTimeline() {
  const total = Math.max(duration() + 5, tl.clientWidth / zoom), inner = ws.querySelector('.vinner'), ruler = ws.querySelector('.vruler'), tracks = ws.querySelector('.vtracks');
  inner.style.width = total * zoom + 'px';
  const step = zoom > 120 ? 0.5 : zoom > 40 ? 1 : zoom > 15 ? 5 : 10; let rh = '';
  for (let s = 0; s <= total; s += step) rh += `<span style="left:${s * zoom}px">${s % (step * 2) === 0 ? fmt(s).replace(/\.0$/, '') : ''}</span>`;
  ruler.innerHTML = rh;
  ws.querySelector('.vlanes').innerHTML = LANES.map(([k, n]) => `<div class="vln" data-l="${k}">${n}</div>`).join('');
  tracks.innerHTML = LANES.map(([k]) => `<div class="vlane" data-l="${k}"></div>`).join('');
  for (const c of P.clips) {
    const lane = tracks.querySelector(`.vlane[data-l="${c.lane}"]`); if (!lane) continue; const m = media.get(c.media);
    const el = h(`<div class="vclip k-${c.kind} ${c.id === sel ? 'sel' : ''}" style="left:${c.start * zoom}px;width:${Math.max(6, c.dur * zoom)}px">
      ${m && m.thumb ? `<i style="background-image:url(${m.thumb})"></i>` : ''}<b>${esc(c.kind === 'text' ? c.text.str : c.name)}</b>${(c.speed || 1) !== 1 ? `<em>${c.speed}×</em>` : ''}
      <s class="hl"></s><s class="hr"></s></div>`);
    el.dataset.id = c.id; lane.appendChild(el); bindClip(el, c);
  }
  paintHead();
}
function bindClip(el, c) {
  el.onpointerdown = e => {
    e.stopPropagation(); stop(); const part = e.target.classList.contains('hl') ? 'l' : e.target.classList.contains('hr') ? 'r' : 'm';
    const before = snap(), x0 = e.clientX, y0 = e.clientY, o = { start: c.start, dur: c.dur, in: c.in }; let moved = false;
    if (sel !== c.id) { sel = c.id; renderPanel(); ws.querySelectorAll('.vclip').forEach(x => x.classList.toggle('sel', x.dataset.id === c.id)); }
    el.setPointerCapture(e.pointerId);
    el.onpointermove = ev => {
      const dx = (ev.clientX - x0) / zoom; if (!moved && Math.abs(ev.clientX - x0) < 4 && Math.abs(ev.clientY - y0) < 6) return; moved = true;
      if (part === 'm') {
        c.start = Math.max(0, o.start + dx);
        const ln = document.elementsFromPoint(ev.clientX, ev.clientY).find(n => n.classList && n.classList.contains('vlane'));
        if (ln) { const L = ln.dataset.l, ok = c.kind === 'text' ? L === 'tx' : c.kind === 'audio' ? L === 'au' : (L === 'v1' || L === 'v2'); if (ok && L !== c.lane) { c.lane = L; ln.appendChild(el); } }
        el.style.left = c.start * zoom + 'px';
      } else if (part === 'l') {
        const sp = c.speed || 1, minD = 0.1; let d = clamp(dx, -o.start, o.dur - minD);
        if (c.kind === 'video' || c.kind === 'audio') d = Math.max(d, -o.in / sp);
        c.start = o.start + d; c.dur = o.dur - d; if (c.kind === 'video' || c.kind === 'audio') c.in = o.in + d * sp;
        el.style.left = c.start * zoom + 'px'; el.style.width = c.dur * zoom + 'px';
      } else {
        let nd = Math.max(.1, o.dur + dx); if (c.srcDur) nd = Math.min(nd, (c.srcDur - c.in) / (c.speed || 1)); c.dur = nd; el.style.width = c.dur * zoom + 'px';
      }
      showAt(part === 'r' ? c.start + c.dur - .01 : part === 'l' ? c.start : t);
    };
    el.onpointerup = () => { el.onpointermove = null; if (moved) { hist.push(before); redoS.length = 0; } refresh(); };
  };
}
function refresh() { if (!ws) return; dropEls(); paintTimeline(); renderPanel(); renderTools(); ws.querySelector('.vempty').style.display = P.clips.length ? 'none' : ''; fitPreview(); }

// bottom tools: global when nothing is selected, clip tools when a clip is selected
let panel = null;
function renderTools() {
  const n = ws.querySelector('.vtools'), c = sel && clip(sel);
  const items = c ? [
    ['split', 'Разрезать', ICON.split, () => run(() => split(c.id, t))],
    ...(c.kind === 'video' || c.kind === 'audio' ? [['speed', 'Скорость', ICON.speed, () => setPanel('speed')], ['vol', 'Громкость', ICON.vol, () => setPanel('vol')]] : []),
    ...(c.kind !== 'audio' ? [['fx', 'Фильтры', ICON.fx, () => setPanel('fx')]] : []),
    ...(c.kind === 'text' ? [['text', 'Текст', ICON.text, () => setPanel('text')]] : []),
    ...(c.kind === 'video' || c.kind === 'image' ? [['fit', c.fit === 'contain' ? 'Вписать' : 'Заполнить', ICON.fit, () => run(() => { const b = snap(); c.fit = c.fit === 'contain' ? 'cover' : 'contain'; commit(b); })]] : []),
    ...(c.kind === 'video' || c.kind === 'image' ? [['obj', 'Убрать / скрыть', ICON.obj, () => setPanel('obj')]] : []),
    ['fade', 'Затухание', ICON.fade, () => setPanel('fade')],
    ['dup', 'Копия', ICON.dup, () => run(() => { const b = snap(), n2 = JSON.parse(JSON.stringify(c)); n2.id = uid(); n2.start = c.start + c.dur; if (c.lane === 'v1') for (const o of P.clips) if (o.lane === 'v1' && o.start >= c.start + c.dur - 1e-3) o.start += c.dur; P.clips.push(n2); sel = n2.id; commit(b); })],
    ['del', 'Удалить', ICON.del, () => run(() => del(c.id))],
  ] : [
    ['add', 'Медиа', ICON.add, () => pickFiles()],
    ['music', 'Музыка', ICON.music, () => pickFiles({ lane: 'au', start: t })],
    ['text', 'Текст', ICON.text, () => { sel = null; setPanel('newtext'); }],
    ['photo', 'Фото из PS9', ICON.photo, () => run(() => fromPhoto())],
    ['frame', 'Кадр в PS9', ICON.photo, () => run(() => frameToPhoto())],
    ['fmt', 'Формат ' + P.format, ICON.fmt, () => setPanel('fmt')],
  ];
  n.innerHTML = ''; for (const [k, label, icon, fn] of items) { const b = h(`<button class="${panel === k ? 'on' : ''}">${icon}<span>${esc(label)}</span></button>`); b.onclick = fn; n.appendChild(b); }
}
function run(fn) { try { stop(); fn(); showAt(t); } catch (e) { A.toast(e.message, 4000); } }
function setPanel(p) { panel = panel === p ? null : p; if (panel !== 'obj') objRect = null; paintSel(); renderPanel(); renderTools(); }
function slider(label, min, max, step, val, on, done) {
  const w = h(`<div class="mslider"><span class="lb">${esc(label)}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}"><span class="vv">${val}</span></div>`);
  const r = w.querySelector('input'), vv = w.querySelector('.vv'); r.oninput = () => { vv.textContent = r.value; on(+r.value); }; r.onchange = () => done && done(+r.value); return w;
}
function renderPanel() {
  const p = ws.querySelector('.vpanel'); p.innerHTML = ''; const c = sel && clip(sel);
  if (panel && panel !== 'newtext' && panel !== 'fmt' && !c) panel = null;
  if (c && (panel === 'newtext' || panel === 'fmt')) panel = null;
  p.classList.toggle('on', !!panel); if (!panel) return;
  if (panel === 'speed' && c) { p.appendChild(slider('Скорость ×', .25, 4, .25, c.speed || 1, () => { }, v => run(() => setSpeed(c.id, v)))); }
  else if (panel === 'vol' && c) { const b = snap(); p.appendChild(slider('Громкость %', 0, 200, 5, Math.round((c.volume ?? 1) * 100), v => { c.volume = v / 100; }, () => { hist.push(b); redoS.length = 0; })); }
  else if (panel === 'fade' && c) { const b = snap(); p.appendChild(slider('Появление, с', 0, 3, .1, c.fadeIn || 0, v => { c.fadeIn = v; showAt(t); }, () => hist.push(b))); p.appendChild(slider('Исчезание, с', 0, 3, .1, c.fadeOut || 0, v => { c.fadeOut = v; showAt(t); }, () => hist.push(b))); }
  else if (panel === 'fx' && c) {
    const row = h('<div class="mchips"></div>');
    for (const [n, f] of Object.entries(PRESETS)) { const b = h(`<button>${esc(n)}</button>`); b.onclick = () => run(() => setFilter(c.id, f, true)); row.appendChild(b); }
    p.appendChild(row);
    for (const [k, n, mn, mx] of [['brightness', 'Яркость', -100, 100], ['contrast', 'Контраст', -100, 100], ['saturation', 'Насыщенность', -100, 100], ['warmth', 'Тепло', -100, 100], ['vignette', 'Виньетка', 0, 100], ['blur', 'Размытие', 0, 40]]) {
      const b = snap(); p.appendChild(slider(n, mn, mx, 1, c.filter[k] || 0, v => { if (v) c.filter[k] = v; else delete c.filter[k]; showAt(t); }, () => { hist.push(b); redoS.length = 0; }));
    }
  }
  else if (panel === 'text' && c && c.kind === 'text') {
    const row = h(`<div class="mtext"><input type="text" value="${esc(c.text.str)}"><button class="mok">OK</button></div>`), inp = row.querySelector('input');
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') row.querySelector('.mok').click(); };
    row.querySelector('.mok').onclick = () => run(() => { const b = snap(); c.text.str = inp.value || ' '; c.name = c.text.str.slice(0, 24); commit(b); });
    p.appendChild(row);
    const cw = h('<div class="mcolors"></div>'); for (const col of ['#ffffff', '#000000', '#ffe14d', '#ff3b5c', '#3ecf8e', '#22d3ee', '#7c5cff']) { const b = h(`<button style="background:${col}"></button>`); b.onclick = () => run(() => { const bb = snap(); c.text.color = col; commit(bb); }); cw.appendChild(b); }
    const bgb = h(`<button style="background:linear-gradient(45deg,#000 50%,#fff 50%)" title="Плашка"></button>`); bgb.onclick = () => run(() => { const bb = snap(); c.text.bg = c.text.bg ? '' : 'rgba(0,0,0,.6)'; commit(bb); }); cw.appendChild(bgb);
    p.appendChild(cw);
    const b = snap(); p.appendChild(slider('Размер', 30, 240, 2, c.text.size, v => { c.text.size = v; showAt(t); }, () => hist.push(b)));
    p.appendChild(slider('Высота %', 5, 95, 1, c.text.y, v => { c.text.y = v; showAt(t); }, () => hist.push(b)));
  }
  else if (panel === 'newtext') {
    const row = h(`<div class="mtext"><input type="text" placeholder="Текст на видео"><button class="mok">Добавить</button></div>`), inp = row.querySelector('input');
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') row.querySelector('.mok').click(); };
    row.querySelector('.mok').onclick = () => { if (!inp.value.trim()) return inp.focus(); run(() => { addText(inp.value.trim()); panel = 'text'; }); };
    p.appendChild(row); setTimeout(() => inp.focus(), 30);
  }
  else if (panel === 'obj' && c) {
    const auto = h('<div class="mtext"><button class="mok">✨ Убрать водяной знак автоматически</button></div>');
    auto.querySelector('.mok').onclick = async () => { try { stop(); const n = await removeWatermark(c.id, null); A.toast('Готово: убрано водяных знаков — ' + n + '. Проверьте разные моменты видео', 4000); await showAt(t); } catch (e) { A.toast(e.message, 6000); } renderPanel(); };
    if (c.kind === 'video') p.appendChild(auto);
    const modes = (c.kind === 'video' ? [['wm', 'Водяной знак']] : []).concat([['erase', 'Стереть'], ['blur', 'Размыть'], ['pixel', 'Пиксели'], ['color', 'Закрасить']]);
    const row = h('<div class="mchips"></div>');
    for (const [k, n] of modes) { const b = h(`<button class="${objMode === k ? 'on' : ''}">${n}</button>`); b.onclick = () => { objMode = k; renderPanel(); }; row.appendChild(b); }
    p.appendChild(row);
    p.appendChild(h(`<div class="mhint">${objMode === 'wm' ? (objRect ? 'Рамка готова. PS9 найдёт буквы/логотип внутри неё и сотрёт их во всём клипе.' : 'Обведите пальцем водяной знак (неподвижную надпись или логотип). Или нажмите автоматический поиск выше.') : objRect ? 'Рамка готова. Нажмите «Отследить» — PS9 найдёт объект во всех кадрах клипа.' : 'Обведите пальцем на кадре то, что нужно скрыть (надпись, логотип, лицо). Объект может двигаться — PS9 будет следить за ним.'}</div>`));
    const go = h(`<div class="mtext"><button class="mok" ${objRect ? '' : 'disabled'}>${objMode === 'wm' ? 'Убрать водяной знак' : 'Отследить и ' + (objMode === 'erase' ? 'стереть' : objMode === 'blur' ? 'размыть' : objMode === 'pixel' ? 'пикселизировать' : 'закрасить')}</button></div>`);
    go.querySelector('.mok').onclick = async () => { const r = objRect; objRect = null; paintSel(); try { stop(); if (objMode === 'wm') { await removeWatermark(c.id, r); A.toast('Водяной знак убран во всём клипе', 3500); await showAt(t); renderPanel(); return; } const n = await hideObject(c.id, r, objMode); A.toast('Готово: объект отслежен в ' + n + ' точках'); await showAt(t); } catch (e) { A.toast(e.message, 5000); } renderPanel(); };
    p.appendChild(go);
    if ((c.masks || []).length) {
      const list = h('<div class="mchips"></div>');
      c.masks.forEach((mk, i) => { const b = h(`<button>✕ Объект ${i + 1} (${({ erase: 'стёрт', blur: 'размыт', pixel: 'пиксели', color: 'закрашен', wm: 'водяной знак' })[mk.mode]})</button>`); b.onclick = () => run(() => { const bb = snap(); c.masks.splice(i, 1); commit(bb); }); list.appendChild(b); });
      p.appendChild(list);
    }
  }
  else if (panel === 'fmt') {
    const row = h('<div class="mchips"></div>');
    for (const f of Object.keys(FORMATS)) { const b = h(`<button class="${P.format === f ? 'on' : ''}">${f}</button>`); b.onclick = () => run(() => { setFormat(f); panel = null; }); row.appendChild(b); }
    p.appendChild(row);
  } else p.classList.remove('on');
}
function fromPhoto() { const d = A.doc; if (!d) throw new Error('В фоторедакторе нет открытого фото'); const m = addMediaCanvas(composite(d), d.name || 'Фото'); const b = snap(); P.clips.push({ id: uid(), lane: 'v1', media: m.id, name: m.name, kind: 'image', start: laneEnd('v1'), in: 0, dur: 4, srcDur: null, speed: 1, volume: 0, fit: 'cover', filter: {}, fadeIn: 0, fadeOut: 0 }); commit(b); }
async function frameToPhoto() { const c = mkCanvas(P.w, P.h); await syncEls(t, true); renderFrame(ctx2d(c), t, P.w, P.h, 1); close(); A.addDoc(docFromCanvas(c, 'Кадр ' + fmt(t))); A.toast('Кадр открыт в фоторедакторе'); }

// ---------------- open / close ----------------
export function open() {
  if (!ws) build();
  document.body.classList.add('vmode'); ws.classList.add('on'); A.video.active = true;
  refresh(); setTimeout(fitPreview, 50);
}
export function close() { stop(); document.body.classList.remove('vmode'); if (ws) ws.classList.remove('on'); A.video.active = false; }

// ---------------- AI assistant interface ----------------
function state() {
  return {
    format: P.format, width: P.w, height: P.h, duration: +duration().toFixed(2), playhead: +t.toFixed(2), selected_clip: sel,
    lanes: { v1: 'основное видео (клипы идут подряд)', v2: 'наложение поверх', tx: 'текст', au: 'музыка/звук' },
    clips: P.clips.slice().sort((a, b) => a.start - b.start).map(c => ({ id: c.id, lane: c.lane, kind: c.kind, name: c.kind === 'text' ? c.text.str : c.name, start: +c.start.toFixed(2), end: +(c.start + c.dur).toFixed(2), source_in: +c.in.toFixed(2), speed: c.speed || 1, volume: c.volume ?? 1, filter: c.filter, fit: c.fit, fade_in: c.fadeIn || 0, fade_out: c.fadeOut || 0, hidden_objects: (c.masks || []).length, ...(c.text ? { text_color: c.text.color, text_size: c.text.size, text_y: c.text.y } : {}) })),
  };
}
async function frameJpeg(time) {
  if (time != null) { stop(); await showAt(+time); }
  const k = Math.min(1, 768 / Math.max(P.w, P.h)), c = mkCanvas(Math.round(P.w * k), Math.round(P.h * k)); await syncEls(t, true); renderFrame(ctx2d(c), t, c.width, c.height, k);
  return c.toDataURL('image/jpeg', .8).split(',')[1];
}
const agent = {
  state, frameJpeg, FILTER_KEYS, PRESETS: Object.keys(PRESETS),
  async edit(a) {
    stop(); const id = a.clip_id; let msg = '';
    switch (a.action) {
      case 'split': { const n = split(id, a.at != null ? +a.at : t); msg = `Разрезано, новый клип ${n.id}`; break; }
      case 'delete': del(id); msg = 'Клип удалён'; break;
      case 'move': { const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const b = snap(); if (a.start != null) c.start = Math.max(0, +a.start); if (a.lane) { const L = a.lane, ok = c.kind === 'text' ? L === 'tx' : c.kind === 'audio' ? L === 'au' : (L === 'v1' || L === 'v2'); if (!ok) throw new Error('Этот клип нельзя положить на дорожку ' + L); c.lane = L; } commit(b); msg = 'Клип перемещён'; break; }
      case 'trim': trim(id, { start: a.start, dur: a.duration, in: a.source_in }); msg = 'Клип обрезан'; break;
      case 'speed': setSpeed(id, a.value); msg = 'Скорость ' + clamp(+a.value, .25, 4) + '×'; break;
      case 'volume': { const c = clip(id); if (!c || c.kind === 'image' || c.kind === 'text') throw new Error('Громкость есть только у видео и звука'); const b = snap(); c.volume = clamp(+a.value / 100, 0, 2); commit(b); msg = 'Громкость ' + Math.round(c.volume * 100) + '%'; break; }
      case 'filter': { const f = a.preset ? PRESETS[a.preset] : a.filter; if (!f) throw new Error('Укажите preset или filter'); setFilter(id, f, !!a.preset); msg = 'Фильтр применён'; break; }
      case 'fade': { const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const b = snap(); if (a.fade_in != null) c.fadeIn = clamp(+a.fade_in, 0, c.dur / 2); if (a.fade_out != null) c.fadeOut = clamp(+a.fade_out, 0, c.dur / 2); commit(b); msg = 'Затухание задано'; break; }
      case 'fit': { const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const b = snap(); c.fit = a.value === 'contain' ? 'contain' : 'cover'; commit(b); msg = 'Заполнение: ' + c.fit; break; }
      case 'duplicate': { const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const b = snap(), n = JSON.parse(JSON.stringify(c)); n.id = uid(); n.start = c.start + c.dur; P.clips.push(n); commit(b); msg = 'Копия ' + n.id; break; }
      case 'hide_object': {
        let c = id ? clip(id) : null; if (!c) c = active(t, ['v2', 'v1']).find(x => x.kind === 'video' || x.kind === 'image'); if (!c) throw new Error('Под курсором нет видео — укажите clip_id или поставьте курсор на кадр с объектом');
        const r = { x: (+a.x || 0) / 100 * P.w, y: (+a.y || 0) / 100 * P.h, w: (+a.w || 10) / 100 * P.w, h: (+a.h || 10) / 100 * P.h };
        const n = await hideObject(c.id, r, ['erase', 'blur', 'pixel', 'color'].includes(a.mode) ? a.mode : 'erase', a.color); msg = `Объект отслежен в ${n} точках и скрыт (${a.mode || 'erase'})`; break; }
      case 'remove_watermark': { let c = id ? clip(id) : null; if (!c) c = active(t, ['v2', 'v1']).find(x => x.kind === 'video'); if (!c) throw new Error('Под курсором нет видео'); const r = a.w ? { x: a.x / 100 * P.w, y: a.y / 100 * P.h, w: a.w / 100 * P.w, h: a.h / 100 * P.h } : null; const n = await removeWatermark(c.id, r); msg = 'Убрано водяных знаков: ' + n; break; }
      case 'remove_masks': { const c = clip(id); if (!c) throw new Error('Нет клипа ' + id); const b = snap(); c.masks = []; commit(b); msg = 'Все скрытия объектов с клипа сняты'; break; }
      case 'text': { const c = clip(id); if (!c || c.kind !== 'text') throw new Error('Это не текстовый клип'); const b = snap(); if (a.text != null) { c.text.str = String(a.text); c.name = c.text.str.slice(0, 24); } if (a.color) c.text.color = a.color; if (a.size) c.text.size = +a.size; if (a.y != null) c.text.y = clamp(+a.y, 0, 100); commit(b); msg = 'Текст изменён'; break; }
      default: throw new Error('Неизвестное действие: ' + a.action);
    }
    await showAt(t); return msg;
  },
  async addText(a) { const c = addText(String(a.text || 'Текст'), a); await showAt(c.start + .01); return 'Текстовый клип ' + c.id; },
  async format(a) { setFormat(a.aspect); await showAt(t); return 'Формат ' + P.format; },
  async seek(a) { stop(); await showAt(+a.time || 0); return 'Курсор на ' + fmt(t); },
  async addPhoto() { fromPhoto(); await showAt(t); return 'Фото из фоторедактора добавлено в конец основной дорожки'; },
  async export(a = {}) {
    const up = [1, 2, 4].includes(+a.upscale) ? +a.upscale : 1, fps = [24, 25, 30, 50, 60].includes(+a.fps) ? +a.fps : P.fps;
    const ok = await doExport({ k: up, fps, smooth: !!a.smooth || (fps > P.fps), enhance: up > 1 || !!a.enhance, br: 1 });
    return ok ? 'Экспорт ' + (up > 1 ? 'с апскейлом ×' + up + ' ' : '') + fps + ' fps завершён, файл сохранён на устройство' : 'Экспорт не удался';
  },
};

export function initVideo(app) {
  A = app; A.video = { active: false, open, close, agent, redraw: () => { if (A.video.active) showAt(t); }, undo: () => undo(), redo: () => redo() };
  const row = document.querySelector('#welcome .row');
  if (row && !row.querySelector('#wVideo')) { const b = document.createElement('button'); b.className = 'btn'; b.id = 'wVideo'; b.textContent = 'Видео 🎬'; b.onclick = open; row.insertBefore(b, row.children[2] || null); }
}
