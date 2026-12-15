// file formats: open / save / export
import { Doc, Layer, mkCanvas, ctx2d, cloneCanvas, uid } from './core.js';
import { composite } from './core.js';
import { readPsd, writePsd, initializeCanvas } from 'ag-psd';
import * as UTIF from 'utif';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

const PSD_BLEND_IN = { 'normal': 'normal', 'dissolve': 'dissolve', 'darken': 'darken', 'multiply': 'multiply', 'color burn': 'color-burn', 'linear burn': 'multiply', 'darker color': 'darken', 'lighten': 'lighten', 'screen': 'screen', 'color dodge': 'color-dodge', 'linear dodge': 'linear-dodge', 'lighter color': 'lighten', 'overlay': 'overlay', 'soft light': 'soft-light', 'hard light': 'hard-light', 'vivid light': 'hard-light', 'linear light': 'hard-light', 'pin light': 'hard-light', 'hard mix': 'hard-light', 'difference': 'difference', 'exclusion': 'exclusion', 'subtract': 'difference', 'divide': 'color-dodge', 'hue': 'hue', 'saturation': 'saturation', 'color': 'color', 'luminosity': 'luminosity', 'pass through': 'normal' };
const PSD_BLEND_OUT = { 'normal': 'normal', 'dissolve': 'dissolve', 'darken': 'darken', 'multiply': 'multiply', 'color-burn': 'color burn', 'lighten': 'lighten', 'screen': 'screen', 'color-dodge': 'color dodge', 'linear-dodge': 'linear dodge', 'overlay': 'overlay', 'soft-light': 'soft light', 'hard-light': 'hard light', 'difference': 'difference', 'exclusion': 'exclusion', 'hue': 'hue', 'saturation': 'saturation', 'color': 'color', 'luminosity': 'luminosity' };

initializeCanvas((w, h) => mkCanvas(w, h));

export function ext(name) { return (name.split('.').pop() || '').toLowerCase(); }
export async function fileToCanvas(file) {
  const bmp = await createImageBitmap(file).catch(async () => {
    const url = URL.createObjectURL(file); const img = new Image(); img.src = url; await img.decode(); return img;
  });
  const c = mkCanvas(bmp.width || 800, bmp.height || 600); ctx2d(c).drawImage(bmp, 0, 0); return c;
}

export async function openFile(file) {
  const e = ext(file.name), base = file.name.replace(/\.[^.]+$/, '');
  if (e === 'psd' || e === 'psb') return openPSD(await file.arrayBuffer(), base);
  if (e === 'ps9') return openProject(await file.arrayBuffer());
  if (e === 'tif' || e === 'tiff') return openTIFF(await file.arrayBuffer(), base);
  if (e === 'pdf') return openPDF(await file.arrayBuffer(), base);
  if (e === 'svg') {
    const txt = await file.text(), img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(txt); await img.decode();
    const w = img.naturalWidth || 1000, h = img.naturalHeight || 1000, c = mkCanvas(w, h); ctx2d(c).drawImage(img, 0, 0, w, h); return docFromCanvas(c, base);
  }
  return docFromCanvas(await fileToCanvas(file), base);
}
export function docFromCanvas(c, name) {
  const d = new Doc(c.width, c.height, name); const L = d.addLayer('Фон'); ctx2d(L.canvas).drawImage(c, 0, 0); return d;
}

function openPSD(buf, name) {
  const psd = readPsd(new Uint8Array(buf), { skipThumbnail: true, useImageData: false });
  const d = new Doc(psd.width, psd.height, name);
  const walk = (children, parent) => {
    for (const ch of children || []) {
      const isGroup = !!ch.children;
      const L = new Layer(d, ch.name || 'Слой', isGroup ? 'group' : 'raster');
      L.parent = parent; L.visible = !ch.hidden; L.opacity = ch.opacity ?? 1; L.blend = PSD_BLEND_IN[ch.blendMode] || 'normal';
      L.clip = !!ch.clipping; L.fill = ch.fillOpacity ?? 1;
      if (ch.canvas) ctx2d(L.canvas).drawImage(ch.canvas, ch.left || 0, ch.top || 0);
      if (ch.mask && ch.mask.canvas) {
        L.mask = mkCanvas(d.w, d.h); const mc = ctx2d(L.mask); mc.fillStyle = (ch.mask.defaultColor ?? 255) ? '#fff' : '#000'; mc.fillRect(0, 0, d.w, d.h);
        const m = ch.mask.canvas, t = mkCanvas(m.width, m.height), tc = ctx2d(t); tc.drawImage(m, 0, 0); const im = tc.getImageData(0, 0, t.width, t.height);
        for (let i = 0; i < im.data.length; i += 4) { im.data[i + 3] = im.data[i]; im.data[i] = im.data[i + 1] = im.data[i + 2] = 255; } tc.putImageData(im, 0, 0);
        mc.clearRect(ch.mask.left || 0, ch.mask.top || 0, m.width, m.height); mc.drawImage(t, ch.mask.left || 0, ch.mask.top || 0);
        L.maskOn = !ch.mask.disabled; maskToAlpha(L.mask);
      }
      if (ch.text && ch.text.text) L.name = ch.name || ch.text.text.slice(0, 24);
      const fx = ch.effects;
      if (fx) {
        const col = c => c ? `rgb(${c.r | 0},${c.g | 0},${c.b | 0})` : '#000';
        const ds = fx.dropShadow && fx.dropShadow[0];
        if (ds && ds.enabled !== false) L.style.dropShadow = { on: true, color: col(ds.color), opacity: ds.opacity ?? .75, angle: ds.angle ?? 120, dist: ds.distance?.value ?? 5, size: ds.size?.value ?? 5 };
        const st = fx.stroke && fx.stroke[0];
        if (st && st.enabled !== false) L.style.stroke = { on: true, color: col(st.color), size: st.size?.value ?? 3, pos: st.position === 'inside' ? 'inside' : 'outside' };
        if (fx.outerGlow && fx.outerGlow.enabled !== false) L.style.outerGlow = { on: true, color: col(fx.outerGlow.color), opacity: fx.outerGlow.opacity ?? .75, size: fx.outerGlow.size?.value ?? 10 };
        const so = fx.solidFill && fx.solidFill[0];
        if (so && so.enabled !== false) L.style.colorOverlay = { on: true, color: col(so.color), opacity: so.opacity ?? 1 };
      }
      d.layers.push(L);
      if (isGroup) { L.collapsed = !ch.opened; walk(ch.children, L.id); }
    }
  };
  walk(psd.children, null);
  if (!d.layers.length && psd.canvas) { const L = d.addLayer('Фон'); ctx2d(L.canvas).drawImage(psd.canvas, 0, 0); }
  d.active = d.layers.length ? d.layers[d.layers.length - 1].id : null;
  return d;
}
export function maskToAlpha(cv) {
  // our masks store coverage in alpha channel
  const c = ctx2d(cv), im = c.getImageData(0, 0, cv.width, cv.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] === 0 ? 0 : (d[i] * d[i + 3] / 255); d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = a; } c.putImageData(im, 0, 0);
}

function openTIFF(buf, name) {
  const ifds = UTIF.decode(buf); UTIF.decodeImage(buf, ifds[0]); const rgba = UTIF.toRGBA8(ifds[0]);
  const w = ifds[0].width, h = ifds[0].height, c = mkCanvas(w, h); ctx2d(c).putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), w, h), 0, 0);
  const d = docFromCanvas(c, name);
  for (let i = 1; i < Math.min(ifds.length, 20); i++) { try { UTIF.decodeImage(buf, ifds[i]); const r = UTIF.toRGBA8(ifds[i]); const L = d.addLayer('Страница ' + (i + 1)); const t = mkCanvas(ifds[i].width, ifds[i].height); ctx2d(t).putImageData(new ImageData(new Uint8ClampedArray(r.buffer), ifds[i].width, ifds[i].height), 0, 0); ctx2d(L.canvas).drawImage(t, 0, 0); } catch (e) { } }
  return d;
}
async function openPDF(buf, name) {
  const pdfjs = await import('pdfjs-dist/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', location.href).href;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  let d = null;
  for (let p = 1; p <= Math.min(pdf.numPages, 30); p++) {
    const page = await pdf.getPage(p), vp = page.getViewport({ scale: 2 }), c = mkCanvas(vp.width, vp.height);
    await page.render({ canvasContext: ctx2d(c), viewport: vp }).promise;
    if (!d) d = new Doc(c.width, c.height, name);
    const L = d.addLayer('Страница ' + p); ctx2d(L.canvas).drawImage(c, 0, 0); L.visible = p === 1;
  }
  return d;
}

// ---------- project (.ps9) ----------
async function cvToPng(cv) { const b = await new Promise(r => cv.toBlob(r, 'image/png')); return new Uint8Array(await b.arrayBuffer()); }
async function pngToCv(u8, w, h) { const bmp = await createImageBitmap(new Blob([u8], { type: 'image/png' })); const c = mkCanvas(w, h); ctx2d(c).drawImage(bmp, 0, 0); return c; }
export async function saveProject(doc) {
  const files = {}, meta = { app: 'PhotoSiris9', v: 1, w: doc.w, h: doc.h, name: doc.name, guides: doc.guides, active: doc.active, layers: [] };
  for (const L of doc.layers) {
    const o = { id: L.id, name: L.name, type: L.type, visible: L.visible, opacity: L.opacity, fill: L.fill, blend: L.blend, locked: L.locked, lockAlpha: L.lockAlpha, maskOn: L.maskOn, clip: L.clip, parent: L.parent, style: L.style, text: L.text, shape: L.shape, adjust: L.adjust, vmask: L.vmask, collapsed: L.collapsed };
    files['l' + L.id + '.png'] = await cvToPng(L.canvas);
    if (L.mask) { files['m' + L.id + '.png'] = await cvToPng(L.mask); o.hasMask = true; }
    if (L.smart) { files['s' + L.id + '.png'] = await cvToPng(L.smart.src); o.smart = { t: L.smart.t }; }
    meta.layers.push(o);
  }
  files['doc.json'] = strToU8(JSON.stringify(meta));
  return new Blob([zipSync(files, { level: 1 })], { type: 'application/octet-stream' });
}
export async function openProject(buf) {
  const z = unzipSync(new Uint8Array(buf)), meta = JSON.parse(strFromU8(z['doc.json']));
  const d = new Doc(meta.w, meta.h, meta.name); d.guides = meta.guides || []; const idmap = {};
  for (const o of meta.layers) {
    const L = new Layer(d, o.name, o.type); idmap[o.id] = L.id;
    Object.assign(L, { visible: o.visible, opacity: o.opacity, fill: o.fill ?? 1, blend: o.blend, locked: o.locked, lockAlpha: o.lockAlpha, maskOn: o.maskOn, clip: o.clip, parent: o.parent, style: o.style || {}, text: o.text, shape: o.shape, adjust: o.adjust, vmask: o.vmask, collapsed: o.collapsed });
    L.canvas = await pngToCv(z['l' + o.id + '.png'], d.w, d.h);
    if (o.hasMask) L.mask = await pngToCv(z['m' + o.id + '.png'], d.w, d.h);
    if (o.smart) L.smart = { src: await pngToCv(z['s' + o.id + '.png'], 1, 1), t: o.smart.t };
    d.layers.push(L);
  }
  for (const L of d.layers) if (L.parent) L.parent = idmap[L.parent] ?? null;
  d.active = idmap[meta.active] ?? (d.layers[0] && d.layers[0].id);
  return d;
}

// ---------- export ----------
export async function exportPSD(doc, psb = false) {
  const { renderText, renderShape } = await import('./render.js');
  const build = parent => doc.layers.filter(l => l.parent === parent).map(L => {
    const o = { name: L.name, hidden: !L.visible, opacity: L.opacity, blendMode: PSD_BLEND_OUT[L.blend] || 'normal', clipping: L.clip };
    if (L.type === 'group') { o.children = build(L.id); o.opened = !L.collapsed; return o; }
    let cv = L.canvas; if (L.type === 'text') cv = renderText(doc, L); else if (L.type === 'shape') cv = renderShape(doc, L);
    else if (L.type === 'adjust') { cv = mkCanvas(doc.w, doc.h); o.hidden = true; o.name = L.name + ' (коррекция)'; }
    o.canvas = cv; o.left = 0; o.top = 0;
    if (L.mask) {
      const m = mkCanvas(doc.w, doc.h), mc = ctx2d(m); mc.fillStyle = '#000'; mc.fillRect(0, 0, doc.w, doc.h);
      const t = cloneCanvas(L.mask), tc = ctx2d(t), im = tc.getImageData(0, 0, doc.w, doc.h); for (let i = 0; i < im.data.length; i += 4) { const a = im.data[i + 3]; im.data[i] = im.data[i + 1] = im.data[i + 2] = a; im.data[i + 3] = 255; } tc.putImageData(im, 0, 0);
      mc.drawImage(t, 0, 0); o.mask = { canvas: m, left: 0, top: 0, defaultColor: 0, disabled: !L.maskOn };
    }
    const hx = s => { const v = parseInt((s || '#000').replace('#', '').slice(0, 6), 16) || 0; return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 }; };
    const fx = {}; const S = L.style || {};
    if (S.dropShadow?.on) fx.dropShadow = [{ enabled: true, color: hx(S.dropShadow.color), opacity: S.dropShadow.opacity ?? .75, angle: S.dropShadow.angle ?? 120, distance: { units: 'Pixels', value: S.dropShadow.dist ?? 5 }, size: { units: 'Pixels', value: S.dropShadow.size ?? 5 }, blendMode: 'multiply' }];
    if (S.stroke?.on) fx.stroke = [{ enabled: true, color: hx(S.stroke.color), size: { units: 'Pixels', value: S.stroke.size ?? 3 }, position: S.stroke.pos === 'inside' ? 'inside' : 'outside', fillType: 'color', opacity: 1, blendMode: 'normal' }];
    if (S.outerGlow?.on) fx.outerGlow = { enabled: true, color: hx(S.outerGlow.color), opacity: S.outerGlow.opacity ?? .75, size: { units: 'Pixels', value: S.outerGlow.size ?? 10 }, blendMode: 'screen' };
    if (S.colorOverlay?.on) fx.solidFill = [{ enabled: true, color: hx(S.colorOverlay.color), opacity: S.colorOverlay.opacity ?? 1, blendMode: 'normal' }];
    if (Object.keys(fx).length) o.effects = fx;
    return o;
  });
  const psd = { width: doc.w, height: doc.h, children: build(null), canvas: composite(doc) };
  const buf = writePsd(psd, { psb, generateThumbnail: true });
  return new Blob([buf], { type: 'image/vnd.adobe.photoshop' });
}
export async function exportImage(doc, fmt, q = .92) {
  const c = composite(doc);
  if (fmt === 'psd' || fmt === 'psb') return exportPSD(doc, fmt === 'psb');
  if (fmt === 'ps9') return saveProject(doc);
  if (fmt === 'jpg' || fmt === 'jpeg') { const f = mkCanvas(doc.w, doc.h), x = ctx2d(f); x.fillStyle = '#fff'; x.fillRect(0, 0, doc.w, doc.h); x.drawImage(c, 0, 0); return new Promise(r => f.toBlob(r, 'image/jpeg', q)); }
  if (fmt === 'png' || fmt === 'webp') return new Promise(r => c.toBlob(r, 'image/' + fmt, q));
  const im = ctx2d(c).getImageData(0, 0, doc.w, doc.h);
  if (fmt === 'bmp') return new Blob([encodeBMP(im)], { type: 'image/bmp' });
  if (fmt === 'tif' || fmt === 'tiff') return new Blob([UTIF.encodeImage(im.data.buffer, doc.w, doc.h)], { type: 'image/tiff' });
  if (fmt === 'gif') { const pal = quantize(im.data, 256, { format: 'rgba4444', oneBitAlpha: true }), idx = applyPalette(im.data, pal, 'rgba4444'); const g = GIFEncoder(); g.writeFrame(idx, doc.w, doc.h, { palette: pal, transparent: true }); g.finish(); return new Blob([g.bytes()], { type: 'image/gif' }); }
  if (fmt === 'svg') { const b = await new Promise(r => c.toBlob(r, 'image/png')); const data = await blobToDataURL(b); return new Blob([`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${doc.w}" height="${doc.h}" viewBox="0 0 ${doc.w} ${doc.h}"><image width="${doc.w}" height="${doc.h}" xlink:href="${data}"/></svg>`], { type: 'image/svg+xml' }); }
  if (fmt === 'pdf') {
    const { jsPDF } = await import('jspdf'); const pdf = new jsPDF({ orientation: doc.w > doc.h ? 'l' : 'p', unit: 'px', format: [doc.w, doc.h], hotfixes: ['px_scaling'] });
    const f = mkCanvas(doc.w, doc.h), x = ctx2d(f); x.fillStyle = '#fff'; x.fillRect(0, 0, doc.w, doc.h); x.drawImage(c, 0, 0);
    pdf.addImage(f.toDataURL('image/jpeg', .95), 'JPEG', 0, 0, doc.w, doc.h); return pdf.output('blob');
  }
  throw new Error('Формат не поддерживается: ' + fmt);
}
function blobToDataURL(b) { return new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); }
function encodeBMP(im) {
  const w = im.width, h = im.height, row = w * 4, size = 54 + row * h, b = new ArrayBuffer(size), v = new DataView(b);
  v.setUint8(0, 66); v.setUint8(1, 77); v.setUint32(2, size, true); v.setUint32(10, 54, true); v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, -h, true);
  v.setUint16(26, 1, true); v.setUint16(28, 32, true); v.setUint32(34, row * h, true);
  const d = im.data; let o = 54; for (let i = 0; i < d.length; i += 4) { v.setUint8(o++, d[i + 2]); v.setUint8(o++, d[i + 1]); v.setUint8(o++, d[i]); v.setUint8(o++, d[i + 3]); }
  return b;
}
export async function download(blob, name) {
  { const { tg, tgSend } = await import('./tg.js'); if (tg()) { try { await tgSend(blob, name); } catch (e) { window.PS9 && window.PS9.toast('Не удалось отправить: ' + e.message, 6000); } return; } }
  const C = window.Capacitor;
  if (C && C.isNativePlatform && C.isNativePlatform()) {
    try {
      const { Filesystem: FS, Directory } = await import('@capacitor/filesystem'); const { Share } = await import('@capacitor/share');
      const b64 = await new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
      const res = await FS.writeFile({ path: 'PhotoSiris9/' + name, data: b64, directory: Directory.Documents, recursive: true });
      window.PS9 && window.PS9.toast('Сохранено: Документы/PhotoSiris9/' + name, 4000);
      Share.share({ title: name, url: res.uri }).catch(() => { });
      return;
    } catch (e) { window.PS9 && window.PS9.toast('Ошибка сохранения: ' + e.message, 5000); }
  }
  if (window.ps9desktop) { const buf = await blob.arrayBuffer(); const ok = await window.ps9desktop.saveFile(name, buf); if (ok) window.PS9 && window.PS9.toast('Сохранено: ' + ok, 4000); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- autosave (IndexedDB) ----------
function idb() { return new Promise((res, rej) => { const r = indexedDB.open('ps9', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
export async function kvSet(k, v) { const db = await idb(); return new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => r(); }); }
export async function kvGet(k) { const db = await idb(); return new Promise(r => { const t = db.transaction('kv'); const q = t.objectStore('kv').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); }
export async function kvDel(k) { const db = await idb(); return new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => r(); }); }
