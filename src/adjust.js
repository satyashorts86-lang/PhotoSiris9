// colour adjustments: schema-driven, operate on ImageData in place
const C = v => v < 0 ? 0 : v > 255 ? 255 : v;
export function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return [h, s, l];
}
function h2r(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
export function hsl2rgb(h, s, l) {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; return [h2r(p, q, h + 1 / 3) * 255, h2r(p, q, h) * 255, h2r(p, q, h - 1 / 3) * 255];
}
export function hex2rgb(h) { h = (h || '#000').replace('#', ''); if (h.length === 3) h = h.split('').map(x => x + x).join(''); const n = parseInt(h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function rgb2hex(r, g, b) { return '#' + [r, g, b].map(v => (C(Math.round(v)) | 256).toString(16).slice(1)).join(''); }
const lum = (r, g, b) => .299 * r + .587 * g + .114 * b;

function lutApply(d, lr, lg, lb) { for (let i = 0; i < d.length; i += 4) { d[i] = lr[d[i]]; d[i + 1] = lg[d[i + 1]]; d[i + 2] = lb[d[i + 2]]; } }
function mkLut(f) { const l = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) l[i] = f(i); return l; }

// monotone cubic spline through points [[x,y]...] in 0..255
export function curveLut(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0]); const n = P.length;
  if (n < 2) return mkLut(i => i);
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]), m = new Array(n), d = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) { if (!d[i]) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
  return mkLut(x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let k = 0; while (x > xs[k + 1]) k++;
    const h = xs[k + 1] - xs[k], t = (x - xs[k]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h * m[k + 1];
  });
}
export function levelsLut(ib, iw, g, ob, ow) {
  return mkLut(i => { let v = (i - ib) / Math.max(1, iw - ib); v = v < 0 ? 0 : v > 1 ? 1 : v; v = Math.pow(v, 1 / g); return ob + v * (ow - ob); });
}

function parseCube(txt) {
  let size = 0; const data = [];
  for (const line of txt.split(/\r?\n/)) {
    const s = line.trim(); if (!s || s[0] === '#') continue;
    if (/^LUT_3D_SIZE/i.test(s)) size = parseInt(s.split(/\s+/)[1]);
    else if (/^[-\d.]/.test(s)) { const v = s.split(/\s+/).map(Number); if (v.length >= 3) data.push(v[0], v[1], v[2]); }
  }
  return { size, data: new Float32Array(data) };
}
const cubeCache = new Map();
function lut3d(d, p) {
  if (!p.cube) return; let L = cubeCache.get(p.cube); if (!L) { L = parseCube(p.cube); cubeCache.set(p.cube, L); }
  const N = L.size, T = L.data, s = (N - 1) / 255, k = p.amount ?? 1; if (!N) return;
  const at = (r, g, b, c) => T[((b * N + g) * N + r) * 3 + c];
  for (let i = 0; i < d.length; i += 4) {
    const fr = d[i] * s, fg = d[i + 1] * s, fb = d[i + 2] * s, r0 = fr | 0, g0 = fg | 0, b0 = fb | 0;
    const r1 = Math.min(N - 1, r0 + 1), g1 = Math.min(N - 1, g0 + 1), b1 = Math.min(N - 1, b0 + 1), dr = fr - r0, dg = fg - g0, db = fb - b0;
    for (let c = 0; c < 3; c++) {
      const c00 = at(r0, g0, b0, c) * (1 - dr) + at(r1, g0, b0, c) * dr, c10 = at(r0, g1, b0, c) * (1 - dr) + at(r1, g1, b0, c) * dr;
      const c01 = at(r0, g0, b1, c) * (1 - dr) + at(r1, g0, b1, c) * dr, c11 = at(r0, g1, b1, c) * (1 - dr) + at(r1, g1, b1, c) * dr;
      const v = ((c00 * (1 - dg) + c10 * dg) * (1 - db) + (c01 * (1 - dg) + c11 * dg) * db) * 255;
      d[i + c] = d[i + c] * (1 - k) + v * k;
    }
  }
}

const SEL_RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks'];
function rangeWeight(rng, r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), chroma = (mx - mn) / 255, [h] = rgb2hsl(r, g, b), l = (mx + mn) / 510;
  const hueCenter = { reds: 0, yellows: 1 / 6, greens: 2 / 6, cyans: 3 / 6, blues: 4 / 6, magentas: 5 / 6 }[rng];
  if (hueCenter !== undefined) { let dh = Math.abs(h - hueCenter); dh = Math.min(dh, 1 - dh); return Math.max(0, 1 - dh * 6) * chroma; }
  if (rng === 'whites') return Math.max(0, (l - .5) * 2) * (1 - chroma);
  if (rng === 'blacks') return Math.max(0, (.5 - l) * 2) * (1 - chroma);
  return (1 - chroma) * (1 - Math.abs(l - .5) * 2);
}

export const ADJ = {
  brightness: { ru: 'Яркость/Контраст', params: [['b', 'Яркость', -150, 150, 0], ['c', 'Контраст', -100, 100, 0]],
    fn(d, p) { const k = (259 * (p.c + 255)) / (255 * (259 - p.c)); const l = mkLut(i => k * (i + p.b - 128) + 128); lutApply(d, l, l, l); } },
  exposure: { ru: 'Экспозиция', params: [['e', 'Экспозиция', -5, 5, 0, .05], ['o', 'Сдвиг', -.5, .5, 0, .01], ['g', 'Гамма', .1, 3, 1, .01]],
    fn(d, p) { const l = mkLut(i => { let v = i / 255; v = v * Math.pow(2, p.e) + p.o; v = Math.max(0, v); return Math.pow(v, 1 / p.g) * 255; }); lutApply(d, l, l, l); } },
  levels: { ru: 'Уровни', custom: 'levels', params: [['ib', 'Вход: чёрное', 0, 253, 0], ['g', 'Гамма', .1, 9.99, 1, .01], ['iw', 'Вход: белое', 2, 255, 255], ['ob', 'Выход: чёрное', 0, 255, 0], ['ow', 'Выход: белое', 0, 255, 255], ['ch', 'Канал', ['rgb', 'r', 'g', 'b'], 'rgb']],
    fn(d, p) { const l = levelsLut(p.ib, p.iw, p.g, p.ob, p.ow), id = mkLut(i => i); lutApply(d, p.ch === 'rgb' || p.ch === 'r' ? l : id, p.ch === 'rgb' || p.ch === 'g' ? l : id, p.ch === 'rgb' || p.ch === 'b' ? l : id); } },
  curves: { ru: 'Кривые', custom: 'curves', params: [],
    def: { rgb: [[0, 0], [255, 255]], r: [[0, 0], [255, 255]], g: [[0, 0], [255, 255]], b: [[0, 0], [255, 255]] },
    fn(d, p) { const m = curveLut(p.rgb), r = curveLut(p.r), g = curveLut(p.g), b = curveLut(p.b); lutApply(d, mkLut(i => m[r[i]]), mkLut(i => m[g[i]]), mkLut(i => m[b[i]])); } },
  colorBalance: { ru: 'Цветовой баланс', params: [['tone', 'Тона', ['midtones', 'shadows', 'highlights'], 'midtones'], ['cr', 'Голубой ↔ Красный', -100, 100, 0], ['mg', 'Пурпурный ↔ Зелёный', -100, 100, 0], ['yb', 'Жёлтый ↔ Синий', -100, 100, 0], ['pl', 'Сохранять яркость', 'bool', true]],
    fn(d, p) {
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], L0 = lum(r, g, b), l = L0 / 255;
        const w = p.tone === 'shadows' ? Math.max(0, 1 - l * 2) : p.tone === 'highlights' ? Math.max(0, l * 2 - 1) : 1 - Math.abs(l - .5) * 2;
        let nr = r + p.cr * w * 1.1, ng = g + p.mg * w * 1.1, nb = b + p.yb * w * 1.1;
        if (p.pl) { const L1 = lum(nr, ng, nb) || 1, k = L0 / L1; nr *= k; ng *= k; nb *= k; }
        d[i] = C(nr); d[i + 1] = C(ng); d[i + 2] = C(nb);
      }
    } },
  hueSat: { ru: 'Цветовой тон/Насыщенность', params: [['h', 'Цветовой тон', -180, 180, 0], ['s', 'Насыщенность', -100, 100, 0], ['l', 'Яркость', -100, 100, 0], ['col', 'Тонирование', 'bool', false]],
    fn(d, p) {
      for (let i = 0; i < d.length; i += 4) {
        let [h, s, l] = rgb2hsl(d[i], d[i + 1], d[i + 2]);
        if (p.col) { h = ((p.h + 360) % 360) / 360; s = (p.s + 100) / 200 * .5 + .0; } else { h = (h + p.h / 360 + 1) % 1; s = p.s > 0 ? s + (1 - s) * p.s / 100 * s * 1.5 : s * (1 + p.s / 100); s = Math.min(1, Math.max(0, s)); }
        l = p.l > 0 ? l + (1 - l) * p.l / 100 : l * (1 + p.l / 100);
        const c = hsl2rgb(h, s, l); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
      }
    } },
  vibrance: { ru: 'Сочность', params: [['v', 'Сочность', -100, 100, 0], ['s', 'Насыщенность', -100, 100, 0]],
    fn(d, p) {
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), avg = (r + g + b) / 3;
        const amt = (p.v / 100) * (1 - (mx - Math.min(r, g, b)) / 255) * 1.5 + p.s / 100;
        d[i] = C(r + (r - avg) * amt); d[i + 1] = C(g + (g - avg) * amt); d[i + 2] = C(b + (b - avg) * amt);
      }
    } },
  bw: { ru: 'Чёрно-белое', params: [['r', 'Красные', -200, 300, 40], ['y', 'Жёлтые', -200, 300, 60], ['g', 'Зелёные', -200, 300, 40], ['c', 'Голубые', -200, 300, 60], ['b', 'Синие', -200, 300, 20], ['m', 'Пурпурные', -200, 300, 80], ['tint', 'Оттенок', 'bool', false], ['tc', 'Цвет оттенка', 'color', '#e2c79a']],
    fn(d, p) {
      const tc = hex2rgb(p.tc), [th, ts] = rgb2hsl(...tc);
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], mn = Math.min(r, g, b);
        let rr = r - mn, gg = g - mn, bb = b - mn, y = Math.min(rr, gg), cy = Math.min(gg, bb), m = Math.min(rr, bb);
        rr -= Math.max(y, m); gg -= Math.max(y, cy); bb -= Math.max(cy, m);
        let v = mn + (rr * p.r + gg * p.g + bb * p.b + y * p.y + cy * p.c + m * p.m) / 100;
        v = C(v);
        if (p.tint) { const c = hsl2rgb(th, ts * .6, v / 255); d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; } else d[i] = d[i + 1] = d[i + 2] = v;
      }
    } },
  photoFilter: { ru: 'Фотофильтр / Цветовой тон', params: [['c', 'Цвет', 'color', '#ec8a00'], ['dens', 'Плотность', 0, 100, 25], ['pl', 'Сохранять яркость', 'bool', true]],
    fn(d, p) {
      const [cr, cg, cb] = hex2rgb(p.c), k = p.dens / 100;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], L0 = lum(r, g, b);
        let nr = r * (1 - k) + r * cr / 255 * k * 1.6, ng = g * (1 - k) + g * cg / 255 * k * 1.6, nb = b * (1 - k) + b * cb / 255 * k * 1.6;
        if (p.pl) { const L1 = lum(nr, ng, nb) || 1, q = L0 / L1; nr *= q; ng *= q; nb *= q; }
        d[i] = C(nr); d[i + 1] = C(ng); d[i + 2] = C(nb);
      }
    } },
  temperature: { ru: 'Температура и оттенок', params: [['t', 'Температура', -100, 100, 0], ['tint', 'Оттенок', -100, 100, 0]],
    fn(d, p) { const t = p.t * .6, n = p.tint * .5; for (let i = 0; i < d.length; i += 4) { d[i] = C(d[i] + t); d[i + 1] = C(d[i + 1] - n * .6); d[i + 2] = C(d[i + 2] - t); } } },
  selectiveColor: { ru: 'Выборочная коррекция цвета', params: [['rng', 'Цвета', SEL_RANGES, 'reds'], ['c', 'Голубой', -100, 100, 0], ['m', 'Пурпурный', -100, 100, 0], ['y', 'Жёлтый', -100, 100, 0], ['k', 'Чёрный', -100, 100, 0]],
    fn(d, p) {
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2], w = rangeWeight(p.rng, r, g, b); if (w <= 0) continue;
        const k = p.k / 100 * w * 255;
        d[i] = C(r - p.c / 100 * w * r - k); d[i + 1] = C(g - p.m / 100 * w * g - k); d[i + 2] = C(b - p.y / 100 * w * b - k);
      }
    } },
  channelMixer: { ru: 'Микширование каналов', params: [['out', 'Выходной канал', ['r', 'g', 'b'], 'r'], ['r', 'Красный', -200, 200, 100], ['g', 'Зелёный', -200, 200, 0], ['b', 'Синий', -200, 200, 0], ['c', 'Константа', -100, 100, 0], ['mono', 'Монохромный', 'bool', false]],
    fn(d, p) {
      const o = { r: 0, g: 1, b: 2 }[p.out];
      for (let i = 0; i < d.length; i += 4) { const v = C((d[i] * p.r + d[i + 1] * p.g + d[i + 2] * p.b) / 100 + p.c * 2.55); if (p.mono) d[i] = d[i + 1] = d[i + 2] = v; else d[i + o] = v; }
    } },
  invert: { ru: 'Инверсия', params: [], fn(d) { for (let i = 0; i < d.length; i += 4) { d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2]; } } },
  posterize: { ru: 'Постеризация', params: [['n', 'Уровни', 2, 32, 4]], fn(d, p) { const s = 255 / (p.n - 1), l = mkLut(i => Math.round(Math.round(i / s) * s)); lutApply(d, l, l, l); } },
  threshold: { ru: 'Изогелия (порог)', params: [['t', 'Порог', 1, 255, 128]], fn(d, p) { for (let i = 0; i < d.length; i += 4) { const v = lum(d[i], d[i + 1], d[i + 2]) >= p.t ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; } } },
  gradientMap: { ru: 'Карта градиента', params: [['c1', 'Тени', 'color', '#1b1340'], ['c2', 'Света', 'color', '#ffd27a'], ['k', 'Сила', 0, 100, 100]],
    fn(d, p) { const a = hex2rgb(p.c1), b = hex2rgb(p.c2), k = p.k / 100; for (let i = 0; i < d.length; i += 4) { const t = lum(d[i], d[i + 1], d[i + 2]) / 255; for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * (1 - k) + (a[c] + (b[c] - a[c]) * t) * k; } } },
  shadowsHighlights: { ru: 'Тени/Света', params: [['sh', 'Тени', 0, 100, 35], ['hi', 'Света', 0, 100, 0]],
    fn(d, p) { const l = mkLut(i => { const x = i / 255; let v = x + p.sh / 100 * Math.pow(1 - x, 3) * .9 - p.hi / 100 * Math.pow(x, 3) * .6; return v * 255; }); lutApply(d, l, l, l); } },
  lut: { ru: 'Таблица поиска цвета (LUT .cube)', custom: 'lut', params: [['amount', 'Сила', 0, 1, 1, .01]], fn(d, p) { lut3d(d, p); } },
  cameraRaw: { ru: 'Фильтр Camera Raw', params: [
    ['temp', 'Температура', -100, 100, 0], ['tint', 'Оттенок', -100, 100, 0], ['exp', 'Экспонирование', -4, 4, 0, .05], ['con', 'Контраст', -100, 100, 0],
    ['hi', 'Светлые', -100, 100, 0], ['sh', 'Тени', -100, 100, 0], ['wh', 'Белые', -100, 100, 0], ['bl', 'Чёрные', -100, 100, 0],
    ['vib', 'Сочность', -100, 100, 0], ['sat', 'Насыщенность', -100, 100, 0], ['dehaze', 'Удаление дымки', -100, 100, 0], ['vig', 'Виньетка', -100, 100, 0], ['grain', 'Зерно', 0, 100, 0]],
    fn(d, p, w, h) {
      const tone = mkLut(i => {
        let x = i / 255 * Math.pow(2, p.exp);
        x = (x - .5) * (1 + p.con / 100) + .5;
        x += p.sh / 100 * .5 * Math.pow(Math.max(0, 1 - x), 2) * (x > 0 ? 1 : 0) - p.hi / 100 * -.5 * Math.pow(Math.max(0, x), 2) * 0;
        x += (p.hi / 100) * .35 * Math.max(0, x - .5) * 2 * (1 - Math.abs(x - .75) * 2);
        x += (p.wh / 100) * .25 * Math.max(0, x - .7) / .3;
        x += (p.bl / 100) * .25 * Math.max(0, .3 - x) / .3;
        if (p.dehaze) x = (x - .5) * (1 + p.dehaze / 200) + .5 - p.dehaze / 1000;
        return x * 255;
      });
      const cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy); let seed = 7;
      for (let i = 0, px = 0; i < d.length; i += 4, px++) {
        let r = tone[d[i]] + p.temp * .5, g = tone[d[i + 1]] - p.tint * .3, b = tone[d[i + 2]] - p.temp * .5;
        const avg = (r + g + b) / 3, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const amt = p.vib / 100 * (1 - (mx - mn) / 255) * 1.3 + p.sat / 100 + (p.dehaze > 0 ? p.dehaze / 300 : 0);
        r += (r - avg) * amt; g += (g - avg) * amt; b += (b - avg) * amt;
        if (p.vig && w) { const x = px % w, y = (px / w) | 0, dd = Math.hypot(x - cx, y - cy) / R, f = 1 + p.vig / 100 * Math.pow(dd, 2.2); r *= p.vig < 0 ? f : 1; g *= p.vig < 0 ? f : 1; b *= p.vig < 0 ? f : 1; if (p.vig > 0) { const k = p.vig / 100 * Math.pow(dd, 2.2) * 255; r += k; g += k; b += k; } }
        if (p.grain) { seed = (seed * 16807) % 2147483647; const n = ((seed / 2147483647) - .5) * p.grain * .8; r += n; g += n; b += n; }
        d[i] = C(r); d[i + 1] = C(g); d[i + 2] = C(b);
      }
    } },
  desaturate: { ru: 'Обесцветить', params: [], fn(d) { for (let i = 0; i < d.length; i += 4) { const v = lum(d[i], d[i + 1], d[i + 2]); d[i] = d[i + 1] = d[i + 2] = v; } } },
  equalize: { ru: 'Выровнять яркость', params: [], fn(d) {
    const hst = new Float64Array(256); for (let i = 0; i < d.length; i += 4) hst[lum(d[i], d[i + 1], d[i + 2]) | 0]++;
    let s = 0; const tot = d.length / 4, cdf = new Float64Array(256); for (let i = 0; i < 256; i++) { s += hst[i]; cdf[i] = s / tot; }
    for (let i = 0; i < d.length; i += 4) { const l = lum(d[i], d[i + 1], d[i + 2]) || 1, k = cdf[l | 0] * 255 / l; d[i] = C(d[i] * k); d[i + 1] = C(d[i + 1] * k); d[i + 2] = C(d[i + 2] * k); }
  } },
  autoLevels: { ru: 'Автотон', params: [], fn(d) { autoLevels(d); } },
};
export function autoLevels(d) {
  for (let c = 0; c < 3; c++) {
    const h = new Float64Array(256); for (let i = c; i < d.length; i += 4) h[d[i]]++;
    const tot = d.length / 4; let lo = 0, hi = 255, s = 0;
    while (lo < 255 && (s += h[lo]) < tot * .005) lo++; s = 0; while (hi > 0 && (s += h[hi]) < tot * .005) hi--;
    if (hi - lo < 10) continue; const k = 255 / (hi - lo);
    for (let i = c; i < d.length; i += 4) d[i] = C((d[i] - lo) * k);
  }
}
export function defaults(kind) {
  const A = ADJ[kind]; const p = {};
  for (const pr of A.params) p[pr[0]] = Array.isArray(pr[2]) ? pr[3] : pr[2] === 'bool' || pr[2] === 'color' ? pr[3] : pr[4];
  if (A.def) Object.assign(p, JSON.parse(JSON.stringify(A.def)));
  return p;
}
export function runAdjust(kind, im, p) { const A = ADJ[kind]; if (A) A.fn(im.data, p, im.width, im.height); }
export function histogram(im) {
  const d = im.data, h = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 8) continue; h.r[d[i]]++; h.g[d[i + 1]]++; h.b[d[i + 2]]++; h.l[lum(d[i], d[i + 1], d[i + 2]) | 0]++; }
  return h;
}
