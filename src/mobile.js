import { pickFont, recentFonts, fontCount } from './fonts.js';
// PhotoSiris9 — mobile interface: top action bar, photo in the middle, bottom tabs with a looks strip and sliders.
// "Про-режим" switches back to the full desktop interface.
import { mkCanvas, ctx2d, cloneCanvas, composite } from './core.js';
import { runAdjust, defaults } from './adjust.js';
import { FX, fxDefaults } from './fx.js';
import { AX, cmd, CROP_SHAPES, layerPix, placeCanvas, renderSmart } from './ui.js';
import { exportImage, download, saveProject } from './io.js';
import { showReport } from './report.js';
import { avatarHtml } from './account.js';

let A, on = false, tab = 'looks', pending = null, baseSmall = null, baseDoc = null, baseH = -2, origs = new WeakMap(), thumbsJob = 0;
const $ = s => document.querySelector(s);
const h = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------- icons ----------------
const I = (p, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${p}</svg>`;
const IC = {
  photo: I('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'), palette: I('<path d="M12 3a9 9 0 100 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5 0-.8.7-1.5 1.5-1.5H16a5 5 0 005-5c0-4-4-7.5-9-7.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>'),
  newl: I('<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/><path d="M12 9v6M9 12h6"/>'), up: I('<path d="M12 19V5M6 11l6-6 6 6"/>'), down: I('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  copy: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>'), trash: I('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  layers: I('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5" opacity=".55"/>'),
  back: I('<path d="M15 5l-7 7 7 7"/>'), undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'), redo: I('<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 000 12h3"/>'),
  magic: I('<path d="M4 20L16 8"/><path d="M14 6l4 4"/><path d="M19 3v3M17.5 4.5h3M6 4v2M5 5h2M20 15v2M19 16h2"/>'), compare: I('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 2v20"/><path d="M12 4h7a2 2 0 012 2v12a2 2 0 01-2 2h-7z" fill="currentColor" opacity=".35"/>'),
  share: I('<path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/>'), more: I('<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>'),
  spark: I('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  looks: I('<circle cx="9" cy="9" r="5"/><circle cx="15" cy="9" r="5"/><circle cx="12" cy="15" r="5"/>'), adjust: I('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  heal: I('<rect x="2.5" y="8.5" width="19" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M10 10h.01M14 14h.01M12 12h.01"/>'), crop: I('<path d="M6 2v14a2 2 0 002 2h14"/><path d="M18 22V8a2 2 0 00-2-2H2"/>'),
  text: I('<path d="M5 6V4h14v2"/><path d="M12 4v16"/><path d="M9 20h6"/>'), ai: I('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/>'), fx: I('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
  rotate: I('<path d="M21 12a9 9 0 11-3-6.7"/><path d="M21 3v6h-6"/>'), flip: I('<path d="M12 3v18"/><path d="M8 7L3 12l5 5V7zM16 7l5 5-5 5V7z"/>'), check: I('<path d="M5 12l5 5 9-10"/>'), x: I('<path d="M6 6l12 12M18 6L6 18"/>'),
};

// ---------------- looks (presets) ----------------
const adj = (a, p) => ({ a, p }), fx = (f, p, px = []) => ({ f, p, px });
const LOOKS = {
  'Базовые': [
    ['Яркий', [adj('vibrance', { v: 40, s: 8 }), adj('brightness', { b: 6, c: 14 })]],
    ['Свежий', [adj('exposure', { e: .15 }), adj('vibrance', { v: 25 }), adj('temperature', { t: -10 })]],
    ['Мягкий', [adj('exposure', { e: .12 }), adj('brightness', { c: -18 }), adj('hueSat', { s: -10 })]],
    ['Тёплый', [adj('temperature', { t: 32, tint: 4 }), adj('vibrance', { v: 10 })]],
    ['Холодный', [adj('temperature', { t: -32 }), adj('brightness', { c: 6 })]],
    ['Контраст', [adj('brightness', { c: 32 }), adj('vibrance', { v: 12 })]],
    ['Светлый', [adj('exposure', { e: .4, g: 1.08 }), adj('shadowsHighlights', { sh: 25, hi: 15 })]],
  ],
  'Портрет': [
    ['Сияние', [fx('glowFx', { r: 14, k: 28 }, ['r']), adj('exposure', { e: .1 }), adj('vibrance', { v: 10 })]],
    ['Персик', [adj('photoFilter', { c: '#ffb08a', dens: 18 }), adj('exposure', { e: .1 }), adj('brightness', { c: -6 })]],
    ['Загар', [adj('temperature', { t: 20, tint: 6 }), adj('vibrance', { v: 18 }), adj('brightness', { c: 10 })]],
    ['Бархат', [adj('shadowsHighlights', { sh: 30, hi: 20 }), adj('hueSat', { s: -12 }), adj('brightness', { c: -8 })]],
    ['Фарфор', [adj('exposure', { e: .25 }), adj('hueSat', { s: -22 }), adj('temperature', { t: -8 })]],
  ],
  'Ч/Б': [
    ['Классика', [adj('bw', {})]],
    ['Контраст', [adj('bw', { r: 60, y: 80 }), adj('brightness', { c: 35 })]],
    ['Нуар', [adj('bw', { r: 20, b: -10 }), adj('brightness', { c: 50, b: -10 }), fx('vignette', { k: 55, r: 75 })]],
    ['Сепия', [adj('bw', { tint: true, tc: '#c9a27a' }), adj('brightness', { c: 8 })]],
    ['Селен', [adj('bw', { tint: true, tc: '#a7b3c9' }), adj('brightness', { c: 12 })]],
    ['Мягкий', [adj('bw', {}), adj('levels', { ob: 28, ow: 240 })]],
  ],
  'Винтаж': [
    ['Плёнка', [adj('temperature', { t: 14 }), adj('levels', { ob: 22 }), adj('hueSat', { s: -14 }), fx('addNoise', { a: 7, mono: true })]],
    ['Ретро', [adj('hueSat', { s: -25 }), adj('photoFilter', { c: '#d8a35a', dens: 22 }), fx('vignette', { k: 40, r: 85 })]],
    ['Выцветший', [adj('levels', { ob: 40, ow: 235 }), adj('hueSat', { s: -20 }), adj('temperature', { t: 8 })]],
    ['Полароид', [adj('colorBalance', { tone: 'shadows', cr: -8, yb: 12 }), adj('colorBalance', { tone: 'highlights', cr: 10, yb: -12 }), adj('levels', { ob: 25 }), adj('brightness', { c: -8 })]],
    ['70-е', [adj('temperature', { t: 30, tint: 10 }), adj('hueSat', { s: -10 }), adj('levels', { ob: 30 }), fx('addNoise', { a: 6, mono: true })]],
  ],
  'Кино': [
    ['Бирюза', [adj('colorBalance', { tone: 'shadows', cr: -18, yb: 18 }), adj('colorBalance', { tone: 'highlights', cr: 16, yb: -16 }), adj('brightness', { c: 12 })]],
    ['Драма', [adj('brightness', { c: 30 }), adj('hueSat', { s: -22 }), fx('vignette', { k: 45, r: 80 }), fx('unsharp', { a: 60, r: 20, t: 0 }, ['r'])]],
    ['Ночь', [adj('temperature', { t: -40 }), adj('exposure', { e: -.35 }), adj('brightness', { c: 18 })]],
    ['Закат', [adj('photoFilter', { c: '#ff7a3c', dens: 28 }), adj('vibrance', { v: 20 }), fx('vignette', { k: 30, r: 85 })]],
    ['Матовый', [adj('levels', { ob: 35 }), adj('brightness', { c: 10 }), adj('temperature', { t: -6 })]],
  ],
};
let lookCat = 'Базовые';

// ---------------- adjustment sliders ----------------
const SLIDERS = [
  ['exp', 'Экспозиция', -100, 100], ['con', 'Контраст', -100, 100], ['hi', 'Света', 0, 100], ['sh', 'Тени', 0, 100],
  ['temp', 'Температура', -100, 100], ['tint', 'Оттенок', -100, 100], ['vib', 'Сочность', -100, 100], ['sat', 'Насыщенность', -100, 100],
  ['clar', 'Чёткость', 0, 100], ['sharp', 'Резкость', 0, 100], ['vig', 'Виньетка', -100, 100], ['grain', 'Зерно', 0, 100],
];
let vals = {}, curSlider = 'exp';
function recipeFromVals(v) {
  const r = [];
  if (v.exp) r.push(adj('exposure', { e: v.exp / 50 }));
  if (v.con) r.push(adj('brightness', { c: v.con * .7 }));
  if (v.hi || v.sh) r.push(adj('shadowsHighlights', { sh: v.sh || 0, hi: v.hi || 0 }));
  if (v.temp || v.tint) r.push(adj('temperature', { t: v.temp || 0, tint: v.tint || 0 }));
  if (v.vib || v.sat) r.push(adj('vibrance', { v: v.vib || 0, s: v.sat || 0 }));
  if (v.clar) r.push(fx('unsharp', { a: v.clar * .8, r: 24, t: 0 }, ['r']));
  if (v.sharp) r.push(fx('unsharp', { a: v.sharp * 2, r: 1.2, t: 2 }, ['r']));
  if (v.vig) r.push(fx('vignette', { k: v.vig, r: 80 }));
  if (v.grain) r.push(fx('addNoise', { a: v.grain / 5, mono: true }));
  return r;
}

// ---------------- pipeline ----------------
function applyRecipe(src, steps, scale = 1) {
  let c = cloneCanvas(src);
  for (const s of steps) {
    if (s.a) { const x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height); runAdjust(s.a, im, { ...defaults(s.a), ...s.p }); x.putImageData(im, 0, 0); }
    else { const p = { ...fxDefaults(s.f), ...s.p }; for (const k of s.px || []) p[k] = Math.max(.3, p[k] * scale); c = FX[s.f].fn(c, p, A.doc); }
  }
  return c;
}
function mix(orig, res, amount) {
  if (amount >= 1) return res; const o = cloneCanvas(orig), x = ctx2d(o); x.globalAlpha = Math.max(0, amount); x.drawImage(res, 0, 0); x.globalAlpha = 1; return o;
}
function scaled(c, max) {
  const k = Math.min(1, max / Math.max(c.width, c.height)); if (k >= 1) return { c: cloneCanvas(c), k: 1 };
  const t = mkCanvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k))), x = ctx2d(t); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, t.width, t.height); return { c: t, k };
}
function base() {
  const d = A.doc; if (!d) return null;
  if (!baseSmall || baseDoc !== d || baseH !== d.hpos) { baseSmall = scaled(composite(d), 1400); baseDoc = d; baseH = d.hpos; }
  return baseSmall;
}
// pending = { label, steps, amount } — shown live as a preview, written into the photo when you leave the tab
let pvTimer = 0;
function preview() {
  clearTimeout(pvTimer);
  pvTimer = setTimeout(() => {
    if (!pending || !A.doc) { A._preview = null; A.redraw(); return; }
    const b = base(); A._preview = mix(b.c, applyRecipe(b.c, pending.steps, b.k), pending.amount); A.redraw();
  }, 16);
}
async function commitPending() {
  const p = pending; pending = null; A._preview = null; A.redraw();
  if (!p || !p.steps.length || p.amount <= 0 || !A.doc) return;
  const d = A.doc, L = targetLayer(); if (!L) return;
  A.busy(p.label + '…'); await new Promise(r => setTimeout(r, 30));
  try { const before = A.snapshot(), o = L.canvas; L.canvas = mix(o, applyRecipe(o, p.steps, 1), p.amount); L.touch(); A.commit(p.label, before); }
  catch (e) { console.error(e); A.toast('Не удалось применить: ' + e.message); }
  finally { A.busy(null); }
}
function discardPending() { pending = null; A._preview = null; vals = {}; A.redraw(); }
function targetLayer() {
  const d = A.doc; let L = d.act;
  if (!L || L.type !== 'raster' || L.locked) L = [...d.layers].reverse().find(l => l.type === 'raster' && d.isVisible(l) && !l.locked);
  if (!L) { A.toast('Нет слоя с фото для обработки'); return null; } d.active = L.id; return L;
}

// ---------------- layout ----------------
const TABS = [['layers', 'Слои', IC.layers], ['looks', 'Фильтры', IC.looks], ['adjust', 'Коррекция', IC.adjust], ['heal', 'Ретушь', IC.heal], ['crop', 'Обрезка', IC.crop], ['fx', 'Эффекты', IC.fx], ['text', 'Текст', IC.text], ['ai', 'ИИ', IC.ai]];
function build() {
  const top = h(`<div id="mtop">
    <button class="mb dd" data-a="home" title="К началу">${IC.back}</button>
    <span class="mt-title">PS9</span><span class="sp"></span><button class="mb acc" data-a="acc" title="Аккаунт"></button>
    <button class="mb dd" data-a="undo" title="Отменить">${IC.undo}</button><button class="mb dd" data-a="redo" title="Повторить">${IC.redo}</button>
    <button class="mb dd" data-a="auto" title="Автоулучшение">${IC.magic}</button><button class="mb dd" data-a="cmp" title="Удерживайте — показать оригинал">${IC.compare}</button>
    <button class="mb ai" data-a="assist" title="Помощник ИИ">${IC.spark}</button>
    <button class="mb dd" data-a="save" title="Сохранить / поделиться">${IC.share}</button><button class="mb" data-a="more" title="Ещё">${IC.more}</button></div>`);
  const bot = h(`<div id="mbot"><div id="mpanel"></div><nav id="mtabs">${TABS.map(([k, n, ic]) => `<button data-t="${k}">${ic}<span>${n}</span></button>`).join('')}</nav></div>`);
  $('#app').prepend(top); $('#app').appendChild(bot);
  top.querySelectorAll('.mb').forEach(b => { if (b.dataset.a !== 'cmp') b.onclick = () => topAction(b.dataset.a); });
  const cb = top.querySelector('[data-a=cmp]');
  const showO = v => { const d = A.doc; if (!d) return; if (v) { const o = origs.get(d); A._showOrig = o && Math.abs(o.width / o.height - d.w / d.h) < .01 ? o : (A._preview ? A._comp : null); cb.classList.add('on'); } else { A._showOrig = null; cb.classList.remove('on'); } A.redraw(); };
  cb.onpointerdown = e => { e.preventDefault(); cb.setPointerCapture(e.pointerId); showO(true); }; cb.onpointerup = cb.onpointercancel = () => showO(false);
  bot.querySelectorAll('#mtabs button').forEach(b => b.onclick = () => setTab(b.dataset.t));
}
async function topAction(a) {
  const d = A.doc;
  switch (a) {
    case 'home': await commitPending(); if (d) A.closeDoc(d); break;
    case 'undo': if (pending) { discardPending(); renderPanel(); } else A.undo(); break;
    case 'redo': discardPending(); A.redo(); renderPanel(); break;
    case 'auto': if (!d) return; await commitPending(); try { await AX.retouch({ kind: 'enhance' }); } catch (e) { A.toast(e.message); } renderPanel(); break;
    case 'assist': await commitPending(); A.openAssistant(); break;
    case 'save': await commitPending(); saveSheet(); break;
    case 'more': await commitPending(); moreSheet(); break;
    case 'acc': A.account.dialog(); break;
  }
}
function sheet(title, items) {
  const m = $('#modal'); m.innerHTML = '';
  const s = h(`<div class="msheet"><div class="msh">${esc(title)}</div>${items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}">${esc(it[0])}${it[2] ? `<small>${esc(it[2])}</small>` : ''}</button>`).join('')}<button class="cancel">Отмена</button></div>`);
  const close = () => { m.classList.remove('on', 'sheetm'); m.innerHTML = ''; };
  s.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { close(); items[+b.dataset.i][1](); });
  s.querySelector('.cancel').onclick = close; m.onclick = e => { if (e.target === m) close(); };
  m.appendChild(s); m.classList.add('on', 'sheetm');
}
function stamp() { return new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'); }
async function exp(fmt, q) {
  const d = A.doc; if (!d) return; A.busy('Сохранение…');
  try { const b = await exportImage(d, fmt, q); await download(b, (d.name || 'PS9').replace(/\.[^.]+$/, '') + '-' + stamp() + '.' + fmt); d.dirty = false; }
  catch (e) { A.toast('Ошибка сохранения: ' + e.message, 5000); } finally { A.busy(null); }
}
function saveSheet() {
  if (!A.doc) return;
  sheet('Сохранить и поделиться', [
    ['В облако ☁ (мой аккаунт)', () => A.cloud.save(), A.account.user() ? 'Откроется на телефоне и компьютере' : 'Нужен вход через Google'],
    '-',
    ['JPG — высокое качество', () => exp('jpg', .95), 'Для галереи и соцсетей'],
    ['PNG — без потерь', () => exp('png'), 'С прозрачностью'],
    ['WEBP — маленький файл', () => exp('webp', .9)],
    '-',
    ['Проект PS9 (со слоями)', async () => { const d = A.doc; A.busy('Сохранение…'); try { await download(await saveProject(d), (d.name || 'PS9').replace(/\.[^.]+$/, '') + '.ps9'); d.dirty = false; } finally { A.busy(null); } }, 'Можно продолжить позже'],
    ['PSD для Photoshop', () => exp('psd')],
  ]);
}
function moreSheet() {
  const u = A.account.user();
  sheet('PhotoSiris9', [
    u ? ['Аккаунт: ' + u.name, () => A.account.dialog(), u.email] : ['Войти через Google', () => A.account.signIn(), 'Проекты в облаке на всех устройствах'],
    ['Видеоредактор 🎬', () => A.video.open(), 'Таймлайн, текст, музыка, экспорт MP4'],
    ['Мои проекты ☁', () => A.cloud.projects(), 'Проекты из облака'],
    '-',
    ['Открыть другое фото', () => $('#fileIn').click()],
    ['Новый холст', () => cmd('new')],
    ['Создать изображение по тексту (ИИ)', () => cmd('aiGenerate')],
    '-',
    ['Про-режим (как на компьютере)', () => setMode(false), 'Все инструменты, слои и меню'],
    ['Настройки ИИ', () => cmd('aiSettings')],
    ['Отчёт об ошибках', () => showReport(download)],
    ['О программе', () => cmd('about')],
  ]);
}

// ---------------- tabs ----------------
async function setTab(t) {
  if (pending) await commitPending();
  vals = {}; tab = t;
  document.querySelectorAll('#mtabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if (A.tool.id === 'crop' && t !== 'crop') A.tool.r = null;
  A.setTool(t === 'heal' ? 'spot' : t === 'crop' ? 'crop' : t === 'text' || t === 'layers' ? 'move' : 'hand');
  if (t === 'crop') initCrop();
  renderPanel();
}
const P = () => $('#mpanel');
function chips(list, cur, onPick, cls = '') {
  const w = h(`<div class="mchips ${cls}"></div>`);
  for (const [k, n] of list) { const b = h(`<button class="${k === cur ? 'on' : ''}">${esc(n)}</button>`); b.onclick = () => onPick(k); w.appendChild(b); }
  return w;
}
function slider(label, min, max, val, onInput, onDone) {
  const w = h(`<div class="mslider"><span class="lb">${esc(label)}</span><input type="range" min="${min}" max="${max}" step="1" value="${val}"><span class="vv">${val}</span></div>`);
  const r = w.querySelector('input'), vv = w.querySelector('.vv');
  r.oninput = () => { vv.textContent = r.value; onInput(+r.value); };
  if (onDone) r.onchange = () => onDone(+r.value);
  r.ondblclick = () => { r.value = min < 0 ? 0 : min; r.oninput(); };
  return w;
}
function btnRow(items) {
  const w = h('<div class="mtools"></div>');
  for (const [label, icon, fn, on] of items) { const b = h(`<button class="${on ? 'on' : ''}">${icon || ''}<span>${esc(label)}</span></button>`); b.onclick = fn; w.appendChild(b); }
  return w;
}
function renderPanel() {
  const p = P(); if (!p) return; p.innerHTML = '';
  document.body.classList.toggle('mnodoc', !A.doc);
  if (!A.doc) return;
  ({ layers: pLayers, looks: pLooks, adjust: pAdjust, heal: pHeal, crop: pCrop, fx: pFx, text: pText, ai: pAI }[tab] || pLooks)(p);
}

// Фильтры
function pLooks(p) {
  p.appendChild(chips(Object.keys(LOOKS).map(k => [k, k]), lookCat, k => { lookCat = k; renderPanel(); }, 'cats'));
  const strip = h('<div class="mstrip"></div>'), cur = pending && pending.look;
  const none = h(`<button class="lk ${!cur ? 'on' : ''}"><canvas></canvas><span>Исходное</span></button>`); none.onclick = () => { discardPending(); renderPanel(); }; strip.appendChild(none);
  const items = LOOKS[lookCat].map(([n, steps]) => { const b = h(`<button class="lk ${cur === lookCat + n ? 'on' : ''}"><canvas></canvas><span>${esc(n)}</span></button>`); b.onclick = () => { pending = { label: 'Фильтр «' + n + '»', look: lookCat + n, steps, amount: pending && pending.look ? pending.amount : 1 }; preview(); renderPanel(); }; strip.appendChild(b); return [b, steps]; });
  if (pending && pending.look) p.appendChild(slider('Сила', 0, 100, Math.round(pending.amount * 100), v => { pending.amount = v / 100; preview(); }));
  p.appendChild(strip);
  const sel = strip.querySelector('.on'); if (sel) requestAnimationFrame(() => sel.scrollIntoView({ inline: 'center', block: 'nearest' }));
  thumbs([[none, []], ...items]);
}
function thumbs(list) {
  const job = ++thumbsJob, b = base(); if (!b) return;
  const S = 120, t = mkCanvas(S, S), x = ctx2d(t), c = b.c, s = Math.min(c.width, c.height);
  x.drawImage(c, (c.width - s) / 2, (c.height - s) / 2, s, s, 0, 0, S, S);
  const k = S / s * b.k; let i = 0;
  const step = () => {
    if (job !== thumbsJob || i >= list.length) return;
    const [btn, steps] = list[i++], cv = btn.querySelector('canvas'); cv.width = S; cv.height = S;
    try { ctx2d(cv).drawImage(applyRecipe(t, steps, k), 0, 0); } catch { }
    setTimeout(step, 0);
  };
  step();
}

// Коррекция
function pAdjust(p) {
  const sl = SLIDERS.find(s => s[0] === curSlider);
  const set = v => { vals[curSlider] = v; const steps = recipeFromVals(vals); pending = steps.length ? { label: 'Коррекция', steps, amount: 1, adj: true } : null; preview(); markChips(); };
  p.appendChild(slider(sl[1], sl[2], sl[3], vals[curSlider] || 0, set));
  const row = h('<div class="mchips adj"></div>');
  const markChips = () => row.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.k === curSlider); b.classList.toggle('mod', !!vals[b.dataset.k]); });
  for (const [k, n] of SLIDERS) { const b = h(`<button data-k="${k}">${esc(n)}</button>`); b.onclick = () => { curSlider = k; renderPanel(); }; row.appendChild(b); }
  p.appendChild(row); markChips();
  const sel = row.querySelector('.on'); if (sel) requestAnimationFrame(() => sel.scrollIntoView({ inline: 'center', block: 'nearest' }));
  p.appendChild(h('<div class="mhint">Двойное касание ползунка — сброс. Изменения применяются при переходе на другую вкладку.</div>'));
}

// Ретушь
function pHeal(p) {
  const tool = A.tool.id;
  const pick = id => { A.setTool(id); renderPanel(); };
  p.appendChild(btnRow([
    ['Удалить', IC.heal, () => pick('spot'), tool === 'spot'],
    ['Водяной знак', I('<rect x="3" y="6" width="18" height="12" rx="2" stroke-dasharray="3 2"/><path d="M8 10l2 4 2-3 2 3 2-4"/>'), () => pick('watermark'), tool === 'watermark'],
    ['Размыть', IC.fx, () => pick('blur'), tool === 'blur'],
    ['Осветлить', I('<circle cx="12" cy="12" r="5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>'), () => pick('dodge'), tool === 'dodge'],
    ['Затемнить', I('<path d="M20 14A8 8 0 1110 4a7 7 0 0010 10z"/>'), () => pick('burn'), tool === 'burn'],
    ['Кожа', I('<circle cx="12" cy="9" r="5"/><path d="M5 21c1-4 4-6 7-6s6 2 7 6"/>'), () => oneShot('Ретушь кожи', () => AX.retouch({ kind: 'skin', amount: 55 }))],
    ['Улучшить', IC.magic, () => oneShot('Улучшение', () => AX.retouch({ kind: 'enhance' }))],
    ['Восстановить', IC.rotate, () => oneShot('Восстановление', () => AX.retouch({ kind: 'restore', amount: 40 }))],
    ['Улучшить ×2', IC.magic, () => oneShot('Улучшение ×2', async () => A.toast(await AX.enhanceQuality({ level: 2 }), 3000))],
    ['Улучшить ×4', IC.magic, () => oneShot('Улучшение ×4', async () => A.toast(await AX.enhanceQuality({ level: 4 }), 3000))],
  ]));
  if (tool === 'watermark') {
    const row = h('<div class="mchips"></div>');
    for (const [v, n] of [[true, 'Только буквы/логотип'], [false, 'Вся рамка']]) { const b = h(`<button class="${(A.opts.wmPrecise !== false) === v ? 'on' : ''}">${n}</button>`); b.onclick = () => { A.opts.wmPrecise = v; A.saveOpts(); renderPanel(); }; row.appendChild(b); }
    p.appendChild(row);
    p.appendChild(h('<div class="mhint">Обведите пальцем рамку вокруг водяного знака, надписи или логотипа — PS9 найдёт его и заполнит окружением. Остался след — обведите ещё раз. Двумя пальцами — масштаб.</div>'));
  }
  if (['spot', 'blur', 'dodge', 'burn'].includes(tool)) {
    p.appendChild(slider('Размер кисти', 4, 400, A.opts.size, v => { A.opts.size = v; A.saveOpts(); }));
    p.appendChild(h(`<div class="mhint">${tool === 'spot' ? 'Проведите пальцем по лишнему — пятну, прыщу, проводу, — и оно исчезнет.' : 'Проводите пальцем по нужным местам.'} Двумя пальцами — масштаб и сдвиг.</div>`));
  }
}
async function oneShot(label, fn) { await commitPending(); try { await fn(); } catch (e) { A.toast(e.message, 4000); } renderPanel(); }

// Слои
const LCOLORS = ['#ffffff', '#000000', '#ff3b5c', '#ffb020', '#ffe14d', '#3ecf8e', '#22d3ee', '#7c5cff', '#ff7ad9', 'g1', 'g2', 'g3'];
const GRADS = { g1: ['#7c5cff', '#22d3ee'], g2: ['#ff7ad9', '#ffb020'], g3: ['#0f2027', '#2c5364'] };
let layerColorMode = false;
function addPhotoLayer() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f || !A.doc) return; await commitPending();
    const img = new Image(); img.src = URL.createObjectURL(f); try { await img.decode(); } catch (e) { return A.toast('Не удалось открыть фото'); }
    const c = mkCanvas(img.naturalWidth, img.naturalHeight); ctx2d(c).drawImage(img, 0, 0); URL.revokeObjectURL(img.src);
    placeCanvas(c, f.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Фото');
    const d = A.doc, L = d.act; if (L && L.smart) L.smart.s0 = L.smart.t.sx;
    if (L) { d.layers.splice(d.layers.indexOf(L), 1); d.layers.push(L); L.parent = null; A.layersChanged(); } // new photo on top of everything
    A.toast('Фото добавлено слоем. Двигайте пальцем, размер — ползунком'); renderPanel();
  };
  inp.click();
}
function addColorLayer(c) {
  const d = A.doc, before = A.snapshot(), L = d.addLayer(c.startsWith('g') ? 'Градиент' : 'Цвет'), x = L.canvas.getContext('2d');
  if (GRADS[c]) { const g = x.createLinearGradient(0, 0, d.w, d.h); g.addColorStop(0, GRADS[c][0]); g.addColorStop(1, GRADS[c][1]); x.fillStyle = g; } else x.fillStyle = c;
  x.fillRect(0, 0, d.w, d.h); L.touch();
  // colour layer goes to the very bottom, behind everything (top level)
  d.layers.splice(d.layers.indexOf(L), 1); d.layers.unshift(L); L.parent = null;
  A.commit('Слой-цвет', before); A.layersChanged(); renderPanel();
}
function depth(d, L) { let n = 0, p = L.parent; while (p) { n++; const q = d.layer(p); p = q ? q.parent : null; } return n; }
function pLayers(p) {
  const d = A.doc, act = d.act;
  const top = h('<div class="mlact"></div>');
  for (const [lb, ic, fn, on] of [
    ['Фото', IC.photo, addPhotoLayer],
    ['Цвет / фон', IC.palette, () => { layerColorMode = !layerColorMode; renderPanel(); }, layerColorMode],
    ['Текст', IC.text, () => { d.active = [...d.layers].reverse().find(l => l.type !== 'text')?.id ?? d.active; setTab('text').then(() => setTimeout(() => P().querySelector('input')?.focus(), 30)); }],
    ['Пустой', IC.newl, () => { cmd('newLayer'); renderPanel(); }],
  ]) { const b = h(`<button class="${on ? 'on' : ''}">${ic}<span>${lb}</span></button>`); b.onclick = fn; top.appendChild(b); }
  p.appendChild(top);
  if (layerColorMode) {
    const cw = h('<div class="mcolors"></div>');
    for (const c of LCOLORS) { const b = h(`<button style="background:${GRADS[c] ? `linear-gradient(135deg,${GRADS[c][0]},${GRADS[c][1]})` : c}"></button>`); b.onclick = () => { layerColorMode = false; addColorLayer(c); }; cw.appendChild(b); }
    p.appendChild(cw); p.appendChild(h('<div class="mhint">Цветной слой ляжет в самый низ — как фон позади всего.</div>'));
  }
  const list = h('<div class="mlayers"></div>');
  const ordered = [], walk = par => { for (const L of [...d.layers].reverse()) if ((L.parent ?? null) === par) { ordered.push(L); if (L.type === 'group') walk(L.id); } };
  walk(null);
  for (const L of ordered) {
    const row = h(`<div class="mlrow ${L.id === d.active ? 'on' : ''}" style="padding-left:${6 + depth(d, L) * 14}px"><canvas width="44" height="44"></canvas><span class="nm"></span><button class="eye">${L.visible ? '👁' : '—'}</button></div>`);
    row.querySelector('.nm').textContent = (L.type === 'group' ? '▣ ' : L.type === 'text' ? 'T  ' : '') + L.name;
    try { const t = row.querySelector('canvas'), c = t.getContext('2d'), k = Math.min(44 / d.w, 44 / d.h); c.drawImage(layerPix(d, L), (44 - d.w * k) / 2, (44 - d.h * k) / 2, d.w * k, d.h * k); } catch (e) { }
    row.onclick = () => { d.active = L.id; A.layersChanged(); renderPanel(); };
    row.querySelector('.eye').onclick = e => { e.stopPropagation(); const b = A.snapshot(); L.visible = !L.visible; A.commit(L.visible ? 'Показать слой' : 'Скрыть слой', b); A.layersChanged(); renderPanel(); };
    list.appendChild(row);
  }
  p.appendChild(list);
  if (act) {
    const ar = h('<div class="mlact"></div>');
    for (const [lb, ic, fn] of [
      ['Выше', IC.up, () => { cmd('up'); renderPanel(); }], ['Ниже', IC.down, () => { cmd('down'); renderPanel(); }],
      ['Копия', IC.copy, () => { cmd('dupLayer'); renderPanel(); }], ['Удалить', IC.trash, () => { if (d.layers.length < 2) return A.toast('Это последний слой'); cmd('delLayer'); renderPanel(); }],
    ]) { const b = h(`<button>${ic}<span>${lb}</span></button>`); b.onclick = fn; ar.appendChild(b); }
    p.appendChild(ar);
    let snap = null; const beg = () => { if (!snap) snap = A.snapshot(); }, end = (n) => { if (snap) { A.commit(n, snap); snap = null; } };
    p.appendChild(slider('Прозрачность', 0, 100, Math.round((act.opacity ?? 1) * 100), v => { beg(); act.opacity = v / 100; act.touch(); A.changed(); }, () => end('Прозрачность слоя')));
    if (act.smart) {
      const t = act.smart.t, s0 = act.smart.s0 || (act.smart.s0 = t.sx);
      p.appendChild(slider('Размер, %', 5, 400, Math.round(t.sx / s0 * 100), v => { beg(); t.sx = t.sy = s0 * v / 100; renderSmart(act); A.changed(); }, () => end('Размер слоя')));
      p.appendChild(slider('Поворот', -180, 180, Math.round(t.rot * 180 / Math.PI), v => { beg(); t.rot = v * Math.PI / 180; renderSmart(act); A.changed(); }, () => end('Поворот слоя')));
    }
  }
}

// Обрезка
const RATIOS = [['free', 'Свободно'], ['orig', 'Оригинал'], ['1:1', '1:1'], ['4:5', '4:5'], ['9:16', '9:16'], ['16:9', '16:9'], ['3:4', '3:4'], ['4:3', '4:3']];
function initCrop() {
  const d = A.doc, t = A.tool; if (!d || t.id !== 'crop') return;
  t.pts = null; if (A.cropShape() === 'custom') { t.r = null; A.redraw(); return; }
  const r = A.cropRatio(); let w = d.w, hh = d.h;
  if (r) { if (w / hh > r) w = hh * r; else hh = w / r; }
  t.r = { x: (d.w - w) / 2, y: (d.h - hh) / 2, w, h: hh }; A.redraw();
}
function pCrop(p) {
  const shp = A.cropShape();
  p.appendChild(chips(CROP_SHAPES, shp, k => { A.opts.cropShape = k; A.saveOpts(); initCrop(); renderPanel(); }, 'cats shapes'));
  if (!['circle', 'square', 'star', 'custom'].includes(shp)) p.appendChild(chips(RATIOS, A.opts.ratio || 'free', k => { A.opts.ratio = k; A.saveOpts(); initCrop(); renderPanel(); }, 'cats'));
  p.appendChild(btnRow([
    ['Повернуть', IC.rotate, () => { cmd('rot90'); initCrop(); }],
    ['Отразить', IC.flip, () => { cmd('flipH'); }],
    ['Сбросить', IC.x, () => initCrop()],
    ['Применить', IC.check, () => { const t = A.tool; if (t.id === 'crop' && t.r) { t.apply(); setTimeout(() => { initCrop(); A.fit(); renderPanel(); }, 50); } }, true],
  ]));
  p.appendChild(h(`<div class="mhint">${shp === 'custom' ? 'Обведите пальцем нужную область, затем «Применить». Обвести заново — просто проведите ещё раз.' : 'Тяните за углы и края рамки, внутри — чтобы сдвинуть.'}</div>`));
}

// Эффекты
const EFFECTS = [
  ['Размытие фона', () => oneShot('Размытие фона', () => AX.background({ action: 'blur' }))],
  ['Виньетка', [fx('vignette', { k: 55, r: 80 })]], ['Свечение', [fx('glowFx', { r: 20, k: 45 }, ['r'])]],
  ['Зерно', [fx('addNoise', { a: 10, mono: true })]], ['Резкость', [fx('unsharp', { a: 120, r: 1.5, t: 2 }, ['r'])]],
  ['Мягкость', [fx('gaussian', { r: 2.5 }, ['r'])]], ['Масло', [fx('oil', {}, ['r'])]], ['Мультик', [fx('cartoon', {}, ['r'])]],
  ['Набросок', [fx('sketch', {}, ['r'])]], ['Полутона', [fx('halftone', {}, ['s'])]], ['Мозаика', [fx('pixelate', { s: 14 }, ['s'])]], ['Тиснение', [fx('emboss', {}, [])]],
];
function pFx(p) {
  const cur = pending && pending.fxn;
  const strip = h('<div class="mstrip"></div>'), items = [];
  for (const [n, what] of EFFECTS) {
    const b = h(`<button class="lk ${cur === n ? 'on' : ''}"><canvas></canvas><span>${esc(n)}</span></button>`);
    if (typeof what === 'function') { b.onclick = what; b.classList.add('act'); }
    else { b.onclick = () => { pending = { label: 'Эффект «' + n + '»', fxn: n, steps: what, amount: 1 }; preview(); renderPanel(); }; items.push([b, what]); }
    strip.appendChild(b);
  }
  if (cur) p.appendChild(slider('Сила', 0, 100, Math.round(pending.amount * 100), v => { pending.amount = v / 100; preview(); }));
  p.appendChild(strip);
  const bl = strip.querySelector('.act canvas'); if (bl) { const b = base(); if (b) { bl.width = bl.height = 120; const x = ctx2d(bl), s = Math.min(b.c.width, b.c.height); x.filter = 'blur(3px)'; x.drawImage(b.c, (b.c.width - s) / 2, (b.c.height - s) / 2, s, s, 0, 0, 120, 120); } }
  thumbs(items);
}

// Текст
const COLORS = ['#ffffff', '#000000', '#ff3b5c', '#ffb020', '#ffe14d', '#3ecf8e', '#22d3ee', '#7c5cff', '#ff7ad9'];
const FONTS = [['Inter', 'Обычный'], ['Impact', 'Заголовок'], ['Georgia', 'Книжный'], ['Lobster', 'Рукописный'], ['Montserrat', 'Современный'], ['Courier New', 'Машинка']];
function pText(p) {
  const d = A.doc, L = d.act && d.act.type === 'text' ? d.act : null;
  const row = h(`<div class="mtext"><input type="text" placeholder="${L ? 'Изменить текст' : 'Введите текст'}" value="${L ? esc(L.text.str) : ''}"><button class="mok">${L ? 'Изменить' : 'Добавить'}</button>${L ? '<button class="mnew">+ Новый</button>' : ''}</div>`);
  const inp = row.querySelector('input');
  inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') row.querySelector('.mok').click(); };
  row.querySelector('.mok').onclick = async () => {
    const v = inp.value.trim(); if (!v) return inp.focus();
    try { if (L) await AX.editText({ layer_id: L.id, text: v }); else { await AX.addText({ text: v, x: 50, y: 50, color: '#ffffff', bold: true, stroke_width: 0 }); await AX.layer({ style: { dropShadow: { size: 8, dist: 3, opacity: .55 } } }); } A.setTool('move'); } catch (e) { A.toast(e.message); }
    inp.blur(); renderPanel();
  };
  if (L) row.querySelector('.mnew').onclick = () => { d.active = [...d.layers].reverse().find(l => l.type !== 'text')?.id ?? d.active; renderPanel(); setTimeout(() => P().querySelector('input')?.focus(), 30); };
  p.appendChild(row);
  if (L) {
    const cw = h('<div class="mcolors"></div>');
    for (const c of COLORS) { const b = h(`<button style="background:${c}" class="${L.text.color === c ? 'on' : ''}"></button>`); b.onclick = () => AX.editText({ layer_id: L.id, color: c }).then(renderPanel); cw.appendChild(b); }
    p.appendChild(cw);
    const fl = [...recentFonts().slice(0, 8).filter(f => !FONTS.some(x => x[0] === f)).map(f => [f, f]), ...FONTS];
    if (!fl.some(x => x[0] === L.text.font)) fl.unshift([L.text.font, L.text.font]);
    const fc = chips([...fl, ['__more', 'Все шрифты (' + fontCount() + ') →']], L.text.font, f => f === '__more' ? pickFont(L.text.font, v => AX.editText({ layer_id: L.id, font: v }).then(renderPanel), A) : AX.editText({ layer_id: L.id, font: f }).then(renderPanel), 'cats fonts');
    for (const b of fc.children) { const k = fl.find(x => x[1] === b.textContent); if (k) b.style.fontFamily = `'${k[0]}', sans-serif`; }
    p.appendChild(fc);
    p.appendChild(slider('Размер', 8, Math.max(400, Math.round(Math.min(d.w, d.h) / 2)), Math.round(L.text.size), v => { L.text.size = v; L.touch(); A.changed(); }, () => A.commit('Размер текста', A.snapshot())));
  } else p.appendChild(h('<div class="mhint">После добавления текст можно перетаскивать пальцем, менять цвет, шрифт и размер.</div>'));
}

// ИИ
// ---- background behind the person ----
let bgColorMode = false;
function subjectLayer() { const d = A.doc; return [...d.layers].reverse().find(l => l.type === 'raster' && l.mask && d.isVisible(l)) || null; }
async function ensureCutout() {
  if (subjectLayer()) return subjectLayer();
  await AX.background({ action: 'remove' }); return subjectLayer();
}
function bgLayerBelow(L, name) {
  const d = A.doc, idx = d.layers.indexOf(L), B = d.addLayer(name, 'raster', idx); B.parent = L.parent; d.active = L.id; return B;
}
function bgFromPhoto() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f || !A.doc) return;
    await commitPending();
    try {
      A.busy('Отделяю человека от фона…'); const L = await ensureCutout(); if (!L) throw new Error('Не удалось найти главный объект');
      A.busy('Ставлю новый фон…');
      const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
      const d = A.doc, before = A.snapshot(), B = bgLayerBelow(L, 'Фон: ' + f.name.slice(0, 20)), x = B.canvas.getContext('2d');
      const k = Math.max(d.w / img.naturalWidth, d.h / img.naturalHeight); x.imageSmoothingQuality = 'high';
      x.drawImage(img, (d.w - img.naturalWidth * k) / 2, (d.h - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k); B.touch();
      URL.revokeObjectURL(img.src); A.commit('Новый фон', before); A.layersChanged(); A.toast('Фон добавлен позади');
    } catch (e) { A.toast(e.message, 5000); } finally { A.busy(null); renderPanel(); }
  };
  inp.click();
}
async function bgColor(c) {
  await commitPending();
  try { A.busy('Отделяю человека от фона…'); const L = await ensureCutout(); if (!L) throw new Error('Не удалось найти главный объект');
    const d = A.doc, before = A.snapshot(), B = bgLayerBelow(L, 'Фон ' + c), x = B.canvas.getContext('2d');
    if (c.startsWith('linear')) { const [a, b] = c.match(/#[0-9a-f]{6}/gi), g = x.createLinearGradient(0, 0, d.w, d.h); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; } else x.fillStyle = c;
    x.fillRect(0, 0, d.w, d.h); B.touch(); A.commit('Цвет фона', before); A.layersChanged();
  } catch (e) { A.toast(e.message, 5000); } finally { A.busy(null); }
}
function pAI(p) {
  if (bgColorMode) {
    const cw = h('<div class="mcolors"></div>');
    for (const c of ['#ffffff', '#000000', '#f2f2f2', '#ffd6e0', '#cfe8ff', '#d9f7d6', '#fff1b8', '#2b2d42', 'linear #7c5cff #22d3ee', 'linear #ff7a3c #ffd24a', 'linear #0f2027 #2c5364']) {
      const css = c.startsWith('linear') ? `linear-gradient(135deg, ${c.split(' ')[1]}, ${c.split(' ')[2]})` : c;
      const b = h(`<button style="background:${css}"></button>`); b.onclick = () => bgColor(c); cw.appendChild(b);
    }
    p.appendChild(h('<div class="mhint">Выберите цвет — он встанет позади человека. Повторное нажатие добавит новый слой поверх старого фона.</div>'));
    p.appendChild(cw);
  }
  p.appendChild(btnRow([
    ['Помощник', IC.spark, () => A.openAssistant(), true],
    ['Убрать фон', I('<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><circle cx="12" cy="10" r="3"/><path d="M7 19c1-3 3-4 5-4s4 1 5 4"/>'), () => oneShot('Удаление фона', () => AX.background({ action: 'remove' }))],
    ['Фон из фото', I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-6-6-9 8"/>'), () => bgFromPhoto()],
    ['Цвет фона', I('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 000 18z" fill="currentColor"/>'), () => { bgColorMode = !bgColorMode; renderPanel(); }],
    ['Белый фон', I('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="10" r="3"/>'), () => oneShot('Белый фон', () => AX.background({ action: 'color', color: '#ffffff' }))],
    ['Размыть фон', IC.fx, () => oneShot('Размытие фона', () => AX.background({ action: 'blur' }))],
    ['Улучшить', IC.magic, () => oneShot('Улучшение', () => AX.retouch({ kind: 'enhance' }))],
    ['Улучшить ×2', IC.magic, () => oneShot('Улучшение ×2', async () => A.toast(await AX.enhanceQuality({ level: 2 }), 3000))],
    ['Улучшить ×4', IC.magic, () => oneShot('Улучшение ×4', async () => A.toast(await AX.enhanceQuality({ level: 4 }), 3000))],
    ['Увеличить размер', I('<path d="M4 14v6h6M20 10V4h-6M4 20l7-7M20 4l-7 7"/>'), () => cmd('aiUpscale')],
    ['Создать по тексту', IC.text, () => cmd('aiGenerate')],
  ]));
  p.appendChild(h('<div class="mhint">Помощник выполнит любой запрос словами: «убери провода», «сделай небо синее», «добавь надпись».</div>'));
}

// ---------------- mode ----------------
function setMode(m) {
  on = m; localStorage.setItem('ps9_ui', m ? 'mobile' : 'pro');
  document.body.classList.toggle('mui', m);
  if (m) { A.view.rulers = false; A.setTool('hand'); setTab(tab); }
  else { discardPending(); A.setTool('move'); A.toast('Про-режим. Вернуться: Окно → Мобильный интерфейс'); }
  setTimeout(() => A.doc && A.fit(), 60);
}
export function initMobile(app) {
  A = app;
  A.setMobileUI = setMode;
  build();
  const accB = $('#mtop [data-a=acc]'), paintAcc = u => { accB.innerHTML = avatarHtml(u, 26); };
  A.account.onUser(paintAcc); paintAcc(A.account.user());
  // remember the original photo for "compare", refresh the panel when the document changes
  const sd = A.setDoc; A.setDoc = d => { if (pending) { pending = null; A._preview = null; } sd(d); if (d && !origs.has(d)) origs.set(d, scaled(composite(d), 1600).c); if (on) { if (d) setTab(tab); else renderPanel(); } };
  const und = A.undo; A.undo = () => { und(); if (on) renderPanel(); };
  const pref = localStorage.getItem('ps9_ui'), C = window.Capacitor;
  const native = C && C.isNativePlatform && C.isNativePlatform();
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 600;
  setMode(pref ? pref === 'mobile' : (native || phone));
  if (A.doc && !origs.has(A.doc)) origs.set(A.doc, scaled(composite(A.doc), 1600).c);
}
