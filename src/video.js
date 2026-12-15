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
  if (f.warmth) { x.globalCompositeOperation = 'soft-light'; x.globalAlpha *= Math.abs(f.warmth) / 100 * .6; x.fillStyle = f.warmth > 0 ? '#ff9a3c' : '#3c8cff'; x.fillRect(dx, dy, dw, dh); }
  if (f.vignette) { x.globalCompositeOperation = 'source-over'; x.globalAlpha = clamp(alpha, 0, 1) * Math.abs(f.vignette) / 100; const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .3, W / 2, H / 2, Math.hypot(W, H) / 2); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, f.vignette > 0 ? '#000' : '#fff'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
  x.restore();
}
function drawText(x, tx, W, H) {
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

// ---------------- export ----------------
async function pickVideoCodec(w, hh) {
  for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f']) { try { const c = { codec, width: w, height: hh, bitrate: 8e6, framerate: P.fps }; if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, mux: 'avc' }; } catch { } }
  for (const codec of ['vp09.00.40.08', 'vp8']) { try { const c = { codec, width: w, height: hh, bitrate: 8e6, framerate: P.fps }; if ((await VideoEncoder.isConfigSupported(c)).supported) return { c, mux: codec.startsWith('vp09') ? 'vp9' : null }; } catch { } }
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
export async function exportVideo(onProgress) {
  if (busyExport) throw new Error('Экспорт уже идёт'); const total = duration(); if (total <= 0) throw new Error('Таймлайн пуст — добавьте видео или фото');
  if (typeof VideoEncoder === 'undefined') throw new Error('Это устройство не поддерживает кодирование видео (WebCodecs). Обновите Android System WebView или Chrome.');
  busyExport = true; stop();
  const W = P.w, H = P.h, fps = P.fps, vc = await pickVideoCodec(W, H); if (!vc || !vc.mux) { busyExport = false; throw new Error('Нет подходящего видеокодека на этом устройстве'); }
  const audio = await mixAudio(total), ac = audio ? await pickAudioCodec() : null;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, fastStart: 'in-memory', video: { codec: vc.mux, width: W, height: H, frameRate: fps }, ...(ac ? { audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: 48000 } } : {}) });
  let err = null;
  const venc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } }); venc.configure(vc.c);
  const cv = mkCanvas(W, H), x = ctx2d(cv), frames = Math.ceil(total * fps);
  try {
    for (let f = 0; f < frames; f++) {
      if (err) throw err;
      const time = f / fps; await syncEls(time, true); renderFrame(x, time, W, H, 1);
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
  raf = requestAnimationFrame(loop);
}
let pendingAdd = null;
function pickFiles(at) { pendingAdd = at || null; ws.querySelector('.vfile').click(); }
async function topAct(a) {
  if (a === 'close') { close(); return; }
  if (a === 'undo') { stop(); undo(); showAt(t); }
  if (a === 'redo') { stop(); redo(); showAt(t); }
  if (a === 'assist') A.openAssistant();
  if (a === 'export') doExport();
}
async function doExport() {
  try {
    A.busy('Экспорт видео… 0%');
    const blob = await exportVideo(p => A.busy('Экспорт видео… ' + Math.round(p * 100) + '%'));
    A.busy(null); await download(blob, 'PS9-video-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.mp4');
  } catch (e) { A.busy(null); console.error(e); A.toast('Экспорт не удался: ' + (e.message || e), 7000); }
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
function setPanel(p) { panel = panel === p ? null : p; renderPanel(); renderTools(); }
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
    clips: P.clips.slice().sort((a, b) => a.start - b.start).map(c => ({ id: c.id, lane: c.lane, kind: c.kind, name: c.kind === 'text' ? c.text.str : c.name, start: +c.start.toFixed(2), end: +(c.start + c.dur).toFixed(2), source_in: +c.in.toFixed(2), speed: c.speed || 1, volume: c.volume ?? 1, filter: c.filter, fit: c.fit, fade_in: c.fadeIn || 0, fade_out: c.fadeOut || 0, ...(c.text ? { text_color: c.text.color, text_size: c.text.size, text_y: c.text.y } : {}) })),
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
      case 'text': { const c = clip(id); if (!c || c.kind !== 'text') throw new Error('Это не текстовый клип'); const b = snap(); if (a.text != null) { c.text.str = String(a.text); c.name = c.text.str.slice(0, 24); } if (a.color) c.text.color = a.color; if (a.size) c.text.size = +a.size; if (a.y != null) c.text.y = clamp(+a.y, 0, 100); commit(b); msg = 'Текст изменён'; break; }
      default: throw new Error('Неизвестное действие: ' + a.action);
    }
    await showAt(t); return msg;
  },
  async addText(a) { const c = addText(String(a.text || 'Текст'), a); await showAt(c.start + .01); return 'Текстовый клип ' + c.id; },
  async format(a) { setFormat(a.aspect); await showAt(t); return 'Формат ' + P.format; },
  async seek(a) { stop(); await showAt(+a.time || 0); return 'Курсор на ' + fmt(t); },
  async addPhoto() { fromPhoto(); await showAt(t); return 'Фото из фоторедактора добавлено в конец основной дорожки'; },
  async export() { await doExport(); return 'Экспорт запущен, файл сохранится на устройство'; },
};

export function initVideo(app) {
  A = app; A.video = { active: false, open, close, agent, undo: () => undo(), redo: () => redo() };
  const row = document.querySelector('#welcome .row');
  if (row && !row.querySelector('#wVideo')) { const b = document.createElement('button'); b.className = 'btn'; b.id = 'wVideo'; b.textContent = 'Видео 🎬'; b.onclick = open; row.insertBefore(b, row.children[2] || null); }
}
