// PhotoSiris9 — main application: viewport, input, toolbar, documents
import { initReport } from './report.js'; // first: catches errors from everything below
import { Doc, mkCanvas, ctx2d, cloneCanvas, composite, snapLayers, pushHistory, undo, redo, selEdges, selChanged, BLEND, hasSel } from './core.js';
import { TOOLS, GROUPS, bindApp, ICONS } from './tools.js';
import { pathToCanvasPath, textBox, renderText } from './render.js';
import { openFile, kvGet, kvSet, kvDel, saveProject, openProject } from './io.js';
import * as UI from './ui.js';
import { initAssistant } from './assistant.js';
import { initMobile } from './mobile.js';
import { initAccount } from './account.js';
import { initCloud } from './cloud.js';
import { initVideo } from './video.js';
import { initTG } from './tg.js';
initTG();

const $ = s => document.querySelector(s);
const view = $('#view'), vctx = view.getContext('2d');
export const A = {
  docs: [], doc: null, tool: null, fg: '#000000', bg: '#ffffff', quickMask: false,
  opts: Object.assign({
    size: 40, hard: 80, opacity: 100, flow: 100, blend: 'normal', pressure: true, strength: 50, range: 'midtones', spongeMode: 'desat',
    selMode: 'new', feather: 0, ratio: 'free', tol: 32, contig: true, aa: true, sampleAll: false, sampleSize: 1, magWidth: 10,
    aligned: true, wmPrecise: true, sample: 'layer', autoSel: false, gradType: 'linear', gradColors: 'fgbg', reverse: false,
    font: 'Inter', fontSize: 72, bold: false, italic: false, align: 'left',
    shapeKind: 'rect', shapeFill: 'fg', shapeStroke: '', shapeSW: 0, shapeR: 24, sides: 5,
  }, JSON.parse(localStorage.getItem('ps9_opts') || '{}')),
  view: { rulers: true, grid: false, guides: true, snap: true, edges: true, proof: false, gridSize: 50 },
  _need: true, _comp: null, _compDirty: true, cursor: null,
};
window.PS9 = A;
import('./fonts.js').then(F => F.setFontReadyHandler(name => { let n = 0; for (const d of A.docs) for (const L of d.layers) if (L.type === 'text' && L.text && L.text.font === name) { L.touch(); n++; } if (n) A.changed(); if (A.video && A.video.redraw) A.video.redraw(); })); bindApp(A);
Object.assign(A.view, JSON.parse(localStorage.getItem('ps9_view') || '{}'));

// ---------- core API used by tools/UI ----------
A.snapshot = () => snapLayers(A.doc);
A.commit = (name, before) => { pushHistory(A.doc, name, before); A._compDirty = true; A.redraw(); UI.refreshPanels(); A.tabs(); };
A.changed = () => { A._compDirty = true; A.redraw(); };
A.redraw = () => { A._need = true; };
A.layersChanged = () => { A._compDirty = true; A.redraw(); UI.refreshPanels(); };
A.blendOp = b => BLEND[b] || 'source-over';
A.toast = (m, ms = 2600) => { const t = document.createElement('div'); t.className = 'tst'; t.textContent = m; $('#toast').appendChild(t); setTimeout(() => t.remove(), ms); };
A.status = m => { $('#stMsg').textContent = m || ''; };
A.busy = m => { $('#busy').classList.toggle('on', !!m); $('#busyText').textContent = m || ''; };
A.setFG = c => { A.fg = c; UI.refreshColors(); };
A.setBG = c => { A.bg = c; UI.refreshColors(); };
A.saveOpts = () => localStorage.setItem('ps9_opts', JSON.stringify(A.opts));
A.cropShape = () => A.opts.cropShape || 'rect';
A.cropRatio = () => ['circle', 'square', 'star'].includes(A.cropShape()) ? 1 : A.ratioValue();
A.ratioValue = () => { const r = A.opts.ratio; if (!r || r === 'free') return 0; if (r === 'orig') return A.doc.w / A.doc.h; const [a, b] = r.split(':').map(Number); return a / b; };
A.layerAt = p => { const d = A.doc, x = Math.floor(p.x), y = Math.floor(p.y); if (x < 0 || y < 0 || x >= d.w || y >= d.h) return null;
  for (let i = d.layers.length - 1; i >= 0; i--) { const L = d.layers[i]; if (!d.isVisible(L) || L.type === 'adjust' || L.type === 'group') continue;
    let cv = L.canvas; if (L.type === 'text') cv = renderText(d, L); else if (L.type === 'shape') cv = UI.layerPix(d, L);
    if (ctx2d(cv).getImageData(x, y, 1, 1).data[3] > 10) return L.id; } return null; };
A.snap = p => {
  if (!A.view.snap || !A.doc) return p; const d = A.doc, t = 8 / d.zoom, q = { ...p };
  const xs = [0, d.w, d.w / 2], ys = [0, d.h, d.h / 2];
  if (A.view.guides) for (const g of d.guides) (g.v ? xs : ys).push(g.p);
  if (A.view.grid) { xs.push(Math.round(p.x / A.view.gridSize) * A.view.gridSize); ys.push(Math.round(p.y / A.view.gridSize) * A.view.gridSize); }
  for (const x of xs) if (Math.abs(p.x - x) < t) { q.x = x; break; }
  for (const y of ys) if (Math.abs(p.y - y) < t) { q.y = y; break; }
  return q;
};
A.snapDelta = (L, dx, dy) => {
  if (!A.view.snap) return { dx, dy };
  const b = UI.layerBounds(A.doc, L); if (!b) return { dx, dy };
  const d = A.doc, t = 8 / d.zoom, xs = [0, d.w, d.w / 2], ys = [0, d.h, d.h / 2];
  if (A.view.guides) for (const g of d.guides) (g.v ? xs : ys).push(g.p);
  const edgesX = [b.x + dx, b.x + b.w + dx, b.x + b.w / 2 + dx], edgesY = [b.y + dy, b.y + b.h + dy, b.y + b.h / 2 + dy];
  let bx = null, by = null;
  for (const e of edgesX) for (const x of xs) if (Math.abs(e - x) < t && bx === null) bx = x - e;
  for (const e of edgesY) for (const y of ys) if (Math.abs(e - y) < t && by === null) by = y - e;
  return { dx: dx + (bx || 0), dy: dy + (by || 0) };
};
A.cropTo = (x, y, w, h, noCommit) => {
  const d = A.doc, before = noCommit ? null : A.snapshot();
  const sh = cv => { const n = mkCanvas(w, h); ctx2d(n).drawImage(cv, -x, -y); return n; };
  for (const L of d.layers) { L.canvas = sh(L.canvas); if (L.mask) L.mask = sh(L.mask); if (L.text) { L.text.x -= x; L.text.y -= y; } if (L.shape) { L.shape.x -= x; L.shape.y -= y; } L.touch(); }
  if (d.sel) d.sel = sh(d.sel); d.w = w; d.h = h; d.guides = []; selChanged(d);
  if (!noCommit) { A.commit('Кадрирование', before); A.fit(); }
};
A.editText = (L, isNew) => UI.editText(L, isNew);
A.zoomAt = (f, sx, sy) => { const d = A.doc; if (!d) return; const nz = Math.max(.02, Math.min(64, d.zoom * f)); d.px = sx - (sx - d.px) * nz / d.zoom; d.py = sy - (sy - d.py) * nz / d.zoom; d.zoom = nz; A.redraw(); UI.zoomLabel(); };
A.fit = () => { const d = A.doc; if (!d) return; const W = view.clientWidth, H = view.clientHeight, pad = 40; d.zoom = Math.min((W - pad) / d.w, (H - pad) / d.h, 8); d.px = (W - d.w * d.zoom) / 2; d.py = (H - d.h * d.zoom) / 2; A.redraw(); UI.zoomLabel(); };
A.zoom100 = () => { const d = A.doc; if (!d) return; const W = view.clientWidth, H = view.clientHeight; d.zoom = 1; d.px = (W - d.w) / 2; d.py = (H - d.h) / 2; A.redraw(); UI.zoomLabel(); };

// ---------- documents ----------
A.addDoc = d => { A.docs.push(d); A.setDoc(d); requestAnimationFrame(() => A.fit()); };
A.setDoc = d => { A.doc = d; A._compDirty = true; UI.endTextEdit(); A.tabs(); UI.refreshPanels(); A.redraw(); $('#welcome').style.display = d ? 'none' : 'grid'; UI.buildOptions(); };
A.closeDoc = async d => {
  if (d.dirty && !(await UI.confirm(`Документ «${d.name}» изменён. Закрыть без сохранения?`))) return;
  const i = A.docs.indexOf(d); A.docs.splice(i, 1); kvDel('auto:' + d.id);
  A.setDoc(A.docs[Math.min(i, A.docs.length - 1)] || null);
};
A.tabs = () => {
  const t = $('#tabs'); t.innerHTML = '';
  for (const d of A.docs) {
    const e = document.createElement('div'); e.className = 'tab' + (d === A.doc ? ' on' : '');
    e.innerHTML = `<span class="tx">${esc(d.name)}${d.dirty ? ' •' : ''} <span class="muted">${Math.round(d.zoom * 100)}%</span></span><span class="cl">✕</span>`;
    e.onclick = ev => { if (ev.target.classList.contains('cl')) A.closeDoc(d); else A.setDoc(d); };
    t.appendChild(e);
  }
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
A.esc = esc;
A.newDoc = (w, h, name, fill) => {
  const d = new Doc(w, h, name || 'Без имени-' + (A.docs.length + 1)); const L = d.addLayer('Фон');
  if (fill && fill !== 'transparent') { const c = ctx2d(L.canvas); c.fillStyle = fill; c.fillRect(0, 0, w, h); }
  A.addDoc(d); return d;
};
A.openFiles = async files => {
  for (const f of files) {
    try { A.busy('Открытие ' + f.name + '…'); const d = await openFile(f); A.addDoc(d); }
    catch (e) { console.error(e); A.toast('Не удалось открыть ' + f.name + ': ' + e.message, 5000); }
    finally { A.busy(null); }
  }
};
A.undo = () => { if (A.doc && undo(A.doc)) { A._compDirty = true; A.redraw(); UI.refreshPanels(); A.tabs(); } };
A.redo = () => { if (A.doc && redo(A.doc)) { A._compDirty = true; A.redraw(); UI.refreshPanels(); A.tabs(); } };

// ---------- viewport rendering ----------
let dpr = 1, checker = null;
function resize() { dpr = window.devicePixelRatio || 1; view.width = view.clientWidth * dpr; view.height = view.clientHeight * dpr; A.redraw(); }
new ResizeObserver(resize).observe(view);
function checkerPat() {
  if (checker) return checker; const c = mkCanvas(16, 16), x = ctx2d(c); x.fillStyle = '#ffffff'; x.fillRect(0, 0, 16, 16); x.fillStyle = '#d6d6d6'; x.fillRect(0, 0, 8, 8); x.fillRect(8, 8, 8, 8); checker = vctx.createPattern(c, 'repeat'); return checker;
}
function proof(c) {
  const x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255; const k = 1 - Math.max(r, g, b);
    let C = (1 - r - k) / (1 - k || 1), M = (1 - g - k) / (1 - k || 1), Y = (1 - b - k) / (1 - k || 1);
    const tot = C + M + Y + k; if (tot > 3) { const s = 3 / tot; C *= s; M *= s; Y *= s; }
    r = (1 - C * .92) * (1 - k * .9); g = (1 - M * .88 - C * .12) * (1 - k * .9); b = (1 - Y * .85 - M * .1 - C * .05) * (1 - k * .9);
    d[i] = 18 + r * 228; d[i + 1] = 18 + g * 228; d[i + 2] = 16 + b * 226;
  }
  x.putImageData(im, 0, 0); return c;
}
let antPhase = 0;
function draw() {
  requestAnimationFrame(draw);
  const d = A.doc; const hasAnts = d && d.sel && A.view.edges && !A.quickMask;
  if (hasAnts && performance.now() - (draw._ants || 0) > 140) { draw._ants = performance.now(); antPhase = (antPhase + 1) % 8; A._need = true; }
  if (!A._need) return; A._need = false;
  const W = view.width, H = view.height; vctx.setTransform(1, 0, 0, 1, 0, 0); vctx.clearRect(0, 0, W, H);
  if (!d) return;
  if (A._compDirty || !A._comp) { A._comp = composite(d); if (A.view.proof) A._comp = proof(A._comp); A._compDirty = false; UI.onComposite(A._comp); }
  vctx.setTransform(dpr * d.zoom, 0, 0, dpr * d.zoom, dpr * d.px, dpr * d.py);
  vctx.save(); vctx.shadowColor = 'rgba(0,0,0,.45)'; vctx.shadowBlur = 18; vctx.fillStyle = '#fff'; vctx.fillRect(0, 0, d.w, d.h); vctx.restore();
  vctx.save(); vctx.scale(1 / d.zoom, 1 / d.zoom); vctx.fillStyle = checkerPat(); vctx.fillRect(0, 0, d.w * d.zoom, d.h * d.zoom); vctx.restore();
  vctx.imageSmoothingEnabled = d.zoom < 2; vctx.imageSmoothingQuality = 'high';
  vctx.drawImage(A._showOrig || A._preview || A._comp, 0, 0, d.w, d.h); // mobile UI: live preview / hold-to-compare
  const z = d.zoom;
  // quick mask
  if (A.quickMask) {
    const q = mkCanvas(d.w, d.h), qc = ctx2d(q); qc.fillStyle = 'rgba(255,40,60,.5)'; qc.fillRect(0, 0, d.w, d.h); if (d.sel) { qc.globalCompositeOperation = 'destination-out'; qc.drawImage(d.sel, 0, 0); } vctx.drawImage(q, 0, 0);
  }
  // pixel grid at high zoom
  if (z >= 12) { vctx.save(); vctx.strokeStyle = 'rgba(128,128,128,.35)'; vctx.lineWidth = 1 / z; vctx.beginPath(); const x0 = Math.max(0, Math.floor(-d.px / z)), x1 = Math.min(d.w, Math.ceil((view.clientWidth - d.px) / z)), y0 = Math.max(0, Math.floor(-d.py / z)), y1 = Math.min(d.h, Math.ceil((view.clientHeight - d.py) / z)); for (let x = x0; x <= x1; x++) { vctx.moveTo(x, y0); vctx.lineTo(x, y1); } for (let y = y0; y <= y1; y++) { vctx.moveTo(x0, y); vctx.lineTo(x1, y); } vctx.stroke(); vctx.restore(); }
  if (A.view.grid) { vctx.save(); vctx.strokeStyle = 'rgba(124,92,255,.35)'; vctx.lineWidth = 1 / z; vctx.beginPath(); const g = A.view.gridSize; for (let x = g; x < d.w; x += g) { vctx.moveTo(x, 0); vctx.lineTo(x, d.h); } for (let y = g; y < d.h; y += g) { vctx.moveTo(0, y); vctx.lineTo(d.w, y); } vctx.stroke(); vctx.restore(); }
  if (A.view.guides && d.guides.length) { vctx.save(); vctx.strokeStyle = '#22d3ee'; vctx.lineWidth = 1 / z; vctx.beginPath(); for (const g of d.guides) { if (g.v) { vctx.moveTo(g.p, -1e4); vctx.lineTo(g.p, 1e4); } else { vctx.moveTo(-1e4, g.p); vctx.lineTo(1e4, g.p); } } vctx.stroke(); vctx.restore(); }
  // selection marching ants
  if (hasAnts) {
    const e = selEdges(d); if (e) { const s = Math.max(1 / z, e.step), pts = e.pts; vctx.save();
      for (let i = 0; i < pts.length; i += 2) { const x = pts[i], y = pts[i + 1]; vctx.fillStyle = ((((x + y) / e.step / Math.max(1, Math.round(3 / (z * e.step)))) | 0) + antPhase) % 8 < 4 ? '#000' : '#fff'; vctx.fillRect(x, y, s, s); }
      vctx.restore(); }
  }
  // text box of active text layer
  const L = d.act;
  if (L && L.type === 'text' && L.text && (A.tool.id === 'text' || A.tool.id === 'move')) { const b = textBox(d, L.text); vctx.save(); vctx.strokeStyle = '#7c5cff'; vctx.setLineDash([4 / z, 3 / z]); vctx.lineWidth = 1 / z; vctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); vctx.restore(); }
  // path
  if (d.path && d.path.pts.length) {
    vctx.save(); vctx.strokeStyle = '#22d3ee'; vctx.lineWidth = 1.5 / z; vctx.beginPath(); pathToCanvasPath(vctx, d.path); vctx.stroke();
    for (const q of d.path.pts) { vctx.fillStyle = '#fff'; vctx.strokeStyle = '#22d3ee'; const s = 7 / z; vctx.fillRect(q.x - s / 2, q.y - s / 2, s, s); vctx.strokeRect(q.x - s / 2, q.y - s / 2, s, s); if (q.ox != null) { vctx.beginPath(); vctx.moveTo(q.ix, q.iy); vctx.lineTo(q.ox, q.oy); vctx.stroke(); for (const [hx, hy] of [[q.ix, q.iy], [q.ox, q.oy]]) { vctx.beginPath(); vctx.arc(hx, hy, 3 / z, 0, Math.PI * 2); vctx.fill(); } } }
    vctx.restore();
  }
  if (A.tool && A.tool.overlay) A.tool.overlay(vctx, z);
  UI.transformOverlay(vctx, z);
  // brush cursor
  if (A.cursor && A.tool && A.tool.cursor === 'brush') { const r = A.opts.size / 2; vctx.save(); vctx.lineWidth = 1 / z; vctx.strokeStyle = '#000'; vctx.beginPath(); vctx.arc(A.cursor.x, A.cursor.y, r, 0, Math.PI * 2); vctx.stroke(); vctx.strokeStyle = '#fff'; vctx.beginPath(); vctx.arc(A.cursor.x, A.cursor.y, r + 1 / z, 0, Math.PI * 2); vctx.stroke(); vctx.restore(); }
  // rulers
  if (A.view.rulers) drawRulers(d);
}
function drawRulers(d) {
  const W = view.clientWidth, H = view.clientHeight, R = 18, z = d.zoom;
  vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const dark = document.documentElement.dataset.theme === 'dark';
  vctx.fillStyle = dark ? '#15161c' : '#f2f3f7'; vctx.fillRect(0, 0, W, R); vctx.fillRect(0, 0, R, H);
  vctx.strokeStyle = dark ? '#555a6c' : '#9aa0b2'; vctx.fillStyle = dark ? '#8b90a3' : '#555a6c'; vctx.font = '9px sans-serif'; vctx.lineWidth = 1;
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]; const step = steps.find(s => s * z >= 60) || 10000;
  vctx.beginPath();
  for (let v = Math.floor(-d.px / z / step) * step; v * z + d.px < W; v += step) { const x = Math.round(v * z + d.px) + .5; if (x < R) continue; vctx.moveTo(x, 0); vctx.lineTo(x, R); vctx.fillText(String(v), x + 3, 10); for (let k = 1; k < 10; k++) { const xx = Math.round((v + step * k / 10) * z + d.px) + .5; vctx.moveTo(xx, R - (k === 5 ? 7 : 4)); vctx.lineTo(xx, R); } }
  for (let v = Math.floor(-d.py / z / step) * step; v * z + d.py < H; v += step) { const y = Math.round(v * z + d.py) + .5; if (y < R) continue; vctx.moveTo(0, y); vctx.lineTo(R, y); vctx.save(); vctx.translate(10, y + 3); vctx.rotate(-Math.PI / 2); vctx.fillText(String(v), -vctx.measureText(String(v)).width - 3, 0); vctx.restore(); for (let k = 1; k < 10; k++) { const yy = Math.round((v + step * k / 10) * z + d.py) + .5; vctx.moveTo(R - (k === 5 ? 7 : 4), yy); vctx.lineTo(R, yy); } }
  vctx.stroke();
  if (A.cursor) { vctx.strokeStyle = '#22d3ee'; vctx.beginPath(); const x = A.cursor.x * z + d.px, y = A.cursor.y * z + d.py; vctx.moveTo(x, 0); vctx.lineTo(x, R); vctx.moveTo(0, y); vctx.lineTo(R, y); vctx.stroke(); }
  vctx.fillStyle = dark ? '#1c1d25' : '#e6e8f0'; vctx.fillRect(0, 0, R, R);
}
requestAnimationFrame(draw);

// ---------- pointer input ----------
const toDoc = e => { const r = view.getBoundingClientRect(), d = A.doc; return { x: (e.clientX - r.left - d.px) / d.zoom, y: (e.clientY - r.top - d.py) / d.zoom }; };
let spaceDown = false, active = null, pointers = new Map(), gesture = null, guideDrag = null;
const hand = TOOLS.find(t => t.id === 'hand');
view.addEventListener('pointerdown', e => {
  if (!A.doc) return; view.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e);
  UI.endTextEditIfOutside(e);
  if (pointers.size === 2 && e.pointerType === 'touch') {
    if (active && active.up) { try { active.up(toDoc(e), e); } catch (_) { } if (active.id !== 'hand' && active.id !== 'zoom') A.undo(); }
    active = null; const [a, b] = [...pointers.values()]; gesture = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2, z: A.doc.zoom, px: A.doc.px, py: A.doc.py }; return;
  }
  if (pointers.size > 2) return;
  const r = view.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
  if (A.view.rulers && (sx < 18 || sy < 18) && (sx >= 18 || sy >= 18)) { guideDrag = { v: sx < 18, g: null }; return; }
  if (A.view.guides && (A.tool.id === 'move' || e.ctrlKey)) { const p = toDoc(e), t = 5 / A.doc.zoom; const g = A.doc.guides.find(g => Math.abs((g.v ? p.x : p.y) - g.p) < t); if (g) { guideDrag = { v: g.v, g }; return; } }
  if (UI.transformDown(toDoc(e), e)) { active = { transform: true }; return; }
  if (e.button === 1 || spaceDown) { active = hand; } else if (e.button === 2) return; else active = A.tool;
  if (active.down) active.down(toDoc(e), e);
});
view.addEventListener('mousedown', e => e.preventDefault());
view.addEventListener('pointermove', e => {
  if (!A.doc) return; if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e);
  if (gesture && pointers.size >= 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), cx = (a.clientX + b.clientX) / 2, cy = (a.clientY + b.clientY) / 2, r = view.getBoundingClientRect();
    const nz = Math.max(.02, Math.min(64, gesture.z * d / gesture.d)), k = nz / gesture.z, ox = gesture.cx - r.left, oy = gesture.cy - r.top;
    A.doc.zoom = nz; A.doc.px = ox - (ox - gesture.px) * k + (cx - gesture.cx); A.doc.py = oy - (oy - gesture.py) * k + (cy - gesture.cy); A.redraw(); UI.zoomLabel(); return;
  }
  const p = toDoc(e); A.cursor = p; UI.info(p);
  if (guideDrag) { const v = Math.round(guideDrag.v ? p.x : p.y); if (!guideDrag.g) { guideDrag.g = { v: guideDrag.v, p: v }; A.doc.guides.push(guideDrag.g); } guideDrag.g.p = v; A.redraw(); return; }
  if (active && active.transform) { UI.transformMove(p, e); return; }
  if (active && active.move) { const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e]; for (const ev of (evs.length ? evs : [e])) active.move(toDoc(ev), ev); }
  else if (A.tool.cursor === 'brush' || A.tool.overlay || A.view.rulers) A.redraw();
  if (!active && A.tool.hover) A.tool.hover(p, e);
});
const endPointer = e => {
  pointers.delete(e.pointerId);
  if (gesture) { if (pointers.size < 2) gesture = null; return; }
  if (guideDrag) { const g = guideDrag.g, d = A.doc; if (g && (g.p < 0 || g.p > (g.v ? d.w : d.h))) d.guides.splice(d.guides.indexOf(g), 1); guideDrag = null; A.redraw(); return; }
  if (active && active.transform) { UI.transformUp(); active = null; return; }
  if (active && active.up) active.up(toDoc(e), e); active = null; A.saveOpts();
};
view.addEventListener('pointerup', endPointer); view.addEventListener('pointercancel', endPointer);
view.addEventListener('pointerleave', () => { A.cursor = null; A.redraw(); });
view.addEventListener('dblclick', e => { if (A.tool.dbl) A.tool.dbl(toDoc(e), e); else if (A.tool.id === 'hand') A.fit(); else if (A.tool.id === 'zoom') A.zoom100(); });
view.addEventListener('contextmenu', e => { e.preventDefault(); if (A.doc) UI.contextMenu(e); });
view.addEventListener('wheel', e => {
  if (!A.doc) return; e.preventDefault(); const r = view.getBoundingClientRect();
  if (e.shiftKey && !e.ctrlKey) { A.doc.px -= e.deltaY; A.redraw(); return; }
  if (e.ctrlKey || e.altKey || Math.abs(e.deltaY) >= 40 || e.deltaMode) { A.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0015)), e.clientX - r.left, e.clientY - r.top); }
  else { A.doc.px -= e.deltaX; A.doc.py -= e.deltaY; A.redraw(); }
}, { passive: false });
// drag & drop files
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) { if (A.doc && e.shiftKey) UI.placeFiles([...e.dataTransfer.files]); else A.openFiles([...e.dataTransfer.files]); } });
window.addEventListener('paste', e => { const it = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/')); if (it) { e.preventDefault(); UI.pasteImageFile(it.getAsFile()); } });
$('#fileIn').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (UI.placeState.on) { UI.placeState.on = false; UI.placeFiles(f); } else A.openFiles(f); };

// ---------- tools & toolbar ----------
A.setTool = id => {
  if (A.tool && A.tool.id === id) return; if (A.tool && A.tool.leave) A.tool.leave();
  A.tool = TOOLS.find(t => t.id === id) || TOOLS[0]; localStorage.setItem('ps9_tool', A.tool.id);
  view.style.cursor = { move: 'move', crosshair: 'crosshair', brush: 'none', text: 'text', grab: 'grab', 'zoom-in': 'zoom-in' }[A.tool.cursor] || 'default';
  UI.buildToolbar(); UI.buildOptions(); A.redraw();
};
A.tool = TOOLS.find(t => t.id === (localStorage.getItem('ps9_tool') || 'brush')) || TOOLS[0];

// ---------- keyboard ----------
window.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.code === 'Space') { if (!spaceDown) { spaceDown = true; view.style.cursor = 'grab'; } e.preventDefault(); return; }
  if (UI.transformKey(e)) { e.preventDefault(); return; }
  if (A.tool && A.tool.onKey) { if (A.tool.onKey(e)) { e.preventDefault(); return; } }
  if (UI.shortcut(e)) { e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toUpperCase();
  if (k === 'X') { [A.fg, A.bg] = [A.bg, A.fg]; UI.refreshColors(); return; }
  if (k === 'D') { A.fg = '#000000'; A.bg = '#ffffff'; UI.refreshColors(); return; }
  if (k === 'Q') { UI.toggleQuickMask(); return; }
  if (e.key === '[' || e.key === ']') { A.opts.size = Math.max(1, Math.min(2500, Math.round(A.opts.size * (e.key === ']' ? 1.15 : 1 / 1.15)) + (e.key === ']' ? 1 : 0))); UI.buildOptions(); A.redraw(); return; }
  if (e.key === 'Tab') { e.preventDefault(); document.body.classList.toggle('nopanels'); $('#dock').style.display = document.body.classList.contains('nopanels') ? 'none' : ''; return; }
  if (e.key === 'Enter' && A.doc && A.doc.path && A.tool.id !== 'pen') return;
  // tool keys cycle within groups
  const cands = TOOLS.filter(t => typeof t.key === 'string' && t.key === k); if (cands.length) {
    const i = cands.findIndex(t => t.id === A.tool.id); A.setTool(e.shiftKey && i >= 0 ? cands[(i + 1) % cands.length].id : (i >= 0 ? A.tool.id : UI.lastInGroup(cands[0].id))); return;
  }
  if (/^[0-9]$/.test(e.key) && A.doc && A.doc.act) { const v = e.key === '0' ? 100 : +e.key * 10; if (A.tool.opts.includes('opacity')) { A.opts.opacity = v; UI.buildOptions(); } else { const b = A.snapshot(); A.doc.act.opacity = v / 100; A.doc.act.touch(); A.commit('Непрозрачность', b); } }
});
window.addEventListener('keyup', e => { if (e.code === 'Space') { spaceDown = false; A.setTool(A.tool.id); view.style.cursor = { move: 'move', crosshair: 'crosshair', brush: 'none', text: 'text', grab: 'grab', 'zoom-in': 'zoom-in' }[A.tool.cursor] || 'default'; } });

// ---------- autosave & recovery ----------
setInterval(async () => {
  for (const d of A.docs) if (d.dirty && d._autoVer !== d.hpos + ':' + d.history.length) {
    try { const b = await saveProject(d); await kvSet('auto:' + d.id, { name: d.name, blob: b, t: Date.now() }); d._autoVer = d.hpos + ':' + d.history.length; const list = new Set((await kvGet('autolist')) || []); list.add(d.id); await kvSet('autolist', [...list]); } catch (e) { console.warn(e); }
  }
}, 45000);
window.addEventListener('beforeunload', e => { if (A.docs.some(d => d.dirty)) { e.preventDefault(); e.returnValue = ''; } });
async function recover() {
  const list = (await kvGet('autolist')) || []; const items = [];
  for (const id of list) { const it = await kvGet('auto:' + id); if (it) items.push({ id, ...it }); }
  await kvSet('autolist', []);
  if (!items.length) return;
  if (await UI.confirm(`Найдены незаконченные проекты (${items.length}): ${items.map(i => '«' + i.name + '»').join(', ')}. Восстановить?`)) {
    for (const it of items) { try { const d = await openProject(await it.blob.arrayBuffer()); d.name = it.name; d.dirty = true; A.addDoc(d); } catch (e) { A.toast('Не удалось восстановить ' + it.name); } }
  }
  for (const it of items) kvDel('auto:' + it.id);
}

// desktop (Windows) integration: files opened with PS9
if (window.ps9desktop) window.ps9desktop.onOpenFile((name, buf) => A.openFiles([new File([buf], name)]));
// ---------- start ----------
UI.init(A);
initAssistant(A);
initReport(A);
initAccount(A);
initCloud(A);
initVideo(A);
initMobile(A);
{ const t0 = A.tool.id; A.tool = null; A.setTool(t0); }
recover();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
