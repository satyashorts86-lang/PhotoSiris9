// PhotoSiris9 — tools
import { mkCanvas, ctx2d, cloneCanvas, applySelOp, selChanged, selBounds, composite, hasSel, Layer } from './core.js';
import { hex2rgb, rgb2hsl, hsl2rgb } from './adjust.js';
import { gblur, unsharp } from './fx.js';
import { contentAwareFill, subjectMask, removeWatermark } from './ai.js';
import { renderText, textBox, shapePath, pathToCanvasPath } from './render.js';

let A = null; export function bindApp(app) { A = app; }
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- brush tip ----------
const tipCache = new Map();
export function brushTip(size, hard, color) {
  const key = size + ':' + hard + ':' + color; if (tipCache.has(key)) return tipCache.get(key);
  const s = Math.max(1, Math.ceil(size)), c = mkCanvas(s + 2, s + 2), x = ctx2d(c), r = s / 2, cx = (s + 2) / 2;
  const g = x.createRadialGradient(cx, cx, 0, cx, cx, r);
  const [R, G, B] = hex2rgb(color);
  g.addColorStop(0, `rgba(${R},${G},${B},1)`); g.addColorStop(Math.min(.999, Math.max(0, hard)), `rgba(${R},${G},${B},1)`); g.addColorStop(1, `rgba(${R},${G},${B},0)`);
  x.fillStyle = g; x.beginPath(); x.arc(cx, cx, r, 0, Math.PI * 2); x.fill();
  if (tipCache.size > 60) tipCache.clear(); tipCache.set(key, c); return c;
}
function falloff(d, r, hard) { if (d >= r) return 0; const t = d / r; if (t <= hard) return 1; return 1 - (t - hard) / (1 - hard + 1e-6); }

// ---------- generic stroke engine ----------
class Stroke {
  constructor(opts) { this.o = opts; this.last = null; this.acc = 0; }
  path(p, dab) {
    const o = this.o;
    if (!this.last) { dab(p); this.last = p; return; }
    const d = dist(p, this.last), step = Math.max(1, (o.size * (p.pr ?? 1)) * (o.spacing ?? .12));
    let t = step - this.acc;
    while (t <= d) { const k = t / d; dab({ x: this.last.x + (p.x - this.last.x) * k, y: this.last.y + (p.y - this.last.y) * k, pr: (this.last.pr ?? 1) + ((p.pr ?? 1) - (this.last.pr ?? 1)) * k }); t += step; }
    this.acc = d - (t - step); this.last = p;
  }
}

function pressureOf(e) { return e.pointerType === 'pen' ? Math.max(.05, e.pressure || .5) : 1; }

// target of painting: layer pixels, layer mask, or quick-mask selection
function paintTarget() {
  const d = A.doc, L = d.act;
  if (A.quickMask) { if (!d.sel) { d.sel = mkCanvas(d.w, d.h); } return { cv: d.sel, kind: 'sel' }; }
  if (!L) return null;
  if (L.editMask && L.mask) return { cv: L.mask, kind: 'mask', L };
  if (L.type !== 'raster') { A.toast('Этот слой нужно растрировать (Слои → Растрировать)'); return null; }
  if (L.locked) { A.toast('Слой заблокирован'); return null; }
  return { cv: L.canvas, kind: 'layer', L };
}

// brush family: brush, pencil, eraser, clone, heal, spotheal, mixer
function makePaintTool(id, ru, key, icon, mode) {
  return {
    id, ru, key, icon, opts: ['size', 'hard', 'opacity', 'flow', 'blend', 'pressure'].concat(mode === 'clone' || mode === 'heal' ? ['aligned', 'sample'] : []).concat(mode === 'spot' ? [] : []),
    cursor: 'brush',
    down(p, e) {
      const T = paintTarget(); if (!T) return;
      const o = A.opts;
      if ((mode === 'clone' || mode === 'heal') && e.altKey) { this.src = { x: p.x, y: p.y }; this.off = null; A.toast('Источник клонирования установлен'); return; }
      if ((mode === 'clone' || mode === 'heal') && !this.src) { A.toast('Alt + клик — выберите источник клонирования'); return; }
      this.T = T; this.before = A.snapshot(); this.backup = cloneCanvas(T.cv);
      this.buf = mkCanvas(T.cv.width, T.cv.height); this.bx = ctx2d(this.buf);
      this.stroke = new Stroke({ size: o.size, spacing: mode === 'pencil' ? .05 : .1 });
      this.bbox = [1e9, 1e9, -1e9, -1e9];
      if (mode === 'clone' || mode === 'heal') {
        if (!this.off || !o.aligned) this.off = { x: this.src.x - p.x, y: this.src.y - p.y };
        this.srcCv = o.sample === 'all' ? composite(A.doc) : cloneCanvas(T.cv);
      }
      this.move(p, e);
    },
    move(p, e) {
      if (!this.T) return; const o = A.opts, pr = o.pressure ? pressureOf(e) : 1;
      let color = A.fg;
      if (this.T.kind !== 'layer') color = '#000';
      this.stroke.path({ x: p.x, y: p.y, pr }, q => {
        const sz = Math.max(1, o.size * (o.pressure ? q.pr : 1)), r = sz / 2;
        this.bbox[0] = Math.min(this.bbox[0], q.x - r); this.bbox[1] = Math.min(this.bbox[1], q.y - r); this.bbox[2] = Math.max(this.bbox[2], q.x + r); this.bbox[3] = Math.max(this.bbox[3], q.y + r);
        this.bx.globalAlpha = o.flow / 100;
        if (mode === 'pencil') { this.bx.fillStyle = color; this.bx.globalAlpha = 1; this.bx.fillRect(Math.round(q.x - r), Math.round(q.y - r), Math.max(1, Math.round(sz)), Math.max(1, Math.round(sz))); return; }
        if (mode === 'clone' || mode === 'heal') {
          const s = Math.ceil(sz) + 2, t = mkCanvas(s, s), tc = ctx2d(t);
          tc.drawImage(this.srcCv, q.x + this.off.x - s / 2, q.y + this.off.y - s / 2, s, s, 0, 0, s, s);
          tc.globalCompositeOperation = 'destination-in'; tc.drawImage(brushTip(sz, o.hard / 100, '#000000'), 0, 0, s, s);
          this.bx.drawImage(t, q.x - s / 2, q.y - s / 2); return;
        }
        const tip = brushTip(sz, mode === 'spot' ? .5 : o.hard / 100, mode === 'spot' ? '#ff2a55' : color);
        this.bx.drawImage(tip, q.x - tip.width / 2, q.y - tip.height / 2);
      });
      this.apply(false);
    },
    apply(final) {
      const T = this.T, o = A.opts, c = ctx2d(T.cv), d = A.doc;
      c.clearRect(0, 0, T.cv.width, T.cv.height); c.drawImage(this.backup, 0, 0);
      if (mode === 'spot' && !final) { c.globalAlpha = .5; c.drawImage(this.buf, 0, 0); c.globalAlpha = 1; A.changed(T); return; }
      let buf = this.buf;
      if (d.sel && T.kind !== 'sel') { buf = cloneCanvas(this.buf); const b = ctx2d(buf); b.globalCompositeOperation = 'destination-in'; b.drawImage(d.sel, 0, 0); }
      c.globalAlpha = o.opacity / 100;
      if (T.kind === 'mask' || T.kind === 'sel') {
        const white = luminance(A.fg) >= 128 || mode === 'eraser';
        c.globalCompositeOperation = (mode === 'eraser' ? !white : white) ? 'source-over' : 'destination-out';
        if (T.kind === 'mask' && mode === 'eraser') c.globalCompositeOperation = 'source-over';
      } else if (mode === 'eraser') c.globalCompositeOperation = 'destination-out';
      else c.globalCompositeOperation = T.L && T.L.lockAlpha ? 'source-atop' : (A.blendOp(o.blend));
      c.drawImage(buf, 0, 0);
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
      A.changed(T);
    },
    async up() {
      if (!this.T) return;
      if (mode === 'heal') { this.apply(true); healBlend(this.T.cv, this.backup, this.buf, this.bbox); }
      else if (mode === 'spot') {
        ctx2d(this.T.cv).clearRect(0, 0, this.T.cv.width, this.T.cv.height); ctx2d(this.T.cv).drawImage(this.backup, 0, 0);
        A.busy('Восстановление…'); await new Promise(r => setTimeout(r, 30));
        await contentAwareFill(this.T.cv, this.buf); A.busy(null);
      } else this.apply(true);
      A.changed(this.T); A.commit(ru, this.before); this.T = null; this.buf = null; this.backup = null;
    },
  };
}
function luminance(hex) { const [r, g, b] = hex2rgb(hex); return .299 * r + .587 * g + .114 * b; }

// healing blend: result = cloned + lowpass(original) - lowpass(cloned) within stroke mask
export function healBlend(cv, original, strokeMask, bb) {
  const pad = 24, x0 = Math.max(0, Math.floor(bb[0] - pad)), y0 = Math.max(0, Math.floor(bb[1] - pad)), x1 = Math.min(cv.width, Math.ceil(bb[2] + pad)), y1 = Math.min(cv.height, Math.ceil(bb[3] + pad));
  const w = x1 - x0, h = y1 - y0; if (w <= 0 || h <= 0) return;
  const crop = (src, f) => { const c = mkCanvas(w, h), x = ctx2d(c); if (f) x.filter = f; x.drawImage(src, x0, y0, w, h, 0, 0, w, h); return x.getImageData(0, 0, w, h); };
  const rad = Math.max(3, Math.min(30, Math.max(w, h) / 12));
  const cur = crop(cv), lo = crop(original, `blur(${rad}px)`), lc = crop(cv, `blur(${rad}px)`), m = crop(strokeMask);
  const d = cur.data;
  for (let i = 0; i < d.length; i += 4) { const a = m.data[i + 3] / 255; if (!a) continue; for (let c = 0; c < 3; c++) { const v = d[i + c] + (lo.data[i + c] - lc.data[i + c]) * a; d[i + c] = v < 0 ? 0 : v > 255 ? 255 : v; } }
  ctx2d(cv).putImageData(cur, x0, y0);
}

// ---------- local-effect brushes (blur, sharpen, smudge, dodge, burn, sponge, liquify) ----------
function makeLocalTool(id, ru, key, icon, effect) {
  return {
    id, ru, key, icon, cursor: 'brush', opts: ['size', 'hard', 'strength', 'pressure'].concat(effect === 'dodge' || effect === 'burn' ? ['range'] : effect === 'sponge' ? ['spongeMode'] : []),
    down(p, e) {
      const T = paintTarget(); if (!T) return; this.T = T; this.before = A.snapshot(); this.last = p;
      this.stroke = new Stroke({ size: A.opts.size, spacing: effect === 'smudge' || effect === 'liquify' ? .06 : .2 }); this.finger = null; this.move(p, e);
    },
    move(p, e) {
      if (!this.T) return; const o = A.opts, pr = o.pressure ? pressureOf(e) : 1;
      let prev = this.last;
      this.stroke.path({ x: p.x, y: p.y, pr }, q => { this.dab(q, prev, o); prev = q; });
      this.last = p; A.changed(this.T);
    },
    dab(q, prev, o) {
      const cv = this.T.cv, c = ctx2d(cv), r = Math.max(2, o.size * (o.pressure ? q.pr : 1) / 2), x0 = Math.floor(q.x - r), y0 = Math.floor(q.y - r), s = Math.ceil(r * 2);
      if (x0 + s < 0 || y0 + s < 0 || x0 >= cv.width || y0 >= cv.height) return;
      const im = c.getImageData(x0, y0, s, s), d = im.data, k0 = o.strength / 100, hard = o.hard / 100;
      const sel = A.doc.sel ? ctx2d(A.doc.sel).getImageData(x0, y0, s, s).data : null;
      let src = null;
      if (effect === 'blur' || effect === 'sharpen') {
        const t = mkCanvas(s, s), tc = ctx2d(t); tc.putImageData(im, 0, 0);
        const f = effect === 'blur' ? gblur(t, Math.max(1, r / 6)) : unsharp(t, 160, 1.2, 0); src = ctx2d(f).getImageData(0, 0, s, s).data;
      }
      if (effect === 'smudge') {
        if (!this.finger) { this.finger = new Float32Array(d); return; }
      }
      if (effect === 'liquify') {
        const dx = q.x - prev.x, dy = q.y - prev.y; src = new Uint8ClampedArray(d);
        for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
          const dd = Math.hypot(x - r, y - r), w = falloff(dd, r, 0) * k0 * 1.2; if (w <= 0) continue;
          let sx = x - dx * w, sy = y - dy * w; sx = Math.max(0, Math.min(s - 1.001, sx)); sy = Math.max(0, Math.min(s - 1.001, sy));
          const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, i = (y * s + x) * 4, a = (iy * s + ix) * 4, b = a + 4, cc = a + s * 4, e2 = cc + 4;
          for (let ch = 0; ch < 4; ch++) d[i + ch] = (src[a + ch] * (1 - fx) + src[b + ch] * fx) * (1 - fy) + (src[cc + ch] * (1 - fx) + src[e2 + ch] * fx) * fy;
        }
        c.putImageData(im, x0, y0); return;
      }
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        let w = falloff(Math.hypot(x - r, y - r), r, hard) * k0; if (w <= 0) continue;
        const i = (y * s + x) * 4; if (sel) w *= sel[i + 3] / 255; if (w <= 0) continue;
        if (effect === 'blur' || effect === 'sharpen') { for (let ch = 0; ch < 3; ch++) d[i + ch] += (src[i + ch] - d[i + ch]) * w; }
        else if (effect === 'smudge') { for (let ch = 0; ch < 4; ch++) { const f = this.finger[i + ch]; const nv = d[i + ch] + (f - d[i + ch]) * w; this.finger[i + ch] = f + (d[i + ch] - f) * (1 - k0) * .5; d[i + ch] = nv; } }
        else if (effect === 'dodge' || effect === 'burn') {
          const l = (d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114) / 255;
          const rw = o.range === 'shadows' ? Math.max(0, 1 - l * 2) : o.range === 'highlights' ? Math.max(0, l * 2 - 1) : 1 - Math.abs(l - .5) * 2;
          const amt = w * rw * .35;
          for (let ch = 0; ch < 3; ch++) d[i + ch] = effect === 'dodge' ? d[i + ch] + (255 - d[i + ch]) * amt : d[i + ch] * (1 - amt);
        } else if (effect === 'sponge') {
          let [hh, ss, ll] = rgb2hsl(d[i], d[i + 1], d[i + 2]); ss = o.spongeMode === 'desat' ? ss * (1 - w * .3) : Math.min(1, ss + (1 - ss) * w * .25);
          const rgb = hsl2rgb(hh, ss, ll); d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2];
        }
      }
      c.putImageData(im, x0, y0);
    },
    up() { if (!this.T) return; A.changed(this.T); A.commit(ru, this.before); this.T = null; },
  };
}

// ---------- flood fill / magic wand ----------
export function floodMask(im, sx, sy, tol, contiguous, alphaToo = true) {
  const w = im.width, h = im.height, d = im.data, out = new Uint8Array(w * h);
  sx = Math.floor(sx); sy = Math.floor(sy); if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;
  const i0 = (sy * w + sx) * 4, r0 = d[i0], g0 = d[i0 + 1], b0 = d[i0 + 2], a0 = d[i0 + 3], T = tol * 3;
  const ok = k => { const i = k * 4; return Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) + (alphaToo ? Math.abs(d[i + 3] - a0) : 0) <= T; };
  if (!contiguous) { for (let k = 0; k < w * h; k++) if (ok(k)) out[k] = 1; return out; }
  const st = [sy * w + sx]; out[st[0]] = 1;
  while (st.length) {
    const k = st.pop(), x = k % w, y = (k / w) | 0;
    if (x > 0 && !out[k - 1] && ok(k - 1)) { out[k - 1] = 1; st.push(k - 1); }
    if (x < w - 1 && !out[k + 1] && ok(k + 1)) { out[k + 1] = 1; st.push(k + 1); }
    if (y > 0 && !out[k - w] && ok(k - w)) { out[k - w] = 1; st.push(k - w); }
    if (y < h - 1 && !out[k + w] && ok(k + w)) { out[k + w] = 1; st.push(k + w); }
  }
  return out;
}
export function maskToCanvas(m, w, h, aa) {
  const c = mkCanvas(w, h), x = ctx2d(c), im = x.createImageData(w, h);
  for (let k = 0; k < w * h; k++) if (m[k]) { im.data[k * 4 + 3] = 255; }
  x.putImageData(im, 0, 0);
  if (aa) { const t = mkCanvas(w, h), tx = ctx2d(t); tx.filter = 'blur(.6px)'; tx.drawImage(c, 0, 0); return t; }
  return c;
}
function selMode(e) { return e.shiftKey && e.altKey ? 'inter' : e.shiftKey ? 'add' : e.altKey ? 'sub' : A.opts.selMode; }
function sampleImage() { const d = A.doc; if (A.opts.sampleAll) return ctx2d(composite(d)).getImageData(0, 0, d.w, d.h); const L = d.act; return ctx2d(L.type === 'raster' ? L.canvas : composite(d)).getImageData(0, 0, d.w, d.h); }

// ---------- tools list ----------
const I = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
export const ICONS = {
  move: I('<path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/>'),
  marquee: I('<rect x="4" y="5" width="16" height="14" stroke-dasharray="3 2.4"/>'),
  ellipse: I('<ellipse cx="12" cy="12" rx="8.5" ry="6.5" stroke-dasharray="3 2.4"/>'),
  lasso: I('<path d="M7 17c-3-1-4-4-2-7 3-5 13-5 14 0 1 4-4 6-9 5"/><path d="M8 16c-1 2 0 4 2 4"/>'),
  poly: I('<path d="M4 18L8 5l7 4 5-3-2 12z" stroke-dasharray="3 2"/>'),
  magnet: I('<path d="M6 4v7a6 6 0 0012 0V4"/><path d="M6 8h4M14 8h4"/>'),
  wand: I('<path d="M4 20L15 9"/><path d="M15 3v3M18 6h3M19.5 3.5l-2 2M12 6l1 1"/>'),
  quick: I('<circle cx="10" cy="10" r="5" stroke-dasharray="3 2"/><path d="M14 14l6 6"/>'),
  object: I('<rect x="3" y="3" width="18" height="18" rx="3" stroke-dasharray="3 2"/><circle cx="12" cy="10" r="3"/><path d="M7 19c1-3 3-4 5-4s4 1 5 4"/>'),
  crop: I('<path d="M6 2v16h16M2 6h16v16"/>'),
  eyedrop: I('<path d="M16 3l5 5-3 3-5-5zM13 6L4 15l-1 6 6-1 9-9"/>'),
  watermark: I('<rect x="3" y="6" width="18" height="12" rx="2" stroke-dasharray="3 2"/><path d="M8 10l2 4 2-3 2 3 2-4"/>'),
  spot: I('<path d="M5 19L19 5"/><rect x="8" y="8" width="8" height="8" rx="2" transform="rotate(45 12 12)"/><circle cx="18" cy="18" r="1.5"/>'),
  heal: I('<rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-45 12 12)"/><path d="M10 10h.01M14 14h.01M12 12h.01"/>'),
  patch: I('<path d="M4 8c3-4 9-4 12 0s2 10-4 11-10-6-8-11z"/>'),
  brush: I('<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-5 2-5 5 0 1-1 2-2 2 3 2 9 1 9-4"/>'),
  pencil: I('<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>'),
  clone: I('<path d="M9 3h6v4H9zM12 7v4"/><rect x="5" y="11" width="14" height="5" rx="1"/><path d="M5 20h14"/>'),
  eraser: I('<path d="M3 17l9-9 7 7-5 5H7z"/><path d="M8 12l7 7"/>'),
  gradient: I('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M11 5v14" opacity=".5"/>'),
  bucket: I('<path d="M5 11l7-7 7 7-7 7z"/><path d="M19 13s2 3 2 4a2 2 0 01-4 0c0-1 2-4 2-4z"/>'),
  blur: I('<path d="M12 3s6 7 6 11a6 6 0 01-12 0c0-4 6-11 6-11z"/>'),
  sharpen: I('<path d="M12 3l6 17H6z"/>'),
  smudge: I('<path d="M9 21v-7l-3-3V6a1 1 0 012 0v4M8 6V4a1 1 0 012 0v6M10 5a1 1 0 012 0v5M12 6a1 1 0 012 0v8l3-2c1 0 2 1 1 2l-5 7"/>'),
  dodge: I('<circle cx="9" cy="9" r="5"/><path d="M12.5 12.5L20 20"/>'),
  burn: I('<path d="M7 20c0-3 2-4 2-7a4 4 0 018 0c0 3 2 4 2 7z"/>'),
  sponge: I('<rect x="4" y="7" width="16" height="11" rx="4"/><circle cx="9" cy="11" r="1"/><circle cx="14" cy="13" r="1"/><circle cx="16" cy="10" r=".6"/>'),
  liquify: I('<path d="M3 12c3-6 6 6 9 0s6 6 9 0"/><path d="M3 17c3-6 6 6 9 0s6 6 9 0" opacity=".5"/>'),
  pen: I('<path d="M12 2l5 9-5 11-5-11z"/><circle cx="12" cy="13" r="1.5"/>'),
  text: I('<path d="M5 5h14M12 5v15M9 20h6"/>'),
  shape: I('<rect x="3" y="3" width="10" height="10" rx="1"/><circle cx="16" cy="16" r="5"/>'),
  hand: I('<path d="M8 13V5a1.5 1.5 0 013 0v6M11 10V3.5a1.5 1.5 0 013 0V10M14 10V5a1.5 1.5 0 013 0v8c0 4-2 8-7 8-3 0-5-2-6-4l-2-4a1.5 1.5 0 012.5-1.5L8 14"/>'),
  zoom: I('<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L20 20M7 10h6M10 7v6"/>'),
};

const marqueeTool = (id, ru, key, icon, shape) => ({
  id, ru, key, icon, cursor: 'crosshair', opts: ['selMode', 'feather', 'ratio'],
  down(p, e) { this.a = p; this.b = p; this.mode = selMode(e); this.before = A.snapshot(); },
  move(p, e) { if (!this.a) return; let b = { ...p }; if (e.shiftKey || A.opts.ratio === '1:1') { const s = Math.max(Math.abs(b.x - this.a.x), Math.abs(b.y - this.a.y)); b.x = this.a.x + Math.sign(b.x - this.a.x || 1) * s; b.y = this.a.y + Math.sign(b.y - this.a.y || 1) * s; } this.b = A.snap(b); A.redraw(); },
  rect() { let x = Math.min(this.a.x, this.b.x), y = Math.min(this.a.y, this.b.y), w = Math.abs(this.b.x - this.a.x), h = Math.abs(this.b.y - this.a.y); return { x, y, w, h }; },
  up(p, e) {
    if (!this.a) return; const r = this.rect(), d = A.doc; this.a = null;
    if (r.w < 2 && r.h < 2) { if (this.mode === 'new') { d.sel = null; selChanged(d); A.commit('Отменить выделение', this.before); } A.redraw(); return; }
    applySelOp(d, c => { c.filter = A.opts.feather ? `blur(${A.opts.feather}px)` : 'none'; c.beginPath(); if (shape === 'ellipse') c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2); else c.rect(r.x, r.y, r.w, r.h); c.fill(); }, this.mode);
    A.commit(shape === 'ellipse' ? 'Овальная область' : 'Прямоугольная область', this.before);
  },
  overlay(c, z) { if (!this.a) return; const r = this.rect(); c.save(); c.lineWidth = 1 / z; c.setLineDash([5 / z, 4 / z]); c.strokeStyle = '#fff'; c.beginPath(); if (shape === 'ellipse') c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2); else c.rect(r.x, r.y, r.w, r.h); c.stroke(); c.strokeStyle = '#000'; c.lineDashOffset = 5 / z; c.stroke(); c.restore(); A.status(`${Math.round(r.w)} × ${Math.round(r.h)} пикс.`); },
});

function sobel(im) {
  const w = im.width, h = im.height, d = im.data, g = new Float32Array(w * h), L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = y * w + x; const gx = L[k + 1 - w] + 2 * L[k + 1] + L[k + 1 + w] - L[k - 1 - w] - 2 * L[k - 1] - L[k - 1 + w], gy = L[k - 1 + w] + 2 * L[k + w] + L[k + 1 + w] - L[k - 1 - w] - 2 * L[k - w] - L[k + 1 - w]; g[k] = Math.hypot(gx, gy); }
  return { g, w, h };
}
const lassoTool = (id, ru, key, icon, kind) => ({
  id, ru, key, icon, cursor: 'crosshair', opts: ['selMode', 'feather'].concat(kind === 'magnet' ? ['magWidth'] : []),
  down(p, e) {
    if (kind === 'poly') {
      if (!this.pts) { this.pts = [p]; this.mode = selMode(e); this.before = A.snapshot(); }
      else if (this.pts.length > 2 && dist(p, this.pts[0]) * A.doc.zoom < 10) { this.finish(); return; }
      else this.pts.push(A.snap(p));
      A.redraw(); return;
    }
    this.pts = [p]; this.mode = selMode(e); this.before = A.snapshot();
    if (kind === 'magnet') this.edge = sobel(sampleImage());
  },
  move(p) {
    if (!this.pts) return;
    if (kind === 'poly') { this.hover = p; A.redraw(); return; }
    if (kind === 'magnet' && this.edge) {
      const { g, w, h } = this.edge, R = A.opts.magWidth || 10; let best = -1, bx = p.x, by = p.y;
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const x = Math.round(p.x + i), y = Math.round(p.y + j); if (x < 0 || y < 0 || x >= w || y >= h || i * i + j * j > R * R) continue; const v = g[y * w + x] - Math.hypot(i, j) * 2; if (v > best) { best = v; bx = x; by = y; } }
      p = { x: bx, y: by };
    }
    if (dist(p, this.pts[this.pts.length - 1]) > 1.5 / A.doc.zoom) this.pts.push(p); A.redraw();
  },
  up() { if (kind !== 'poly' && this.pts) this.finish(); },
  dbl() { if (kind === 'poly' && this.pts) this.finish(); },
  onKey(e) { if (kind === 'poly' && this.pts && e.key === 'Enter') { this.finish(); return true; } if (this.pts && e.key === 'Escape') { this.pts = null; A.redraw(); return true; } },
  finish() {
    const pts = this.pts; this.pts = null; if (!pts || pts.length < 3) { A.redraw(); return; }
    applySelOp(A.doc, c => { c.filter = A.opts.feather ? `blur(${A.opts.feather}px)` : 'none'; c.beginPath(); pts.forEach((q, i) => i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)); c.closePath(); c.fill(); }, this.mode);
    A.commit('Лассо', this.before);
  },
  overlay(c, z) {
    if (!this.pts) return; c.save(); c.lineWidth = 1.2 / z; c.strokeStyle = '#fff'; c.beginPath(); this.pts.forEach((q, i) => i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)); if (this.hover) c.lineTo(this.hover.x, this.hover.y); c.stroke();
    c.setLineDash([4 / z, 4 / z]); c.strokeStyle = '#000'; c.stroke(); c.restore();
  },
});

const wandTool = {
  id: 'wand', ru: 'Волшебная палочка', key: 'W', icon: ICONS.wand, cursor: 'crosshair', opts: ['selMode', 'tol', 'contig', 'aa', 'sampleAll'],
  down(p, e) {
    const d = A.doc, before = A.snapshot(), im = sampleImage(), m = floodMask(im, p.x, p.y, A.opts.tol, A.opts.contig);
    const mc = maskToCanvas(m, d.w, d.h, A.opts.aa); applySelOp(d, c => c.drawImage(mc, 0, 0), selMode(e)); A.commit('Волшебная палочка', before);
  },
};
const quickTool = {
  id: 'quick', ru: 'Быстрое выделение', key: 'W', icon: ICONS.quick, cursor: 'brush', opts: ['size', 'tol', 'sampleAll'],
  down(p, e) { this.before = A.snapshot(); this.im = sampleImage(); this.sub = e.altKey; this.mode = this.sub ? 'sub' : (A.doc.sel ? 'add' : 'new'); this.last = null; this.move(p); this.mode = this.sub ? 'sub' : 'add'; },
  move(p) {
    if (!this.im) return; if (this.last && dist(p, this.last) < A.opts.size / 4) return; this.last = p;
    const d = A.doc, r = A.opts.size / 2, R = r * 4, m = floodMask(this.im, p.x, p.y, A.opts.tol * 1.2, true);
    const mc = maskToCanvas(m, d.w, d.h, true), t = mkCanvas(d.w, d.h), tc = ctx2d(t);
    tc.beginPath(); tc.arc(p.x, p.y, R, 0, Math.PI * 2); tc.fill(); tc.globalCompositeOperation = 'source-in'; tc.drawImage(mc, 0, 0);
    tc.globalCompositeOperation = 'source-over'; tc.beginPath(); tc.arc(p.x, p.y, r, 0, Math.PI * 2); tc.fill();
    applySelOp(d, c => c.drawImage(t, 0, 0), this.mode); this.mode = this.sub ? 'sub' : 'add'; A.redraw();
  },
  up() { if (!this.im) return; this.im = null; A.commit('Быстрое выделение', this.before); },
};
const objectTool = {
  id: 'object', ru: 'Выделение объектов (ИИ)', key: 'W', icon: ICONS.object, cursor: 'crosshair', opts: ['selMode'],
  down(p, e) { this.a = p; this.b = p; this.mode = selMode(e); },
  move(p) { if (this.a) { this.b = p; A.redraw(); } },
  async up() {
    if (!this.a) return; const d = A.doc, x = Math.max(0, Math.min(this.a.x, this.b.x)), y = Math.max(0, Math.min(this.a.y, this.b.y)), w = Math.min(d.w - x, Math.abs(this.b.x - this.a.x)), h = Math.min(d.h - y, Math.abs(this.b.y - this.a.y)); this.a = null;
    const before = A.snapshot();
    try {
      A.busy('ИИ ищет объект…');
      const full = composite(d), box = w > 10 && h > 10 ? { x, y, w, h } : { x: 0, y: 0, w: d.w, h: d.h };
      const crop = mkCanvas(box.w, box.h); ctx2d(crop).drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      const m = await subjectMask(crop, f => A.busy('Загрузка модели ИИ… ' + Math.round(f * 100) + '%'));
      applySelOp(d, c => c.drawImage(thresholdMask(m), box.x, box.y), this.mode); A.commit('Выделение объекта', before);
    } catch (err) { A.toast('ИИ: ' + err.message); } finally { A.busy(null); }
  },
  overlay(c, z) { if (!this.a) return; c.save(); c.lineWidth = 1.5 / z; c.setLineDash([6 / z, 4 / z]); c.strokeStyle = '#7c5cff'; c.strokeRect(Math.min(this.a.x, this.b.x), Math.min(this.a.y, this.b.y), Math.abs(this.b.x - this.a.x), Math.abs(this.b.y - this.a.y)); c.restore(); },
};
export function thresholdMask(m) {
  const c = cloneCanvas(m), x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 3; i < d.length; i += 4) { const v = d[i]; d[i] = v < 60 ? 0 : v > 190 ? 255 : (v - 60) / 130 * 255; } x.putImageData(im, 0, 0); return c;
}

// ---------- move ----------
const moveTool = {
  id: 'move', ru: 'Перемещение', key: 'V', icon: ICONS.move, cursor: 'move', opts: ['autoSel', 'showTf'],
  down(p, e) {
    const d = A.doc;
    if (A.opts.autoSel) { const id = A.layerAt(p); if (id) { d.active = id; A.layersChanged(); } }
    const L = d.act; if (!L || L.locked) return A.toast(L ? 'Слой заблокирован' : 'Нет слоя');
    this.L = L; this.p0 = p; this.before = A.snapshot();
    if (L.type === 'text' || L.type === 'shape') { this.vec = JSON.parse(JSON.stringify(L.type === 'text' ? L.text : L.shape)); return; }
    if (L.type === 'group') { this.kids = d.layers.filter(x => isDesc(d, x, L)); this.kidsBak = this.kids.map(k => ({ k, c: cloneCanvas(k.canvas), t: k.text && { ...k.text }, s: k.shape && { ...k.shape } })); return; }
    if (d.sel && L.type === 'raster') {
      // float the selected pixels
      const f = mkCanvas(d.w, d.h), fc = ctx2d(f); fc.drawImage(L.canvas, 0, 0); fc.globalCompositeOperation = 'destination-in'; fc.drawImage(d.sel, 0, 0);
      const lc = ctx2d(L.canvas); lc.globalCompositeOperation = 'destination-out'; lc.drawImage(d.sel, 0, 0); lc.globalCompositeOperation = 'source-over';
      if (e.altKey) lc.drawImage(f, 0, 0); // alt = duplicate
      this.float = f; this.base = cloneCanvas(L.canvas); this.selBak = cloneCanvas(d.sel);
    } else { this.base = cloneCanvas(L.canvas); this.maskBase = L.mask ? cloneCanvas(L.mask) : null; }
  },
  move(p, e) {
    if (!this.L) return; let dx = p.x - this.p0.x, dy = p.y - this.p0.y;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const s = A.snapDelta(this.L, dx, dy); dx = s.dx; dy = s.dy;
    this.dx = dx; this.dy = dy; const L = this.L, d = A.doc;
    if (this.vec) { const o = L.type === 'text' ? L.text : L.shape; o.x = this.vec.x + dx; o.y = this.vec.y + dy; if (L.type === 'shape' && o.path) o.path = shiftPath(this.vec.path, dx, dy); L.touch(); }
    else if (this.kids) { for (const b of this.kidsBak) { const k = b.k; if (k.type === 'text') { k.text.x = b.t.x + dx; k.text.y = b.t.y + dy; } else if (k.type === 'shape') { k.shape.x = b.s.x + dx; k.shape.y = b.s.y + dy; } else { const c = ctx2d(k.canvas); c.clearRect(0, 0, d.w, d.h); c.drawImage(b.c, Math.round(dx), Math.round(dy)); } k.touch(); } }
    else {
      const c = ctx2d(L.canvas); c.clearRect(0, 0, d.w, d.h); c.drawImage(this.base, 0, 0);
      if (this.float) { c.drawImage(this.float, Math.round(dx), Math.round(dy)); const sc = ctx2d(d.sel); sc.clearRect(0, 0, d.w, d.h); sc.drawImage(this.selBak, Math.round(dx), Math.round(dy)); d._edge = null; }
      else { c.clearRect(0, 0, d.w, d.h); c.drawImage(this.base, Math.round(dx), Math.round(dy)); if (this.maskBase) { const m = ctx2d(L.mask); m.clearRect(0, 0, d.w, d.h); m.drawImage(this.maskBase, Math.round(dx), Math.round(dy)); } }
      L.touch();
    }
    A.changed(); A.status(`Δ ${Math.round(dx)}, ${Math.round(dy)}`);
  },
  up() { if (!this.L) return; if (this.float) selChanged(A.doc);
    if (this.L.smart && !this.float && !this.vec && !this.kids && this.dx != null) { this.L.smart.t.cx += this.dx; this.L.smart.t.cy += this.dy; } this.dx = this.dy = null; A.commit('Перемещение', this.before); this.L = null; this.float = null; this.vec = null; this.kids = null; },
};
function isDesc(d, x, G) { let p = x.parent; while (p) { if (p === G.id) return true; const q = d.layer(p); p = q ? q.parent : null; } return false; }
function shiftPath(P, dx, dy) { if (!P) return P; return { closed: P.closed, pts: P.pts.map(q => ({ x: q.x + dx, y: q.y + dy, ix: q.ix != null ? q.ix + dx : undefined, iy: q.iy != null ? q.iy + dy : undefined, ox: q.ox != null ? q.ox + dx : undefined, oy: q.oy != null ? q.oy + dy : undefined })) }; }

// ---------- crop ----------
const cropTool = {
  id: 'crop', ru: 'Рамка (кадрирование)', key: 'C', icon: ICONS.crop, cursor: 'crosshair', opts: ['ratio', 'cropShape', 'cropApply'],
  down(p) {
    if (A.cropShape() === 'custom') { this.pts = [p]; this.r = null; this.drag = 'draw'; return; }
    if (this.r) { const h = this.hit(p); if (h) { this.drag = h; this.p0 = p; this.r0 = { ...this.r }; return; } }
    this.a = p; this.r = { x: p.x, y: p.y, w: 0, h: 0 }; this.drag = 'new';
  },
  hit(p) { const r = this.r, z = A.doc.zoom, t = (document.body.classList.contains('mui') ? 30 : 10) / z; const near = (a, b) => Math.abs(a - b) < t; const L = near(p.x, r.x), R = near(p.x, r.x + r.w), T = near(p.y, r.y), B = near(p.y, r.y + r.h); if ((L || R) && (T || B)) return (T ? 't' : 'b') + (L ? 'l' : 'r'); if (L) return 'l'; if (R) return 'r'; if (T) return 't'; if (B) return 'b'; if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) return 'in'; return null; },
  move(p) {
    if (!this.drag) return;
    if (this.drag === 'draw') { const q = this.pts[this.pts.length - 1]; if (Math.hypot(p.x - q.x, p.y - q.y) * A.doc.zoom > 3) this.pts.push(p); A.redraw(); return; }
    const ratio = A.cropRatio();
    if (this.drag === 'new') { let w = p.x - this.a.x, h = p.y - this.a.y; if (ratio) h = Math.sign(h || 1) * Math.abs(w) / ratio; this.r = { x: Math.min(this.a.x, this.a.x + w), y: Math.min(this.a.y, this.a.y + h), w: Math.abs(w), h: Math.abs(h) }; }
    else { const r = { ...this.r0 }, dx = p.x - this.p0.x, dy = p.y - this.p0.y, g = this.drag;
      if (g === 'in') { r.x += dx; r.y += dy; } if (g.includes('l')) { r.x += dx; r.w -= dx; } if (g.includes('r')) r.w += dx; if (g.includes('t')) { r.y += dy; r.h -= dy; } if (g.includes('b')) r.h += dy;
      if (ratio && g !== 'in') r.h = r.w / ratio; this.r = r; }
    A.redraw(); A.status(`Рамка ${Math.round(this.r.w)} × ${Math.round(this.r.h)} — Enter для применения`);
  },
  up() {
    if (this.drag === 'draw') { const P = this.pts; if (P.length < 3) { this.pts = null; } else { const xs = P.map(q => q.x), ys = P.map(q => q.y), x = Math.min(...xs), y = Math.min(...ys); this.r = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; } A.redraw(); }
    this.drag = null;
  },
  onKey(e) { if (!this.r) return; if (e.key === 'Enter') { this.apply(); return true; } if (e.key === 'Escape') { this.r = null; this.pts = null; A.redraw(); return true; } },
  dbl() { if (this.r) this.apply(); },
  // outline of the chosen shape inside rect r (custom: the drawn points)
  path(c, r, shape) {
    const { x, y, w, h } = r, cx = x + w / 2, cy = y + h / 2;
    if (shape === 'circle' || shape === 'oval') { c.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2); }
    else if (shape === 'diamond') { c.moveTo(cx, y); c.lineTo(x + w, cy); c.lineTo(cx, y + h); c.lineTo(x, cy); c.closePath(); }
    else if (shape === 'rounded') { const k = Math.min(w, h) * .12; c.roundRect(x, y, w, h, k); }
    else if (shape === 'heart') {
      c.moveTo(cx, y + h * .28);
      c.bezierCurveTo(cx, y + h * .05, x + w * .02, y - h * .02, x, y + h * .3);
      c.bezierCurveTo(x - w * .02, y + h * .55, cx - w * .1, y + h * .75, cx, y + h);
      c.bezierCurveTo(cx + w * .1, y + h * .75, x + w * 1.02, y + h * .55, x + w, y + h * .3);
      c.bezierCurveTo(x + w * 1.02, y - h * .02, cx, y + h * .05, cx, y + h * .28); c.closePath();
    }
    else if (shape === 'star') { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? .4 : 1; const px = cx + Math.cos(a) * w / 2 * rr, py = cy + h * .05 + Math.sin(a) * h / 2 * rr * 1.05; i ? c.lineTo(px, py) : c.moveTo(px, py); } c.closePath(); }
    else if (shape === 'custom' && this.pts && this.pts.length > 2) { const P = this.pts; c.moveTo(P[0].x, P[0].y); for (let i = 1; i < P.length; i++) { const m = P[i - 1], q = P[i]; c.quadraticCurveTo(m.x, m.y, (m.x + q.x) / 2, (m.y + q.y) / 2); } c.closePath(); }
    else c.rect(x, y, w, h);
  },
  apply() {
    const r = this.r, shape = A.cropShape(); this.r = null;
    if (!r || r.w < 2 || r.h < 2) { this.pts = null; return A.redraw(); }
    const X = Math.round(r.x), Y = Math.round(r.y), W = Math.round(r.w), H = Math.round(r.h);
    if (shape === 'rect' || shape === 'square') { this.pts = null; return A.cropTo(X, Y, W, H); }
    const d = A.doc, before = A.snapshot();
    // shape mask in new document coordinates
    const m = mkCanvas(W, H), mc = ctx2d(m); mc.translate(-X, -Y); mc.fillStyle = '#000'; mc.beginPath(); this.path(mc, r, shape); mc.fill();
    this.pts = null;
    A.cropTo(X, Y, W, H, true);
    // all top-level layers go into a group whose mask is the shape (layers stay editable)
    const G = new Layer(d, 'Обрезка: ' + ({ circle: 'круг', oval: 'овал', diamond: 'ромб', heart: 'сердце', star: 'звезда', rounded: 'скругление', custom: 'своя форма' }[shape] || shape), 'group');
    for (const L of d.layers) if (L.parent == null) L.parent = G.id;
    G.mask = m; d.layers.push(G); d.active = G.id;
    A.commit('Обрезка фигурой', before); A.layersChanged(); A.fit();
    A.opts.cropShape = 'rect'; A.saveOpts();
    A.toast('Готово! Сохраняйте в PNG — фон за фигурой будет прозрачным', 3500);
  },
  overlay(c, z) {
    const d = A.doc, shape = A.cropShape();
    if (shape === 'custom' && this.pts && this.pts.length > 1 && !this.r) { c.save(); c.strokeStyle = '#fff'; c.lineWidth = 2.5 / z; c.setLineDash([8 / z, 6 / z]); c.beginPath(); c.moveTo(this.pts[0].x, this.pts[0].y); for (const q of this.pts) c.lineTo(q.x, q.y); c.stroke(); c.restore(); return; }
    if (!this.r) return; const r = this.r; c.save(); c.fillStyle = 'rgba(0,0,0,.55)';
    c.beginPath(); c.rect(-1e5, -1e5, 2e5, 2e5); this.path(c, r, shape); c.fill('evenodd');
    c.strokeStyle = '#fff'; c.lineWidth = 2 / z; c.beginPath(); this.path(c, r, shape); c.stroke();
    if (shape === 'custom') { c.restore(); return; }
    c.lineWidth = 1 / z; c.globalAlpha = .45; c.strokeRect(r.x, r.y, r.w, r.h); c.lineWidth = .7 / z;
    for (let i = 1; i < 3; i++) { c.beginPath(); c.moveTo(r.x + r.w * i / 3, r.y); c.lineTo(r.x + r.w * i / 3, r.y + r.h); c.moveTo(r.x, r.y + r.h * i / 3); c.lineTo(r.x + r.w, r.y + r.h * i / 3); c.stroke(); }
    c.globalAlpha = 1; c.fillStyle = '#fff'; const hs = 8 / z; for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [r.x + r.w / 2, r.y], [r.x + r.w / 2, r.y + r.h], [r.x, r.y + r.h / 2], [r.x + r.w, r.y + r.h / 2]]) c.fillRect(x - hs / 2, y - hs / 2, hs, hs);
    c.restore();
  },
};

// ---------- eyedropper ----------
const eyeTool = {
  id: 'eyedrop', ru: 'Пипетка', key: 'I', icon: ICONS.eyedrop, cursor: 'crosshair', opts: ['sampleSize', 'sampleAll'],
  down(p, e) { this.pick(p, e); this.on = true; }, move(p, e) { if (this.on) this.pick(p, e); }, up() { this.on = false; },
  pick(p, e) {
    const d = A.doc, src = A.opts.sampleAll || !d.act || d.act.type !== 'raster' ? composite(d) : d.act.canvas, s = A.opts.sampleSize || 1, h = (s / 2) | 0;
    const im = ctx2d(src).getImageData(Math.max(0, Math.floor(p.x) - h), Math.max(0, Math.floor(p.y) - h), s, s).data;
    let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < im.length; i += 4) { if (!im[i + 3]) continue; r += im[i]; g += im[i + 1]; b += im[i + 2]; n++; }
    if (!n) return; const hex = '#' + [r, g, b].map(v => (Math.round(v / n) | 256).toString(16).slice(1)).join('');
    if (e.altKey) A.setBG(hex); else A.setFG(hex);
  },
};

// ---------- patch ----------
const patchTool = {
  id: 'patch', ru: 'Заплатка', key: 'J', icon: ICONS.patch, cursor: 'move', opts: [],
  down(p) { const d = A.doc; if (!d.sel) { A.toast('Сначала выделите область, которую нужно исправить (лассо), затем перетащите её на образец'); return; } const T = paintTarget(); if (!T) return; this.T = T; this.p0 = p; this.before = A.snapshot(); this.backup = cloneCanvas(T.cv); },
  move(p) { if (!this.T) return; this.dx = p.x - this.p0.x; this.dy = p.y - this.p0.y; this.preview(); },
  preview() {
    const d = A.doc, c = ctx2d(this.T.cv); c.clearRect(0, 0, d.w, d.h); c.drawImage(this.backup, 0, 0);
    const t = mkCanvas(d.w, d.h), tc = ctx2d(t); tc.drawImage(this.backup, -this.dx, -this.dy); tc.globalCompositeOperation = 'destination-in'; tc.filter = 'blur(2px)'; tc.drawImage(d.sel, 0, 0);
    c.drawImage(t, 0, 0); A.changed(this.T);
  },
  up() {
    if (!this.T) return; const b = selBounds(A.doc);
    if (b && (this.dx || this.dy)) healBlend(this.T.cv, this.backup, A.doc.sel, [b.x, b.y, b.x + b.w, b.y + b.h]);
    A.changed(this.T); A.commit('Заплатка', this.before); this.T = null;
  },
};

// ---------- gradient ----------
const gradientTool = {
  id: 'gradient', ru: 'Градиент', key: 'G', icon: ICONS.gradient, cursor: 'crosshair', opts: ['gradType', 'gradColors', 'opacity', 'blend', 'reverse'],
  down(p) { const T = paintTarget(); if (!T) return; this.T = T; this.a = p; this.b = p; this.before = A.snapshot(); this.backup = cloneCanvas(T.cv); },
  move(p, e) { if (!this.T) return; let b = p; if (e.shiftKey) { const a = Math.round(Math.atan2(p.y - this.a.y, p.x - this.a.x) / (Math.PI / 4)) * Math.PI / 4, r = dist(p, this.a); b = { x: this.a.x + Math.cos(a) * r, y: this.a.y + Math.sin(a) * r }; } this.b = b; this.draw(); },
  draw() {
    const d = A.doc, o = A.opts, a = this.a, b = this.b, t = mkCanvas(d.w, d.h), tc = ctx2d(t);
    let c1 = A.fg, c2 = o.gradColors === 'fgtrans' ? A.fg + '00' : o.gradColors === 'bw' ? '#ffffff' : A.bg; if (o.gradColors === 'bw') c1 = '#000000';
    if (o.reverse) [c1, c2] = [c2, c1];
    const r = Math.max(1, dist(a, b)); let g;
    if (o.gradType === 'radial') { g = tc.createRadialGradient(a.x, a.y, 0, a.x, a.y, r); g.addColorStop(0, c1); g.addColorStop(1, c2); }
    else if (o.gradType === 'angle') { g = tc.createConicGradient(Math.atan2(b.y - a.y, b.x - a.x), a.x, a.y); g.addColorStop(0, c1); g.addColorStop(1, c2); }
    else if (o.gradType === 'reflected') { g = tc.createLinearGradient(a.x - (b.x - a.x), a.y - (b.y - a.y), b.x, b.y); g.addColorStop(0, c2); g.addColorStop(.5, c1); g.addColorStop(1, c2); }
    else if (o.gradType === 'diamond') { g = null; }
    else { g = tc.createLinearGradient(a.x, a.y, b.x, b.y); g.addColorStop(0, c1); g.addColorStop(1, c2); }
    if (g) { tc.fillStyle = g; tc.fillRect(0, 0, d.w, d.h); }
    else { const n = 64; for (let i = n; i > 0; i--) { const k = i / n, s = r * k; tc.fillStyle = mix(c1, c2, k); tc.beginPath(); tc.moveTo(a.x, a.y - s); tc.lineTo(a.x + s, a.y); tc.lineTo(a.x, a.y + s); tc.lineTo(a.x - s, a.y); tc.fill(); } }
    if (d.sel) { tc.globalCompositeOperation = 'destination-in'; tc.drawImage(d.sel, 0, 0); }
    const c = ctx2d(this.T.cv); c.clearRect(0, 0, d.w, d.h); c.drawImage(this.backup, 0, 0); c.globalAlpha = o.opacity / 100;
    c.globalCompositeOperation = this.T.L && this.T.L.lockAlpha ? 'source-atop' : A.blendOp(o.blend); c.drawImage(t, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    A.changed(this.T);
  },
  up() { if (!this.T) return; A.commit('Градиент', this.before); this.T = null; },
  overlay(c, z) { if (!this.T) return; c.save(); c.strokeStyle = '#fff'; c.lineWidth = 1.5 / z; c.beginPath(); c.moveTo(this.a.x, this.a.y); c.lineTo(this.b.x, this.b.y); c.stroke(); c.restore(); },
};
function mix(c1, c2, k) {
  const p = h => { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length > 6 ? parseInt(h.slice(6, 8), 16) / 255 : 1]; };
  const a = p(c1), b = p(c2); return `rgba(${a[0] + (b[0] - a[0]) * k | 0},${a[1] + (b[1] - a[1]) * k | 0},${a[2] + (b[2] - a[2]) * k | 0},${a[3] + (b[3] - a[3]) * k})`;
}

// ---------- paint bucket ----------
const bucketTool = {
  id: 'bucket', ru: 'Заливка', key: 'G', icon: ICONS.bucket, cursor: 'crosshair', opts: ['tol', 'contig', 'aa', 'sampleAll', 'opacity', 'blend'],
  down(p) {
    const T = paintTarget(); if (!T) return; const d = A.doc, before = A.snapshot();
    const im = A.opts.sampleAll ? ctx2d(composite(d)).getImageData(0, 0, d.w, d.h) : ctx2d(T.cv).getImageData(0, 0, d.w, d.h);
    const m = floodMask(im, p.x, p.y, A.opts.tol, A.opts.contig), mc = maskToCanvas(m, d.w, d.h, A.opts.aa);
    const t = mkCanvas(d.w, d.h), tc = ctx2d(t); tc.fillStyle = A.fg; tc.fillRect(0, 0, d.w, d.h); tc.globalCompositeOperation = 'destination-in'; tc.drawImage(mc, 0, 0);
    if (d.sel) tc.drawImage(d.sel, 0, 0);
    const c = ctx2d(T.cv); c.globalAlpha = A.opts.opacity / 100; c.globalCompositeOperation = T.L && T.L.lockAlpha ? 'source-atop' : A.blendOp(A.opts.blend); c.drawImage(t, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    A.changed(T); A.commit('Заливка', before);
  },
};

// ---------- text ----------
const textTool = {
  id: 'text', ru: 'Горизонтальный текст', key: 'T', icon: ICONS.text, cursor: 'text', opts: ['font', 'fontSize', 'bold', 'italic', 'align'],
  down(p) {
    const d = A.doc;
    for (let i = d.layers.length - 1; i >= 0; i--) { const L = d.layers[i]; if (L.type !== 'text' || !L.visible) continue; const b = textBox(d, L.text); if (p.x >= b.x - 6 && p.x <= b.x + b.w + 6 && p.y >= b.y - 6 && p.y <= b.y + b.h + 6) { d.active = L.id; A.layersChanged(); A.editText(L); return; } }
    const before = A.snapshot(), o = A.opts;
    const L = d.addLayer('Текст', 'text'); L.text = { str: 'Текст', font: o.font || 'Inter', size: o.fontSize || 72, color: A.fg, bold: !!o.bold, italic: !!o.italic, tracking: 0, leading: 1.2, align: o.align || 'left', x: p.x, y: p.y, arc: 0, stroke: { on: false, color: '#000000', width: 3 } };
    L.touch(); A.commit('Новый текстовый слой', before); A.layersChanged(); A.editText(L, true);
  },
};

// ---------- shapes ----------
const shapeTool = {
  id: 'shape', ru: 'Фигуры', key: 'U', icon: ICONS.shape, cursor: 'crosshair', opts: ['shapeKind', 'shapeFill', 'shapeStroke', 'shapeSW', 'shapeR', 'sides'],
  down(p) { this.a = A.snap(p); this.b = this.a; this.before = A.snapshot(); const o = A.opts, d = A.doc;
    this.L = d.addLayer({ rect: 'Прямоугольник', rrect: 'Скруглённый прямоугольник', ellipse: 'Эллипс', line: 'Линия', polygon: 'Многоугольник', star: 'Звезда' }[o.shapeKind] || 'Фигура', 'shape');
    this.L.shape = { kind: o.shapeKind, x: p.x, y: p.y, w: 0, h: 0, r: o.shapeR, sides: o.sides, fill: o.shapeFill === 'none' ? 'none' : A.fg, stroke: o.shapeStroke ? (o.shapeStroke === 'bg' ? A.bg : '#000000') : 'none', sw: o.shapeSW, inner: .45 };
    A.layersChanged(); },
  move(p, e) { if (!this.L) return; let b = A.snap(p); const s = this.L.shape; let w = b.x - this.a.x, h = b.y - this.a.y; if (e.shiftKey && s.kind !== 'line') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
    if (e.altKey) { s.x = this.a.x - w; s.y = this.a.y - h; s.w = w * 2; s.h = h * 2; } else { s.x = this.a.x; s.y = this.a.y; s.w = w; s.h = h; }
    if (s.kind !== 'line') { if (s.w < 0) { s.x += s.w; s.w = -s.w; } if (s.h < 0) { s.y += s.h; s.h = -s.h; } }
    this.L.touch(); A.changed(); },
  up() { if (!this.L) return; const s = this.L.shape; if (Math.abs(s.w) < 2 && Math.abs(s.h) < 2) { s.x -= 50; s.y -= 50; s.w = 100; s.h = 100; this.L.touch(); } A.commit('Новая фигура', this.before); A.layersChanged(); this.L = null; },
};

// ---------- pen ----------
const penTool = {
  id: 'pen', ru: 'Перо', key: 'P', icon: ICONS.pen, cursor: 'crosshair', opts: ['penActions'],
  down(p, e) {
    const d = A.doc;
    if (d.path && (e.ctrlKey || e.metaKey)) { // direct select: move anchor
      const k = d.path.pts.findIndex(q => dist(q, p) * d.zoom < 8); if (k >= 0) { this.dragPt = k; this.p0 = p; this.q0 = JSON.parse(JSON.stringify(d.path.pts[k])); return; }
    }
    if (!d.path || d.path.closed) d.path = { pts: [], closed: false };
    const pts = d.path.pts;
    if (pts.length > 2 && dist(p, pts[0]) * d.zoom < 9) { d.path.closed = true; A.redraw(); A.toast('Контур замкнут — выберите действие на панели параметров'); return; }
    pts.push({ x: p.x, y: p.y }); this.dragNew = pts.length - 1; A.redraw();
  },
  move(p) {
    const d = A.doc;
    if (this.dragPt != null) { const q = d.path.pts[this.dragPt], q0 = this.q0, dx = p.x - this.p0.x, dy = p.y - this.p0.y; q.x = q0.x + dx; q.y = q0.y + dy; if (q0.ix != null) { q.ix = q0.ix + dx; q.iy = q0.iy + dy; q.ox = q0.ox + dx; q.oy = q0.oy + dy; } A.redraw(); return; }
    if (this.dragNew != null) { const q = d.path.pts[this.dragNew]; if (dist(p, q) * d.zoom > 3) { q.ox = p.x; q.oy = p.y; q.ix = 2 * q.x - p.x; q.iy = 2 * q.y - p.y; A.redraw(); } }
  },
  up() { this.dragNew = null; this.dragPt = null; },
  onKey(e) { const d = A.doc; if (!d.path) return; if (e.key === 'Enter') { A.toast('Контур готов — выберите действие на панели параметров'); return true; } if (e.key === 'Escape') { d.path = null; A.redraw(); return true; } if (e.key === 'Backspace' && d.path.pts.length) { d.path.pts.pop(); A.redraw(); return true; } },
};

// ---------- hand & zoom ----------
const handTool = { id: 'hand', ru: 'Рука', key: 'H', icon: ICONS.hand, cursor: 'grab', opts: [], down(p, e) { this.s = { x: e.clientX, y: e.clientY, px: A.doc.px, py: A.doc.py }; }, move(p, e) { if (!this.s) return; A.doc.px = this.s.px + e.clientX - this.s.x; A.doc.py = this.s.py + e.clientY - this.s.y; A.redraw(); }, up() { this.s = null; } };
const zoomTool = { id: 'zoom', ru: 'Масштаб', key: 'Z', icon: ICONS.zoom, cursor: 'zoom-in', opts: ['zoomActions'], down(p, e) { A.zoomAt(e.altKey ? 1 / 1.5 : 1.5, e.offsetX, e.offsetY); } };


// watermark remover: drag a box over the watermark -> its strokes are found and filled from the surroundings
const watermarkTool = {
  id: 'watermark', ru: 'Убрать водяной знак', key: 'J', icon: null, cursor: 'crosshair', opts: ['wmPrecise'],
  down(p) { this.a = p; this.b = p; A.redraw(); },
  move(p) { if (!this.a) return; this.b = p; A.redraw(); },
  rect() { return { x: Math.min(this.a.x, this.b.x), y: Math.min(this.a.y, this.b.y), w: Math.abs(this.b.x - this.a.x), h: Math.abs(this.b.y - this.a.y) }; },
  async up() {
    if (!this.a) return; const r = this.rect(); this.a = null; A.redraw();
    if (r.w < 4 || r.h < 4) return A.toast('Обведите водяной знак рамкой — потяните пальцем или мышью');
    const T = paintTarget(); if (!T) return; if (T.kind !== 'layer') return A.toast('Выберите обычный слой с фото');
    const before = A.snapshot();
    A.busy('Убираю водяной знак…'); await new Promise(res => setTimeout(res, 30));
    try { const msg = await removeWatermark(T.cv, [r], A.opts.wmPrecise !== false, f => A.busy('Убираю водяной знак… ' + Math.round(f * 100) + '%')); A.changed(T); A.commit('Убрать водяной знак', before); A.toast(msg + '. Если остался след — обведите его ещё раз', 3500); }
    catch (e) { A.toast(e.message, 4000); } finally { A.busy(null); }
  },
  overlay(c, z) { if (!this.a) return; const r = this.rect(); c.save(); c.fillStyle = 'rgba(59,130,246,.18)'; c.fillRect(r.x, r.y, r.w, r.h); c.lineWidth = 2 / z; c.setLineDash([6 / z, 4 / z]); c.strokeStyle = '#3b82f6'; c.strokeRect(r.x, r.y, r.w, r.h); c.restore(); },
};
watermarkTool.icon = ICONS.watermark;
export const TOOLS = [
  moveTool,
  marqueeTool('marquee', 'Прямоугольная область', 'M', ICONS.marquee, 'rect'),
  marqueeTool('ellipse', 'Овальная область', 'M', ICONS.ellipse, 'ellipse'),
  lassoTool('lasso', 'Лассо', 'L', ICONS.lasso, 'free'),
  lassoTool('poly', 'Прямолинейное лассо', 'L', ICONS.poly, 'poly'),
  lassoTool('magnet', 'Магнитное лассо', 'L', ICONS.magnet, 'magnet'),
  objectTool, quickTool, wandTool,
  cropTool, eyeTool,
  makePaintTool('spot', 'Точечная восстанавливающая кисть', 'J', ICONS.spot, 'spot'),
  makePaintTool('heal', 'Восстанавливающая кисть', 'J', ICONS.heal, 'heal'),
  watermarkTool,
  patchTool,
  makePaintTool('brush', 'Кисть', 'B', ICONS.brush, 'brush'),
  makePaintTool('pencil', 'Карандаш', 'B', ICONS.pencil, 'pencil'),
  makePaintTool('clone', 'Штамп', 'S', ICONS.clone, 'clone'),
  makePaintTool('eraser', 'Ластик', 'E', ICONS.eraser, 'eraser'),
  gradientTool, bucketTool,
  makeLocalTool('blur', 'Размытие', 'R', ICONS.blur, 'blur'),
  makeLocalTool('sharpen', 'Резкость', 'R', ICONS.sharpen, 'sharpen'),
  makeLocalTool('smudge', 'Палец', 'R', ICONS.smudge, 'smudge'),
  makeLocalTool('dodge', 'Осветлитель', 'O', ICONS.dodge, 'dodge'),
  makeLocalTool('burn', 'Затемнитель', 'O', ICONS.burn, 'burn'),
  makeLocalTool('sponge', 'Губка', 'O', ICONS.sponge, 'sponge'),
  makeLocalTool('liquify', 'Пластика (деформация)', 'O', ICONS.liquify, 'liquify'),
  penTool, textTool, shapeTool, handTool, zoomTool,
];
// toolbar groups (like Photoshop flyouts)
export const GROUPS = [['move'], ['marquee', 'ellipse'], ['lasso', 'poly', 'magnet'], ['object', 'quick', 'wand'], ['crop'], ['eyedrop'], ['spot', 'heal', 'patch', 'watermark'], ['brush', 'pencil'], ['clone'], ['eraser'], ['gradient', 'bucket'], ['blur', 'sharpen', 'smudge'], ['dodge', 'burn', 'sponge', 'liquify'], ['pen'], ['text'], ['shape'], ['hand'], ['zoom']];
export { pathToCanvasPath, shapePath };
