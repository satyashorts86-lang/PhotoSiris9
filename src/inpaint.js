// Content-aware fill (multi-scale PatchMatch inpainting), runs fully on device
const PR = 3; // patch radius (7x7)

function downsample(img, mask, w, h) {
  const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), o = new Float32Array(nw * nh * 3), m = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let r = 0, g = 0, b = 0, n = 0, hole = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const sx = Math.min(w - 1, x * 2 + i), sy = Math.min(h - 1, y * 2 + j), k = sy * w + sx;
      if (mask[k]) { hole++; continue; } r += img[k * 3]; g += img[k * 3 + 1]; b += img[k * 3 + 2]; n++;
    }
    const k = y * nw + x;
    if (n) { o[k * 3] = r / n; o[k * 3 + 1] = g / n; o[k * 3 + 2] = b / n; }
    m[k] = hole > 0 ? 1 : 0;
  }
  return { img: o, mask: m, w: nw, h: nh };
}
function diffuseInit(img, mask, w, h) {
  // fill hole by iterative neighbour averaging (onion peel)
  const known = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) known[i] = mask[i] ? 0 : 1;
  let remaining = 0; for (let i = 0; i < w * h; i++) if (!known[i]) remaining++;
  let guard = 0;
  while (remaining > 0 && guard++ < w + h + 10) {
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x; if (known[k]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const q = yy * w + xx;
        if (known[q]) { r += img[q * 3]; g += img[q * 3 + 1]; b += img[q * 3 + 2]; n++; }
      }
      if (n) add.push(k, r / n, g / n, b / n);
    }
    if (!add.length) break;
    for (let i = 0; i < add.length; i += 4) { const k = add[i]; img[k * 3] = add[i + 1]; img[k * 3 + 1] = add[i + 2]; img[k * 3 + 2] = add[i + 3]; known[k] = 1; remaining--; }
  }
}
function validSources(mask, w, h) {
  // a source patch centre is valid when the whole patch lies in known pixels
  const v = new Uint8Array(w * h);
  // distance-to-hole via dilation
  const dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) {
    for (let j = -PR; j <= PR; j++) for (let i = -PR; i <= PR; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < w && yy < h) dil[yy * w + xx] = 1; }
  }
  for (let y = PR; y < h - PR; y++) for (let x = PR; x < w - PR; x++) if (!dil[y * w + x]) v[y * w + x] = 1;
  return v;
}
function pickRandomValid(valid, w, h, rnd) {
  for (let t = 0; t < 60; t++) { const x = PR + ((rnd() * (w - 2 * PR)) | 0), y = PR + ((rnd() * (h - 2 * PR)) | 0); if (valid[y * w + x]) return [x, y]; }
  for (let k = 0; k < valid.length; k++) if (valid[k]) return [k % w, (k / w) | 0];
  return [PR, PR];
}
function patchDist(img, w, h, ax, ay, bx, by, best) {
  let d = 0;
  for (let j = -PR; j <= PR; j++) {
    const ya = ay + j, yb = by + j; if (ya < 0 || ya >= h) continue;
    for (let i = -PR; i <= PR; i++) {
      const xa = ax + i; if (xa < 0 || xa >= w) continue;
      const ka = (ya * w + xa) * 3, kb = (yb * w + bx + i) * 3;
      const r = img[ka] - img[kb], g = img[ka + 1] - img[kb + 1], b = img[ka + 2] - img[kb + 2];
      d += r * r + g * g + b * b; if (d > best) return d;
    }
  }
  return d;
}
function solveLevel(L, nnf, iters, rnd) {
  const { img, mask, w, h } = L, valid = validSources(mask, w, h);
  let anyValid = false; for (let i = 0; i < valid.length; i++) if (valid[i]) { anyValid = true; break; }
  if (!anyValid) return;
  // target pixels: hole dilated by PR
  const tgt = [];
  const inT = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) for (let j = -PR; j <= PR; j++) for (let i = -PR; i <= PR; i++) { const xx = x + i, yy = y + j; if (xx >= 0 && yy >= 0 && xx < w && yy < h && !inT[yy * w + xx]) { inT[yy * w + xx] = 1; } }
  for (let k = 0; k < w * h; k++) if (inT[k]) tgt.push(k);
  for (const k of tgt) { const sx = nnf[k * 2], sy = nnf[k * 2 + 1]; if (sx < 0 || !valid[sy * w + sx]) { const [x, y] = pickRandomValid(valid, w, h, rnd); nnf[k * 2] = x; nnf[k * 2 + 1] = y; } }
  const cost = new Float64Array(w * h);
  for (let em = 0; em < iters; em++) {
    for (const k of tgt) cost[k] = patchDist(img, w, h, k % w, (k / w) | 0, nnf[k * 2], nnf[k * 2 + 1], 1e18);
    for (let pass = 0; pass < 4; pass++) {
      const order = pass % 2 ? tgt.slice().reverse() : tgt, dir = pass % 2 ? 1 : -1;
      for (const k of order) {
        const x = k % w, y = (k / w) | 0;
        // propagation
        for (const [dx, dy] of [[dir, 0], [0, dir]]) {
          const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const q = yy * w + xx; if (!inT[q]) continue;
          const cx = nnf[q * 2] - dx, cy = nnf[q * 2 + 1] - dy; if (cx < 0 || cy < 0 || cx >= w || cy >= h || !valid[cy * w + cx]) continue;
          const d = patchDist(img, w, h, x, y, cx, cy, cost[k]); if (d < cost[k]) { cost[k] = d; nnf[k * 2] = cx; nnf[k * 2 + 1] = cy; }
        }
        // random search
        let R = Math.max(w, h);
        while (R >= 1) {
          const cx = Math.round(nnf[k * 2] + (rnd() * 2 - 1) * R), cy = Math.round(nnf[k * 2 + 1] + (rnd() * 2 - 1) * R);
          if (cx >= 0 && cy >= 0 && cx < w && cy < h && valid[cy * w + cx]) { const d = patchDist(img, w, h, x, y, cx, cy, cost[k]); if (d < cost[k]) { cost[k] = d; nnf[k * 2] = cx; nnf[k * 2 + 1] = cy; } }
          R >>= 1;
        }
      }
    }
    // voting
    const acc = new Float64Array(w * h * 4);
    for (const k of tgt) {
      const x = k % w, y = (k / w) | 0, sx = nnf[k * 2], sy = nnf[k * 2 + 1], wgt = Math.exp(-cost[k] / (49 * 3 * 900));
      for (let j = -PR; j <= PR; j++) for (let i = -PR; i <= PR; i++) {
        const tx = x + i, ty = y + j; if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue; const t = ty * w + tx; if (!mask[t]) continue;
        const s = ((sy + j) * w + sx + i) * 3; acc[t * 4] += img[s] * wgt; acc[t * 4 + 1] += img[s + 1] * wgt; acc[t * 4 + 2] += img[s + 2] * wgt; acc[t * 4 + 3] += wgt;
      }
    }
    for (let t = 0; t < w * h; t++) if (mask[t] && acc[t * 4 + 3] > 0) { const n = acc[t * 4 + 3]; img[t * 3] = acc[t * 4] / n; img[t * 3 + 1] = acc[t * 4 + 1] / n; img[t * 3 + 2] = acc[t * 4 + 2] / n; }
  }
}

// imgData: ImageData (RGBA), hole: Uint8Array (1 = fill). Modifies imgData in place.
export function inpaint(imgData, hole, onProgress) {
  const w = imgData.width, h = imgData.height, src = imgData.data;
  let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const img0 = new Float32Array(w * h * 3); for (let i = 0; i < w * h; i++) { img0[i * 3] = src[i * 4]; img0[i * 3 + 1] = src[i * 4 + 1]; img0[i * 3 + 2] = src[i * 4 + 2]; }
  const levels = [{ img: img0, mask: hole, w, h }];
  while (levels[levels.length - 1].w > 40 && levels[levels.length - 1].h > 40 && levels.length < 8) { const l = levels[levels.length - 1]; levels.push(downsample(l.img, l.mask, l.w, l.h)); }
  let L = levels[levels.length - 1]; diffuseInit(L.img, L.mask, L.w, L.h);
  let nnf = new Int32Array(L.w * L.h * 2).fill(-1);
  for (let li = levels.length - 1; li >= 0; li--) {
    L = levels[li];
    if (li < levels.length - 1) {
      // upsample image estimate and nnf from coarser level
      const C = levels[li + 1], nn = new Int32Array(L.w * L.h * 2);
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
        const cx = Math.min(C.w - 1, x >> 1), cy = Math.min(C.h - 1, y >> 1), ck = cy * C.w + cx, k = y * L.w + x;
        if (L.mask[k]) { L.img[k * 3] = C.img[ck * 3]; L.img[k * 3 + 1] = C.img[ck * 3 + 1]; L.img[k * 3 + 2] = C.img[ck * 3 + 2]; }
        const sx = C.nnf ? C.nnf[ck * 2] : -1; nn[k * 2] = sx < 0 ? -1 : Math.min(L.w - 1, sx * 2 + (x & 1)); nn[k * 2 + 1] = sx < 0 ? -1 : Math.min(L.h - 1, C.nnf[ck * 2 + 1] * 2 + (y & 1));
      }
      nnf = nn;
    }
    solveLevel(L, nnf, li === 0 ? 3 : 5, rnd); L.nnf = nnf;
    if (onProgress) onProgress(1 - li / levels.length);
  }
  for (let i = 0; i < w * h; i++) if (hole[i]) { src[i * 4] = img0[i * 3]; src[i * 4 + 1] = img0[i * 3 + 1]; src[i * 4 + 2] = img0[i * 3 + 2]; src[i * 4 + 3] = 255; }
}
