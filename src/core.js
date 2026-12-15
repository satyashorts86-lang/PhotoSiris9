// PhotoSiris9 — core: documents, layers, compositing, history, selection
export const BLEND = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  'color-dodge': 'color-dodge', 'color-burn': 'color-burn', 'hard-light': 'hard-light', 'soft-light': 'soft-light',
  difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
  dissolve: 'source-over', 'linear-dodge': 'lighter',
};
export const BLEND_RU = {
  normal: 'Обычный', dissolve: 'Растворение', darken: 'Затемнение', multiply: 'Умножение', 'color-burn': 'Затемнение основы',
  lighten: 'Замена светлым', screen: 'Экран', 'color-dodge': 'Осветление основы', 'linear-dodge': 'Линейный осветлитель',
  overlay: 'Перекрытие', 'soft-light': 'Мягкий свет', 'hard-light': 'Жёсткий свет', difference: 'Разница', exclusion: 'Исключение',
  hue: 'Цветовой тон', saturation: 'Насыщенность', color: 'Цветность', luminosity: 'Яркость',
};

let _id = 1;
export const uid = () => _id++;
export function mkCanvas(w, h) {
  const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c;
}
export function ctx2d(c, opt) { return c.getContext('2d', Object.assign({ willReadFrequently: true }, opt || {})); }
export function cloneCanvas(src) { const c = mkCanvas(src.width, src.height); ctx2d(c).drawImage(src, 0, 0); return c; }
export function clamp(v, a = 0, b = 255) { return v < a ? a : v > b ? b : v; }

export class Layer {
  constructor(doc, name, type = 'raster') {
    this.id = uid(); this.name = name; this.type = type;
    this.canvas = mkCanvas(doc.w, doc.h);
    this.visible = true; this.opacity = 1; this.fill = 1; this.blend = 'normal'; this.locked = false; this.lockAlpha = false;
    this.mask = null; this.maskOn = true; this.vmask = null; this.clip = false; this.parent = null; // group id
    this.style = {}; this.text = null; this.shape = null; this.adjust = null; this.smart = null;
    this.ver = 1; this.dx = 0; this.dy = 0; this.collapsed = false;
  }
  touch() { this.ver++; this._cache = null; }
}

export class Doc {
  constructor(w, h, name = 'Без имени') {
    this.id = uid(); this.w = w; this.h = h; this.name = name; this.layers = []; this.active = null;
    this.sel = null; this.selVer = 0; this.history = []; this.hpos = -1; this.dirty = false;
    this.zoom = 1; this.px = 0; this.py = 0; this.guides = []; this.path = null; this.mode = 'RGB'; this.dpi = 72;
    this.selected = new Set();
  }
  layer(id) { return this.layers.find(l => l.id === id); }
  get act() { return this.layer(this.active); }
  addLayer(name, type, idx) {
    const L = new Layer(this, name || ('Слой ' + (this.layers.length + 1)), type);
    const a = this.act;
    if (idx === undefined) idx = a ? this.layers.indexOf(a) + 1 : this.layers.length;
    if (a && a.type === 'group') L.parent = a.id; else if (a) L.parent = a.parent;
    this.layers.splice(idx, 0, L); this.active = L.id; return L;
  }
  children(gid) { return this.layers.filter(l => l.parent === gid); }
  isVisible(L) { let p = L; while (p) { if (!p.visible) return false; p = p.parent ? this.layer(p.parent) : null; } return true; }
}

// ---------- selection ----------
export function selCanvas(doc) { if (!doc.sel) { doc.sel = mkCanvas(doc.w, doc.h); } return doc.sel; }
export function hasSel(doc) { return !!doc.sel && !doc.selEmpty; }
export function selBounds(doc) {
  if (!doc.sel) return null;
  const d = ctx2d(doc.sel).getImageData(0, 0, doc.w, doc.h).data;
  let x0 = doc.w, y0 = doc.h, x1 = -1, y1 = -1;
  for (let y = 0; y < doc.h; y++) { const r = y * doc.w * 4; for (let x = 0; x < doc.w; x++) if (d[r + x * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
export function selChanged(doc) {
  doc.selVer++; doc._edge = null;
  if (doc.sel) { doc.selEmpty = !selBounds(doc); if (doc.selEmpty) { doc.sel = null; doc.selEmpty = false; } }
}
export function applySelOp(doc, drawFn, mode) {
  // mode: new | add | sub | inter
  const tmp = mkCanvas(doc.w, doc.h); const t = ctx2d(tmp); t.fillStyle = '#000'; drawFn(t);
  if (mode === 'new' || !doc.sel) { if (mode === 'sub') return; doc.sel = tmp; }
  else {
    const s = ctx2d(doc.sel);
    s.globalCompositeOperation = mode === 'add' ? 'source-over' : mode === 'sub' ? 'destination-out' : 'destination-in';
    s.drawImage(tmp, 0, 0); s.globalCompositeOperation = 'source-over';
  }
  selChanged(doc);
}
export function selEdges(doc) {
  if (!doc.sel) return null; if (doc._edge) return doc._edge;
  const W = doc.w, H = doc.h, d = ctx2d(doc.sel).getImageData(0, 0, W, H).data, pts = [];
  const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 127;
  const step = Math.max(1, Math.round(Math.max(W, H) / 2500));
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    if (on(x, y) && (!on(x - step, y) || !on(x + step, y) || !on(x, y - step) || !on(x, y + step))) pts.push(x, y);
    if (pts.length > 400000) break;
  }
  doc._edge = { pts, step }; return doc._edge;
}

// ---------- history ----------
export function snapLayers(doc) {
  return {
    w: doc.w, h: doc.h, active: doc.active,
    layers: doc.layers.map(L => ({ L, canvas: cloneCanvas(L.canvas), mask: L.mask ? cloneCanvas(L.mask) : null, props: snapProps(L) })),
    sel: doc.sel ? cloneCanvas(doc.sel) : null,
  };
}
function snapProps(L) {
  return JSON.parse(JSON.stringify({ name: L.name, visible: L.visible, opacity: L.opacity, fill: L.fill, blend: L.blend, locked: L.locked, lockAlpha: L.lockAlpha, maskOn: L.maskOn, clip: L.clip, parent: L.parent, style: L.style, text: L.text, shape: L.shape, adjust: L.adjust, vmask: L.vmask, collapsed: L.collapsed }));
}
export function restoreSnap(doc, s) {
  doc.w = s.w; doc.h = s.h; doc.active = s.active;
  doc.layers = s.layers.map(o => { const L = o.L; L.canvas = cloneCanvas(o.canvas); L.mask = o.mask ? cloneCanvas(o.mask) : null; Object.assign(L, JSON.parse(JSON.stringify(o.props))); L.touch(); return L; });
  doc.sel = s.sel ? cloneCanvas(s.sel) : null; selChanged(doc);
}
const MAXH = 40;
export function pushHistory(doc, name, before) {
  // before: snapshot taken before the change
  doc.history.length = doc.hpos + 1;
  doc.history.push({ name, before, after: snapLayers(doc) });
  if (doc.history.length > MAXH) doc.history.shift();
  doc.hpos = doc.history.length - 1; doc.dirty = true;
}
export function undo(doc) { if (doc.hpos < 0) return false; restoreSnap(doc, doc.history[doc.hpos].before); doc.hpos--; return true; }
export function redo(doc) { if (doc.hpos >= doc.history.length - 1) return false; doc.hpos++; restoreSnap(doc, doc.history[doc.hpos].after); return true; }
export function gotoHistory(doc, i) {
  while (doc.hpos > i) undo(doc);
  while (doc.hpos < i) redo(doc);
}

// ---------- compositing ----------
import { renderText, renderShape, applyAdjustment, applyStyles, pathToCanvasPath } from './render.js';

function layerPixels(doc, L) {
  // returns canvas with content of the layer (text/shape rendered), mask applied, styles applied
  let src = L.canvas;
  if (L.type === 'text' && L.text) src = renderText(doc, L);
  else if (L.type === 'shape' && L.shape) src = renderShape(doc, L);
  const needMask = (L.mask && L.maskOn) || L.vmask;
  const hasStyle = L.style && Object.keys(L.style).some(k => L.style[k] && L.style[k].on);
  if (!needMask && !hasStyle && L.fill === 1 && !L.dx && !L.dy) return src;
  const key = L.ver + ':' + (L._mver || 0) + ':' + L.dx + ':' + L.dy;
  if (L._cache && L._cacheKey === key) return L._cache;
  let out = mkCanvas(doc.w, doc.h); let c = ctx2d(out);
  c.globalAlpha = L.fill; c.drawImage(src, L.dx, L.dy); c.globalAlpha = 1;
  if (hasStyle) out = applyStyles(doc, out, L.style, src, L.dx, L.dy);
  c = ctx2d(out);
  if (L.mask && L.maskOn) { c.globalCompositeOperation = 'destination-in'; c.drawImage(L.mask, 0, 0); }
  if (L.vmask) { c.globalCompositeOperation = 'destination-in'; c.fillStyle = '#000'; c.beginPath(); pathToCanvasPath(c, L.vmask); c.fill(); }
  c.globalCompositeOperation = 'source-over';
  L._cache = out; L._cacheKey = key; return out;
}

function drawLayerOnto(ctx, doc, L, canvas) {
  ctx.save(); ctx.globalAlpha = L.opacity; ctx.globalCompositeOperation = BLEND[L.blend] || 'source-over';
  if (L.blend === 'dissolve' && L.opacity < 1) { ctx.globalAlpha = 1; ctx.drawImage(dissolve(doc, canvas, L.opacity), 0, 0); }
  else ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}
function dissolve(doc, src, op) {
  const c = mkCanvas(doc.w, doc.h), x = ctx2d(c); x.drawImage(src, 0, 0);
  const im = x.getImageData(0, 0, doc.w, doc.h), d = im.data;
  let s = 12345; for (let i = 3; i < d.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x7fffffff) < op * d[i] / 255 ? 255 : 0; }
  x.putImageData(im, 0, 0); return c;
}

export function composeGroup(doc, gid, onlyIds) {
  const out = mkCanvas(doc.w, doc.h), ctx = ctx2d(out);
  const list = doc.layers.filter(l => l.parent === gid);
  let i = 0;
  while (i < list.length) {
    const L = list[i];
    if (!L.visible) { i++; while (i < list.length && list[i].clip) i++; continue; }
    // collect clipped layers above
    const clipped = []; let j = i + 1;
    while (j < list.length && list[j].clip) { clipped.push(list[j]); j++; }
    if (L.type === 'adjust') {
      const adjusted = applyAdjustment(doc, out, L);
      let a = adjusted;
      if ((L.mask && L.maskOn) || L.vmask) {
        a = mkCanvas(doc.w, doc.h); const ac = ctx2d(a); ac.drawImage(adjusted, 0, 0); ac.globalCompositeOperation = 'destination-in';
        if (L.mask && L.maskOn) ac.drawImage(L.mask, 0, 0);
        if (L.vmask) { ac.fillStyle = '#000'; ac.beginPath(); pathToCanvasPath(ac, L.vmask); ac.fill(); }
      }
      if (clipped.length === 0 || true) drawLayerOnto(ctx, doc, Object.assign(Object.create(L), { blend: L.blend === 'normal' ? 'normal' : L.blend }), a);
      i = j; continue;
    }
    let pix = L.type === 'group' ? composeGroupLayer(doc, L) : layerPixels(doc, L);
    if (clipped.length) {
      const base = mkCanvas(doc.w, doc.h), bc = ctx2d(base); bc.drawImage(pix, 0, 0);
      for (const C of clipped) {
        if (!C.visible) continue;
        if (C.type === 'adjust') {
          const adj = applyAdjustment(doc, base, C); const m = mkCanvas(doc.w, doc.h), mc = ctx2d(m);
          mc.drawImage(adj, 0, 0); if (C.mask && C.maskOn) { mc.globalCompositeOperation = 'destination-in'; mc.drawImage(C.mask, 0, 0); }
          bc.save(); bc.globalAlpha = C.opacity; bc.globalCompositeOperation = 'source-atop'; bc.drawImage(m, 0, 0); bc.restore();
          continue;
        }
        const cp = C.type === 'group' ? composeGroupLayer(doc, C) : layerPixels(doc, C);
        bc.save(); bc.globalAlpha = C.opacity; bc.globalCompositeOperation = 'source-atop';
        if (C.blend !== 'normal') {
          // blend within base alpha: draw blended into temp then clip
          const t = mkCanvas(doc.w, doc.h), tc = ctx2d(t); tc.drawImage(base, 0, 0);
          tc.globalCompositeOperation = BLEND[C.blend]; tc.globalAlpha = C.opacity; tc.drawImage(cp, 0, 0);
          tc.globalCompositeOperation = 'destination-in'; tc.globalAlpha = 1; tc.drawImage(base, 0, 0);
          bc.restore(); bc.clearRect(0, 0, doc.w, doc.h); bc.drawImage(t, 0, 0); continue;
        }
        bc.drawImage(cp, 0, 0); bc.restore();
      }
      pix = base;
    }
    drawLayerOnto(ctx, doc, L, pix);
    i = j;
  }
  return out;
}
function composeGroupLayer(doc, G) {
  const g = composeGroup(doc, G.id);
  if ((G.mask && G.maskOn) || G.vmask) {
    const c = ctx2d(g); c.globalCompositeOperation = 'destination-in';
    if (G.mask && G.maskOn) c.drawImage(G.mask, 0, 0);
    if (G.vmask) { c.fillStyle = '#000'; c.beginPath(); pathToCanvasPath(c, G.vmask); c.fill(); }
  }
  return g;
}
export function composite(doc) { return composeGroup(doc, null); }

// sample merged image
export function mergedData(doc) { const c = composite(doc); return ctx2d(c).getImageData(0, 0, doc.w, doc.h); }
