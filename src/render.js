// rendering of text, shapes, styles, adjustment layers
import { mkCanvas, ctx2d } from './core.js';
import { runAdjust } from './adjust.js';

export function pathToCanvasPath(c, P) {
  const p = P.pts; if (!p || !p.length) return;
  c.moveTo(p[0].x, p[0].y);
  const seg = (a, b) => {
    const c1x = a.ox ?? a.x, c1y = a.oy ?? a.y, c2x = b.ix ?? b.x, c2y = b.iy ?? b.y;
    if (c1x === a.x && c1y === a.y && c2x === b.x && c2y === b.y) c.lineTo(b.x, b.y); else c.bezierCurveTo(c1x, c1y, c2x, c2y, b.x, b.y);
  };
  for (let i = 1; i < p.length; i++) seg(p[i - 1], p[i]);
  if (P.closed && p.length > 2) { seg(p[p.length - 1], p[0]); c.closePath(); }
}

import { needFont } from './fonts.js';
export function fontCss(t) { needFont(t.font); return `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${t.size}px "${t.font}", sans-serif`; }

export function textLines(c, t) {
  const lines = String(t.str || '').split('\n');
  return lines.map(s => ({ s, w: measureTracked(c, s, t.tracking || 0) }));
}
function measureTracked(c, s, tr) { return c.measureText(s).width + Math.max(0, s.length - 1) * tr; }
function drawTracked(c, s, x, y, tr, stroke) {
  if (!tr) { if (stroke) c.strokeText(s, x, y); c.fillText(s, x, y); return; }
  for (const ch of s) { if (stroke) c.strokeText(ch, x, y); c.fillText(ch, x, y); x += c.measureText(ch).width + tr; }
}

export function textBox(doc, t) {
  const c = ctx2d(mkCanvas(2, 2)); c.font = fontCss(t);
  const ls = textLines(c, t), lh = t.size * (t.leading || 1.2);
  const w = Math.max(10, ...ls.map(l => l.w));
  let x = t.x; if (t.align === 'center') x -= w / 2; else if (t.align === 'right') x -= w;
  return { x, y: t.y - t.size * .85, w, h: lh * ls.length };
}

export function renderText(doc, L) {
  if (L._tcache && L._tkey === L.ver + ':' + doc.w + 'x' + doc.h) return L._tcache;
  const t = L.text, out = mkCanvas(doc.w, doc.h), c = ctx2d(out);
  c.font = fontCss(t); c.fillStyle = t.color; c.textBaseline = 'alphabetic';
  if (t.stroke && t.stroke.on) { c.strokeStyle = t.stroke.color; c.lineWidth = t.stroke.width * 2; c.lineJoin = 'round'; }
  const st = t.stroke && t.stroke.on;
  const ls = textLines(c, t), lh = t.size * (t.leading || 1.2);
  if (t.arc && Math.abs(t.arc) > 0.5) {
    // text along a circular arc: arc = bend angle in degrees for the whole first line
    const s = ls.map(l => l.s).join(' '), total = measureTracked(c, s, t.tracking || 0);
    const ang = t.arc * Math.PI / 180, R = total / Math.abs(ang);
    const cx = t.x, cy = t.y + (ang > 0 ? R : -R);
    let a = -Math.PI / 2 - ang / 2 * Math.sign(ang) * (ang > 0 ? 1 : -1);
    if (ang < 0) a = Math.PI / 2 + Math.abs(ang) / 2;
    for (const ch of s) {
      const w = c.measureText(ch).width + (t.tracking || 0), da = w / R * (ang > 0 ? 1 : -1);
      const mid = a + da / 2;
      c.save(); c.translate(cx + R * Math.cos(mid), cy + R * Math.sin(mid)); c.rotate(mid + (ang > 0 ? Math.PI / 2 : -Math.PI / 2));
      if (st) c.strokeText(ch, -c.measureText(ch).width / 2, 0); c.fillText(ch, -c.measureText(ch).width / 2, 0); c.restore();
      a += da;
    }
  } else {
    ls.forEach((l, i) => {
      let x = t.x; if (t.align === 'center') x -= l.w / 2; else if (t.align === 'right') x -= l.w;
      drawTracked(c, l.s, x, t.y + i * lh, t.tracking || 0, st);
    });
  }
  if (t.underline) { const b = textBox(doc, t); c.fillRect(b.x, t.y + t.size * .12, b.w, Math.max(1, t.size / 16)); }
  L._tcache = out; L._tkey = L.ver + ':' + doc.w + 'x' + doc.h; return out;
}

export function shapePath(c, s) {
  const { x, y, w, h } = s;
  if (s.kind === 'rect') c.rect(x, y, w, h);
  else if (s.kind === 'rrect') { const r = Math.min(s.r || 20, Math.abs(w) / 2, Math.abs(h) / 2); c.roundRect(Math.min(x, x + w), Math.min(y, y + h), Math.abs(w), Math.abs(h), r); }
  else if (s.kind === 'ellipse') c.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
  else if (s.kind === 'line') { c.moveTo(x, y); c.lineTo(x + w, y + h); }
  else if (s.kind === 'polygon' || s.kind === 'star') {
    const n = s.sides || 5, cx = x + w / 2, cy = y + h / 2, rx = Math.abs(w / 2), ry = Math.abs(h / 2);
    const m = s.kind === 'star' ? n * 2 : n;
    for (let i = 0; i < m; i++) {
      const a = -Math.PI / 2 + i * Math.PI * 2 / m, k = s.kind === 'star' && i % 2 ? (s.inner || .45) : 1;
      const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k; i ? c.lineTo(px, py) : c.moveTo(px, py);
    }
    c.closePath();
  } else if (s.kind === 'path' && s.path) pathToCanvasPath(c, s.path);
}
export function renderShape(doc, L) {
  if (L._scache && L._skey === L.ver + ':' + doc.w + 'x' + doc.h) return L._scache;
  const s = L.shape, out = mkCanvas(doc.w, doc.h), c = ctx2d(out);
  c.beginPath(); shapePath(c, s);
  if (s.fill && s.fill !== 'none' && s.kind !== 'line') { c.fillStyle = s.fill; c.fill(); }
  if (s.sw > 0 && s.stroke && s.stroke !== 'none') { c.strokeStyle = s.stroke; c.lineWidth = s.sw; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke(); }
  L._scache = out; L._skey = L.ver + ':' + doc.w + 'x' + doc.h; return out;
}

function silhouette(doc, src, color, blur, dx = 0, dy = 0, spread = 0) {
  const out = mkCanvas(doc.w, doc.h), c = ctx2d(out);
  if (blur > 0) c.filter = `blur(${blur}px)`;
  if (spread > 0) {
    const n = Math.min(32, 8 + spread * 2);
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; c.drawImage(src, dx + Math.cos(a) * spread, dy + Math.sin(a) * spread); }
    c.drawImage(src, dx, dy);
  } else c.drawImage(src, dx, dy);
  c.filter = 'none'; c.globalCompositeOperation = 'source-in'; c.fillStyle = color; c.fillRect(0, 0, doc.w, doc.h);
  return out;
}

export function applyStyles(doc, content, st) {
  const out = mkCanvas(doc.w, doc.h), c = ctx2d(out);
  const ds = st.dropShadow, og = st.outerGlow, sk = st.stroke, co = st.colorOverlay, go = st.gradientOverlay, is = st.innerShadow, ig = st.innerGlow;
  if (ds && ds.on) {
    const a = (ds.angle ?? 135) * Math.PI / 180, d = ds.dist ?? 10;
    c.globalAlpha = ds.opacity ?? .75; c.drawImage(silhouette(doc, content, ds.color || '#000', ds.size ?? 10, -Math.cos(a) * d, Math.sin(a) * d, ds.spread || 0), 0, 0);
  }
  if (og && og.on) { c.globalAlpha = og.opacity ?? .8; c.globalCompositeOperation = 'source-over'; c.drawImage(silhouette(doc, content, og.color || '#ffe680', og.size ?? 15, 0, 0, (og.spread || 0)), 0, 0); }
  c.globalAlpha = 1;
  if (sk && sk.on && sk.pos !== 'inside') { c.drawImage(silhouette(doc, content, sk.color || '#000', 0, 0, 0, sk.size ?? 3), 0, 0); }
  // content + overlays
  const body = mkCanvas(doc.w, doc.h), b = ctx2d(body); b.drawImage(content, 0, 0);
  if (co && co.on) { b.globalCompositeOperation = 'source-atop'; b.globalAlpha = co.opacity ?? 1; b.fillStyle = co.color || '#f00'; b.fillRect(0, 0, doc.w, doc.h); b.globalAlpha = 1; }
  if (go && go.on) {
    b.globalCompositeOperation = 'source-atop'; b.globalAlpha = go.opacity ?? 1;
    const ang = (go.angle ?? 90) * Math.PI / 180, cx = doc.w / 2, cy = doc.h / 2, r = Math.hypot(doc.w, doc.h) / 2;
    const g = b.createLinearGradient(cx - Math.cos(ang) * r, cy + Math.sin(ang) * r, cx + Math.cos(ang) * r, cy - Math.sin(ang) * r);
    g.addColorStop(0, go.c1 || '#000'); g.addColorStop(1, go.c2 || '#fff'); b.fillStyle = g; b.fillRect(0, 0, doc.w, doc.h); b.globalAlpha = 1;
  }
  if ((is && is.on) || (ig && ig.on)) {
    const inv = mkCanvas(doc.w, doc.h), ic = ctx2d(inv); ic.fillStyle = '#000'; ic.fillRect(0, 0, doc.w, doc.h); ic.globalCompositeOperation = 'destination-out'; ic.drawImage(content, 0, 0);
    if (is && is.on) { const a = (is.angle ?? 135) * Math.PI / 180, d = is.dist ?? 6; b.globalCompositeOperation = 'source-atop'; b.globalAlpha = is.opacity ?? .7; b.drawImage(silhouette(doc, inv, is.color || '#000', is.size ?? 8, -Math.cos(a) * d, Math.sin(a) * d), 0, 0); }
    if (ig && ig.on) { b.globalCompositeOperation = 'source-atop'; b.globalAlpha = ig.opacity ?? .8; b.drawImage(silhouette(doc, inv, ig.color || '#fff', ig.size ?? 10), 0, 0); }
    b.globalAlpha = 1;
  }
  if (sk && sk.on && sk.pos === 'inside') {
    const inv = mkCanvas(doc.w, doc.h), ic = ctx2d(inv); ic.fillStyle = '#000'; ic.fillRect(0, 0, doc.w, doc.h); ic.globalCompositeOperation = 'destination-out'; ic.drawImage(content, 0, 0);
    b.globalCompositeOperation = 'source-atop'; b.drawImage(silhouette(doc, inv, sk.color || '#000', 0, 0, 0, sk.size ?? 3), 0, 0);
  }
  b.globalCompositeOperation = 'source-over';
  c.drawImage(body, 0, 0);
  return out;
}

const _hc = mkCanvas(48, 48), _hx = ctx2d(_hc);
function quickHash(cv) {
  _hx.clearRect(0, 0, 48, 48); _hx.drawImage(cv, 0, 0, 48, 48);
  const d = _hx.getImageData(0, 0, 48, 48).data; let h = 2166136261;
  for (let i = 0; i < d.length; i += 3) { h ^= d[i]; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function applyAdjustment(doc, below, L) {
  const key = L.ver + ':' + JSON.stringify(L.adjust.p).length + ':' + quickHash(below) + ':' + doc.w + 'x' + doc.h;
  if (L._acache && L._akey === key) return L._acache;
  const out = mkCanvas(doc.w, doc.h), c = ctx2d(out); c.drawImage(below, 0, 0);
  const im = c.getImageData(0, 0, doc.w, doc.h);
  runAdjust(L.adjust.kind, im, L.adjust.p);
  c.putImageData(im, 0, 0); L._acache = out; L._akey = key; return out;
}
