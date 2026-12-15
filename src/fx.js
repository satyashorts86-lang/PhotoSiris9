// filters: return a new canvas; schema-driven like adjustments
import { mkCanvas, ctx2d } from './core.js';
const C = v => v < 0 ? 0 : v > 255 ? 255 : v;
const getD = cv => ctx2d(cv).getImageData(0, 0, cv.width, cv.height);
function fromData(im) { const c = mkCanvas(im.width, im.height); ctx2d(c).putImageData(im, 0, 0); return c; }
export function gblur(src, r) {
  const w = src.width, h = src.height, c = mkCanvas(w, h), x = ctx2d(c); if (!(r > 0)) { x.drawImage(src, 0, 0); return c; }
  // extend the edge pixels outward so the blur does not fade the image borders to transparent
  const p = Math.min(Math.ceil(r * 3), Math.max(w, h)), e = mkCanvas(w + p * 2, h + p * 2), ex = ctx2d(e);
  ex.drawImage(src, p, p);
  ex.drawImage(src, 0, 0, 1, h, 0, p, p, h); ex.drawImage(src, w - 1, 0, 1, h, p + w, p, p, h);
  ex.drawImage(e, 0, p, w + p * 2, 1, 0, 0, w + p * 2, p); ex.drawImage(e, 0, p + h - 1, w + p * 2, 1, 0, p + h, w + p * 2, p);
  x.filter = `blur(${r}px)`; x.drawImage(e, -p, -p); x.filter = 'none'; return c;
}
function edgeBlur(src, r) {
  // blur that doesn't fade at transparent borders: blur premultiplied then un-premultiply via alpha blur
  return gblur(src, r);
}
// sample with bilinear interpolation
function sampler(d, w, h) {
  return (x, y, out) => {
    x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
    for (let c = 0; c < 4; c++) out[c] = (d[i00 + c] * (1 - fx) + d[i10 + c] * fx) * (1 - fy) + (d[i01 + c] * (1 - fx) + d[i11 + c] * fx) * fy;
  };
}
export function displace(src, mapFn) {
  const im = getD(src), w = im.width, h = im.height, d = im.data, o = new ImageData(w, h), od = o.data, s = sampler(d, w, h), px = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [sx, sy] = mapFn(x, y); s(sx, sy, px); const i = (y * w + x) * 4; od[i] = px[0]; od[i + 1] = px[1]; od[i + 2] = px[2]; od[i + 3] = px[3]; }
  return fromData(o);
}
function convolve(src, k, div = 1, bias = 0, gray = false) {
  const im = getD(src), w = im.width, h = im.height, d = im.data, o = new ImageData(w, h), od = o.data, n = Math.sqrt(k.length) | 0, hn = n >> 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < n; j++) { const yy = Math.min(h - 1, Math.max(0, y + j - hn)); for (let i = 0; i < n; i++) { const xx = Math.min(w - 1, Math.max(0, x + i - hn)), p = (yy * w + xx) * 4, kv = k[j * n + i]; r += d[p] * kv; g += d[p + 1] * kv; b += d[p + 2] * kv; } }
    const p = (y * w + x) * 4;
    if (gray) { const v = C((r + g + b) / 3 / div + bias); od[p] = od[p + 1] = od[p + 2] = v; } else { od[p] = C(r / div + bias); od[p + 1] = C(g / div + bias); od[p + 2] = C(b / div + bias); }
    od[p + 3] = d[p + 3];
  }
  return fromData(o);
}
function median(src, r) {
  const im = getD(src), w = im.width, h = im.height, d = im.data, o = new ImageData(w, h), od = o.data, buf = [[], [], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    buf[0].length = buf[1].length = buf[2].length = 0;
    for (let j = -r; j <= r; j++) { const yy = Math.min(h - 1, Math.max(0, y + j)); for (let i = -r; i <= r; i++) { const p = (yy * w + Math.min(w - 1, Math.max(0, x + i))) * 4; buf[0].push(d[p]); buf[1].push(d[p + 1]); buf[2].push(d[p + 2]); } }
    const p = (y * w + x) * 4, m = buf[0].length >> 1;
    for (let c = 0; c < 3; c++) { buf[c].sort((a, b) => a - b); od[p + c] = buf[c][m]; } od[p + 3] = d[p + 3];
  }
  return fromData(o);
}
export function surfaceBlur(src, r, t) {
  // fast bilateral approximation: blend blurred with original according to local difference
  const bl = getD(gblur(src, r)), im = getD(src), d = im.data, b = bl.data;
  for (let i = 0; i < d.length; i += 4) {
    const diff = (Math.abs(d[i] - b[i]) + Math.abs(d[i + 1] - b[i + 1]) + Math.abs(d[i + 2] - b[i + 2])) / 3, k = Math.max(0, 1 - diff / t);
    for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * (1 - k) + b[i + c] * k;
  }
  return fromData(im);
}
export function unsharp(src, amount, radius, threshold = 0) {
  const bl = getD(gblur(src, radius)), im = getD(src), d = im.data, b = bl.data, k = amount / 100;
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) { const df = d[i + c] - b[i + c]; if (Math.abs(df) >= threshold) d[i + c] = C(d[i + c] + df * k); }
  return fromData(im);
}
function multiSample(src, offsets, weights) {
  const c = mkCanvas(src.width, src.height), x = ctx2d(c); let acc = 0;
  offsets.forEach(([dx, dy], i) => { const w = weights ? weights[i] : 1; acc += w; x.globalAlpha = w / acc; x.drawImage(src, dx, dy); });
  return c;
}
function noise(src, amt, mono) {
  const im = getD(src), d = im.data; let s = 99;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - .5; };
  for (let i = 0; i < d.length; i += 4) { if (mono) { const n = rnd() * amt * 2.55; d[i] = C(d[i] + n); d[i + 1] = C(d[i + 1] + n); d[i + 2] = C(d[i + 2] + n); } else for (let c = 0; c < 3; c++) d[i + c] = C(d[i + c] + rnd() * amt * 2.55); }
  return fromData(im);
}
function kuwahara(src, r) {
  const im = getD(src), w = im.width, h = im.height, d = im.data, o = new ImageData(w, h), od = o.data;
  // integral images for mean & variance of luminance + colors
  const W1 = w + 1, S = [new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1))], Q = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4, k = (y + 1) * W1 + x + 1, l = (d[p] + d[p + 1] + d[p + 2]) / 3;
    for (let c = 0; c < 3; c++) S[c][k] = d[p + c] + S[c][k - 1] + S[c][k - W1] - S[c][k - W1 - 1];
    Q[k] = l * l + Q[k - 1] + Q[k - W1] - Q[k - W1 - 1];
  }
  const box = (A, x0, y0, x1, y1) => A[y1 * W1 + x1] - A[y0 * W1 + x1] - A[y1 * W1 + x0] + A[y0 * W1 + x0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = 1e18, bc = [0, 0, 0];
    for (const [ox, oy] of [[-r, -r], [0, -r], [-r, 0], [0, 0]]) {
      const x0 = Math.max(0, x + ox), y0 = Math.max(0, y + oy), x1 = Math.min(w, x + ox + r + 1), y1 = Math.min(h, y + oy + r + 1), n = (x1 - x0) * (y1 - y0);
      const m = [box(S[0], x0, y0, x1, y1) / n, box(S[1], x0, y0, x1, y1) / n, box(S[2], x0, y0, x1, y1) / n], ml = (m[0] + m[1] + m[2]) / 3, v = box(Q, x0, y0, x1, y1) / n - ml * ml;
      if (v < best) { best = v; bc = m; }
    }
    const p = (y * w + x) * 4; od[p] = bc[0]; od[p + 1] = bc[1]; od[p + 2] = bc[2]; od[p + 3] = d[p + 3];
  }
  return fromData(o);
}
function edges(src, inv = true) {
  const g = convolve(src, [-1, -1, -1, -1, 8, -1, -1, -1, -1], 1, 0);
  if (!inv) return g; const im = getD(g), d = im.data; for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; }
  return fromData(im);
}
function pixelate(src, s) {
  const w = src.width, h = src.height, t = mkCanvas(Math.ceil(w / s), Math.ceil(h / s)), tc = ctx2d(t);
  tc.imageSmoothingEnabled = true; tc.drawImage(src, 0, 0, t.width, t.height);
  const o = mkCanvas(w, h), oc = ctx2d(o); oc.imageSmoothingEnabled = false; oc.drawImage(t, 0, 0, t.width * s, t.height * s); return o;
}
function halftone(src, s, ang) {
  const w = src.width, h = src.height, im = getD(src), d = im.data, o = mkCanvas(w, h), c = ctx2d(o);
  c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#000'; const a = ang * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  const R = Math.hypot(w, h);
  for (let v = -R; v < R; v += s) for (let u = -R; u < R; u += s) {
    const x = u * ca - v * sa + w / 2, y = u * sa + v * ca + h / 2; if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const p = ((y | 0) * w + (x | 0)) * 4, l = (d[p] + d[p + 1] + d[p + 2]) / 765, r = (1 - l) * s * .72;
    if (r > .3) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
  }
  return o;
}
function lighting(src, p) {
  const w = src.width, h = src.height, im = getD(src), d = im.data, [lr, lg, lb] = [parseInt(p.c.slice(1, 3), 16), parseInt(p.c.slice(3, 5), 16), parseInt(p.c.slice(5, 7), 16)];
  const cx = p.x / 100 * w, cy = p.y / 100 * h, R = p.r / 100 * Math.hypot(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, dd = Math.hypot(x - cx, y - cy) / R, k = Math.max(0, 1 - dd * dd) * p.int / 50 + p.amb / 100;
    d[i] = C(d[i] * k * lr / 255 * 1.2); d[i + 1] = C(d[i + 1] * k * lg / 255 * 1.2); d[i + 2] = C(d[i + 2] * k * lb / 255 * 1.2);
  }
  return fromData(im);
}
function clouds(src, p) {
  const w = src.width, h = src.height, o = mkCanvas(w, h), c = ctx2d(o);
  let s = p.seed * 9301 + 49297; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  c.fillStyle = p.c2; c.fillRect(0, 0, w, h);
  for (let oct = 0; oct < 6; oct++) {
    const n = 2 << oct, t = mkCanvas(n, n), tc = ctx2d(t), im = tc.createImageData(n, n);
    const [r1, g1, b1] = [1, 3, 5].map(i => parseInt(p.c1.slice(i, i + 2), 16));
    for (let i = 0; i < n * n; i++) { im.data[i * 4] = r1; im.data[i * 4 + 1] = g1; im.data[i * 4 + 2] = b1; im.data[i * 4 + 3] = rnd() * 255; }
    tc.putImageData(im, 0, 0); c.globalAlpha = .5 / (oct * .6 + 1); c.imageSmoothingEnabled = true; c.drawImage(t, 0, 0, w, h);
  }
  return o;
}
function texture(src, p) {
  const w = src.width, h = src.height, o = mkCanvas(w, h), c = ctx2d(o); c.drawImage(src, 0, 0);
  const t = mkCanvas(w, h), tc = ctx2d(t), s = p.scale; tc.strokeStyle = 'rgba(0,0,0,.55)';
  if (p.kind === 'canvas') { for (let x = 0; x < w; x += s / 4) { tc.globalAlpha = .25; tc.beginPath(); tc.moveTo(x, 0); tc.lineTo(x, h); tc.stroke(); } for (let y = 0; y < h; y += s / 4) { tc.beginPath(); tc.moveTo(0, y); tc.lineTo(w, y); tc.stroke(); } }
  else if (p.kind === 'brick') { tc.lineWidth = 3; for (let y = 0, r = 0; y < h; y += s, r++) { tc.beginPath(); tc.moveTo(0, y); tc.lineTo(w, y); tc.stroke(); for (let x = (r % 2) * s; x < w; x += s * 2) { tc.beginPath(); tc.moveTo(x, y); tc.lineTo(x, y + s); tc.stroke(); } } }
  else { const im = tc.createImageData(w, h); let q = 3; for (let i = 0; i < im.data.length; i += 4) { q = (q * 16807) % 2147483647; im.data[i + 3] = (q / 2147483647) * 90; } tc.putImageData(im, 0, 0); }
  c.globalAlpha = p.k / 100; c.globalCompositeOperation = 'multiply'; c.drawImage(gblur(t, .6), 0, 0); c.globalCompositeOperation = 'destination-in'; c.globalAlpha = 1; c.drawImage(src, 0, 0);
  return o;
}
function glow(src, p) { const o = mkCanvas(src.width, src.height), c = ctx2d(o); c.drawImage(src, 0, 0); c.globalCompositeOperation = 'screen'; c.globalAlpha = p.k / 100; c.filter = `blur(${p.r}px) brightness(${1 + p.k / 100})`; c.drawImage(src, 0, 0); return o; }

export const FX = {
  gaussian: { ru: 'Размытие по Гауссу', g: 'Размытие', params: [['r', 'Радиус', 0, 250, 5, .5]], fn: (s, p) => gblur(s, p.r) },
  box: { ru: 'Размытие по рамке', g: 'Размытие', params: [['r', 'Радиус', 1, 100, 6]], fn: (s, p) => { const off = []; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) off.push([i * p.r / 2, j * p.r / 2]); return multiSample(s, off); } },
  motion: { ru: 'Размытие в движении', g: 'Размытие', params: [['a', 'Угол', -180, 180, 0], ['d', 'Расстояние', 1, 400, 30]], fn: (s, p) => { const a = p.a * Math.PI / 180, n = Math.min(64, Math.max(8, p.d | 0)), off = []; for (let i = 0; i < n; i++) { const t = (i / (n - 1) - .5) * p.d; off.push([Math.cos(a) * t, -Math.sin(a) * t]); } return multiSample(s, off); } },
  radial: { ru: 'Радиальное размытие (масштаб)', g: 'Размытие', params: [['k', 'Количество', 1, 100, 20], ['x', 'Центр X %', 0, 100, 50], ['y', 'Центр Y %', 0, 100, 50]], fn: (s, p) => {
    const c = mkCanvas(s.width, s.height), x = ctx2d(c), cx = s.width * p.x / 100, cy = s.height * p.y / 100, n = 24; let acc = 0;
    for (let i = 0; i < n; i++) { const k = 1 + i / n * p.k / 100; acc++; x.globalAlpha = 1 / acc; x.setTransform(k, 0, 0, k, cx - cx * k, cy - cy * k); x.drawImage(s, 0, 0); }
    x.setTransform(1, 0, 0, 1, 0, 0); return c; } },
  spin: { ru: 'Размытие вращения', g: 'Размытие', params: [['a', 'Угол', 1, 90, 10], ['x', 'Центр X %', 0, 100, 50], ['y', 'Центр Y %', 0, 100, 50]], fn: (s, p) => {
    const c = mkCanvas(s.width, s.height), x = ctx2d(c), cx = s.width * p.x / 100, cy = s.height * p.y / 100, n = 30; let acc = 0;
    for (let i = 0; i < n; i++) { const a = (i / (n - 1) - .5) * p.a * Math.PI / 180; acc++; x.globalAlpha = 1 / acc; x.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), cx - cx * Math.cos(a) + cy * Math.sin(a), cy - cx * Math.sin(a) - cy * Math.cos(a)); x.drawImage(s, 0, 0); }
    x.setTransform(1, 0, 0, 1, 0, 0); return c; } },
  lens: { ru: 'Размытие при малой глубине резкости', g: 'Размытие', params: [['r', 'Радиус', 1, 80, 12], ['b', 'Яркость бликов', 0, 100, 30]], fn: (s, p) => {
    const off = []; for (let ring = 1; ring <= 3; ring++) { const n = ring * 8; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; off.push([Math.cos(a) * p.r * ring / 3, Math.sin(a) * p.r * ring / 3]); } }
    off.push([0, 0]); let c = multiSample(s, off);
    if (p.b) { const g = mkCanvas(s.width, s.height), x = ctx2d(g); x.drawImage(c, 0, 0); x.globalCompositeOperation = 'lighten'; x.globalAlpha = p.b / 100; x.filter = 'contrast(1.6) brightness(1.15)'; x.drawImage(c, 0, 0); c = g; } return c; } },
  surface: { ru: 'Размытие по поверхности', g: 'Размытие', params: [['r', 'Радиус', 1, 60, 6], ['t', 'Порог', 2, 100, 20]], fn: (s, p) => surfaceBlur(s, p.r, p.t) },
  sharpen: { ru: 'Резкость', g: 'Усиление резкости', params: [], fn: s => convolve(s, [0, -1, 0, -1, 5, -1, 0, -1, 0]) },
  unsharp: { ru: 'Контурная резкость (Unsharp Mask)', g: 'Усиление резкости', params: [['a', 'Эффект %', 1, 500, 120], ['r', 'Радиус', .1, 50, 1.5, .1], ['t', 'Порог', 0, 255, 0]], fn: (s, p) => unsharp(s, p.a, p.r, p.t) },
  smart: { ru: '«Умная» резкость', g: 'Усиление резкости', params: [['a', 'Эффект %', 1, 300, 100], ['r', 'Радиус', .1, 10, 1, .1], ['n', 'Уменьшить шум %', 0, 100, 20]], fn: (s, p) => unsharp(surfaceBlur(s, 2, p.n / 4 + 1), p.a, p.r, 2) },
  addNoise: { ru: 'Добавить шум', g: 'Шум', params: [['a', 'Эффект %', 0, 100, 12], ['mono', 'Монохромный', 'bool', true]], fn: (s, p) => noise(s, p.a, p.mono) },
  reduceNoise: { ru: 'Уменьшить шум', g: 'Шум', params: [['k', 'Интенсивность', 1, 100, 40]], fn: (s, p) => surfaceBlur(s, 2 + p.k / 20, 6 + p.k / 2) },
  medianF: { ru: 'Медиана', g: 'Шум', params: [['r', 'Радиус', 1, 6, 1]], fn: (s, p) => median(s, p.r) },
  dust: { ru: 'Пыль и царапины', g: 'Шум', params: [['r', 'Радиус', 1, 6, 2], ['t', 'Порог', 0, 128, 12]], fn: (s, p) => {
    const m = median(s, p.r), a = getD(s), b = getD(m), d = a.data;
    for (let i = 0; i < d.length; i += 4) { const df = Math.abs(d[i] - b.data[i]) + Math.abs(d[i + 1] - b.data[i + 1]) + Math.abs(d[i + 2] - b.data[i + 2]); if (df / 3 > p.t) for (let c = 0; c < 3; c++) d[i + c] = b.data[i + c]; }
    return fromData(a); } },
  twirl: { ru: 'Скручивание', g: 'Искажение', params: [['a', 'Угол', -999, 999, 180]], fn: (s, p) => { const cx = s.width / 2, cy = s.height / 2, R = Math.min(cx, cy); return displace(s, (x, y) => { const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy); if (d >= R) return [x, y]; const a = p.a * Math.PI / 180 * (1 - d / R) ** 2, ca = Math.cos(a), sa = Math.sin(a); return [cx + dx * ca - dy * sa, cy + dx * sa + dy * ca]; }); } },
  pinch: { ru: 'Дисторсия (щипок/выпуклость)', g: 'Искажение', params: [['k', 'Степень', -100, 100, 50]], fn: (s, p) => { const cx = s.width / 2, cy = s.height / 2, R = Math.min(cx, cy); return displace(s, (x, y) => { const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy); if (d >= R || !d) return [x, y]; const r = d / R, f = Math.pow(r, p.k > 0 ? 1 + p.k / 100 : 1 / (1 - p.k / 100)) / r; return [cx + dx * f, cy + dy * f]; }); } },
  spherize: { ru: 'Сферизация', g: 'Искажение', params: [['k', 'Степень', -100, 100, 70]], fn: (s, p) => { const cx = s.width / 2, cy = s.height / 2, R = Math.min(cx, cy); return displace(s, (x, y) => { const dx = (x - cx) / R, dy = (y - cy) / R, d = Math.hypot(dx, dy); if (d >= 1 || !d) return [x, y]; const nd = d * (1 - p.k / 100) + Math.asin(d) / (Math.PI / 2) * p.k / 100 * (p.k > 0 ? 1 : 0) + (p.k < 0 ? d * d * -p.k / 100 : 0); return [cx + dx / d * nd * R, cy + dy / d * nd * R]; }); } },
  wave: { ru: 'Волна', g: 'Искажение', params: [['amp', 'Амплитуда', 0, 200, 12], ['len', 'Длина волны', 4, 800, 80], ['dir', 'Направление', ['h', 'v', 'both'], 'both']], fn: (s, p) => displace(s, (x, y) => [x + (p.dir !== 'v' ? Math.sin(y / p.len * Math.PI * 2) * p.amp : 0), y + (p.dir !== 'h' ? Math.sin(x / p.len * Math.PI * 2) * p.amp : 0)]) },
  ripple: { ru: 'Рябь (круги на воде)', g: 'Искажение', params: [['amp', 'Амплитуда', 0, 60, 8], ['len', 'Длина волны', 4, 200, 30]], fn: (s, p) => { const cx = s.width / 2, cy = s.height / 2; return displace(s, (x, y) => { const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1, o = Math.sin(d / p.len * Math.PI * 2) * p.amp; return [x + dx / d * o, y + dy / d * o]; }); } },
  polar: { ru: 'Полярные координаты', g: 'Искажение', params: [], fn: s => { const w = s.width, h = s.height, cx = w / 2, cy = h / 2; return displace(s, (x, y) => { const dx = x - cx, dy = y - cy, a = (Math.atan2(dx, -dy) + Math.PI) / (Math.PI * 2), r = Math.hypot(dx, dy) / Math.min(cx, cy); return [a * w, r * h]; }); } },
  emboss: { ru: 'Тиснение', g: 'Стилизация', params: [['k', 'Сила', 1, 5, 1, .5]], fn: (s, p) => convolve(s, [-2, -1, 0, -1, 1, 1, 0, 1, 2].map(v => v * p.k), 1, 128 * 0, false) },
  findEdges: { ru: 'Выделение краёв', g: 'Стилизация', params: [], fn: s => edges(s, true) },
  glowingEdges: { ru: 'Свечение краёв', g: 'Стилизация', params: [], fn: s => edges(s, false) },
  pixelate: { ru: 'Мозаика', g: 'Оформление', params: [['s', 'Размер ячейки', 2, 200, 12]], fn: (s, p) => pixelate(s, p.s) },
  halftone: { ru: 'Цветные полутона (растр)', g: 'Оформление', params: [['s', 'Размер точки', 3, 60, 8], ['a', 'Угол', 0, 90, 45]], fn: (s, p) => halftone(s, p.s, p.a) },
  oil: { ru: 'Масляная краска', g: 'Художественные', params: [['r', 'Мазок', 2, 12, 4]], fn: (s, p) => kuwahara(s, p.r) },
  cartoon: { ru: 'Мультяшный эффект', g: 'Художественные', params: [['r', 'Упрощение', 2, 10, 4], ['e', 'Контуры', 0, 100, 60]], fn: (s, p) => {
    const k = kuwahara(s, p.r), e = edges(s, true), c = mkCanvas(s.width, s.height), x = ctx2d(c); x.drawImage(k, 0, 0); x.globalCompositeOperation = 'multiply'; x.globalAlpha = p.e / 100; x.filter = 'grayscale(1) contrast(3)'; x.drawImage(e, 0, 0); return c; } },
  sketch: { ru: 'Карандашный набросок', g: 'Художественные', params: [['r', 'Толщина линий', 1, 20, 5]], fn: (s, p) => {
    const g = mkCanvas(s.width, s.height), x = ctx2d(g); x.filter = 'grayscale(1)'; x.drawImage(s, 0, 0); const a = getD(g), inv = mkCanvas(s.width, s.height), ix = ctx2d(inv); ix.filter = `grayscale(1) invert(1) blur(${p.r}px)`; ix.drawImage(s, 0, 0);
    const b = getD(inv), d = a.data; for (let i = 0; i < d.length; i += 4) { const v = C(d[i] * 255 / Math.max(1, 255 - b.data[i])); d[i] = d[i + 1] = d[i + 2] = v; } return fromData(a); } },
  glowFx: { ru: 'Свечение (bloom)', g: 'Художественные', params: [['r', 'Радиус', 1, 80, 18], ['k', 'Сила', 0, 100, 50]], fn: (s, p) => glow(s, p) },
  vignette: { ru: 'Виньетка', g: 'Освещение', params: [['k', 'Сила', -100, 100, 60], ['r', 'Размер', 10, 150, 80]], fn: (s, p) => {
    const c = mkCanvas(s.width, s.height), x = ctx2d(c), cx = s.width / 2, cy = s.height / 2, R = Math.hypot(cx, cy) * p.r / 100;
    x.drawImage(s, 0, 0); const g = x.createRadialGradient(cx, cy, R * .35, cx, cy, R); const col = p.k > 0 ? '0,0,0' : '255,255,255';
    g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(1, `rgba(${col},${Math.abs(p.k) / 100})`); x.globalCompositeOperation = 'source-atop'; x.fillStyle = g; x.fillRect(0, 0, s.width, s.height); return c; } },
  lighting: { ru: 'Эффекты освещения', g: 'Освещение', params: [['x', 'Свет X %', 0, 100, 40], ['y', 'Свет Y %', 0, 100, 35], ['r', 'Радиус %', 5, 150, 60], ['int', 'Интенсивность', 0, 100, 60], ['amb', 'Рассеянный свет', 0, 100, 35], ['c', 'Цвет света', 'color', '#fff2d6']], fn: (s, p) => lighting(s, p) },
  flare: { ru: 'Блик', g: 'Освещение', params: [['x', 'X %', 0, 100, 30], ['y', 'Y %', 0, 100, 25], ['k', 'Яркость', 10, 300, 100]], fn: (s, p) => {
    const c = mkCanvas(s.width, s.height), x = ctx2d(c), w = s.width, h = s.height, fx = w * p.x / 100, fy = h * p.y / 100, R = Math.min(w, h) * .3 * p.k / 100;
    x.drawImage(s, 0, 0); x.globalCompositeOperation = 'screen';
    const g = x.createRadialGradient(fx, fy, 0, fx, fy, R); g.addColorStop(0, 'rgba(255,255,240,1)'); g.addColorStop(.15, 'rgba(255,220,160,.7)'); g.addColorStop(1, 'rgba(255,160,80,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2; [[.4, .06, '120,200,255'], [.7, .03, '180,255,180'], [1.3, .09, '255,150,220'], [1.7, .05, '150,180,255']].forEach(([t, r, col]) => { const px = fx + (cx - fx) * t * 2, py = fy + (cy - fy) * t * 2, rr = Math.min(w, h) * r; const gg = x.createRadialGradient(px, py, 0, px, py, rr); gg.addColorStop(0, `rgba(${col},.35)`); gg.addColorStop(1, `rgba(${col},0)`); x.fillStyle = gg; x.beginPath(); x.arc(px, py, rr, 0, Math.PI * 2); x.fill(); });
    x.globalCompositeOperation = 'destination-in'; x.drawImage(s, 0, 0); return c; } },
  clouds: { ru: 'Облака', g: 'Рендеринг', params: [['c1', 'Цвет 1', 'color', '#ffffff'], ['c2', 'Цвет 2', 'color', '#2f6fd6'], ['seed', 'Вариант', 1, 999, 7]], fn: (s, p) => clouds(s, p) },
  texture: { ru: 'Текстуризатор', g: 'Текстура', params: [['kind', 'Текстура', ['canvas', 'brick', 'grain'], 'canvas'], ['scale', 'Масштаб', 8, 200, 40], ['k', 'Рельеф', 0, 100, 40]], fn: (s, p) => texture(s, p) },
  offsetF: { ru: 'Сдвиг', g: 'Другое', params: [['x', 'По горизонтали', -2000, 2000, 100], ['y', 'По вертикали', -2000, 2000, 0]], fn: (s, p) => { const c = mkCanvas(s.width, s.height), x = ctx2d(c), w = s.width, h = s.height, ox = ((p.x % w) + w) % w, oy = ((p.y % h) + h) % h; for (const a of [0, -w]) for (const b of [0, -h]) x.drawImage(s, ox + a, oy + b); return c; } },
  highPass: { ru: 'Цветовой контраст (High Pass)', g: 'Другое', params: [['r', 'Радиус', .5, 100, 4, .5]], fn: (s, p) => { const b = getD(gblur(s, p.r)), a = getD(s), d = a.data; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = C(d[i + c] - b.data[i + c] + 128); return fromData(a); } },
  minimum: { ru: 'Минимум', g: 'Другое', params: [['r', 'Радиус', 1, 20, 2]], fn: (s, p) => { const c = mkCanvas(s.width, s.height), x = ctx2d(c); x.drawImage(s, 0, 0); x.globalCompositeOperation = 'darken'; for (let j = -p.r; j <= p.r; j++) for (let i = -p.r; i <= p.r; i++) if (i * i + j * j <= p.r * p.r) x.drawImage(s, i, j); return c; } },
  maximum: { ru: 'Максимум', g: 'Другое', params: [['r', 'Радиус', 1, 20, 2]], fn: (s, p) => { const c = mkCanvas(s.width, s.height), x = ctx2d(c); x.drawImage(s, 0, 0); x.globalCompositeOperation = 'lighten'; for (let j = -p.r; j <= p.r; j++) for (let i = -p.r; i <= p.r; i++) if (i * i + j * j <= p.r * p.r) x.drawImage(s, i, j); return c; } },
};
export function fxDefaults(k) { const p = {}; for (const pr of FX[k].params) p[pr[0]] = Array.isArray(pr[2]) ? pr[3] : pr[2] === 'bool' || pr[2] === 'color' ? pr[3] : pr[4]; return p; }
export { median, kuwahara, noise };
