// PhotoSiris9 — UI: toolbar, options, panels, menus, dialogs, free transform, text editing
import { pickFont, ensureFont, recentFonts, fontCount } from './fonts.js';
import { mkCanvas, ctx2d, cloneCanvas, composite, composeGroup, selChanged, selBounds, applySelOp, BLEND_RU, Layer, Doc, undo, gotoHistory, hasSel } from './core.js';
import { TOOLS, GROUPS, ICONS, floodMask, maskToCanvas, thresholdMask, healBlend } from './tools.js';
import { ADJ, defaults, runAdjust, histogram, hex2rgb, rgb2hex, rgb2hsl, hsl2rgb, curveLut } from './adjust.js';
import { FX, fxDefaults, gblur } from './fx.js';
import { renderText, renderShape, textBox, fontCss, pathToCanvasPath, shapePath } from './render.js';
import { exportImage, download, saveProject, fileToCanvas, kvGet, kvSet, maskToAlpha } from './io.js';
import { showReport, action as logAction } from './report.js';
import { contentAwareFill, subjectMask, upscale, UPSCALE_MAX_PX, enhanceQuality, removeWatermark, restorePhoto, skinSmooth, autoEnhance, hfTextToImage, generativeFill, hfToken, imgSource } from './ai.js';

let A; const $ = s => document.querySelector(s);
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
const SV = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const IC = {
  sun: SV('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: SV('<path d="M20 15A8 8 0 019 4a8 8 0 1011 11z"/>'),
  panels: SV('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
  add: SV('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>'),
  folder: SV('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>'),
  trash: SV('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  mask: SV('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="4.5"/>'),
  fx: SV('<path d="M4 20c4 0 4-16 8-16M5 11h7M14 10l6 8M20 10l-6 8"/>'),
  adj: SV('<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 010 16z" fill="currentColor"/>'),
  dup: SV('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 012-2h10"/>'),
  link: SV('<path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1"/>'),
  lock: SV('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
};

// ================= init =================
export function init(app) {
  A = app; A.cmd = cmd;
  $('#btnTheme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  setTheme(localStorage.getItem('ps9_theme') || 'dark');
  $('#btnPanels').innerHTML = IC.panels; $('#btnPanels').onclick = () => { $('#dock').classList.toggle('open'); if (innerWidth > 900) { const d = $('#dock'); d.style.display = d.style.display === 'none' ? '' : 'none'; } };
  buildMenubar(); buildDock(); buildToolbar(); buildOptions(); refreshPanels(); welcome();
  // splitter
  const sp = $('#splitter'); sp.onpointerdown = e => { sp.setPointerCapture(e.pointerId); const mv = ev => { const w = Math.max(220, Math.min(620, innerWidth - ev.clientX)); document.documentElement.style.setProperty('--dockw', w + 'px'); localStorage.setItem('ps9_dockw', w); }; sp.onpointermove = mv; sp.onpointerup = () => { sp.onpointermove = null; }; };
  const dw = localStorage.getItem('ps9_dockw'); if (dw) document.documentElement.style.setProperty('--dockw', dw + 'px');
  loadUIFont(); loadUserFonts();
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu') && !e.target.closest('.mtop')) closeMenus(); if (!e.target.closest('.flyout') && !e.target.closest('.tb')) document.querySelectorAll('.flyout').forEach(f => f.remove()); }, true);
}
function setTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('ps9_theme', t); $('#btnTheme').innerHTML = t === 'dark' ? IC.sun : IC.moon; A && A.redraw(); }

function welcome() {
  const w = $('#welcome'); w.innerHTML = '';
  const c = h(`<div class="wcard"><img src="icon.svg"><h1>PhotoSiris9</h1><p>Профессиональный графический редактор. Откройте фото или создайте новый холст.</p>
    <div class="row"><button class="btn pri" id="wNew">Новый документ</button><button class="btn" id="wOpen">Открыть файл</button><button class="btn" id="wGen">Создать по тексту (ИИ)</button></div>
    <div class="recent">Поддерживаются PSD, PSB, PNG, JPG, WEBP, TIFF, BMP, GIF, SVG, PDF и проекты .ps9. Перетащите файл в окно.</div></div>`);
  w.appendChild(c); w.style.display = A.doc ? 'none' : 'grid';
  c.querySelector('#wNew').onclick = () => cmd('new'); c.querySelector('#wOpen').onclick = () => cmd('open'); c.querySelector('#wGen').onclick = () => cmd('aiGenerate');
}

// ================= toolbar =================
const lastTool = JSON.parse(localStorage.getItem('ps9_lastInGroup') || '{}');
export function lastInGroup(id) { const g = GROUPS.find(g => g.includes(id)); return (g && lastTool[g[0]]) || id; }
export function buildToolbar() {
  const tb = $('#toolbar'); tb.innerHTML = '';
  GROUPS.forEach((g, gi) => {
    if (gi === 4 || gi === 13 || gi === 16) tb.appendChild(h('<div class="tbsep"></div>'));
    const curId = g.includes(A.tool.id) ? A.tool.id : (lastTool[g[0]] || g[0]); const T = TOOLS.find(t => t.id === curId);
    const b = h(`<button class="tb ${g.includes(A.tool.id) ? 'on' : ''}" title="${T.ru} (${T.key})">${T.icon}${g.length > 1 ? '<i class="more"></i>' : ''}</button>`);
    let timer = null;
    const fly = () => { document.querySelectorAll('.flyout').forEach(f => f.remove()); const r = b.getBoundingClientRect(), f = h('<div class="flyout"></div>'); f.style.left = (r.right + 6) + 'px'; f.style.top = r.top + 'px';
      for (const id of g) { const t = TOOLS.find(x => x.id === id), it = h(`<div>${t.icon}<span>${t.ru}</span><span class="k">${t.key}</span></div>`); it.onclick = () => { lastTool[g[0]] = id; localStorage.setItem('ps9_lastInGroup', JSON.stringify(lastTool)); A.setTool(id); f.remove(); }; f.appendChild(it); }
      document.body.appendChild(f); };
    b.onpointerdown = () => { if (g.length > 1) timer = setTimeout(() => { timer = null; fly(); }, 380); };
    b.onpointerup = () => { if (timer) { clearTimeout(timer); timer = null; A.setTool(curId); } };
    b.oncontextmenu = e => { e.preventDefault(); if (g.length > 1) fly(); };
    tb.appendChild(b);
  });
  tb.appendChild(h('<div class="tbsep"></div>'));
  const col = h(`<div class="colors"><div class="sw fg" title="Основной цвет"></div><div class="sw bg" title="Фоновый цвет"></div><span class="x" title="Поменять (X)">⇄</span><span class="d" title="По умолчанию (D)">◩</span></div>`);
  col.querySelector('.fg').onclick = () => pickColor(A.fg, c => A.setFG(c)); col.querySelector('.bg').onclick = () => pickColor(A.bg, c => A.setBG(c));
  col.querySelector('.x').onclick = () => { [A.fg, A.bg] = [A.bg, A.fg]; refreshColors(); }; col.querySelector('.d').onclick = () => { A.fg = '#000000'; A.bg = '#ffffff'; refreshColors(); };
  tb.appendChild(col);
  const qm = h(`<button class="tb ${A.quickMask ? 'on' : ''}" title="Быстрая маска (Q)">${IC.mask}</button>`); qm.onclick = toggleQuickMask; tb.appendChild(qm);
  refreshColors();
}
export function refreshColors() {
  const f = document.querySelector('.colors .fg'), b = document.querySelector('.colors .bg'); if (f) f.style.background = A.fg; if (b) b.style.background = A.bg;
  const cp = panels.color; if (cp && cp.update) cp.update();
}
export function toggleQuickMask() {
  if (!A.doc) return; A.quickMask = !A.quickMask;
  if (A.quickMask && !A.doc.sel) { A.doc.sel = mkCanvas(A.doc.w, A.doc.h); }
  if (!A.quickMask) selChanged(A.doc);
  A.toast(A.quickMask ? 'Быстрая маска: рисуйте кистью — белый добавляет выделение, чёрный убирает' : 'Быстрая маска выключена'); buildToolbar(); A.redraw();
}

// ================= options bar =================
const BLEND_KEYS = Object.keys(BLEND_RU);
const OPT = {
  size: () => num('Размер', 'size', 1, 2500, 1, true), hard: () => num('Жёсткость', 'hard', 0, 100, 1, true), opacity: () => num('Непрозр.', 'opacity', 1, 100, 1, true), flow: () => num('Нажим', 'flow', 1, 100, 1, true),
  strength: () => num('Интенсивность', 'strength', 1, 100, 1, true), tol: () => num('Допуск', 'tol', 0, 255, 1), feather: () => num('Растушёвка', 'feather', 0, 250, 1), magWidth: () => num('Ширина', 'magWidth', 2, 40, 1),
  sampleSize: () => sel('Образец', 'sampleSize', [[1, 'Точка'], [3, '3×3'], [5, '5×5'], [11, '11×11']], true),
  blend: () => sel('Режим', 'blend', BLEND_KEYS.map(k => [k, BLEND_RU[k]])),
  pressure: () => chk('Нажим пера', 'pressure'), wmPrecise: () => chk('Только буквы/логотип (точно)', 'wmPrecise'), contig: () => chk('Смежные', 'contig'), aa: () => chk('Сглаживание', 'aa'), sampleAll: () => chk('Все слои', 'sampleAll'), aligned: () => chk('Выравн.', 'aligned'), autoSel: () => chk('Автовыбор слоя', 'autoSel'), reverse: () => chk('Инверсия', 'reverse'), showTf: () => btn('Трансформировать (Ctrl+T)', () => cmd('transform')),
  bold: () => chk('Ж', 'bold'), italic: () => chk('К', 'italic'),
  sample: () => sel('Образец', 'sample', [['layer', 'Текущий слой'], ['all', 'Все слои']]),
  range: () => sel('Диапазон', 'range', [['shadows', 'Тени'], ['midtones', 'Средние тона'], ['highlights', 'Света']]),
  spongeMode: () => sel('Режим', 'spongeMode', [['desat', 'Снизить насыщ.'], ['sat', 'Повысить насыщ.']]),
  selMode: () => segm('selMode', [['new', 'Новая'], ['add', '+'], ['sub', '−'], ['inter', '∩']]),
  ratio: () => sel('Пропорции', 'ratio', [['free', 'Свободные'], ['orig', 'Оригинал'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16'], ['4:5', '4:5']]),
  cropShape: () => sel('Форма', 'cropShape', CROP_SHAPES.map(([k, t]) => [k, t])),
  cropApply: () => btn('✓ Применить', () => { const t = A.tool; if (t.r) t.apply(); }),
  gradType: () => segm('gradType', [['linear', 'Линейный'], ['radial', 'Радиальный'], ['angle', 'Угловой'], ['reflected', 'Зеркальный'], ['diamond', 'Ромб']]),
  gradColors: () => sel('Цвета', 'gradColors', [['fgbg', 'Основной → фоновый'], ['fgtrans', 'Основной → прозрачный'], ['bw', 'Чёрный → белый']]),
  font: () => fontSel(), fontSize: () => num('Кегль', 'fontSize', 4, 1000, 1), align: () => segm('align', [['left', '⯇'], ['center', '≡'], ['right', '⯈']]),
  shapeKind: () => segm('shapeKind', [['rect', '▭'], ['rrect', '▢'], ['ellipse', '◯'], ['polygon', '⬠'], ['star', '★'], ['line', '╱']]),
  shapeFill: () => sel('Заливка', 'shapeFill', [['fg', 'Основной цвет'], ['none', 'Нет']]), shapeStroke: () => sel('Обводка', 'shapeStroke', [['', 'Нет'], ['black', 'Чёрная'], ['bg', 'Фоновый цвет']]),
  shapeSW: () => num('Толщина', 'shapeSW', 0, 200, 1), shapeR: () => num('Радиус', 'shapeR', 0, 500, 1), sides: () => num('Углы', 'sides', 3, 40, 1),
  penActions: () => { const w = h('<span class="opt"></span>'); [['Выделение', 'pathSel'], ['Фигура', 'pathShape'], ['Обводка кистью', 'pathStroke'], ['Векторная маска', 'pathVMask'], ['Удалить контур', 'pathClear']].forEach(([t, c]) => { const b = h(`<button class="btn sm">${t}</button>`); b.onclick = () => cmd(c); w.appendChild(b); }); w.appendChild(h('<span class="muted">Клик — точка, тяни — кривая, Ctrl — двигать точки</span>')); return w; },
  zoomActions: () => { const w = h('<span class="opt"></span>'); [['100%', 'zoom100'], ['Вписать', 'zoomFit'], ['+', 'zoomIn'], ['−', 'zoomOut']].forEach(([t, c]) => { const b = h(`<button class="btn sm">${t}</button>`); b.onclick = () => cmd(c); w.appendChild(b); }); return w; },
};
function num(label, k, mn, mx, st, slider) {
  const w = h(`<label class="opt">${label}${slider ? `<input type="range" min="${mn}" max="${mx}" step="${st}">` : ''}<input type="number" min="${mn}" max="${mx}" step="${st}"></label>`);
  const r = w.querySelector('input[type=range]'), n = w.querySelector('input[type=number]'); if (r) r.value = A.opts[k]; n.value = A.opts[k];
  const set = v => { A.opts[k] = +v; if (r) r.value = v; n.value = v; A.saveOpts(); A.redraw(); };
  if (r) r.oninput = () => set(r.value); n.onchange = () => set(n.value); return w;
}
function sel(label, k, items, numeric) { const w = h(`<label class="opt">${label}<select>${items.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`), s = w.querySelector('select'); s.value = A.opts[k]; s.onchange = () => { A.opts[k] = numeric ? +s.value : s.value; A.saveOpts(); }; return w; }
function chk(label, k) { const w = h(`<label class="opt"><input type="checkbox">${label}</label>`), c = w.querySelector('input'); c.checked = !!A.opts[k]; c.onchange = () => { A.opts[k] = c.checked; A.saveOpts(); }; return w; }
function segm(k, items) { const w = h('<span class="seg"></span>'); items.forEach(([v, t]) => { const b = h(`<button class="${A.opts[k] === v ? 'on' : ''}">${t}</button>`); b.onclick = () => { A.opts[k] = v; A.saveOpts(); buildOptions(); }; w.appendChild(b); }); return w; }
function btn(t, f) { const b = h(`<button class="btn sm">${t}</button>`); b.onclick = f; return b; }
function fontSel() {
  const w = h(`<label class="opt">Шрифт<select></select></label>`), s = w.querySelector('select');
  for (const f of fontList()) s.appendChild(h(`<option value="${f}" style="font-family:'${f}'">${f}</option>`));
  if (!fontList().includes(A.opts.font)) s.appendChild(h(`<option value="${A.esc(A.opts.font)}">${A.esc(A.opts.font)}</option>`));
  const apply = v => { A.opts.font = v; A.saveOpts(); const L = A.doc && A.doc.act; if (L && L.type === 'text') { const b = A.snapshot(); L.text.font = v; L.touch(); A.commit('Шрифт', b); } };
  s.value = A.opts.font; s.onchange = () => apply(s.value);
  const more = h(`<button class="btn sm" title="Все бесплатные шрифты Google Fonts">Все шрифты…</button>`); more.onclick = e => { e.preventDefault(); pickFont(A.opts.font, v => { apply(v); buildOptions(); refreshPanels(); }, A); };
  const wrap = h('<span class="optgrp"></span>'); wrap.appendChild(w); wrap.appendChild(more); return wrap;
}
export const CROP_SHAPES = [['rect', '▭ Прямоугольник'], ['circle', '● Круг'], ['oval', '⬭ Овал'], ['square', '■ Квадрат'], ['rounded', '▢ Скруглённый'], ['diamond', '◆ Ромб'], ['heart', '♥ Сердце'], ['star', '★ Звезда'], ['custom', '✎ Своя форма']];
const SYS_FONTS = ['Inter', 'Arial', 'Helvetica', 'Segoe UI', 'Roboto', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Comic Sans MS', 'Lobster', 'Montserrat', 'Open Sans', 'PT Sans', 'PT Serif', 'Noto Sans', 'Noto Serif', 'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy'];
let userFonts = [];
function fontList() { const r = recentFonts().filter(f => !userFonts.includes(f)); return [...userFonts, ...r, ...SYS_FONTS.filter(f => !userFonts.includes(f) && !r.includes(f))]; }
export function buildOptions() {
  const o = $('#optbar'); o.innerHTML = ''; const T = A.tool; if (!T) return;
  o.appendChild(h(`<span class="tname">${T.icon}${T.ru}</span>`));
  if (TF) { o.appendChild(transformOptions()); return; }
  for (const k of T.opts) if (OPT[k]) o.appendChild(OPT[k]());
  if (['marquee', 'ellipse', 'lasso', 'poly', 'magnet', 'wand', 'quick', 'object'].includes(T.id)) {
    o.appendChild(btn('Выделить предмет (ИИ)', () => cmd('selectSubject')));
    o.appendChild(btn('Удалить объект', () => cmd('aiRemove')));
  }
  if (T.id === 'clone' || T.id === 'heal') o.appendChild(h('<span class="muted">Alt + клик — источник</span>'));
  if (T.id === 'spot') o.appendChild(h('<span class="muted">Закрасьте дефект — он исчезнет</span>'));
  const L = A.doc && A.doc.act;
  if (L && L.editMask) o.appendChild(h('<span class="muted" style="color:var(--accent2)">Рисование по маске слоя</span>'));
  if (A.quickMask) o.appendChild(h('<span class="muted" style="color:#ff5a6a">Режим быстрой маски</span>'));
}
export function zoomLabel() { if (A.doc) $('#stZoom').textContent = Math.round(A.doc.zoom * 100) + '%   ' + A.doc.w + '×' + A.doc.h + ' пикс.'; A.tabs(); }

// ================= dock & panels =================
const panels = {};
const PANEL_DEFS = [
  ['color', 'Цвет', buildColorPanel], ['props', 'Свойства', buildPropsPanel], ['adjust', 'Коррекция', buildAdjustPanel],
  ['layers', 'Слои', buildLayersPanel], ['history', 'История', buildHistoryPanel], ['nav', 'Навигатор', buildNavPanel], ['info', 'Инфо и гистограмма', buildInfoPanel],
];
function layoutState() { return JSON.parse(localStorage.getItem('ps9_layout') || 'null') || { order: ['color', 'props', 'adjust', 'layers', 'history', 'nav', 'info'], collapsed: { nav: true, info: true, adjust: false }, floating: {}, hidden: {} }; }
function saveLayout(s) { localStorage.setItem('ps9_layout', JSON.stringify(s)); }
function buildDock() {
  const dock = $('#dock'), fl = $('#floats'); dock.innerHTML = ''; fl.innerHTML = ''; const S = layoutState();
  for (const id of S.order) {
    const def = PANEL_DEFS.find(p => p[0] === id); if (!def || S.hidden[id]) continue;
    const p = h(`<div class="panel ${S.collapsed[id] ? 'collapsed' : ''}" data-id="${id}"><div class="ph"><span class="t">${def[1]}</span><button title="Открепить / закрепить">⧉</button><button title="Свернуть">▾</button></div><div class="pb"></div></div>`);
    const [bFloat, bCol] = p.querySelectorAll('.ph button');
    bCol.onclick = () => { p.classList.toggle('collapsed'); const s = layoutState(); s.collapsed[id] = p.classList.contains('collapsed'); saveLayout(s); refreshPanels(); };
    bFloat.onclick = () => { const s = layoutState(); if (s.floating[id]) delete s.floating[id]; else s.floating[id] = { x: innerWidth - 640, y: 120 }; saveLayout(s); buildDock(); refreshPanels(); };
    const body = p.querySelector('.pb'); panels[id] = { el: p, body, build: def[2] };
    if (S.floating[id]) { p.classList.add('float'); p.style.left = S.floating[id].x + 'px'; p.style.top = S.floating[id].y + 'px'; fl.appendChild(p); }
    else dock.appendChild(p);
    dragPanel(p, id);
  }
}
function dragPanel(p, id) {
  const head = p.querySelector('.ph');
  head.onpointerdown = e => {
    if (e.target.tagName === 'BUTTON') return; head.setPointerCapture(e.pointerId);
    const S = layoutState(), floating = !!S.floating[id], r = p.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top; let mark = null, moved = false;
    head.onpointermove = ev => {
      moved = true;
      if (floating) { p.style.left = (ev.clientX - ox) + 'px'; p.style.top = (ev.clientY - oy) + 'px'; return; }
      p.classList.add('dragging'); if (mark) mark.remove(); mark = h('<div class="dropmark"></div>');
      const others = [...$('#dock').querySelectorAll('.panel')].filter(x => x !== p); let before = null;
      for (const o of others) { const rr = o.getBoundingClientRect(); if (ev.clientY < rr.top + rr.height / 2) { before = o; break; } }
      const dockR = $('#dock').getBoundingClientRect(); if (ev.clientX < dockR.left - 40) { mark.remove(); mark = null; return; }
      $('#dock').insertBefore(mark, before);
    };
    head.onpointerup = ev => {
      head.onpointermove = null; p.classList.remove('dragging'); const s = layoutState();
      if (floating) { if (moved) { s.floating[id] = { x: parseInt(p.style.left), y: parseInt(p.style.top) }; saveLayout(s); } return; }
      if (!moved) return;
      const dockR = $('#dock').getBoundingClientRect();
      if (ev.clientX < dockR.left - 40) { s.floating[id] = { x: ev.clientX - ox, y: ev.clientY - oy }; }
      else if (mark) { const order = []; for (const ch of $('#dock').children) { if (ch === mark) order.push(id); else if (ch.dataset.id && ch.dataset.id !== id) order.push(ch.dataset.id); } for (const k of s.order) if (!order.includes(k)) order.push(k); s.order = order; }
      if (mark) mark.remove(); saveLayout(s); buildDock(); refreshPanels();
    };
  };
}
export function refreshPanels() { for (const id in panels) { const P = panels[id]; if (P.el.classList.contains('collapsed') || !P.el.isConnected) continue; P.body.innerHTML = ''; P.build(P.body); } zoomLabel(); buildOptions(); }

// ---------- color panel ----------
let pickTarget = 'fg';
function buildColorPanel(b) {
  const w = h(`<div><div class="seg" style="margin-bottom:8px"><button data-t="fg">Основной</button><button data-t="bg">Фоновый</button></div>
    <div class="cpick"><canvas width="240" height="150" class="sv"></canvas><canvas width="16" height="150" class="hue"></canvas></div>
    <div class="chex"><input type="text" class="hex"><input type="color" class="nat"><span class="muted rgb"></span></div><div class="swatches"></div></div>`);
  b.appendChild(w);
  const sv = w.querySelector('.sv'), hu = w.querySelector('.hue'), hex = w.querySelector('.hex'), nat = w.querySelector('.nat');
  let H = 0, S = 0, V = 0;
  const cur = () => pickTarget === 'fg' ? A.fg : A.bg, set = c => pickTarget === 'fg' ? A.setFG(c) : A.setBG(c);
  const fromHex = () => { const [r, g, bl] = hex2rgb(cur()), mx = Math.max(r, g, bl), mn = Math.min(r, g, bl); V = mx / 255; S = mx ? (mx - mn) / mx : 0; if (mx !== mn) { const d = mx - mn; H = (mx === r ? (g - bl) / d + (g < bl ? 6 : 0) : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4) / 6; } };
  const toHex = () => { const i = Math.floor(H * 6), f = H * 6 - i, p = V * (1 - S), q = V * (1 - f * S), t = V * (1 - (1 - f) * S); const [r, g, bl] = [[V, t, p], [q, V, p], [p, V, t], [p, q, V], [t, p, V], [V, p, q]][i % 6]; return rgb2hex(r * 255, g * 255, bl * 255); };
  const draw = () => {
    const c = sv.getContext('2d'), W = sv.width, Hh = sv.height; c.fillStyle = `hsl(${H * 360},100%,50%)`; c.fillRect(0, 0, W, Hh);
    let g = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, W, Hh);
    g = c.createLinearGradient(0, 0, 0, Hh); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); c.fillStyle = g; c.fillRect(0, 0, W, Hh);
    c.strokeStyle = V > .5 ? '#000' : '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(S * W, (1 - V) * Hh, 6, 0, Math.PI * 2); c.stroke();
    const k = hu.getContext('2d'), gg = k.createLinearGradient(0, 0, 0, hu.height); for (let i = 0; i <= 6; i++) gg.addColorStop(i / 6, `hsl(${i * 60},100%,50%)`); k.fillStyle = gg; k.fillRect(0, 0, 16, hu.height); k.fillStyle = '#fff'; k.fillRect(0, H * hu.height - 1.5, 16, 3);
    hex.value = cur(); nat.value = cur(); const [r, gr, bl] = hex2rgb(cur()); w.querySelector('.rgb').textContent = `R${r} G${gr} B${bl}`;
    w.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x.dataset.t === pickTarget));
  };
  const drag = (el, f) => { el.onpointerdown = e => { el.setPointerCapture(e.pointerId); f(e); el.onpointermove = f; el.onpointerup = () => el.onpointermove = null; }; };
  drag(sv, e => { const r = sv.getBoundingClientRect(); S = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); V = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); set(toHex()); draw(); });
  drag(hu, e => { const r = hu.getBoundingClientRect(); H = Math.max(0, Math.min(.999, (e.clientY - r.top) / r.height)); set(toHex()); draw(); });
  hex.onchange = () => { if (/^#?[0-9a-f]{6}$/i.test(hex.value)) { set(hex.value[0] === '#' ? hex.value : '#' + hex.value); fromHex(); draw(); } };
  nat.oninput = () => { set(nat.value); fromHex(); draw(); };
  w.querySelectorAll('.seg button').forEach(x => x.onclick = () => { pickTarget = x.dataset.t; fromHex(); draw(); });
  const sw = w.querySelector('.swatches'), list = JSON.parse(localStorage.getItem('ps9_sw') || 'null') || ['#000000', '#ffffff', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#30b0c7', '#007aff', '#5856d6', '#af52de', '#ff2d55', '#a2845e', '#8e8e93', '#7c5cff', '#22d3ee'];
  list.forEach(c => { const s = h(`<span style="background:${c}" title="${c}"></span>`); s.onclick = () => { set(c); fromHex(); draw(); }; s.oncontextmenu = e => { e.preventDefault(); list.splice(list.indexOf(c), 1); localStorage.setItem('ps9_sw', JSON.stringify(list)); refreshPanels(); }; sw.appendChild(s); });
  const add = h('<span style="display:grid;place-items:center;background:var(--bg3)" title="Добавить текущий цвет">+</span>'); add.onclick = () => { list.push(cur()); localStorage.setItem('ps9_sw', JSON.stringify(list)); refreshPanels(); }; sw.appendChild(add);
  panels.color.update = () => { if (!w.isConnected) return; fromHex(); draw(); };
  fromHex(); draw();
}
export function pickColor(init, cb) {
  const d = dialog('Выбор цвета', `<div class="drow"><input type="color" class="c" value="${init}" style="width:80px;height:50px"><input type="text" class="x" value="${init}"></div><p class="muted">Используйте также панель «Цвет» с палитрой HSV.</p>`, () => cb(d.querySelector('.x').value));
  const c = d.querySelector('.c'), x = d.querySelector('.x'); c.oninput = () => x.value = c.value; x.oninput = () => { if (/^#[0-9a-f]{6}$/i.test(x.value)) c.value = x.value; };
}

// ---------- layers panel ----------
let dragLayer = null;
export function layerPix(d, L) { return L.type === 'text' ? renderText(d, L) : L.type === 'shape' ? renderShape(d, L) : L.type === 'group' ? composeGroup(d, L.id) : L.canvas; }
export function layerBounds(d, L) {
  if (L.type === 'text') return textBox(d, L.text);
  const cv = layerPix(d, L), s = Math.max(1, Math.round(Math.max(d.w, d.h) / 600)), w = Math.ceil(d.w / s), hh = Math.ceil(d.h / s), t = mkCanvas(w, hh), x = ctx2d(t); x.drawImage(cv, 0, 0, w, hh);
  const dd = x.getImageData(0, 0, w, hh).data; let x0 = w, y0 = hh, x1 = -1, y1 = -1;
  for (let y = 0; y < hh; y++) for (let xx = 0; xx < w; xx++) if (dd[(y * w + xx) * 4 + 3] > 4) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0 * s, y: y0 * s, w: (x1 - x0 + 1) * s, h: (y1 - y0 + 1) * s };
}
function thumb(cv, d, cls) { const t = h(`<canvas width="34" height="34" class="${cls || ''}"></canvas>`), c = t.getContext('2d'), k = Math.min(34 / d.w, 34 / d.h); c.drawImage(cv, (34 - d.w * k) / 2, (34 - d.h * k) / 2, d.w * k, d.h * k); return t; }
function depth(d, L) { let n = 0, p = L.parent; while (p) { n++; const q = d.layer(p); p = q ? q.parent : null; } return n; }
function buildLayersPanel(b) {
  const d = A.doc; if (!d) { b.appendChild(h('<div class="muted">Нет документа</div>')); return; }
  const L = d.act;
  const head = h(`<div><div class="lhead"><select class="bm">${BLEND_KEYS.map(k => `<option value="${k}">${BLEND_RU[k]}</option>`).join('')}</select>
    <label>Непр.<input type="number" class="op" min="0" max="100"></label><label>Заливка<input type="number" class="fl" min="0" max="100"></label></div>
    <div class="lhead lock">Закрепить: <label><input type="checkbox" class="la">прозрачность</label><label><input type="checkbox" class="lk">всё</label></div></div>`);
  b.appendChild(head);
  if (L) {
    const bm = head.querySelector('.bm'), op = head.querySelector('.op'), fl = head.querySelector('.fl'), la = head.querySelector('.la'), lk = head.querySelector('.lk');
    bm.value = L.blend; op.value = Math.round(L.opacity * 100); fl.value = Math.round(L.fill * 100); la.checked = L.lockAlpha; lk.checked = L.locked;
    bm.onchange = () => layerProp('Режим наложения', () => L.blend = bm.value);
    op.onchange = () => layerProp('Непрозрачность', () => L.opacity = Math.max(0, Math.min(1, op.value / 100)));
    fl.onchange = () => layerProp('Заливка', () => L.fill = Math.max(0, Math.min(1, fl.value / 100)));
    la.onchange = () => { L.lockAlpha = la.checked; }; lk.onchange = () => { L.locked = lk.checked; refreshPanels(); };
  }
  const list = h('<div class="llist"></div>'); b.appendChild(list);
  const vis = [...d.layers].reverse().filter(l => { let p = l.parent; while (p) { const q = d.layer(p); if (!q || q.collapsed) return false; p = q.parent; } return true; });
  for (const l of vis) {
    const row = h(`<div class="lrow ${l.id === d.active ? 'on' : ''}" draggable="true" style="padding-left:${6 + depth(d, l) * 16}px"></div>`);
    const eye = h(`<span class="eye ${l.visible ? '' : 'off'}" title="Видимость">👁</span>`); eye.onclick = e => { e.stopPropagation(); if (e.altKey) { const solo = d.layers.every(x => x === l || !x.visible); d.layers.forEach(x => x.visible = solo || x === l); } else l.visible = !l.visible; l.touch(); A.layersChanged(); };
    row.appendChild(eye);
    if (l.clip) row.appendChild(h('<span class="clipm">↳</span>'));
    if (l.type === 'group') { const ar = h(`<span class="ic" style="cursor:pointer">${l.collapsed ? '▸' : '▾'} 📁</span>`); ar.onclick = e => { e.stopPropagation(); l.collapsed = !l.collapsed; refreshPanels(); }; row.appendChild(ar); }
    else if (l.type === 'adjust') row.appendChild(h(`<span style="width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--line);border-radius:4px;color:var(--accent2)">${IC.adj.replace('<svg', '<svg width="20" height="20"')}</span>`));
    else { const tcv = thumb(layerPix(d, l), d, l.editMask ? '' : (l.id === d.active ? 'sel' : '')); tcv.onclick = e => { e.stopPropagation(); l.editMask = false; d.active = l.id; refreshPanels(); }; row.appendChild(tcv); }
    if (l.mask) { const mt = thumb(maskThumb(l.mask), d, 'mk' + (l.editMask ? ' sel' : '')); mt.style.opacity = l.maskOn ? 1 : .35; mt.title = 'Маска слоя: клик — редактировать, Shift+клик — вкл/выкл';
      mt.onclick = e => { e.stopPropagation(); if (e.shiftKey) { l.maskOn = !l.maskOn; l.touch(); A.layersChanged(); return; } d.active = l.id; l.editMask = true; refreshPanels(); A.toast('Рисуйте по маске: чёрным — скрыть, белым — показать'); }; row.appendChild(mt); }
    const nm = h(`<span class="nm">${A.esc(l.name)}</span>`); nm.ondblclick = e => { e.stopPropagation(); rename(l); }; row.appendChild(nm);
    const icons = (l.smart ? '◈ ' : '') + (l.type === 'text' ? 'T ' : '') + (l.type === 'shape' ? '◆ ' : '') + (l.vmask ? '⌁ ' : '') + (Object.values(l.style || {}).some(s => s && s.on) ? 'fx ' : '') + (l.locked ? '🔒' : l.lockAlpha ? '▦' : '');
    if (icons) { const ic = h(`<span class="ic">${icons}</span>`); if (icons.includes('fx')) ic.onclick = e => { e.stopPropagation(); d.active = l.id; layerStyleDialog(); }; row.appendChild(ic); }
    row.onclick = e => { d.active = l.id; if (!e.target.closest('canvas.mk')) l.editMask = l.editMask && l.id === d.active; refreshPanels(); A.redraw(); };
    row.ondblclick = () => { d.active = l.id; if (l.type === 'adjust') adjustLayerEdit(l); else if (l.type === 'text') editText(l); else layerStyleDialog(); };
    row.oncontextmenu = e => { e.preventDefault(); d.active = l.id; refreshPanels(); openMenu(MENUS.find(m => m[0] === 'Слои')[1], e.clientX, e.clientY); };
    row.ondragstart = () => { dragLayer = l; };
    row.ondragover = e => { e.preventDefault(); const r = row.getBoundingClientRect(), y = e.clientY - r.top; row.classList.remove('drop-above', 'drop-below', 'drop-in'); row.classList.add(l.type === 'group' && y > r.height * .3 && y < r.height * .7 ? 'drop-in' : y < r.height / 2 ? 'drop-above' : 'drop-below'); };
    row.ondragleave = () => row.classList.remove('drop-above', 'drop-below', 'drop-in');
    row.ondrop = e => { e.preventDefault(); const cls = row.className; row.classList.remove('drop-above', 'drop-below', 'drop-in'); if (!dragLayer || dragLayer === l) return; moveLayer(dragLayer, l, cls.includes('drop-in') ? 'in' : cls.includes('drop-above') ? 'above' : 'below'); dragLayer = null; };
    list.appendChild(row);
  }
  const tools = h('<div class="ltools"></div>');
  [[IC.link, 'Обтравочная маска (Alt+Ctrl+G)', 'clip'], [IC.fx, 'Стиль слоя', 'layerStyle'], [IC.mask, 'Добавить маску слоя', 'addMask'], [IC.adj, 'Новый корректирующий слой', 'adjMenu'], [IC.folder, 'Новая группа', 'newGroup'], [IC.add, 'Новый слой', 'newLayer'], [IC.dup, 'Дубликат слоя', 'dupLayer'], [IC.trash, 'Удалить слой', 'delLayer']].forEach(([ic, t, c]) => {
    const bb = h(`<button class="ibtn" title="${t}">${ic}</button>`); bb.onclick = e => { if (c === 'adjMenu') openMenu(adjMenuItems(), e.clientX, e.clientY - 300); else cmd(c); }; tools.appendChild(bb);
  });
  b.appendChild(tools);
}
function maskThumb(m) { const c = mkCanvas(m.width, m.height), x = ctx2d(c); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); const t = mkCanvas(m.width, m.height), tx = ctx2d(t); tx.drawImage(m, 0, 0); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = '#fff'; tx.fillRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0); return c; }
function layerProp(name, f) { const b = A.snapshot(); f(); A.doc.act.touch(); A.commit(name, b); }
async function rename(l) { const n = await prompt('Имя слоя', l.name); if (n != null) { const b = A.snapshot(); l.name = n; A.commit('Переименовать', b); } }
function moveLayer(L, target, where) {
  const d = A.doc, b = A.snapshot(); if (L.type === 'group' && (target === L || isDescOf(d, target, L))) return;
  const moving = [L, ...d.layers.filter(x => isDescOf(d, x, L))];
  d.layers = d.layers.filter(x => !moving.includes(x));
  let idx = d.layers.indexOf(target);
  if (where === 'in') { L.parent = target.id; idx = idx; d.layers.splice(idx, 0, ...moving); }
  else { L.parent = target.parent; if (where === 'above') { const desc = d.layers.filter(x => isDescOf(d, x, target)); idx = d.layers.indexOf(target) + 1; d.layers.splice(idx, 0, ...moving); } else { const first = d.layers.findIndex(x => x === target || isDescOf(d, x, target)); d.layers.splice(first, 0, ...moving); } }
  A.commit('Порядок слоёв', b); A.layersChanged();
}
function isDescOf(d, x, G) { let p = x.parent; while (p) { if (p === G.id) return true; const q = d.layer(p); p = q ? q.parent : null; } return false; }

// ---------- properties panel ----------
function buildPropsPanel(b) {
  const d = A.doc; if (!d || !d.act) { b.appendChild(h(`<div class="muted">${d ? 'Выберите слой' : 'Нет документа'}</div>`)); return; }
  const L = d.act;
  b.appendChild(h(`<div class="muted" style="margin-bottom:6px">${{ raster: 'Растровый слой', text: 'Текстовый слой', shape: 'Слой-фигура (вектор)', group: 'Группа', adjust: 'Корректирующий слой' }[L.type]}${L.smart ? ' · смарт-объект' : ''}</div>`));
  if (L.type === 'text') textProps(b, L);
  else if (L.type === 'shape') shapeProps(b, L);
  else if (L.type === 'adjust') { const A2 = ADJ[L.adjust.kind]; b.appendChild(h(`<div class="sect">${A2.ru}</div>`)); paramForm(b, L.adjust.kind, L.adjust.p, ADJ, () => { L.touch(); A.changed(); }, () => { const bb = A.snapshot(); A.commit('Коррекция: ' + A2.ru, bb); }); if (A2.custom === 'curves' || A2.custom === 'levels' || A2.custom === 'lut') b.appendChild(btn('Открыть редактор…', () => adjustLayerEdit(L))); }
  else {
    const bb = layerBounds(d, L); b.appendChild(h(`<div class="muted">${bb ? `X ${bb.x}  Y ${bb.y}  ·  ${bb.w}×${bb.h} пикс.` : 'Пустой слой'}</div>`));
    const row = h('<div class="row" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"></div>');
    row.appendChild(btn('Трансформировать', () => cmd('transform'))); row.appendChild(btn('Стиль слоя', () => layerStyleDialog())); if (!L.mask) row.appendChild(btn('Добавить маску', () => cmd('addMask'))); else row.appendChild(btn(L.editMask ? 'Править слой' : 'Править маску', () => { L.editMask = !L.editMask; refreshPanels(); }));
    row.appendChild(btn(L.smart ? 'Растрировать смарт-объект' : 'В смарт-объект', () => cmd(L.smart ? 'rasterize' : 'smart')));
    b.appendChild(row);
  }
}
function textProps(b, L) {
  const t = L.text;
  const w = h(`<div class="textpanel"><textarea class="tx"></textarea>
    <div class="prow"><span>Шрифт</span><select class="fn"></select><span></span></div>
    <div class="prow"><span>Кегль</span><input type="range" class="sz" min="4" max="600"><input type="number" class="szn"></div>
    <div class="prow"><span>Трекинг</span><input type="range" class="tr" min="-20" max="200"><input type="number" class="trn"></div>
    <div class="prow"><span>Интерлиньяж</span><input type="range" class="ld" min=".6" max="3" step=".05"><input type="number" class="ldn" step=".05"></div>
    <div class="prow"><span>Дуга (по контуру)</span><input type="range" class="ar" min="-360" max="360"><input type="number" class="arn"></div>
    <div class="prow"><span>Цвет</span><input type="color" class="cl"><span></span></div>
    <div class="prow"><span>Начертание</span><span><label><input type="checkbox" class="bd">Жирный</label> <label><input type="checkbox" class="it">Курсив</label> <label><input type="checkbox" class="ul">Подчёркнутый</label></span><span></span></div>
    <div class="prow"><span>Выравнивание</span><select class="al"><option value="left">Влево</option><option value="center">По центру</option><option value="right">Вправо</option></select><span></span></div>
    <div class="prow"><span>Обводка</span><span><input type="checkbox" class="so"> <input type="color" class="sc"> <input type="number" class="sw" min="1" max="60" style="width:54px"></span><span></span></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"></div></div>`);
  b.appendChild(w);
  const fn = w.querySelector('.fn'); for (const f of fontList()) fn.appendChild(h(`<option value="${f}">${f}</option>`)); if (!fontList().includes(t.font)) fn.appendChild(h(`<option>${t.font}</option>`));
  { const mb = h(`<button class="btn sm" style="margin-left:4px">Все…</button>`); fn.after(mb); mb.onclick = () => pickFont(t.font, v => { const b = A.snapshot(); t.font = v; L.touch(); A.commit('Шрифт', b); refreshPanels(); }, A); }
  const map = [['tx', 'str'], ['fn', 'font'], ['sz', 'size'], ['szn', 'size'], ['tr', 'tracking'], ['trn', 'tracking'], ['ld', 'leading'], ['ldn', 'leading'], ['ar', 'arc'], ['arn', 'arc'], ['cl', 'color'], ['al', 'align']];
  let snap = null;
  const begin = () => { if (!snap) snap = A.snapshot(); }, end = () => { if (snap) { A.commit('Текст', snap); snap = null; } };
  for (const [cls, k] of map) { const el = w.querySelector('.' + cls); el.value = t[k] ?? 0; el.oninput = () => { begin(); t[k] = el.type === 'range' || el.type === 'number' ? +el.value : el.value; L.touch(); if (k === 'str') L.name = t.str.split('\n')[0].slice(0, 30) || 'Текст'; for (const [c2, k2] of map) if (k2 === k && c2 !== cls) w.querySelector('.' + c2).value = el.value; A.changed(); syncTextEdit(); }; el.onchange = end; }
  for (const [cls, k] of [['bd', 'bold'], ['it', 'italic'], ['ul', 'underline']]) { const el = w.querySelector('.' + cls); el.checked = !!t[k]; el.onchange = () => { begin(); t[k] = el.checked; L.touch(); A.changed(); end(); }; }
  const so = w.querySelector('.so'), sc = w.querySelector('.sc'), sw = w.querySelector('.sw'); t.stroke = t.stroke || { on: false, color: '#000000', width: 3 };
  so.checked = t.stroke.on; sc.value = t.stroke.color; sw.value = t.stroke.width;
  so.onchange = sc.oninput = sw.oninput = () => { begin(); t.stroke = { on: so.checked, color: sc.value, width: +sw.value }; L.touch(); A.changed(); };
  sc.onchange = sw.onchange = end;
  const bar = w.lastElementChild; bar.appendChild(btn('Стиль слоя (тень, свечение…)', () => layerStyleDialog())); bar.appendChild(btn('Растрировать', () => cmd('rasterize')));
}
function shapeProps(b, L) {
  const s = L.shape;
  const w = h(`<div><div class="prow"><span>Заливка</span><span><input type="checkbox" class="fo"> <input type="color" class="fc"></span><span></span></div>
    <div class="prow"><span>Обводка</span><span><input type="checkbox" class="so"> <input type="color" class="sc"></span><span></span></div>
    <div class="prow"><span>Толщина</span><input type="range" class="sw" min="0" max="200"><input type="number" class="swn"></div>
    <div class="prow"><span>X / Y</span><span><input type="number" class="x" style="width:70px"> <input type="number" class="y" style="width:70px"></span><span></span></div>
    <div class="prow"><span>Ш / В</span><span><input type="number" class="w" style="width:70px"> <input type="number" class="h" style="width:70px"></span><span></span></div>
    ${s.kind === 'rrect' ? '<div class="prow"><span>Радиус</span><input type="range" class="r" min="0" max="500"><input type="number" class="rn"></div>' : ''}
    ${s.kind === 'polygon' || s.kind === 'star' ? '<div class="prow"><span>Углы</span><input type="range" class="sd" min="3" max="40"><input type="number" class="sdn"></div>' : ''}
    ${s.kind === 'star' ? '<div class="prow"><span>Глубина луча</span><input type="range" class="in" min=".1" max=".95" step=".01"><input type="number" class="inn" step=".01"></div>' : ''}
  </div>`);
  b.appendChild(w);
  let snap = null; const begin = () => { if (!snap) snap = A.snapshot(); }, end = () => { if (snap) { A.commit('Фигура', snap); snap = null; } };
  const q = c => w.querySelector('.' + c);
  q('fo').checked = s.fill !== 'none'; q('fc').value = s.fill !== 'none' ? toHex(s.fill) : A.fg; q('so').checked = s.stroke !== 'none' && s.sw > 0; q('sc').value = s.stroke !== 'none' ? toHex(s.stroke) : '#000000';
  const upd = () => { begin(); s.fill = q('fo').checked ? q('fc').value : 'none'; s.stroke = q('so').checked ? q('sc').value : 'none'; if (q('so').checked && !s.sw) { s.sw = 4; q('sw').value = 4; q('swn').value = 4; } L.touch(); A.changed(); };
  ['fo', 'fc', 'so', 'sc'].forEach(c => { q(c).oninput = upd; q(c).onchange = () => { upd(); end(); }; });
  const pair = (a, bb, k) => { if (!q(a)) return; q(a).value = q(bb).value = s[k]; const f = el => () => { begin(); s[k] = +el.value; q(a).value = q(bb).value = el.value; L.touch(); A.changed(); }; q(a).oninput = f(q(a)); q(bb).oninput = f(q(bb)); q(a).onchange = q(bb).onchange = end; };
  pair('sw', 'swn', 'sw'); pair('r', 'rn', 'r'); pair('sd', 'sdn', 'sides'); pair('in', 'inn', 'inner');
  for (const k of ['x', 'y', 'w', 'h']) { q(k).value = Math.round(s[k]); q(k).onchange = () => { begin(); s[k] = +q(k).value; L.touch(); A.changed(); end(); }; }
  b.appendChild(btn('Растрировать', () => cmd('rasterize')));
}
function toHex(c) { if (/^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7); const x = ctx2d(mkCanvas(1, 1)); x.fillStyle = c; return x.fillStyle.length === 7 ? x.fillStyle : '#000000'; }

// ---------- adjustments panel ----------
function buildAdjustPanel(b) {
  b.appendChild(h('<div class="muted" style="margin-bottom:6px">Клик — корректирующий слой. Shift+клик — применить к пикселям.</div>'));
  const g = h('<div class="adjgrid"></div>');
  for (const k of ['brightness', 'levels', 'curves', 'exposure', 'vibrance', 'hueSat', 'colorBalance', 'bw', 'photoFilter', 'channelMixer', 'lut', 'invert', 'posterize', 'threshold', 'gradientMap', 'selectiveColor', 'temperature', 'shadowsHighlights', 'cameraRaw']) {
    const bb = h(`<button title="${ADJ[k].ru}">${ADJ[k].ru.split(/[ /(]/)[0]}</button>`); bb.onclick = e => e.shiftKey || k === 'shadowsHighlights' && false ? adjustDialog(k) : newAdjustLayer(k); g.appendChild(bb);
  }
  b.appendChild(g);
}
function adjMenuItems() { return ['brightness', 'levels', 'curves', 'exposure', 'vibrance', 'hueSat', 'colorBalance', 'bw', 'photoFilter', 'channelMixer', 'lut', 'invert', 'posterize', 'threshold', 'gradientMap', 'selectiveColor', 'temperature', 'cameraRaw'].map(k => [ADJ[k].ru + '…', () => newAdjustLayer(k)]); }
function newAdjustLayer(kind) {
  const d = A.doc; if (!d) return; const b = A.snapshot(); const L = d.addLayer(ADJ[kind].ru, 'adjust'); L.adjust = { kind, p: defaults(kind) };
  if (d.sel) { L.mask = cloneCanvas(d.sel); } A.commit('Новый корректирующий слой', b); A.layersChanged();
  const P = panels.props; if (P && P.el.classList.contains('collapsed')) { P.el.classList.remove('collapsed'); refreshPanels(); }
  if (ADJ[kind].custom) adjustLayerEdit(L);
}
function adjustLayerEdit(L) {
  const before = A.snapshot(), old = JSON.parse(JSON.stringify(L.adjust.p));
  adjustDialogCore(L.adjust.kind, L.adjust.p, () => { L.touch(); A.changed(); }, ok => { if (ok) A.commit('Коррекция: ' + ADJ[L.adjust.kind].ru, before); else { L.adjust.p = old; L.touch(); A.changed(); } refreshPanels(); });
}

// ---------- history ----------
function buildHistoryPanel(b) {
  const d = A.doc; if (!d) return;
  const r0 = h(`<div class="hrow ${d.hpos === -1 ? 'on' : ''}">⬚ Исходное состояние</div>`); r0.onclick = () => { gotoHistory(d, -1); A._compDirty = true; A.redraw(); refreshPanels(); }; b.appendChild(r0);
  d.history.forEach((e, i) => { const r = h(`<div class="hrow ${i === d.hpos ? 'on' : ''} ${i > d.hpos ? 'future' : ''}">${A.esc(e.name)}</div>`); r.onclick = () => { gotoHistory(d, i); A._compDirty = true; A.redraw(); refreshPanels(); }; b.appendChild(r); });
  setTimeout(() => { const on = b.querySelector('.hrow.on'); if (on) on.scrollIntoView({ block: 'nearest' }); });
  b.style.maxHeight = '220px'; b.style.overflowY = 'auto';
}
// ---------- navigator & info ----------
let lastComp = null;
export function onComposite(c) { lastComp = c; const n = panels.nav; if (n && !n.el.classList.contains('collapsed')) { n.body.innerHTML = ''; buildNavPanel(n.body); } const i = panels.info; if (i && !i.el.classList.contains('collapsed') && !onComposite._t) { onComposite._t = setTimeout(() => { onComposite._t = null; i.body.innerHTML = ''; buildInfoPanel(i.body); }, 400); } }
function buildNavPanel(b) {
  const d = A.doc; if (!d || !lastComp) return; const cv = h('<canvas class="nav"></canvas>'), W = 270, Hh = Math.round(W * d.h / d.w); cv.width = W; cv.height = Hh; cv.style.width = '100%';
  const x = cv.getContext('2d'); x.drawImage(lastComp, 0, 0, W, Hh); const vw = $('#view'), k = W / d.w;
  x.strokeStyle = '#ff3b5c'; x.lineWidth = 2; x.strokeRect(-d.px / d.zoom * k, -d.py / d.zoom * k, vw.clientWidth / d.zoom * k, vw.clientHeight / d.zoom * k);
  cv.onpointerdown = e => { const go = ev => { const r = cv.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * d.w, py = (ev.clientY - r.top) / r.height * d.h; d.px = vw.clientWidth / 2 - px * d.zoom; d.py = vw.clientHeight / 2 - py * d.zoom; A.redraw(); b.innerHTML = ''; buildNavPanel(b); }; go(e); cv.setPointerCapture(e.pointerId); cv.onpointermove = go; cv.onpointerup = () => cv.onpointermove = null; };
  b.appendChild(cv);
  const z = h(`<input type="range" min="2" max="1600" value="${Math.round(d.zoom * 100)}" style="width:100%">`); z.oninput = () => { const vw2 = $('#view'); A.zoomAt(z.value / 100 / d.zoom, vw2.clientWidth / 2, vw2.clientHeight / 2); }; b.appendChild(z);
}
let infoP = null;
function buildInfoPanel(b) {
  const d = A.doc; if (!d || !lastComp) return;
  b.appendChild(h('<div class="infoGrid"><span>X</span><span class="ix">–</span><span>Y</span><span class="iy">–</span><span>RGB</span><span class="irgb" style="grid-column:span 3">–</span><span>CMYK</span><span class="icmyk" style="grid-column:span 3">–</span><span>Lab</span><span class="ilab" style="grid-column:span 3">–</span></div>'));
  const hc = h('<canvas class="hist" width="270" height="70"></canvas>'); b.appendChild(hc);
  const s = Math.max(1, Math.round(Math.max(d.w, d.h) / 400)), t = mkCanvas(Math.ceil(d.w / s), Math.ceil(d.h / s)); ctx2d(t).drawImage(lastComp, 0, 0, t.width, t.height);
  const H = histogram(ctx2d(t).getImageData(0, 0, t.width, t.height)), x = hc.getContext('2d'); let mx = 1; for (const k of ['r', 'g', 'b']) for (let i = 2; i < 254; i++) mx = Math.max(mx, H[k][i]);
  x.globalCompositeOperation = 'screen'; for (const [k, c] of [['r', '#ff3b30'], ['g', '#34c759'], ['b', '#0a84ff']]) { x.fillStyle = c; for (let i = 0; i < 256; i++) { const v = H[k][i] / mx * 70; x.fillRect(i * 270 / 256, 70 - v, 270 / 256 + .5, v); } }
  infoP = b;
}
export function info(p) {
  const d = A.doc; $('#stInfo').textContent = `X: ${Math.floor(p.x)}  Y: ${Math.floor(p.y)}`;
  if (!infoP || !infoP.isConnected || !lastComp) return; const x = Math.floor(p.x), y = Math.floor(p.y); if (x < 0 || y < 0 || x >= d.w || y >= d.h) return;
  const [r, g, b] = ctx2d(lastComp).getImageData(x, y, 1, 1).data; const k = 1 - Math.max(r, g, b) / 255, C = (1 - r / 255 - k) / (1 - k || 1), M = (1 - g / 255 - k) / (1 - k || 1), Y = (1 - b / 255 - k) / (1 - k || 1);
  const lin = v => { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }, R = lin(r), G = lin(g), B = lin(b);
  const X = (R * .4124 + G * .3576 + B * .1805) / .95047, Yy = R * .2126 + G * .7152 + B * .0722, Z = (R * .0193 + G * .1192 + B * .9505) / 1.08883, f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const Ll = 116 * f(Yy) - 16, aa = 500 * (f(X) - f(Yy)), bb = 200 * (f(Yy) - f(Z));
  infoP.querySelector('.ix').textContent = x; infoP.querySelector('.iy').textContent = y; infoP.querySelector('.irgb').textContent = `${r} ${g} ${b}  ${rgb2hex(r, g, b)}`;
  infoP.querySelector('.icmyk').textContent = [C, M, Y, k].map(v => Math.round(v * 100) + '%').join(' '); infoP.querySelector('.ilab').textContent = `${Ll.toFixed(0)} ${aa.toFixed(0)} ${bb.toFixed(0)}`;
}

// ================= dialogs =================
function dialog(title, body, onOk, o = {}) {
  const m = $('#modal'); m.innerHTML = ''; const d = h(`<div class="dlg ${o.wide ? 'wide' : ''}"><div class="dh">${title}</div><div class="db"></div><div class="df">${o.left ? `<span class="l">${o.left}</span>` : ''}<button class="btn cancel">${o.cancelText || 'Отмена'}</button>${onOk ? `<button class="btn pri ok">${o.okText || 'OK'}</button>` : ''}</div></div>`);
  if (typeof body === 'string') d.querySelector('.db').innerHTML = body; else d.querySelector('.db').appendChild(body);
  m.appendChild(d); m.classList.add('on');
  const close = ok => { m.classList.remove('on'); m.innerHTML = ''; if (o.onClose) o.onClose(ok); };
  d.querySelector('.cancel').onclick = () => close(false);
  if (onOk) d.querySelector('.ok').onclick = async () => { const r = await onOk(d); if (r !== false) close(true); };
  d.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && onOk) d.querySelector('.ok').click(); if (e.key === 'Escape') close(false); };
  const hd = d.querySelector('.dh'); hd.onpointerdown = e => { hd.setPointerCapture(e.pointerId); const r = d.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top; d.style.position = 'fixed'; hd.onpointermove = ev => { d.style.left = (ev.clientX - ox) + 'px'; d.style.top = (ev.clientY - oy) + 'px'; }; hd.onpointerup = () => hd.onpointermove = null; };
  setTimeout(() => { const f = d.querySelector('input,textarea,select'); if (f && !o.noFocus) f.focus(); }, 30);
  d.close = close; return d;
}
export function confirm(text) { return new Promise(res => { dialog('PhotoSiris9', `<p>${A.esc(text)}</p>`, () => res(true), { okText: 'Да', cancelText: 'Нет', onClose: ok => { if (!ok) res(false); } }); }); }
function prompt(title, val = '') { return new Promise(res => { let done = false; const d = dialog(title, `<div class="drow"><input type="text" class="v" style="flex:1"></div>`, dd => { done = true; res(dd.querySelector('.v').value); }, { onClose: ok => { if (!ok && !done) res(null); } }); d.querySelector('.v').value = val; }); }

// schema form (used by adjustments, filters, props)
function paramForm(root, kind, p, REG, onChange, onCommit) {
  const A2 = REG[kind];
  for (const pr of A2.params) {
    const [k, label, a, b2, c, st] = pr; let row;
    if (Array.isArray(a)) { row = h(`<div class="prow full"><span>${label}</span><select>${a.map(v => `<option value="${v}">${OPTNAMES[v] || v}</option>`).join('')}</select></div>`); const s = row.querySelector('select'); s.value = p[k]; s.onchange = () => { p[k] = s.value; onChange(); onCommit && onCommit(); }; }
    else if (a === 'bool') { row = h(`<div class="prow full"><span></span><label><input type="checkbox"> ${label}</label></div>`); const ch = row.querySelector('input'); ch.checked = !!p[k]; ch.onchange = () => { p[k] = ch.checked; onChange(); onCommit && onCommit(); }; }
    else if (a === 'color') { row = h(`<div class="prow full"><span>${label}</span><input type="color"></div>`); const ci = row.querySelector('input'); ci.value = p[k]; ci.oninput = () => { p[k] = ci.value; onChange(); }; ci.onchange = () => onCommit && onCommit(); }
    else { row = h(`<div class="prow"><span>${label}</span><input type="range" min="${a}" max="${b2}" step="${st || 1}"><input type="number" min="${a}" max="${b2}" step="${st || 1}"></div>`); const r = row.querySelector('input[type=range]'), n = row.querySelector('input[type=number]'); r.value = n.value = p[k];
      const set = v => { p[k] = +v; r.value = n.value = v; onChange(); }; r.oninput = () => set(r.value); n.oninput = () => set(n.value); r.onchange = n.onchange = () => onCommit && onCommit(); }
    root.appendChild(row);
  }
}
const OPTNAMES = { rgb: 'RGB', r: 'Красный', g: 'Зелёный', b: 'Синий', midtones: 'Средние тона', shadows: 'Тени', highlights: 'Света', reds: 'Красные', yellows: 'Жёлтые', greens: 'Зелёные', cyans: 'Голубые', blues: 'Синие', magentas: 'Пурпурные', whites: 'Белые', neutrals: 'Нейтральные', blacks: 'Чёрные', h: 'По горизонтали', v: 'По вертикали', both: 'Обе', canvas: 'Холст', brick: 'Кирпич', grain: 'Зерно' };

// preview helper: apply fn(original canvas) -> canvas onto active layer honoring selection
function targetLayer(needRaster = true) {
  const d = A.doc; const L = d && d.act; if (!L) { A.toast('Нет активного слоя'); return null; }
  if (L.editMask && L.mask) return { L, get: () => L.mask, set: c => { L.mask = c; L.touch(); }, mask: true };
  if (L.type !== 'raster') { if (!needRaster) return null; A.toast('Растрируйте слой (Слои → Растрировать), чтобы применить'); return null; }
  if (L.locked) { A.toast('Слой заблокирован'); return null; }
  return { L, get: () => L.canvas, set: c => { L.canvas = c; L.touch(); } };
}
function withSel(orig, result) {
  const d = A.doc; if (!d.sel) return result;
  const o = cloneCanvas(orig), x = ctx2d(o), t = cloneCanvas(result), tx = ctx2d(t); tx.globalCompositeOperation = 'destination-in'; tx.drawImage(d.sel, 0, 0);
  x.globalCompositeOperation = 'destination-out'; x.drawImage(d.sel, 0, 0); x.globalCompositeOperation = 'lighter'; x.drawImage(t, 0, 0); x.globalCompositeOperation = 'source-over'; return o; // lighter = orig·(1−m) + result·m, no alpha loss on feathered edges
}
function liveDialog(title, kind, REG, apply, o = {}) {
  const T = targetLayer(); if (!T) return; const orig = cloneCanvas(T.get()), before = A.snapshot(), p = o.p || (REG === ADJ ? defaults(kind) : fxDefaults(kind));
  const body = h('<div></div>'); let timer = null, prev = true;
  const run = () => { clearTimeout(timer); timer = setTimeout(() => { if (!prev) { T.set(cloneCanvas(orig)); A.changed(); return; } A.status('Обработка…'); T.set(withSel(orig, apply(orig, p))); A.changed(); A.status(''); }, 60); };
  if (o.custom) o.custom(body, p, run); paramForm(body, kind, p, REG, run);
  const d = dialog(title, body, () => { clearTimeout(timer); T.set(withSel(orig, apply(orig, p))); A.commit(title, before); localStorage.setItem('ps9_last_fx', JSON.stringify({ kind, REG: REG === ADJ ? 'adj' : 'fx', p })); }, { left: '<label><input type="checkbox" checked class="pv"> Просмотр</label>', wide: !!o.custom, onClose: ok => { if (!ok) { clearTimeout(timer); T.set(orig); A.changed(); } } });
  d.querySelector('.pv').onchange = e => { prev = e.target.checked; run(); };
  run();
}
function adjustDialog(kind) {
  liveDialog(ADJ[kind].ru, kind, ADJ, (src, p) => { const c = cloneCanvas(src), x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height); runAdjust(kind, im, p); x.putImageData(im, 0, 0); return c; }, { custom: customUI(kind) });
}
function adjustDialogCore(kind, p, onChange, onClose) {
  const body = h('<div></div>'); const cu = customUI(kind); if (cu) cu(body, p, onChange); paramForm(body, kind, p, ADJ, onChange);
  dialog(ADJ[kind].ru, body, () => true, { wide: !!cu, onClose });
}
function customUI(kind) {
  if (kind === 'curves') return curvesUI; if (kind === 'levels') return levelsUI;
  if (kind === 'lut') return (b, p, ch) => { const r = h('<div class="drow"><label>Файл LUT (.cube)</label><input type="file" accept=".cube,.CUBE"><span class="muted lname"></span></div>'); r.querySelector('input').onchange = async e => { const f = e.target.files[0]; if (!f) return; p.cube = await f.text(); r.querySelector('.lname').textContent = f.name; ch(); }; b.appendChild(r); };
  return null;
}
function histOf() { const c = lastComp || composite(A.doc), s = Math.max(1, Math.round(Math.max(c.width, c.height) / 300)), t = mkCanvas(Math.ceil(c.width / s), Math.ceil(c.height / s)); ctx2d(t).drawImage(c, 0, 0, t.width, t.height); return histogram(ctx2d(t).getImageData(0, 0, t.width, t.height)); }
function curvesUI(b, p, ch) {
  const wrap = h(`<div><div class="drow"><label>Канал</label><select class="chn"><option value="rgb">RGB</option><option value="r">Красный</option><option value="g">Зелёный</option><option value="b">Синий</option></select><button class="btn sm rst">Сброс</button><span class="muted">Клик — добавить точку, перетащить, двойной клик — удалить</span></div><canvas class="curve" width="300" height="300" style="width:300px;height:300px"></canvas></div>`);
  b.appendChild(wrap); const cv = wrap.querySelector('canvas'), x = cv.getContext('2d'), H = histOf(); let chn = 'rgb', drag = -1;
  const draw = () => {
    x.clearRect(0, 0, 300, 300); const hs = H[chn === 'rgb' ? 'l' : chn]; let mx = 1; for (let i = 2; i < 254; i++) mx = Math.max(mx, hs[i]);
    x.fillStyle = 'rgba(150,150,170,.35)'; for (let i = 0; i < 256; i++) { const v = Math.min(1, hs[i] / mx) * 300; x.fillRect(i * 300 / 256, 300 - v, 1.3, v); }
    x.strokeStyle = 'rgba(128,128,128,.3)'; x.beginPath(); for (let i = 1; i < 4; i++) { x.moveTo(i * 75, 0); x.lineTo(i * 75, 300); x.moveTo(0, i * 75); x.lineTo(300, i * 75); } x.moveTo(0, 300); x.lineTo(300, 0); x.stroke();
    const lut = curveLut(p[chn]); x.strokeStyle = { rgb: '#e8e9f0', r: '#ff453a', g: '#30d158', b: '#0a84ff' }[chn]; x.lineWidth = 2; x.beginPath(); for (let i = 0; i < 256; i++) { const X = i * 300 / 255, Y = 300 - lut[i] * 300 / 255; i ? x.lineTo(X, Y) : x.moveTo(X, Y); } x.stroke();
    for (const [a, bb] of p[chn]) { x.fillStyle = '#fff'; x.strokeStyle = '#000'; x.lineWidth = 1; x.beginPath(); x.rect(a * 300 / 255 - 4, 300 - bb * 300 / 255 - 4, 8, 8); x.fill(); x.stroke(); }
  };
  const pos = e => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(255, (e.clientX - r.left) / r.width * 255)), Math.max(0, Math.min(255, 255 - (e.clientY - r.top) / r.height * 255))]; };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); const [a, bb] = pos(e), pts = p[chn]; drag = pts.findIndex(q => Math.hypot(q[0] - a, q[1] - bb) < 10); if (drag < 0) { pts.push([a, bb]); pts.sort((u, v) => u[0] - v[0]); drag = pts.findIndex(q => q[0] === a); } draw(); ch(); };
  cv.onpointermove = e => { if (drag < 0) return; const [a, bb] = pos(e), pts = p[chn]; const lo = drag > 0 ? pts[drag - 1][0] + 1 : 0, hi = drag < pts.length - 1 ? pts[drag + 1][0] - 1 : 255; pts[drag] = [Math.max(lo, Math.min(hi, a)), bb]; draw(); ch(); };
  cv.onpointerup = () => drag = -1;
  cv.ondblclick = e => { const [a, bb] = pos(e), pts = p[chn]; const i = pts.findIndex(q => Math.hypot(q[0] - a, q[1] - bb) < 10); if (i > 0 && i < pts.length - 1 || pts.length > 2 && i >= 0) { pts.splice(i, 1); draw(); ch(); } };
  wrap.querySelector('.chn').onchange = e => { chn = e.target.value; draw(); };
  wrap.querySelector('.rst').onclick = () => { p[chn] = [[0, 0], [255, 255]]; draw(); ch(); };
  draw();
}
function levelsUI(b, p) {
  const cv = h('<canvas class="curve" width="300" height="100" style="width:100%;height:100px"></canvas>'); b.appendChild(cv); const x = cv.getContext('2d'), H = histOf().l; let mx = 1; for (let i = 2; i < 254; i++) mx = Math.max(mx, H[i]);
  x.fillStyle = 'rgba(150,150,170,.6)'; for (let i = 0; i < 256; i++) { const v = Math.min(1, H[i] / mx) * 100; x.fillRect(i * 300 / 256, 100 - v, 1.3, v); }
  const auto = btn('Авто', () => { let s = 0, tot = 0; for (let i = 0; i < 256; i++) tot += H[i]; let lo = 0; while (lo < 255 && (s += H[lo]) < tot * .005) lo++; s = 0; let hi = 255; while (hi > 0 && (s += H[hi]) < tot * .005) hi--; p.ib = lo; p.iw = hi; b.querySelectorAll('.prow').forEach(r => r.remove()); paramForm(b, 'levels', p, ADJ, () => b._ch && b._ch()); b._ch && b._ch(); }); b.appendChild(auto);
}
function fxDialog(kind) { liveDialog(FX[kind].ru, kind, FX, (src, p) => FX[kind].fn(src, p, A.doc)); }

// ---------- layer style dialog ----------
const STYLE_DEFS = [
  ['dropShadow', 'Тень', [['color', 'Цвет', 'color', '#000000'], ['opacity', 'Непрозрачность', 0, 1, .75, .01], ['angle', 'Угол', -180, 180, 135], ['dist', 'Смещение', 0, 300, 10], ['size', 'Размер', 0, 250, 10], ['spread', 'Размах', 0, 50, 0]]],
  ['innerShadow', 'Внутренняя тень', [['color', 'Цвет', 'color', '#000000'], ['opacity', 'Непрозрачность', 0, 1, .7, .01], ['angle', 'Угол', -180, 180, 135], ['dist', 'Смещение', 0, 200, 6], ['size', 'Размер', 0, 200, 8]]],
  ['outerGlow', 'Внешнее свечение', [['color', 'Цвет', 'color', '#ffe680'], ['opacity', 'Непрозрачность', 0, 1, .8, .01], ['size', 'Размер', 0, 250, 15], ['spread', 'Размах', 0, 60, 0]]],
  ['innerGlow', 'Внутреннее свечение', [['color', 'Цвет', 'color', '#ffffff'], ['opacity', 'Непрозрачность', 0, 1, .8, .01], ['size', 'Размер', 0, 200, 10]]],
  ['stroke', 'Обводка', [['color', 'Цвет', 'color', '#000000'], ['size', 'Размер', 1, 100, 3], ['pos', 'Положение', ['outside', 'inside'], 'outside']]],
  ['colorOverlay', 'Наложение цвета', [['color', 'Цвет', 'color', '#ff3b30'], ['opacity', 'Непрозрачность', 0, 1, 1, .01]]],
  ['gradientOverlay', 'Наложение градиента', [['c1', 'Цвет 1', 'color', '#7c5cff'], ['c2', 'Цвет 2', 'color', '#22d3ee'], ['angle', 'Угол', -180, 180, 90], ['opacity', 'Непрозрачность', 0, 1, 1, .01]]],
];
OPTNAMES.outside = 'Снаружи'; OPTNAMES.inside = 'Внутри';
function layerStyleDialog() {
  const d = A.doc, L = d && d.act; if (!L || L.type === 'adjust') return A.toast('Выберите слой');
  const before = A.snapshot(), old = JSON.parse(JSON.stringify(L.style || {})); L.style = L.style || {};
  const body = h('<div></div>');
  for (const [k, name, params] of STYLE_DEFS) {
    const st = L.style[k] = L.style[k] || { on: false }; for (const pr of params) if (st[pr[0]] === undefined) st[pr[0]] = Array.isArray(pr[2]) ? pr[3] : (pr[2] === 'color' ? pr[3] : pr[4]);
    const sec = h(`<div><div class="sect"><label><input type="checkbox"> ${name}</label></div><div class="sp" style="padding-left:20px"></div></div>`); const cb = sec.querySelector('input'); cb.checked = st.on;
    const reg = { [k]: { params: params.map(p => p.length === 4 && !Array.isArray(p[2]) && p[2] !== 'color' ? p : p) } };
    const upd = () => { L.touch(); A.changed(); };
    cb.onchange = () => { st.on = cb.checked; upd(); };
    paramForm(sec.querySelector('.sp'), k, st, { [k]: { params: params.map(p => Array.isArray(p[2]) ? [p[0], p[1], p[2], p[3]] : p[2] === 'color' ? p : [p[0], p[1], p[2], p[3], p[4], p[5]]) } }, () => { st.on = true; cb.checked = true; upd(); });
    body.appendChild(sec);
  }
  dialog('Стиль слоя — ' + A.esc(L.name), body, () => { A.commit('Стиль слоя', before); refreshPanels(); }, { wide: true, onClose: ok => { if (!ok) { L.style = old; L.touch(); A.changed(); } } });
}

// ================= text editing =================
let editingText = null;
export function editText(L, isNew) {
  const ta = $('#textEdit'); editingText = { L, before: isNew ? null : A.snapshot(), isNew };
  ta.value = L.text.str; ta.style.display = 'block'; syncTextEdit(); ta.focus(); if (isNew) ta.select(); setTimeout(() => { if (document.activeElement !== ta) { ta.focus(); if (isNew) ta.select(); } }, 30);
  ta.oninput = () => { L.text.str = ta.value; L.name = ta.value.split('\n')[0].slice(0, 30) || 'Текст'; L.touch(); A.changed(); syncTextEdit(); };
  ta.onkeydown = e => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); endTextEdit(); } e.stopPropagation(); };
  refreshPanels();
}
export function syncTextEdit() {
  if (!editingText) return; const ta = $('#textEdit'), d = A.doc, L = editingText.L, b = textBox(d, L.text);
  ta.style.left = (b.x * d.zoom + d.px - 4) + 'px'; ta.style.top = (b.y * d.zoom + d.py - 4) + 'px'; ta.style.width = (b.w * d.zoom + 40) + 'px'; ta.style.height = (b.h * d.zoom + 8) + 'px';
  ta.style.font = fontCss({ ...L.text, size: L.text.size * d.zoom }); ta.style.lineHeight = (L.text.leading || 1.2) * L.text.size * d.zoom + 'px'; ta.style.letterSpacing = (L.text.tracking || 0) * d.zoom + 'px'; ta.style.textAlign = L.text.align;
}
export function endTextEdit() {
  if (!editingText) return; const ta = $('#textEdit'); ta.style.display = 'none'; const e = editingText; editingText = null;
  if (e.before) A.commit('Редактирование текста', e.before); else { const d = A.doc; d.history[d.hpos] && (d.history[d.hpos].after = A.snapshot()); }
  refreshPanels();
}
export function endTextEditIfOutside(ev) { if (editingText && A.tool.id !== 'text') endTextEdit(); else if (editingText) { endTextEdit(); } }

// ================= free transform =================
let TF = null;
function startTransform() {
  const d = A.doc, L = d && d.act; if (!L || L.type === 'adjust' || L.type === 'group') return A.toast('Выберите слой');
  if (L.locked) return A.toast('Слой заблокирован');
  if (L.type === 'text' || L.type === 'shape') { if (!(confirmSync('Для свободной трансформации векторный слой будет превращён в смарт-объект (без потери качества при масштабировании). Продолжить?'))) return; }
  const before = A.snapshot();
  if (!L.smart) toSmart(L);
  const t = L.smart.t; TF = { L, before, t0: { ...t }, t: { ...t } }; buildOptions(); A.redraw();
}
function confirmSync(m) { return window.confirm(m); }
function toSmart(L) {
  const d = A.doc; const src = L.type === 'raster' ? L.canvas : layerPix(d, L);
  if (L.type === 'raster' && d.sel) { /* transform selection only: float */ }
  const b = layerBounds(d, { ...L, canvas: src, type: 'raster' }) || { x: 0, y: 0, w: d.w, h: d.h };
  const s = mkCanvas(b.w, b.h); ctx2d(s).drawImage(src, -b.x, -b.y);
  L.type = 'raster'; L.text = null; L.shape = null; L.smart = { src: s, t: { cx: b.x + b.w / 2, cy: b.y + b.h / 2, sx: 1, sy: 1, rot: 0, sk: 0 } }; renderSmart(L);
}
export function renderSmart(L, t) {
  const d = A.doc; t = t || L.smart.t; const s = L.smart.src, c = mkCanvas(d.w, d.h), x = ctx2d(c);
  x.imageSmoothingQuality = 'high'; x.translate(t.cx, t.cy); x.rotate(t.rot); x.scale(t.sx, t.sy); x.drawImage(s, -s.width / 2, -s.height / 2); L.canvas = c; L.touch();
}
function tfCorners(t, s) { const hw = s.width / 2 * t.sx, hh = s.height / 2 * t.sy, c = Math.cos(t.rot), sn = Math.sin(t.rot); return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh], [0, -hh], [hw, 0], [0, hh], [-hw, 0]].map(([x, y]) => ({ x: t.cx + x * c - y * sn, y: t.cy + x * sn + y * c })); }
export function transformOverlay(c, z) {
  if (!TF) return; const p = tfCorners(TF.t, TF.L.smart.src); c.save(); c.strokeStyle = '#22d3ee'; c.lineWidth = 1.5 / z; c.beginPath(); for (let i = 0; i < 4; i++) i ? c.lineTo(p[i].x, p[i].y) : c.moveTo(p[i].x, p[i].y); c.closePath(); c.stroke();
  c.fillStyle = '#fff'; const s = 9 / z; for (const q of p) { c.fillRect(q.x - s / 2, q.y - s / 2, s, s); c.strokeRect(q.x - s / 2, q.y - s / 2, s, s); }
  c.beginPath(); c.arc(TF.t.cx, TF.t.cy, 4 / z, 0, Math.PI * 2); c.stroke(); c.restore();
}
export function transformDown(p, e) {
  if (!TF) return false; const z = A.doc.zoom, pts = tfCorners(TF.t, TF.L.smart.src), t = TF.t;
  const hi = pts.findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) * z < 12);
  TF.drag = { p0: p, t0: { ...t }, mode: hi >= 0 ? 'scale' : inside(p, pts) ? 'move' : 'rot', h: hi };
  return true;
}
function inside(p, q) { let c = false; for (let i = 0, j = 3; i < 4; j = i++) if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < (q[j].x - q[i].x) * (p.y - q[i].y) / (q[j].y - q[i].y) + q[i].x) c = !c; return c; }
export function transformMove(p, e) {
  const D = TF && TF.drag; if (!D) return; const t = TF.t, t0 = D.t0, s = TF.L.smart.src;
  if (D.mode === 'move') { t.cx = t0.cx + p.x - D.p0.x; t.cy = t0.cy + p.y - D.p0.y; }
  else if (D.mode === 'rot') { const a0 = Math.atan2(D.p0.y - t0.cy, D.p0.x - t0.cx), a1 = Math.atan2(p.y - t0.cy, p.x - t0.cx); t.rot = t0.rot + a1 - a0; if (e.shiftKey) t.rot = Math.round(t.rot / (Math.PI / 12)) * Math.PI / 12; }
  else {
    const c = Math.cos(-t0.rot), sn = Math.sin(-t0.rot), lx = (p.x - t0.cx) * c - (p.y - t0.cy) * sn, ly = (p.x - t0.cx) * sn + (p.y - t0.cy) * c;
    const H = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]][D.h], fromC = e.altKey, W = s.width, Hh = s.height;
    const ax = fromC ? 0 : -H[0] * W * t0.sx / 2, ay = fromC ? 0 : -H[1] * Hh * t0.sy / 2;
    let sx = t0.sx, sy = t0.sy;
    if (H[0]) sx = (lx - ax) * H[0] / W * (fromC ? 2 : 1) * (fromC ? 1 : 1);
    if (H[1]) sy = (ly - ay) * H[1] / Hh * (fromC ? 2 : 1);
    if (fromC) { if (H[0]) sx = lx * H[0] * 2 / W; if (H[1]) sy = ly * H[1] * 2 / Hh; }
    if (H[0] && H[1] && !e.shiftKey) { const k = Math.max(Math.abs(sx / t0.sx), Math.abs(sy / t0.sy)); sx = Math.abs(t0.sx) * k * Math.sign(sx || 1) * Math.sign(t0.sx); sy = Math.abs(t0.sy) * k * Math.sign(sy || 1) * Math.sign(t0.sy); }
    if (Math.abs(sx) < .005) sx = .005 * Math.sign(sx || 1); if (Math.abs(sy) < .005) sy = .005 * Math.sign(sy || 1);
    t.sx = sx; t.sy = sy;
    const clx = fromC || !H[0] ? 0 : ax + H[0] * W * sx / 2 * Math.sign(t0.sx), cly = fromC || !H[1] ? 0 : ay + H[1] * Hh * sy / 2 * Math.sign(t0.sy);
    const cc = Math.cos(t0.rot), ss = Math.sin(t0.rot); t.cx = t0.cx + clx * cc - cly * ss; t.cy = t0.cy + clx * ss + cly * cc;
  }
  renderSmart(TF.L, t); A.changed(); A.status(`Ш ${Math.round(Math.abs(t.sx) * 100)}%  В ${Math.round(Math.abs(t.sy) * 100)}%  Угол ${Math.round(t.rot * 180 / Math.PI)}°  — Enter применить, Esc отмена`);
  const o = $('#optbar'); const fw = o.querySelector('.tfw'); if (fw) { fw.value = Math.round(t.sx * 100); o.querySelector('.tfh').value = Math.round(t.sy * 100); o.querySelector('.tfa').value = Math.round(t.rot * 180 / Math.PI); }
}
export function transformUp() { if (TF) TF.drag = null; }
export function transformKey(e) { if (!TF) return false; if (e.key === 'Enter') { applyTransform(); return true; } if (e.key === 'Escape') { cancelTransform(); return true; } return false; }
function applyTransform() { const L = TF.L; L.smart.t = { ...TF.t }; renderSmart(L); const b = TF.before; TF = null; A.commit('Свободное трансформирование', b); buildOptions(); }
function cancelTransform() { const L = TF.L; renderSmart(L, TF.t0); L.smart.t = TF.t0; TF = null; A.changed(); buildOptions(); }
function transformOptions() {
  const w = h(`<span class="opt">Ш %<input type="number" class="tfw" style="width:64px"> В %<input type="number" class="tfh" style="width:64px"> Угол<input type="number" class="tfa" style="width:58px"></span>`), t = TF.t;
  w.querySelector('.tfw').value = Math.round(t.sx * 100); w.querySelector('.tfh').value = Math.round(t.sy * 100); w.querySelector('.tfa').value = Math.round(t.rot * 180 / Math.PI);
  w.querySelector('.tfw').onchange = e => { t.sx = e.target.value / 100; renderSmart(TF.L, t); A.changed(); }; w.querySelector('.tfh').onchange = e => { t.sy = e.target.value / 100; renderSmart(TF.L, t); A.changed(); }; w.querySelector('.tfa').onchange = e => { t.rot = e.target.value * Math.PI / 180; renderSmart(TF.L, t); A.changed(); };
  const f = h('<span class="opt"></span>'); f.appendChild(w);
  f.appendChild(btn('⇋ Отразить', () => { t.sx = -t.sx; renderSmart(TF.L, t); A.changed(); })); f.appendChild(btn('⇵ Отразить', () => { t.sy = -t.sy; renderSmart(TF.L, t); A.changed(); }));
  f.appendChild(btn('⟳ 90°', () => { t.rot += Math.PI / 2; renderSmart(TF.L, t); A.changed(); }));
  f.appendChild(btn('✕ Отмена', cancelTransform)); const ok = btn('✓ Применить', applyTransform); ok.classList.add('pri'); f.appendChild(ok);
  f.appendChild(h('<span class="muted">Углы — масштаб (Shift — свободно), снаружи — поворот</span>'));
  return f;
}

// ================= commands =================
const need = () => { if (!A.doc) { A.toast('Сначала откройте или создайте документ'); return false; } return true; };
function rasterize(L) { const d = A.doc; if (L.type === 'text' || L.type === 'shape') { const c = cloneCanvas(layerPix(d, L)); L.canvas = c; L.type = 'raster'; L.text = null; L.shape = null; } L.smart = null; L.touch(); }
function fillDialog() {
  const T = targetLayer(); if (!T) return;
  const d = dialog('Выполнить заливку', `<div class="drow"><label>Содержимое</label><select class="ct"><option value="fg">Основной цвет</option><option value="bg">Фоновый цвет</option><option value="color">Цвет…</option><option value="ca">С учётом содержимого (ИИ-заливка)</option><option value="gray">50% серого</option><option value="black">Чёрный</option><option value="white">Белый</option></select><input type="color" class="cc" value="${A.fg}"></div>
    <div class="drow"><label>Режим</label><select class="bm">${BLEND_KEYS.map(k => `<option value="${k}">${BLEND_RU[k]}</option>`).join('')}</select></div><div class="drow"><label>Непрозрачность %</label><input type="number" class="op" value="100" min="1" max="100"></div>`, async dd => {
    const ct = dd.querySelector('.ct').value, before = A.snapshot(), doc = A.doc;
    if (ct === 'ca') { if (!doc.sel) { A.toast('Сначала выделите область'); return false; } A.busy('Заливка с учётом содержимого…'); await new Promise(r => setTimeout(r, 30)); await contentAwareFill(T.get(), doc.sel); A.busy(null); T.L.touch(); A.commit('Заливка с учётом содержимого', before); return; }
    const col = { fg: A.fg, bg: A.bg, color: dd.querySelector('.cc').value, gray: '#808080', black: '#000000', white: '#ffffff' }[ct];
    const t = mkCanvas(doc.w, doc.h), tx = ctx2d(t); tx.fillStyle = col; tx.fillRect(0, 0, doc.w, doc.h); if (doc.sel) { tx.globalCompositeOperation = 'destination-in'; tx.drawImage(doc.sel, 0, 0); }
    const x = ctx2d(T.get()); x.globalAlpha = dd.querySelector('.op').value / 100; x.globalCompositeOperation = T.L.lockAlpha ? 'source-atop' : A.blendOp(dd.querySelector('.bm').value); x.drawImage(t, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; T.L.touch(); A.commit('Заливка', before);
  });
}
function strokeDialog() {
  const T = targetLayer(); if (!T) return; if (!A.doc.sel) return A.toast('Сначала выделите область');
  dialog('Выполнить обводку', `<div class="drow"><label>Ширина</label><input type="number" class="w" value="4" min="1" max="250"></div><div class="drow"><label>Цвет</label><input type="color" class="c" value="${A.fg}"></div><div class="drow"><label>Расположение</label><select class="p"><option value="center">По центру</option><option value="inside">Внутри</option><option value="outside">Снаружи</option></select></div>`, dd => {
    const w = +dd.querySelector('.w').value, col = dd.querySelector('.c').value, pos = dd.querySelector('.p').value, doc = A.doc, before = A.snapshot();
    const sel = doc.sel, dil = mkCanvas(doc.w, doc.h), dx = ctx2d(dil), r = pos === 'center' ? w / 2 : pos === 'outside' ? w : 0, n = 24;
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; dx.drawImage(sel, Math.cos(a) * r, Math.sin(a) * r); } dx.drawImage(sel, 0, 0);
    const ero = mkCanvas(doc.w, doc.h), ex = ctx2d(ero), r2 = pos === 'center' ? w / 2 : pos === 'inside' ? w : 0; ex.drawImage(sel, 0, 0); ex.globalCompositeOperation = 'destination-in'; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; ex.drawImage(sel, Math.cos(a) * r2, Math.sin(a) * r2); }
    dx.globalCompositeOperation = 'destination-out'; dx.drawImage(ero, 0, 0); dx.globalCompositeOperation = 'source-in'; dx.fillStyle = col; dx.fillRect(0, 0, doc.w, doc.h);
    ctx2d(T.get()).drawImage(dil, 0, 0); T.L.touch(); A.commit('Обводка', before);
  });
}
function modifySel(kind) {
  const d = A.doc; if (!d.sel) return A.toast('Нет выделения');
  const label = { feather: 'Радиус растушёвки', expand: 'Расширить на', contract: 'Сжать на', border: 'Ширина границы', smooth: 'Радиус сглаживания' }[kind];
  dialog(label, `<div class="drow"><label>${label}, пикс.</label><input type="number" class="v" value="${kind === 'feather' ? 10 : 5}" min="1" max="500"></div>`, dd => {
    const v = +dd.querySelector('.v').value, before = A.snapshot(), s = d.sel, n = mkCanvas(d.w, d.h), x = ctx2d(n);
    if (kind === 'feather') { x.filter = `blur(${v / 2}px)`; x.drawImage(s, 0, 0); }
    else if (kind === 'expand' || kind === 'border') { for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; x.drawImage(s, Math.cos(a) * v, Math.sin(a) * v); } x.drawImage(s, 0, 0); if (kind === 'border') { const e = mkCanvas(d.w, d.h), ec = ctx2d(e); ec.drawImage(s, 0, 0); ec.globalCompositeOperation = 'destination-in'; for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; ec.drawImage(s, Math.cos(a) * v, Math.sin(a) * v); } x.globalCompositeOperation = 'destination-out'; x.drawImage(e, 0, 0); } }
    else if (kind === 'contract') { x.drawImage(s, 0, 0); x.globalCompositeOperation = 'destination-in'; for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; x.drawImage(s, Math.cos(a) * v, Math.sin(a) * v); } }
    else if (kind === 'smooth') { x.filter = `blur(${v}px)`; x.drawImage(s, 0, 0); x.filter = 'none'; const t = thresholdMask(n); x.clearRect(0, 0, d.w, d.h); x.drawImage(t, 0, 0); }
    d.sel = n; selChanged(d); A.commit('Изменить выделение', before);
  });
}
function colorRangeDialog() {
  const d = A.doc; const comp = composite(d), im = ctx2d(comp).getImageData(0, 0, d.w, d.h);
  dialog('Цветовой диапазон', `<div class="drow"><label>Образец цвета</label><input type="color" class="c" value="${A.fg}"><span class="muted">(или возьмите пипеткой основной цвет)</span></div><div class="drow"><label>Разброс</label><input type="range" class="f" min="1" max="200" value="40"></div><div class="drow"><label>Выбрать</label><select class="r"><option value="sample">По образцу</option><option value="hi">Света</option><option value="mid">Средние тона</option><option value="sh">Тени</option><option value="skin">Тона кожи</option><option value="sky">Небо (голубые сверху)</option></select></div>`, dd => {
    const [r0, g0, b0] = hex2rgb(dd.querySelector('.c').value), F = +dd.querySelector('.f').value, R = dd.querySelector('.r').value, D = im.data, n = mkCanvas(d.w, d.h), x = ctx2d(n), o = x.createImageData(d.w, d.h), before = A.snapshot();
    for (let i = 0, k = 0; i < D.length; i += 4, k++) {
      const r = D[i], g = D[i + 1], b = D[i + 2], l = (r * .3 + g * .59 + b * .11) / 255; let a = 0;
      if (R === 'sample') { const dd2 = Math.hypot(r - r0, g - g0, b - b0); a = Math.max(0, 1 - dd2 / (F * 2)); }
      else if (R === 'hi') a = Math.max(0, (l - .66) * 3); else if (R === 'sh') a = Math.max(0, (.33 - l) * 3); else if (R === 'mid') a = Math.max(0, 1 - Math.abs(l - .5) * 3);
      else if (R === 'skin') a = (r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15) ? 1 : 0;
      else if (R === 'sky') { const y = (k / d.w) | 0; a = (b > r + 15 && b > g - 10 && y < d.h * .7) ? 1 : (l > .85 && y < d.h * .3 ? .6 : 0); }
      o.data[i + 3] = Math.min(255, a * 255);
    }
    x.putImageData(o, 0, 0); applySelOp(d, c => c.drawImage(n, 0, 0), 'new'); A.commit('Цветовой диапазон', before);
  });
}
function imageSizeDialog() {
  const d = A.doc; const dlg = dialog('Размер изображения', `<div class="drow"><label>Ширина, пикс.</label><input type="number" class="w" value="${d.w}"></div><div class="drow"><label>Высота, пикс.</label><input type="number" class="h" value="${d.h}"></div><div class="drow"><label></label><label><input type="checkbox" class="k" checked> Сохранять пропорции</label></div><div class="drow"><label>Интерполяция</label><select class="q"><option value="high">Бикубическая (плавная)</option><option value="low">Билинейная</option><option value="none">По соседним пикселям</option><option value="ai">Улучшенная детализация (увеличение)</option></select></div>`, dd => {
    const W = Math.max(1, +dd.querySelector('.w').value | 0), Hh = Math.max(1, +dd.querySelector('.h').value | 0), q = dd.querySelector('.q').value, before = A.snapshot(), sx = W / d.w, sy = Hh / d.h;
    const rs = cv => { if (q === 'ai' && sx > 1) { const u = upscale(cv, Math.max(sx, sy), 60), n = mkCanvas(W, Hh), x = ctx2d(n); x.drawImage(u, 0, 0, W, Hh); return n; } const n = mkCanvas(W, Hh), x = ctx2d(n); x.imageSmoothingEnabled = q !== 'none'; if (q !== 'none') x.imageSmoothingQuality = q === 'ai' ? 'high' : q; x.drawImage(cv, 0, 0, W, Hh); return n; };
    for (const L of d.layers) { L.canvas = rs(L.canvas); if (L.mask) L.mask = rs(L.mask); if (L.text) { L.text.x *= sx; L.text.y *= sy; L.text.size *= sy; } if (L.shape) { L.shape.x *= sx; L.shape.y *= sy; L.shape.w *= sx; L.shape.h *= sy; L.shape.sw *= sy; } if (L.smart) { const t = L.smart.t; t.cx *= sx; t.cy *= sy; t.sx *= sx; t.sy *= sy; } L.touch(); }
    if (d.sel) d.sel = rs(d.sel); d.w = W; d.h = Hh; selChanged(d); A.commit('Размер изображения', before); A.fit();
  });
  const w = dlg.querySelector('.w'), hh = dlg.querySelector('.h'), k = dlg.querySelector('.k'); w.oninput = () => { if (k.checked) hh.value = Math.round(w.value * d.h / d.w); }; hh.oninput = () => { if (k.checked) w.value = Math.round(hh.value * d.w / d.h); };
}
function canvasSizeDialog(prefill) {
  const d = A.doc;
  dialog(prefill ? 'Расширить изображение' : 'Размер холста', `<div class="drow"><label>Ширина</label><input type="number" class="w" value="${prefill ? Math.round(d.w * 1.4) : d.w}"></div><div class="drow"><label>Высота</label><input type="number" class="h" value="${prefill ? Math.round(d.h * 1.2) : d.h}"></div>
    <div class="drow"><label>Расположение</label><select class="a"><option value="c">По центру</option><option value="tl">Слева сверху</option><option value="t">Сверху</option><option value="tr">Справа сверху</option><option value="l">Слева</option><option value="r">Справа</option><option value="bl">Слева снизу</option><option value="b">Снизу</option><option value="br">Справа снизу</option></select></div>
    <div class="drow"><label>Новая область</label><select class="f"><option value="${prefill ? 'ca' : 'transparent'}">${prefill ? 'Достроить с учётом содержимого (ИИ)' : 'Прозрачная'}</option><option value="transparent">Прозрачная</option><option value="bg">Фоновый цвет</option><option value="white">Белая</option><option value="gen">Генеративное расширение (ИИ)</option></select></div><div class="drow"><label>Подсказка (для генерации)</label><input type="text" class="pr" placeholder="например: продолжение пейзажа"></div>`, async dd => {
    const W = +dd.querySelector('.w').value | 0, Hh = +dd.querySelector('.h').value | 0, a = dd.querySelector('.a').value, f = dd.querySelector('.f').value, before = A.snapshot();
    const ox = a.includes('l') ? 0 : a.includes('r') ? W - d.w : (W - d.w) / 2 | 0, oy = a.includes('t') ? 0 : a.includes('b') ? Hh - d.h : (Hh - d.h) / 2 | 0;
    const mv = cv => { const n = mkCanvas(W, Hh); ctx2d(n).drawImage(cv, ox, oy); return n; };
    const ow = d.w, oh = d.h;
    for (const L of d.layers) { L.canvas = mv(L.canvas); if (L.mask) { const n = mkCanvas(W, Hh), x = ctx2d(n); x.fillStyle = '#fff'; x.fillRect(0, 0, W, Hh); x.clearRect(ox, oy, ow, oh); x.drawImage(L.mask, ox, oy); L.mask = n; } if (L.text) { L.text.x += ox; L.text.y += oy; } if (L.shape) { L.shape.x += ox; L.shape.y += oy; } if (L.smart) { L.smart.t.cx += ox; L.smart.t.cy += oy; } L.touch(); }
    if (d.sel) d.sel = mv(d.sel); d.w = W; d.h = Hh; d.guides = [];
    const bgL = d.layers.find(l => l.type === 'raster') || d.layers[0];
    if (bgL && f !== 'transparent') {
      const hole = mkCanvas(W, Hh), hx = ctx2d(hole); hx.fillStyle = '#000'; hx.fillRect(0, 0, W, Hh); hx.clearRect(ox, oy, ow, oh);
      if (f === 'bg' || f === 'white') { const x = ctx2d(bgL.canvas); x.save(); x.globalCompositeOperation = 'destination-over'; x.fillStyle = f === 'bg' ? A.bg : '#fff'; x.fillRect(0, 0, W, Hh); x.restore(); }
      else if (f === 'ca') { A.busy('Достраиваю изображение…'); await new Promise(r => setTimeout(r, 30)); const full = composite(d); const t = cloneCanvas(full); await contentAwareFill(t, hole); const x = ctx2d(bgL.canvas); x.save(); x.globalCompositeOperation = 'destination-over'; x.drawImage(t, 0, 0); x.restore(); A.busy(null); }
      else if (f === 'gen') { try { A.busy('Генерация…'); const t = composite(d); await generativeFill(t, hole, { x: 0, y: 0, w: W, h: Hh }, dd.querySelector('.pr').value || 'natural continuation of the scene'); const x = ctx2d(bgL.canvas); x.save(); x.globalCompositeOperation = 'destination-over'; x.drawImage(t, 0, 0); x.restore(); } catch (e) { aiErr(e); } finally { A.busy(null); } }
      bgL.touch();
    }
    selChanged(d); A.commit(prefill ? 'Расширение изображения' : 'Размер холста', before); A.fit();
  });
}
function rotateCanvas(deg, flip) {
  const d = A.doc, before = A.snapshot(), rad = deg * Math.PI / 180, c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const W = flip ? d.w : Math.round(d.w * c + d.h * s), Hh = flip ? d.h : Math.round(d.w * s + d.h * c);
  const tf = cv => { const n = mkCanvas(W, Hh), x = ctx2d(n); x.translate(W / 2, Hh / 2); if (flip === 'h') x.scale(-1, 1); else if (flip === 'v') x.scale(1, -1); else x.rotate(rad); x.drawImage(cv, -d.w / 2, -d.h / 2); return n; };
  for (const L of d.layers) { if (L.type === 'text' || L.type === 'shape') rasterize(L); L.smart = null; L.canvas = tf(L.canvas); if (L.mask) L.mask = tf(L.mask); L.touch(); }
  if (d.sel) d.sel = tf(d.sel); d.w = W; d.h = Hh; d.guides = []; selChanged(d); A.commit(flip ? 'Отразить холст' : 'Поворот изображения', before); A.fit();
}
function newDocDialog() {
  const P = [['Фото 4K', 3840, 2160], ['Full HD', 1920, 1080], ['Instagram пост', 1080, 1350], ['Сторис / Reels', 1080, 1920], ['YouTube превью', 1280, 720], ['A4 300 dpi', 2480, 3508], ['Квадрат', 2000, 2000], ['Баннер YouTube', 2560, 1440]];
  const dd = dialog('Новый документ', `<div class="presets">${P.map((p, i) => `<button data-i="${i}"><b>${p[0]}</b><span>${p[1]} × ${p[2]}</span></button>`).join('')}</div>
    <div class="drow"><label>Имя</label><input type="text" class="n" value="Без имени-${A.docs.length + 1}"></div><div class="drow"><label>Ширина, пикс.</label><input type="number" class="w" value="1920"></div><div class="drow"><label>Высота, пикс.</label><input type="number" class="h" value="1080"></div>
    <div class="drow"><label>Фон</label><select class="f"><option value="#ffffff">Белый</option><option value="#000000">Чёрный</option><option value="transparent">Прозрачный</option><option value="bg">Фоновый цвет</option></select></div>`, d => {
    const f = d.querySelector('.f').value; A.newDoc(Math.max(1, +d.querySelector('.w').value | 0), Math.max(1, +d.querySelector('.h').value | 0), d.querySelector('.n').value, f === 'bg' ? A.bg : f);
  });
  dd.querySelectorAll('.presets button').forEach(b => b.onclick = () => { const p = P[+b.dataset.i]; dd.querySelector('.w').value = p[1]; dd.querySelector('.h').value = p[2]; });
}
function exportDialog() {
  const d = A.doc; const dd = dialog('Экспортировать как', `<div class="drow"><label>Формат</label><select class="f"><option value="png">PNG</option><option value="jpg">JPEG</option><option value="webp">WEBP</option><option value="psd">PSD (Photoshop, со слоями)</option><option value="psb">PSB (большой документ)</option><option value="tif">TIFF</option><option value="bmp">BMP</option><option value="gif">GIF</option><option value="pdf">PDF</option><option value="svg">SVG</option><option value="ps9">Проект PhotoSiris9 (.ps9)</option></select></div>
    <div class="drow"><label>Качество</label><input type="range" class="q" min="10" max="100" value="92"><span class="qv">92</span></div><div class="drow"><label>Имя файла</label><input type="text" class="n" value="${A.esc(d.name)}"></div>`, async dlg => {
    const f = dlg.querySelector('.f').value; A.busy('Экспорт…'); try { const blob = await exportImage(d, f, dlg.querySelector('.q').value / 100); download(blob, dlg.querySelector('.n').value + '.' + f); if (f === 'ps9' || f === 'psd') { d.dirty = false; A.tabs(); } } catch (e) { A.toast('Ошибка экспорта: ' + e.message, 5000); } finally { A.busy(null); }
  }, { okText: 'Экспорт' });
  dd.querySelector('.q').oninput = e => dd.querySelector('.qv').textContent = e.target.value;
}
async function saveProj() { const d = A.doc; A.busy('Сохранение…'); try { download(await saveProject(d), d.name + '.ps9'); d.dirty = false; A.tabs(); } finally { A.busy(null); } }
export function placeFiles(files) { for (const f of files) fileToCanvas(f).then(c => placeCanvas(c, f.name.replace(/\.[^.]+$/, ''))).catch(e => A.toast(e.message)); }
export function pasteImageFile(f) { if (!f) return; fileToCanvas(f).then(c => { if (A.doc) placeCanvas(c, 'Вставленный слой'); else { const d = new Doc(c.width, c.height, 'Из буфера'); const L = d.addLayer('Фон'); ctx2d(L.canvas).drawImage(c, 0, 0); A.addDoc(d); } }); }
export function placeCanvas(c, name) {
  const d = A.doc, before = A.snapshot(), L = d.addLayer(name), k = Math.min(1, d.w / c.width, d.h / c.height);
  L.smart = { src: c, t: { cx: d.w / 2, cy: d.h / 2, sx: k, sy: k, rot: 0 } }; renderSmart(L); A.commit('Поместить', before); A.layersChanged();
}
let clip = null;
function copy(merged, cut) {
  const d = A.doc; if (!d) return; const src = merged ? composite(d) : (d.act && layerPix(d, d.act)); if (!src) return;
  const b = d.sel ? selBounds(d) : { x: 0, y: 0, w: d.w, h: d.h }; if (!b) return;
  const c = mkCanvas(b.w, b.h), x = ctx2d(c); x.drawImage(src, -b.x, -b.y); if (d.sel) { x.globalCompositeOperation = 'destination-in'; x.drawImage(d.sel, -b.x, -b.y); }
  clip = { c, x: b.x, y: b.y };
  try { c.toBlob(bl => navigator.clipboard && navigator.clipboard.write && navigator.clipboard.write([new ClipboardItem({ 'image/png': bl })]).catch(() => { })); } catch (e) { }
  if (cut && d.act && d.act.type === 'raster') { const before = A.snapshot(), lx = ctx2d(d.act.canvas); if (d.sel) { lx.globalCompositeOperation = 'destination-out'; lx.drawImage(d.sel, 0, 0); lx.globalCompositeOperation = 'source-over'; } else lx.clearRect(0, 0, d.w, d.h); d.act.touch(); A.commit('Вырезать', before); }
  A.toast(cut ? 'Вырезано' : 'Скопировано');
}
async function paste() {
  try { if (navigator.clipboard && navigator.clipboard.read) { const items = await navigator.clipboard.read(); for (const it of items) { const t = it.types.find(t => t.startsWith('image/')); if (t) { const bl = await it.getType(t); return pasteImageFile(new File([bl], 'clip.png', { type: t })); } } } } catch (e) { }
  if (clip && A.doc) { const d = A.doc, before = A.snapshot(), L = d.addLayer('Вставленный слой'); ctx2d(L.canvas).drawImage(clip.c, clip.x, clip.y); A.commit('Вставить', before); A.layersChanged(); }
}
function aiErr(e) {
  if (e.message === 'NO_TOKEN') { aiSettings(true); return; }
  A.toast('ИИ: ' + e.message, 6000);
}
function aiSettings(reason) {
  const src = imgSource();
  dialog('Настройки ИИ', `<div class="drow"><label>Генератор картинок</label><select class="g"><option value="auto">Авто (что доступно, иначе бесплатный)</option><option value="free">Бесплатный (без ключа)</option><option value="openai">ChatGPT (OpenAI, платно)</option><option value="hf">Hugging Face</option></select></div>
    <p class="muted">Авто: сначала Hugging Face (если есть ключ), потом ChatGPT (ключ OpenAI из настроек Помощника ИИ), если не вышло — бесплатный генератор Pollinations: без ключа, но медленнее, примерно одна картинка в 15 секунд.</p>
    <div class="drow"><label>Модель ChatGPT для картинок</label><input type="text" class="om" value="${A.esc(localStorage.getItem('ps9_img_oamodel') || 'gpt-image-2.5-flare')}"></div>
    <div class="drow"><label>Ключ Hugging Face (hf_…)</label><input type="password" class="t" value="${A.esc(hfToken())}" placeholder="необязательно"></div>
    <div class="drow"><label>Модель Hugging Face</label><input type="text" class="m" value="${A.esc(localStorage.getItem('ps9_hf_model') || 'black-forest-labs/FLUX.1-schnell')}"></div>
    <p class="muted">Ключи хранятся только на этом устройстве. Удаление фона, выделение и удаление объектов, улучшение и реставрация работают без ключа.</p>`, d => { localStorage.setItem('ps9_img_src', d.querySelector('.g').value); localStorage.setItem('ps9_img_oamodel', d.querySelector('.om').value.trim()); localStorage.setItem('ps9_hf_token', d.querySelector('.t').value.trim()); localStorage.setItem('ps9_hf_model', d.querySelector('.m').value.trim()); A.toast('Сохранено'); });
  const g = document.querySelector('#modal select.g'); if (g) g.value = src;
}
async function aiRun(name, fn) { try { A.busy(name + '…'); await new Promise(r => setTimeout(r, 30)); await fn(); } catch (e) { console.error(e); aiErr(e); } finally { A.busy(null); } }
function pixelOp(name, f) { const T = targetLayer(); if (!T) return; const before = A.snapshot(); aiRun(name, async () => { const o = cloneCanvas(T.get()); T.set(withSel(o, await f(o))); A.commit(name, before); }); }
async function selectSubject() {
  const d = A.doc; const before = A.snapshot();
  await aiRun('ИИ выделяет главный объект', async () => { const m = await subjectMask(composite(d), f => A.busy('Загрузка модели ИИ… ' + Math.round(f * 100) + '%')); applySelOp(d, c => c.drawImage(thresholdMask(m), 0, 0), 'new'); A.commit('Выделить предмет', before); });
}
async function removeBg(replace) {
  const T = targetLayer(); if (!T) return; const d = A.doc, before = A.snapshot();
  await aiRun('Удаление фона', async () => {
    const m = await subjectMask(composite(d), f => A.busy('Загрузка модели ИИ… ' + Math.round(f * 100) + '%')); const mm = thresholdMask(m);
    if (!T.L.mask) T.L.mask = mkCanvas(d.w, d.h); const mx = ctx2d(T.L.mask); mx.clearRect(0, 0, d.w, d.h); mx.drawImage(mm, 0, 0); T.L.maskOn = true; T.L.touch();
    if (replace) {
      const idx = d.layers.indexOf(T.L); const B = d.addLayer('Новый фон', 'raster', idx); B.parent = T.L.parent; const bx = ctx2d(B.canvas);
      if (replace.type === 'color') { bx.fillStyle = replace.v; bx.fillRect(0, 0, d.w, d.h); }
      else if (replace.type === 'blur') { const f = mkCanvas(d.w, d.h), fx = ctx2d(f); fx.filter = 'blur(18px)'; fx.drawImage(T.L.canvas, 0, 0); bx.drawImage(f, 0, 0); }
      else if (replace.type === 'image') { const c = replace.v, k = Math.max(d.w / c.width, d.h / c.height); bx.drawImage(c, (d.w - c.width * k) / 2, (d.h - c.height * k) / 2, c.width * k, c.height * k); }
      else if (replace.type === 'gen') { const g = await hfTextToImage(replace.v, d.w, d.h); const k = Math.max(d.w / g.width, d.h / g.height); bx.drawImage(g, (d.w - g.width * k) / 2, (d.h - g.height * k) / 2, g.width * k, g.height * k); }
      d.active = T.L.id;
    }
    A.commit(replace ? 'Замена фона' : 'Удаление фона', before); A.layersChanged();
  });
}
function replaceBgDialog() {
  const dd = dialog('Замена фона (ИИ)', `<div class="drow"><label>Новый фон</label><select class="t"><option value="color">Цвет</option><option value="blur">Размытый исходный фон</option><option value="image">Изображение из файла</option><option value="gen">Сгенерировать по описанию</option></select></div>
    <div class="drow"><label>Цвет</label><input type="color" class="c" value="#22d3ee"></div><div class="drow"><label>Файл</label><input type="file" class="f" accept="image/*"></div><div class="drow"><label>Описание</label><input type="text" class="p" placeholder="например: солнечный пляж на закате"></div>`, async d => {
    const t = d.querySelector('.t').value; let v = null;
    if (t === 'color') v = d.querySelector('.c').value; if (t === 'gen') v = d.querySelector('.p').value || 'beautiful studio background';
    if (t === 'image') { const f = d.querySelector('.f').files[0]; if (!f) { A.toast('Выберите файл'); return false; } v = await fileToCanvas(f); }
    removeBg({ type: t, v });
  });
}
function genDialog(mode) {
  const d = A.doc;
  const titles = { fill: 'Генеративная заливка', clothes: 'Замена одежды', face: 'Изменение выражения лица', gen: 'Создать изображение по тексту' };
  const hints = { fill: 'Выделите область и опишите, что должно там появиться. Без описания область заполнится с учётом окружения (на устройстве).', clothes: 'Выделите одежду (быстрым выделением или лассо) и опишите новую.', face: 'Выделите лицо и опишите выражение: «улыбающееся лицо», «удивлённое лицо».', gen: 'Опишите картинку. Можно на русском, но точнее работает на английском.' };
  if (mode !== 'gen' && (!d || !d.sel)) { A.toast('Сначала выделите область'); return; }
  const dlg = dialog(titles[mode], `<p class="muted">${hints[mode]}</p><div class="drow"><label>Описание</label><textarea class="p" placeholder="${mode === 'clothes' ? 'красная кожаная куртка' : mode === 'face' ? 'smiling face' : 'кот в космосе, цифровая живопись'}"></textarea></div>
    ${mode === 'gen' ? `<div class="drow"><label>Размер</label><select class="s"><option value="1024x1024">1024×1024</option><option value="1024x576">1024×576 (16:9)</option><option value="576x1024">576×1024 (9:16)</option><option value="1024x768">1024×768</option></select></div><div class="drow"><label>Куда</label><select class="w"><option value="doc">Новый документ</option>${d ? '<option value="layer">Новый слой</option>' : ''}</select></div>` : ''}`, async dd => {
    const prompt = dd.querySelector('.p').value.trim();
    if (mode === 'gen') {
      if (!prompt) { A.toast('Введите описание'); return false; } const [W, Hh] = dd.querySelector('.s').value.split('x').map(Number), where = dd.querySelector('.w').value;
      await aiRun('Генерация изображения', async () => { const c = await hfTextToImage(prompt, W, Hh); if (where === 'doc' || !A.doc) { const nd = new Doc(c.width, c.height, prompt.slice(0, 24)); const L = nd.addLayer('Сгенерировано'); ctx2d(L.canvas).drawImage(c, 0, 0); A.addDoc(nd); } else placeCanvas(c, 'ИИ: ' + prompt.slice(0, 20)); });
      return;
    }
    const T = targetLayer(); if (!T) return; const before = A.snapshot();
    if (!prompt && mode === 'fill') { await aiRun('Заливка с учётом содержимого', async () => { await contentAwareFill(T.get(), d.sel); T.L.touch(); A.commit('Генеративная заливка', before); }); return; }
    if (!prompt) { A.toast('Введите описание'); return false; }
    await aiRun('Генерация', async () => {
      const b = selBounds(d); const L = d.addLayer('ИИ: ' + prompt.slice(0, 20)); L.parent = T.L.parent;
      const base = composite(d); ctx2d(L.canvas).drawImage(base, 0, 0); await generativeFill(L.canvas, d.sel, b, (mode === 'face' ? 'close-up portrait, ' : mode === 'clothes' ? 'clothing, ' : '') + prompt);
      const lx = ctx2d(L.canvas); lx.globalCompositeOperation = 'destination-in'; lx.filter = 'blur(3px)'; lx.drawImage(d.sel, 0, 0); lx.filter = 'none'; L.touch(); A.commit(titles[mode], before); A.layersChanged();
    });
  }, { okText: mode === 'gen' ? 'Создать' : 'Сгенерировать' });
}
// upscale the whole document by k (layers, masks, text, shapes, selection); returns the real factor used
function upscaleDoc(k, det = 70, enhance = true) {
  const d = A.doc, max = UPSCALE_MAX_PX(), lim = Math.sqrt(max / (d.w * d.h));
  const kk = Math.min(k, lim); if (kk <= 1.01) throw new Error(`Фото уже большое (${d.w}×${d.h}) — дальше увеличивать не хватит памяти устройства`);
  const W = Math.round(d.w * kk), Hh = Math.round(d.h * kk);
  for (const L of d.layers) { if (L.type === 'raster') { const u = upscale(L.canvas, kk, det, enhance), n = mkCanvas(W, Hh); ctx2d(n).drawImage(u, 0, 0, W, Hh); L.canvas = n; } else { const n = mkCanvas(W, Hh), x = ctx2d(n); x.imageSmoothingQuality = 'high'; x.drawImage(L.canvas, 0, 0, W, Hh); L.canvas = n; } if (L.mask) { const n = mkCanvas(W, Hh); ctx2d(n).drawImage(L.mask, 0, 0, W, Hh); L.mask = n; } if (L.text) { L.text.x *= kk; L.text.y *= kk; L.text.size *= kk; } if (L.shape) { L.shape.x *= kk; L.shape.y *= kk; L.shape.w *= kk; L.shape.h *= kk; L.shape.sw *= kk; } L.smart = null; L.touch(); }
  if (d.sel) { const n = mkCanvas(W, Hh); ctx2d(n).drawImage(d.sel, 0, 0, W, Hh); d.sel = n; }
  d.w = W; d.h = Hh; selChanged(d);
  return { k: kk, W, H: Hh, capped: kk < k - 0.01 };
}
function upscaleMsg(r, k0) { return `Увеличено ×${Math.round(r.k * 10) / 10}: ${r.W}×${r.H}` + (r.capped ? ` (×${k0} не поместится в память устройства — сделал максимум)` : ''); }
function upscaleDialog() {
  const d = A.doc;
  dialog('Увеличение разрешения', `<div class="drow"><label>Масштаб</label><select class="s"><option value="2">×2</option><option value="3">×3</option><option value="4">×4</option><option value="4k">До 4K (3840 по длинной стороне)</option><option value="8k">До 8K (7680 по длинной стороне)</option></select></div><div class="drow"><label>Детализация</label><input type="range" class="dt" min="0" max="150" value="70"></div><label class="drow"><input type="checkbox" class="en" checked> Улучшить качество (шум, резкость, цвет)</label><p class="muted">Сейчас: ${d.w}×${d.h}. Обработка на устройстве, без интернета.</p>`, dd => {
    const s = dd.querySelector('.s').value, long = Math.max(d.w, d.h), k = s === '4k' ? 3840 / long : s === '8k' ? 7680 / long : +s, det = +dd.querySelector('.dt').value, en = dd.querySelector('.en').checked;
    if (k <= 1) { A.toast('Изображение уже больше этого размера'); return false; }
    const before = A.snapshot();
    aiRun('Увеличение разрешения', async () => { const r = upscaleDoc(k, det, en); A.commit('Увеличение разрешения ×' + (Math.round(r.k * 10) / 10), before); A.fit(); A.toast(upscaleMsg(r, Math.round(k * 10) / 10), 4000); });
  });
}
export function contextMenu(e) {
  const d = A.doc, items = [];
  if (d.sel) items.push(['Отменить выделение', () => cmd('deselect')], ['Инвертировать выделение', () => cmd('invertSel')], ['Растушевать…', () => modifySel('feather')], ['Удалить объект (ИИ)', () => cmd('aiRemove')], ['Генеративная заливка…', () => genDialog('fill')], ['Скопировать на новый слой', () => cmd('layerViaCopy')], ['Вырезать на новый слой', () => cmd('layerViaCut')], ['Выполнить заливку…', fillDialog], ['Выполнить обводку…', strokeDialog], '-');
  items.push(['Вставить', paste], ['Свободное трансформирование', () => cmd('transform')], ['Стиль слоя…', layerStyleDialog], '-', ['Выделить всё', () => cmd('selectAll')], ['Выделить предмет (ИИ)', () => cmd('selectSubject')]);
  openMenu(items, e.clientX, e.clientY);
}

// all commands
export function cmd(c) {
  logAction('Команда: ' + c);
  const d = A.doc; const L = d && d.act;
  const NEED_DOC = !['new', 'open', 'aiGenerate', 'aiSettings', 'shortcuts', 'about', 'uiFont', 'loadFont', 'resetLayout', 'theme', 'fullscreen'].includes(c);
  if (NEED_DOC && !need()) return;
  const before = () => A.snapshot();
  switch (c) {
    case 'new': return newDocDialog();
    case 'open': return $('#fileIn').click();
    case 'place': UI_place(); return;
    case 'save': return saveProj();
    case 'export': return exportDialog();
    case 'quickPng': exportImage(d, 'png').then(b => download(b, d.name + '.png')); return;
    case 'quickJpg': exportImage(d, 'jpg', .92).then(b => download(b, d.name + '.jpg')); return;
    case 'savePsd': A.busy('Сохранение PSD…'); exportImage(d, 'psd').then(b => { download(b, d.name + '.psd'); d.dirty = false; A.tabs(); }).catch(e => A.toast(e.message)).finally(() => A.busy(null)); return;
    case 'close': return A.closeDoc(d);
    case 'dupDoc': { saveProject(d).then(b => b.arrayBuffer()).then(buf => import('./io.js').then(m => m.openProject(buf))).then(nd => { nd.name = d.name + ' копия'; A.addDoc(nd); }); return; }
    case 'undo': return A.undo(); case 'redo': return A.redo();
    case 'cut': return copy(false, true); case 'copy': return copy(false); case 'copyMerged': return copy(true); case 'paste': return paste();
    case 'clear': { if (!L || L.type !== 'raster') return; const b = before(), x = ctx2d(L.editMask && L.mask ? L.mask : L.canvas); if (d.sel) { x.globalCompositeOperation = 'destination-out'; x.drawImage(d.sel, 0, 0); x.globalCompositeOperation = 'source-over'; } else x.clearRect(0, 0, d.w, d.h); L.touch(); A.commit('Очистить', b); return; }
    case 'fill': return fillDialog(); case 'stroke': return strokeDialog();
    case 'fillFG': case 'fillBG': { const T = targetLayer(); if (!T) return; const b = before(), x = ctx2d(T.get()), t = mkCanvas(d.w, d.h), tx = ctx2d(t); tx.fillStyle = c === 'fillFG' ? A.fg : A.bg; tx.fillRect(0, 0, d.w, d.h); if (d.sel) { tx.globalCompositeOperation = 'destination-in'; tx.drawImage(d.sel, 0, 0); } x.globalCompositeOperation = T.L.lockAlpha ? 'source-atop' : 'source-over'; x.drawImage(t, 0, 0); x.globalCompositeOperation = 'source-over'; T.L.touch(); A.commit('Заливка', b); return; }
    case 'transform': return startTransform();
    case 'flipLayerH': case 'flipLayerV': case 'rotLayer90': case 'rotLayer180': { if (!L || L.type === 'adjust' || L.type === 'group') return; const b = before(); if (!L.smart) toSmart(L); const t = L.smart.t; if (c === 'flipLayerH') t.sx = -t.sx; else if (c === 'flipLayerV') t.sy = -t.sy; else t.rot += c === 'rotLayer90' ? Math.PI / 2 : Math.PI; renderSmart(L); A.commit('Трансформирование', b); return; }
    case 'newLayer': { const b = before(); d.addLayer(); A.commit('Новый слой', b); return A.layersChanged(); }
    case 'newGroup': { const b = before(); const G = d.addLayer('Группа ' + (d.layers.filter(l => l.type === 'group').length + 1), 'group'); A.commit('Новая группа', b); return A.layersChanged(); }
    case 'groupLayers': { if (!L) return; const b = before(); const idx = d.layers.indexOf(L); const G = new Layer(d, 'Группа', 'group'); G.parent = L.parent; d.layers.splice(idx + 1, 0, G); L.parent = G.id; d.active = G.id; A.commit('Сгруппировать', b); return A.layersChanged(); }
    case 'ungroup': { if (!L || L.type !== 'group') return; const b = before(); for (const x of d.layers) if (x.parent === L.id) x.parent = L.parent; d.layers.splice(d.layers.indexOf(L), 1); d.active = d.layers.length ? d.layers[d.layers.length - 1].id : null; A.commit('Разгруппировать', b); return A.layersChanged(); }
    case 'dupLayer': { if (!L) return; const b = before(), N = new Layer(d, L.name + ' копия', L.type); Object.assign(N, JSON.parse(JSON.stringify({ visible: L.visible, opacity: L.opacity, fill: L.fill, blend: L.blend, style: L.style, text: L.text, shape: L.shape, adjust: L.adjust, vmask: L.vmask, clip: L.clip, parent: L.parent }))); N.canvas = cloneCanvas(L.canvas); if (L.mask) N.mask = cloneCanvas(L.mask); if (L.smart) N.smart = { src: L.smart.src, t: { ...L.smart.t } }; d.layers.splice(d.layers.indexOf(L) + 1, 0, N); d.active = N.id; A.commit('Дубликат слоя', b); return A.layersChanged(); }
    case 'delLayer': { if (!L) return; const b = before(); const kill = [L, ...d.layers.filter(x => isDescOf(d, x, L))]; const i = d.layers.indexOf(L); d.layers = d.layers.filter(x => !kill.includes(x)); const n = d.layers[Math.min(i, d.layers.length - 1)]; d.active = n ? n.id : null; A.commit('Удалить слой', b); return A.layersChanged(); }
    case 'layerViaCopy': case 'layerViaCut': { if (!L || L.type !== 'raster') return; const b = before(), N = new Layer(d, c === 'layerViaCut' ? 'Вырезанный слой' : 'Слой (копия)', 'raster'); N.parent = L.parent; const x = ctx2d(N.canvas); x.drawImage(L.canvas, 0, 0); if (d.sel) { x.globalCompositeOperation = 'destination-in'; x.drawImage(d.sel, 0, 0); if (c === 'layerViaCut') { const lx = ctx2d(L.canvas); lx.globalCompositeOperation = 'destination-out'; lx.drawImage(d.sel, 0, 0); lx.globalCompositeOperation = 'source-over'; L.touch(); } } d.layers.splice(d.layers.indexOf(L) + 1, 0, N); d.active = N.id; A.commit(c === 'layerViaCut' ? 'Вырезать на новый слой' : 'Скопировать на новый слой', b); return A.layersChanged(); }
    case 'mergeDown': { if (!L) return; const sib = d.layers.filter(x => x.parent === L.parent), i = sib.indexOf(L); const below = sib[i - 1]; if (!below) return A.toast('Нет слоя ниже'); const b = before();
      const tmp = new Doc(d.w, d.h); tmp.layers = [below, L].map(x => Object.assign(Object.create(Object.getPrototypeOf(x)), x, { parent: null })); const merged = composite(tmp); rasterize(below); below.canvas = merged; below.mask = null; below.style = {}; below.blend = 'normal'; below.opacity = 1; below.fill = 1; below.smart = null; below.type = 'raster'; below.touch();
      d.layers.splice(d.layers.indexOf(L), 1); d.active = below.id; A.commit('Объединить с предыдущим', b); return A.layersChanged(); }
    case 'mergeVisible': case 'flatten': { const b = before(), c2 = composite(d), N = new Layer(d, c === 'flatten' ? 'Фон' : 'Объединённые', 'raster'); const x = ctx2d(N.canvas); if (c === 'flatten') { x.fillStyle = '#fff'; x.fillRect(0, 0, d.w, d.h); } x.drawImage(c2, 0, 0); d.layers = c === 'flatten' ? [N] : [...d.layers.filter(l => !d.isVisible(l)), N]; d.active = N.id; A.commit(c === 'flatten' ? 'Выполнить сведение' : 'Объединить видимые', b); return A.layersChanged(); }
    case 'stampVisible': { const b = before(), N = d.addLayer('Отпечаток'); N.parent = null; ctx2d(N.canvas).drawImage(composite(d), 0, 0); A.commit('Отпечаток видимых', b); return A.layersChanged(); }
    case 'rasterize': { if (!L) return; const b = before(); rasterize(L); A.commit('Растрировать', b); return A.layersChanged(); }
    case 'smart': { if (!L || L.type === 'adjust' || L.type === 'group') return; const b = before(); toSmart(L); A.commit('Преобразовать в смарт-объект', b); return A.layersChanged(); }
    case 'addMask': case 'maskHideAll': case 'maskFromSel': { if (!L) return; const b = before(); L.mask = mkCanvas(d.w, d.h); const x = ctx2d(L.mask); if (c === 'maskHideAll') { } else if (d.sel && c !== 'maskHideAll') x.drawImage(d.sel, 0, 0); else { x.fillStyle = '#fff'; x.fillRect(0, 0, d.w, d.h); } L.maskOn = true; L.editMask = true; L.touch(); A.commit('Маска слоя', b); return A.layersChanged(); }
    case 'delMask': { if (!L || !L.mask) return; const b = before(); L.mask = null; L.editMask = false; L.touch(); A.commit('Удалить маску', b); return A.layersChanged(); }
    case 'applyMask': { if (!L || !L.mask || L.type !== 'raster') return; const b = before(); const x = ctx2d(L.canvas); x.globalCompositeOperation = 'destination-in'; x.drawImage(L.mask, 0, 0); x.globalCompositeOperation = 'source-over'; L.mask = null; L.editMask = false; L.touch(); A.commit('Применить маску', b); return A.layersChanged(); }
    case 'invertMask': { if (!L || !L.mask) return; const b = before(); const n = mkCanvas(d.w, d.h), x = ctx2d(n); x.fillStyle = '#fff'; x.fillRect(0, 0, d.w, d.h); x.globalCompositeOperation = 'destination-out'; x.drawImage(L.mask, 0, 0); L.mask = n; L.touch(); A.commit('Инвертировать маску', b); return A.layersChanged(); }
    case 'clip': { if (!L) return; const b = before(); L.clip = !L.clip; L.touch(); A.commit(L.clip ? 'Создать обтравочную маску' : 'Отменить обтравочную маску', b); return A.layersChanged(); }
    case 'layerStyle': return layerStyleDialog();
    case 'clearStyle': { if (!L) return; const b = before(); L.style = {}; L.touch(); A.commit('Очистить стиль', b); return A.layersChanged(); }
    case 'up': case 'down': case 'top': case 'bottom': { if (!L) return; const b = before(); const i = d.layers.indexOf(L); d.layers.splice(i, 1); const sib = d.layers.filter(x => x.parent === L.parent); let j;
      if (c === 'top') j = d.layers.indexOf(sib[sib.length - 1]) + 1; else if (c === 'bottom') j = d.layers.indexOf(sib[0]); else { const s2 = d.layers.slice(); const after = c === 'up' ? s2.slice(i).find(x => x.parent === L.parent) : s2.slice(0, i).reverse().find(x => x.parent === L.parent); j = after ? d.layers.indexOf(after) + (c === 'up' ? 1 : 0) : i; }
      d.layers.splice(Math.max(0, j), 0, L); A.commit('Порядок слоёв', b); return A.layersChanged(); }
    case 'lockLayer': { if (!L) return; L.locked = !L.locked; return refreshPanels(); }
    case 'fillLayerColor': { const b = before(); const N = d.addLayer('Цветовая заливка', 'shape'); N.shape = { kind: 'rect', x: 0, y: 0, w: d.w, h: d.h, fill: A.fg, stroke: 'none', sw: 0 }; if (d.sel) N.mask = cloneCanvas(d.sel); A.commit('Слой-заливка', b); return A.layersChanged(); }
    case 'fillLayerGrad': { const b = before(); const N = d.addLayer('Градиентная заливка'); const x = ctx2d(N.canvas), g = x.createLinearGradient(0, 0, 0, d.h); g.addColorStop(0, A.fg); g.addColorStop(1, A.bg); x.fillStyle = g; x.fillRect(0, 0, d.w, d.h); if (d.sel) N.mask = cloneCanvas(d.sel); A.commit('Слой-заливка', b); return A.layersChanged(); }
    case 'selectAll': { const b = before(); applySelOp(d, x => x.fillRect(0, 0, d.w, d.h), 'new'); return A.commit('Выделить всё', b); }
    case 'deselect': { if (!d.sel) return; const b = before(); d._lastSel = d.sel; d.sel = null; selChanged(d); return A.commit('Отменить выделение', b); }
    case 'reselect': { if (!d._lastSel) return; const b = before(); d.sel = d._lastSel; selChanged(d); return A.commit('Выделить снова', b); }
    case 'invertSel': { const b = before(); const n = mkCanvas(d.w, d.h), x = ctx2d(n); x.fillRect(0, 0, d.w, d.h); if (d.sel) { x.globalCompositeOperation = 'destination-out'; x.drawImage(d.sel, 0, 0); } d.sel = n; selChanged(d); return A.commit('Инверсия выделения', b); }
    case 'selLayer': { if (!L) return; const b = before(); const n = mkCanvas(d.w, d.h); ctx2d(n).drawImage(layerPix(d, L), 0, 0); d.sel = n; selChanged(d); return A.commit('Выделить пиксели слоя', b); }
    case 'grow': case 'similar': { if (!d.sel) return; const b = before(), im = ctx2d(composite(d)).getImageData(0, 0, d.w, d.h), sb = ctx2d(d.sel).getImageData(0, 0, d.w, d.h).data; let k = -1; for (let i = 0; i < d.w * d.h; i++) if (sb[i * 4 + 3] > 200) { k = i; break; } if (k < 0) return; const m = floodMask(im, k % d.w, (k / d.w) | 0, A.opts.tol, c === 'grow'); applySelOp(d, x => x.drawImage(maskToCanvas(m, d.w, d.h, true), 0, 0), 'add'); return A.commit(c === 'grow' ? 'Смежные пиксели' : 'Подобные оттенки', b); }
    case 'feather': return modifySel('feather'); case 'expand': return modifySel('expand'); case 'contract': return modifySel('contract'); case 'border': return modifySel('border'); case 'smoothSel': return modifySel('smooth');
    case 'colorRange': return colorRangeDialog();
    case 'selectSubject': return selectSubject();
    case 'quickMask': return toggleQuickMask();
    case 'saveSel': { if (!d.sel) return; d.savedSel = cloneCanvas(d.sel); return A.toast('Выделение сохранено'); }
    case 'loadSel': { if (!d.savedSel) return A.toast('Нет сохранённого выделения'); const b = before(); d.sel = cloneCanvas(d.savedSel); selChanged(d); return A.commit('Загрузить выделение', b); }
    case 'imageSize': return imageSizeDialog(); case 'canvasSize': return canvasSizeDialog();
    case 'rot90': return rotateCanvas(90); case 'rot270': return rotateCanvas(-90); case 'rot180': return rotateCanvas(180);
    case 'rotArb': prompt('Угол поворота (°, по часовой)', '15').then(v => { if (v != null && !isNaN(+v)) rotateCanvas(+v); }); return;
    case 'flipH': return rotateCanvas(0, 'h'); case 'flipV': return rotateCanvas(0, 'v');
    case 'cropSel': { const b2 = selBounds(d); if (!b2) return A.toast('Нет выделения'); return A.cropTo(b2.x, b2.y, b2.w, b2.h); }
    case 'trim': { const b2 = layerBounds(d, { type: 'raster', canvas: composite(d) }); if (b2) A.cropTo(b2.x, b2.y, b2.w, b2.h); return; }
    case 'modeGray': { const b = before(); for (const l of d.layers) if (l.type === 'raster') { const x = ctx2d(l.canvas), im = x.getImageData(0, 0, d.w, d.h); runAdjust('desaturate', im, {}); x.putImageData(im, 0, 0); l.touch(); } d.mode = 'Grayscale'; return A.commit('Градации серого', b); }
    case 'proof': A.view.proof = !A.view.proof; A._compDirty = true; A.redraw(); saveView(); return A.toast(A.view.proof ? 'Цветопроба CMYK включена (приблизительная печать)' : 'Цветопроба выключена');
    case 'autoTone': case 'autoContrast': case 'autoColor': { const T = targetLayer(); if (!T) return; const b = before(), o = cloneCanvas(T.get()), x = ctx2d(o), im = x.getImageData(0, 0, d.w, d.h); runAdjust(c === 'autoContrast' ? 'equalize' : 'autoLevels', im, {}); if (c === 'autoColor') runAdjust('vibrance', im, { v: 15, s: 0 }); x.putImageData(im, 0, 0); T.set(withSel(T.get(), o)); return A.commit({ autoTone: 'Автотон', autoContrast: 'Автоконтраст', autoColor: 'Автоматическая цветовая коррекция' }[c], b); }
    case 'lastFilter': { const lf = JSON.parse(localStorage.getItem('ps9_last_fx') || 'null'); if (!lf) return A.toast('Фильтры ещё не применялись'); const T = targetLayer(); if (!T) return; const b = before(), o = cloneCanvas(T.get()); let r; if (lf.REG === 'fx') r = FX[lf.kind].fn(o, lf.p, d); else { r = cloneCanvas(o); const x = ctx2d(r), im = x.getImageData(0, 0, d.w, d.h); runAdjust(lf.kind, im, lf.p); x.putImageData(im, 0, 0); } T.set(withSel(o, r)); return A.commit('Повторить фильтр', b); }
    case 'liquify': A.setTool('liquify'); return A.toast('Пластика: ведите кистью, чтобы деформировать изображение');
    case 'aiRemove': { if (!d.sel) return A.toast('Выделите объект (лассо или кистью быстрого выделения) и нажмите снова'); const T = targetLayer(); if (!T) return; const b = before(); return aiRun('Удаление объекта', async () => { const m = mkCanvas(d.w, d.h), mx = ctx2d(m); for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; mx.drawImage(d.sel, Math.cos(a) * 3, Math.sin(a) * 3); } await contentAwareFill(T.get(), m, f => A.busy('Удаление объекта… ' + Math.round(f * 100) + '%')); T.L.touch(); d.sel = null; selChanged(d); A.commit('Удаление объекта', b); }); }
    case 'aiWatermark': {
      if (!d.sel) { A.setTool('watermark'); return A.toast('Обведите водяной знак рамкой — он исчезнет. Можно обводить несколько раз', 4500); }
      const T = targetLayer(); if (!T) return; const bb = selBounds(d); if (!bb) return; const b = before();
      return aiRun('Убрать водяной знак', async () => { const msg = await removeWatermark(T.get(), [bb], A.opts.wmPrecise !== false, f => A.busy('Убираю водяной знак… ' + Math.round(f * 100) + '%')); T.L.touch(); d.sel = null; selChanged(d); A.commit('Убрать водяной знак', b); A.toast(msg, 3000); });
    }
    case 'aiFill': return genDialog('fill'); case 'aiClothes': return genDialog('clothes'); case 'aiFace': return genDialog('face'); case 'aiGenerate': return genDialog('gen');
    case 'aiRemoveBg': return removeBg(null); case 'aiReplaceBg': return replaceBgDialog();
    case 'aiEnhance': return pixelOp('Улучшение фото', o => autoEnhance(o));
    case 'aiQuality2': return pixelOp('Улучшение качества ×2', o => enhanceQuality(o, 2));
    case 'aiQuality4': return pixelOp('Улучшение качества ×4', o => enhanceQuality(o, 4));
    case 'aiUpscale': return upscaleDialog();
    case 'aiRestore': return liveDialogRestore();
    case 'aiSkin': return liveSimple('Ретушь кожи', [['a', 'Сила сглаживания', 0, 100, 55]], (o, p) => skinSmooth(o, p.a));
    case 'aiExpand': return canvasSizeDialog(true);
    case 'aiSettings': return aiSettings();
    case 'zoomIn': { const v = $('#view'); return A.zoomAt(1.25, v.clientWidth / 2, v.clientHeight / 2); }
    case 'zoomOut': { const v = $('#view'); return A.zoomAt(.8, v.clientWidth / 2, v.clientHeight / 2); }
    case 'zoomFit': return A.fit(); case 'zoom100': return A.zoom100();
    case 'rulers': A.view.rulers = !A.view.rulers; break; case 'grid': A.view.grid = !A.view.grid; break; case 'guides': A.view.guides = !A.view.guides; break; case 'snap': A.view.snap = !A.view.snap; break; case 'edges': A.view.edges = !A.view.edges; break;
    case 'gridSize': prompt('Шаг сетки, пикс.', String(A.view.gridSize)).then(v => { if (+v > 1) { A.view.gridSize = +v; saveView(); A.redraw(); } }); return;
    case 'newGuide': { const dd = dialog('Новая направляющая', `<div class="drow"><label>Ориентация</label><select class="o"><option value="v">Вертикальная</option><option value="h">Горизонтальная</option></select></div><div class="drow"><label>Положение, пикс.</label><input type="number" class="p" value="${Math.round(d.w / 2)}"></div>`, x => { d.guides.push({ v: x.querySelector('.o').value === 'v', p: +x.querySelector('.p').value }); A.view.guides = true; A.redraw(); }); return; }
    case 'clearGuides': d.guides = []; break;
    case 'theme': return setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    case 'fullscreen': if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => { }); return;
    case 'resetLayout': localStorage.removeItem('ps9_layout'); buildDock(); return refreshPanels();
    case 'uiFont': return uiFontDialog(); case 'loadFont': return loadFontFile(false);
    case 'shortcuts': return shortcutsDialog(); case 'about': return aboutDialog();
    case 'pathSel': case 'pathShape': case 'pathStroke': case 'pathVMask': case 'pathClear': return pathCmd(c);
    default: if (c.startsWith('adj:')) return adjustDialog(c.slice(4)); if (c.startsWith('fx:')) return fxDialog(c.slice(3)); if (c.startsWith('adjL:')) return newAdjustLayer(c.slice(5)); console.warn('cmd?', c);
  }
  saveView(); A.redraw(); refreshPanels();
}
function saveView() { localStorage.setItem('ps9_view', JSON.stringify(A.view)); }
export const placeState = { on: false };
function UI_place() { placeState.on = true; $('#fileIn').click(); }
function pathCmd(c) {
  const d = A.doc, P = d.path; if (!P || P.pts.length < 2) return A.toast('Сначала нарисуйте контур инструментом «Перо»');
  const b = A.snapshot();
  if (c === 'pathClear') { d.path = null; A.redraw(); return; }
  if (c === 'pathSel') { applySelOp(d, x => { x.beginPath(); pathToCanvasPath(x, { ...P, closed: true }); x.fill(); }, A.opts.selMode); A.commit('Выделение из контура', b); }
  if (c === 'pathShape') { const L = d.addLayer('Фигура (контур)', 'shape'); L.shape = { kind: 'path', path: JSON.parse(JSON.stringify(P)), x: 0, y: 0, w: 0, h: 0, fill: P.closed ? A.fg : 'none', stroke: P.closed ? 'none' : A.fg, sw: P.closed ? 0 : 4 }; L.touch(); d.path = null; A.commit('Фигура из контура', b); A.layersChanged(); }
  if (c === 'pathStroke') { const T = targetLayer(); if (!T) return; const x = ctx2d(T.get()); x.strokeStyle = A.fg; x.lineWidth = Math.max(1, A.opts.size / 4); x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath(); pathToCanvasPath(x, P); x.stroke(); T.L.touch(); A.commit('Обводка контура', b); }
  if (c === 'pathVMask') { const L = d.act; if (!L) return; L.vmask = JSON.parse(JSON.stringify({ ...P, closed: true })); L.touch(); d.path = null; A.commit('Векторная маска', b); A.layersChanged(); }
}
function liveSimple(title, params, fn) { const REG = { _x: { ru: title, params } }; liveDialog(title, '_x', REG, (s, p) => fn(s, p), { p: Object.fromEntries(params.map(p => [p[0], p[4]])) }); }
function liveDialogRestore() { liveSimple('Восстановление старой фотографии', [['denoise', 'Шумоподавление', 0, 100, 40], ['sharp', 'Резкость', 0, 200, 80], ['color', 'Оживить цвета', 'bool', true]], (o, p) => restorePhoto(o, p)); }

// ---------- fonts ----------
async function loadUIFont() { const f = await kvGet('uifont'); if (f) applyUIFont(f.name, f.buf); }
async function applyUIFont(name, buf) { try { const ff = new FontFace('PS9UI', buf); await ff.load(); document.fonts.add(ff); document.documentElement.style.setProperty('--ui-font', `"PS9UI", system-ui, sans-serif`); } catch (e) { A.toast('Шрифт не загрузился: ' + e.message); } }
async function loadUserFonts() { const list = (await kvGet('fonts')) || []; for (const f of list) { try { const ff = new FontFace(f.name, f.buf); await ff.load(); document.fonts.add(ff); userFonts.push(f.name); } catch (e) { } } }
function loadFontFile(forUI) {
  const i = h('<input type="file" accept=".ttf,.otf,.woff,.woff2">'); i.onchange = async () => { const f = i.files[0]; if (!f) return; const buf = await f.arrayBuffer(), name = f.name.replace(/\.[^.]+$/, '');
    if (forUI) { await kvSet('uifont', { name, buf }); applyUIFont(name, buf); A.toast('Шрифт интерфейса: ' + name); }
    else { const ff = new FontFace(name, buf); await ff.load(); document.fonts.add(ff); userFonts.push(name); const list = (await kvGet('fonts')) || []; list.push({ name, buf }); await kvSet('fonts', list); A.opts.font = name; A.toast('Шрифт добавлен: ' + name); buildOptions(); refreshPanels(); } };
  i.click();
}
function uiFontDialog() { dialog('Шрифт интерфейса', `<p>Загрузите свой фирменный шрифт (TTF, OTF, WOFF, WOFF2) — он будет использоваться во всех меню, кнопках, панелях и заголовках PhotoSiris9.</p>`, null, { left: '' }); const m = $('#modal .df'); m.prepend(btn('Сбросить', async () => { await kvSet('uifont', null); document.documentElement.style.removeProperty('--ui-font'); A.toast('Шрифт интерфейса сброшен'); })); m.prepend(btn('Загрузить шрифт…', () => loadFontFile(true))); }
function shortcutsDialog() {
  const K = [['Перемещение', 'V'], ['Выделение', 'M'], ['Лассо', 'L'], ['Палочка / быстрое / ИИ-выделение', 'W'], ['Рамка', 'C'], ['Пипетка', 'I'], ['Восстанавливающие кисти', 'J'], ['Кисть / карандаш', 'B'], ['Штамп', 'S'], ['Ластик', 'E'], ['Градиент / заливка', 'G'], ['Размытие / резкость / палец', 'R'], ['Осветлитель / затемнитель / губка / пластика', 'O'], ['Перо', 'P'], ['Текст', 'T'], ['Фигуры', 'U'], ['Рука', 'H или Пробел'], ['Масштаб', 'Z'], ['Следующий инструмент группы', 'Shift + клавиша'], ['Размер кисти', '[ ]'], ['Поменять цвета / по умолчанию', 'X / D'], ['Быстрая маска', 'Q'], ['Скрыть панели', 'Tab'],
    ['Новый документ / открыть', 'Ctrl+N / Ctrl+O'], ['Сохранить проект / экспорт', 'Ctrl+S / Ctrl+Shift+S'], ['Отменить / повторить', 'Ctrl+Z / Ctrl+Shift+Z'], ['Копировать / вырезать / вставить', 'Ctrl+C / X / V'], ['Свободное трансформирование', 'Ctrl+T'], ['Новый слой', 'Ctrl+Shift+N'], ['Дубликат / на новый слой', 'Ctrl+J'], ['Объединить с нижним', 'Ctrl+E'], ['Сгруппировать', 'Ctrl+G'], ['Обтравочная маска', 'Ctrl+Alt+G'], ['Выделить всё / снять / инверсия', 'Ctrl+A / Ctrl+D / Ctrl+Shift+I'], ['Уровни / Кривые / Тон-Насыщенность', 'Ctrl+L / M / U'], ['Цветовой баланс / Инверсия / Обесцветить', 'Ctrl+B / I / Shift+U'], ['Заливка основным / фоновым', 'Alt+Del / Ctrl+Del'], ['Заливка (диалог)', 'Shift+F5'], ['Масштаб + / − / вписать / 100%', 'Ctrl + / − / 0 / 1'], ['Линейки / сетка', 'Ctrl+R / Ctrl+\''], ['Удалить', 'Delete']];
  dialog('Горячие клавиши', `<div class="kbd">${K.map(([a, b]) => `<span>${a}</span><span>${b}</span>`).join('')}</div>`, null, { wide: true, cancelText: 'Закрыть' });
}
function aboutDialog() { dialog('О программе', `<div style="text-align:center"><img src="icon.svg" width="90"><h2 style="margin:6px 0">PhotoSiris9 <span class="muted">(PS9)</span></h2><p class="muted">Версия 1.0 · Профессиональный графический редактор</p><p>Слои, маски, режимы наложения, коррекции, фильтры, ИИ-инструменты, PSD.</p></div>`, null, { cancelText: 'Закрыть' }); }

// ================= menus =================
const S = (k, a) => [k, a]; // [label, action, shortcut]
const MENUS = [
  ['Файл', [['Создать…', () => cmd('new'), 'Ctrl+N'], ['Открыть…', () => cmd('open'), 'Ctrl+O'], ['Поместить (встроенный смарт-объект)…', () => cmd('place')], '-', ['Видеоредактор 🎬', () => A.video.open()], '-', ['Сохранить в облако ☁', () => A.cloud.save()], ['Мои проекты в облаке…', () => A.cloud.projects()], '-', ['Сохранить проект (.ps9)', () => cmd('save'), 'Ctrl+S'], ['Сохранить как PSD', () => cmd('savePsd')], ['Экспортировать как…', () => cmd('export'), 'Ctrl+Shift+S'], ['Быстрый экспорт PNG', () => cmd('quickPng')], ['Быстрый экспорт JPEG', () => cmd('quickJpg')], '-', ['Дублировать документ', () => cmd('dupDoc')], ['Закрыть', () => cmd('close'), 'Ctrl+W']]],
  ['Редактирование', [['Отменить', () => cmd('undo'), 'Ctrl+Z'], ['Повторить', () => cmd('redo'), 'Ctrl+Shift+Z'], '-', ['Вырезать', () => cmd('cut'), 'Ctrl+X'], ['Копировать', () => cmd('copy'), 'Ctrl+C'], ['Скопировать совмещённые данные', () => cmd('copyMerged'), 'Ctrl+Shift+C'], ['Вставить', () => cmd('paste'), 'Ctrl+V'], ['Очистить', () => cmd('clear'), 'Del'], '-', ['Выполнить заливку…', () => cmd('fill'), 'Shift+F5'], ['Выполнить обводку…', () => cmd('stroke')], ['Заливка с учётом содержимого', () => cmd('aiFill')], '-', ['Свободное трансформирование', () => cmd('transform'), 'Ctrl+T'],
    ['Трансформирование', [['Отразить по горизонтали', () => cmd('flipLayerH')], ['Отразить по вертикали', () => cmd('flipLayerV')], ['Повернуть на 90°', () => cmd('rotLayer90')], ['Повернуть на 180°', () => cmd('rotLayer180')]]], '-', ['Тема: тёмная / светлая', () => cmd('theme')], ['Горячие клавиши…', () => cmd('shortcuts')]]],
  ['Изображение', [['Режим', [['RGB', () => A.toast('Документ в режиме RGB')], ['Градации серого', () => cmd('modeGray')], ['Цветопроба CMYK (печать)', () => cmd('proof'), null, () => A.view.proof]]],
    ['Коррекция', Object.keys(ADJ).map(k => [ADJ[k].ru + '…', () => cmd('adj:' + k), { brightness: '', levels: 'Ctrl+L', curves: 'Ctrl+M', hueSat: 'Ctrl+U', colorBalance: 'Ctrl+B', invert: 'Ctrl+I', desaturate: 'Ctrl+Shift+U' }[k]])], '-',
    ['Автотон', () => cmd('autoTone'), 'Ctrl+Shift+L'], ['Автоконтраст', () => cmd('autoContrast')], ['Автоматическая цветовая коррекция', () => cmd('autoColor'), 'Ctrl+Shift+B'], '-',
    ['Размер изображения…', () => cmd('imageSize'), 'Ctrl+Alt+I'], ['Размер холста…', () => cmd('canvasSize'), 'Ctrl+Alt+C'], ['Вращение изображения', [['180°', () => cmd('rot180')], ['90° по часовой', () => cmd('rot90')], ['90° против часовой', () => cmd('rot270')], ['Произвольно…', () => cmd('rotArb')], '-', ['Отразить холст по горизонтали', () => cmd('flipH')], ['Отразить холст по вертикали', () => cmd('flipV')]]],
    ['Кадрировать по выделению', () => cmd('cropSel')], ['Тримминг (обрезать прозрачное)', () => cmd('trim')]]],
  ['Слои', [['Новый слой', () => cmd('newLayer'), 'Ctrl+Shift+N'], ['Новая группа', () => cmd('newGroup')], ['Дубликат слоя', () => cmd('dupLayer')], ['Удалить слой', () => cmd('delLayer')], '-', ['Новый корректирующий слой', () => adjMenuItems()], ['Новый слой-заливка', [['Цвет', () => cmd('fillLayerColor')], ['Градиент', () => cmd('fillLayerGrad')]]], ['Стиль слоя…', () => cmd('layerStyle')], ['Очистить стиль слоя', () => cmd('clearStyle')], '-',
    ['Слой-маска', [['Показать всё', () => cmd('addMask')], ['Скрыть всё', () => cmd('maskHideAll')], ['Из выделенной области', () => cmd('maskFromSel')], '-', ['Инвертировать маску', () => cmd('invertMask')], ['Применить маску', () => cmd('applyMask')], ['Удалить маску', () => cmd('delMask')]]], ['Векторная маска из контура', () => cmd('pathVMask')], ['Обтравочная маска', () => cmd('clip'), 'Ctrl+Alt+G'], '-',
    ['Смарт-объект', [['Преобразовать в смарт-объект', () => cmd('smart')], ['Растрировать', () => cmd('rasterize')]]], ['Растрировать', () => cmd('rasterize')], '-', ['Сгруппировать слои', () => cmd('groupLayers'), 'Ctrl+G'], ['Разгруппировать', () => cmd('ungroup'), 'Ctrl+Shift+G'],
    ['Упорядочить', [['На передний план', () => cmd('top'), 'Ctrl+Shift+]'], ['Переложить вперёд', () => cmd('up'), 'Ctrl+]'], ['Переложить назад', () => cmd('down'), 'Ctrl+['], ['На задний план', () => cmd('bottom'), 'Ctrl+Shift+[']]], ['Закрепить / открепить слой', () => cmd('lockLayer'), 'Ctrl+/'], '-',
    ['Скопировать на новый слой', () => cmd('layerViaCopy'), 'Ctrl+J'], ['Вырезать на новый слой', () => cmd('layerViaCut'), 'Ctrl+Shift+J'], ['Объединить с предыдущим', () => cmd('mergeDown'), 'Ctrl+E'], ['Объединить видимые', () => cmd('mergeVisible'), 'Ctrl+Shift+E'], ['Отпечаток видимых', () => cmd('stampVisible'), 'Ctrl+Alt+Shift+E'], ['Выполнить сведение', () => cmd('flatten')]]],
  ['Выделение', [['Всё', () => cmd('selectAll'), 'Ctrl+A'], ['Отменить выделение', () => cmd('deselect'), 'Ctrl+D'], ['Выделить снова', () => cmd('reselect'), 'Ctrl+Shift+D'], ['Инверсия', () => cmd('invertSel'), 'Ctrl+Shift+I'], '-', ['Предмет (ИИ)', () => cmd('selectSubject')], ['Цветовой диапазон…', () => cmd('colorRange')], ['Пиксели слоя', () => cmd('selLayer')], '-',
    ['Модификация', [['Граница…', () => cmd('border')], ['Сгладить…', () => cmd('smoothSel')], ['Расширить…', () => cmd('expand')], ['Сжать…', () => cmd('contract')], ['Растушевать…', () => cmd('feather'), 'Shift+F6']]], ['Смежные пиксели', () => cmd('grow')], ['Подобные оттенки', () => cmd('similar')], '-', ['Быстрая маска', () => cmd('quickMask'), 'Q'], ['Сохранить выделение', () => cmd('saveSel')], ['Загрузить выделение', () => cmd('loadSel')]]],
  ['Фильтр', () => { const g = {}; for (const k in FX) (g[FX[k].g] = g[FX[k].g] || []).push([FX[k].ru + '…', () => cmd('fx:' + k)]);
    return [['Последний фильтр', () => cmd('lastFilter'), 'Ctrl+Alt+F'], '-', ['Фильтр Camera Raw…', () => cmd('adj:cameraRaw'), 'Ctrl+Shift+A'], ['Пластика…', () => cmd('liquify'), 'Ctrl+Shift+X'], '-', ...Object.entries(g).map(([n, it]) => [n, it])]; }],
  ['ИИ', [['Убрать водяной знак', () => cmd('aiWatermark')], ['Удалить объект (по выделению)', () => cmd('aiRemove')], ['Генеративная заливка…', () => cmd('aiFill')], ['Удалить фон', () => cmd('aiRemoveBg')], ['Заменить фон…', () => cmd('aiReplaceBg')], ['Выделить человека / предмет', () => cmd('selectSubject')], '-', ['Улучшить фото (авто)', () => cmd('aiEnhance')], ['Улучшить качество ×2', () => cmd('aiQuality2')], ['Улучшить качество ×4', () => cmd('aiQuality4')], ['Увеличить разрешение (до 4K/8K)…', () => cmd('aiUpscale')], ['Восстановить старое фото…', () => cmd('aiRestore')], ['Ретушь кожи…', () => cmd('aiSkin')], '-', ['Замена одежды…', () => cmd('aiClothes')], ['Изменить выражение лица…', () => cmd('aiFace')], ['Расширить изображение…', () => cmd('aiExpand')], ['Создать изображение по тексту…', () => cmd('aiGenerate')], '-', ['Помощник ИИ…', () => A.openAssistant && A.openAssistant()], ['Настройки ИИ…', () => cmd('aiSettings')]]],
  ['Просмотр', [['Увеличить', () => cmd('zoomIn'), 'Ctrl++'], ['Уменьшить', () => cmd('zoomOut'), 'Ctrl+−'], ['Показать во весь экран', () => cmd('zoomFit'), 'Ctrl+0'], ['100%', () => cmd('zoom100'), 'Ctrl+1'], '-', ['Линейки', () => cmd('rulers'), 'Ctrl+R', () => A.view.rulers], ['Сетка', () => cmd('grid'), "Ctrl+'", () => A.view.grid], ['Шаг сетки…', () => cmd('gridSize')], ['Направляющие', () => cmd('guides'), 'Ctrl+;', () => A.view.guides], ['Новая направляющая…', () => cmd('newGuide')], ['Удалить направляющие', () => cmd('clearGuides')], ['Привязка', () => cmd('snap'), 'Shift+Ctrl+;', () => A.view.snap], ['Края выделения', () => cmd('edges'), 'Ctrl+H', () => A.view.edges], '-', ['Цветопроба CMYK', () => cmd('proof'), 'Ctrl+Y', () => A.view.proof], ['Полноэкранный режим', () => cmd('fullscreen'), 'F11']]],
  ['Окно', () => [...PANEL_DEFS.map(([id, n]) => [n, () => { const s = layoutState(); s.hidden[id] = !s.hidden[id]; s.collapsed[id] = false; saveLayout(s); buildDock(); refreshPanels(); }, null, () => !layoutState().hidden[id]]), '-', ['Мобильный интерфейс', () => A.setMobileUI && A.setMobileUI(true)], ['Сбросить рабочую среду', () => cmd('resetLayout')], ['Шрифт интерфейса…', () => cmd('uiFont')], ['Добавить шрифт для текста…', () => cmd('loadFont')], ['Тёмная / светлая тема', () => cmd('theme')]]],
  ['Справка', [['Отчёт об ошибках…', () => showReport(download)], '-', ['Горячие клавиши', () => cmd('shortcuts')], ['О программе PhotoSiris9', () => cmd('about')]]],
];
function buildMenubar() {
  const mb = $('#menubar'); mb.innerHTML = '';
  for (const [name, items] of MENUS) {
    const t = h(`<div class="mtop">${name}</div>`);
    const open = () => { closeMenus(); t.classList.add('open'); const r = t.getBoundingClientRect(); openMenu(typeof items === 'function' ? items() : items, r.left, r.bottom + 2, t); };
    t.onpointerdown = e => { e.preventDefault(); if (t.classList.contains('open')) closeMenus(); else open(); };
    t.onpointerenter = () => { if (document.querySelector('.mtop.open') && !t.classList.contains('open')) open(); };
    mb.appendChild(t);
  }
}
function closeMenus() { document.querySelectorAll('.menu').forEach(m => m.remove()); document.querySelectorAll('.mtop.open').forEach(m => m.classList.remove('open')); }
function openMenu(items, x, y, owner, level = 0) {
  document.querySelectorAll('.menu').forEach(m => { if (+m.dataset.level >= level) m.remove(); });
  if (typeof items === 'function') items = items();
  const m = h(`<div class="menu" data-level="${level}"></div>`);
  for (const it of items) {
    if (it === '-') { m.appendChild(h('<div class="msep"></div>')); continue; }
    const [label, act, key, checked] = it; const sub = Array.isArray(act) || (typeof act === 'function' && label === 'Новый корректирующий слой');
    const el = h(`<div class="mi"><span class="ck">${checked && checked() ? '✓' : ''}</span><span>${label}</span>${sub ? '<span class="ar">▸</span>' : key ? `<span class="k">${key}</span>` : ''}</div>`);
    if (sub) { const subItems = Array.isArray(act) ? act : act(); el.onpointerenter = () => { const r = el.getBoundingClientRect(); openMenu(subItems, r.right - 2, r.top - 5, owner, level + 1); }; el.onclick = el.onpointerenter; }
    else { el.onpointerenter = () => document.querySelectorAll('.menu').forEach(mm => { if (+mm.dataset.level > level) mm.remove(); }); el.onclick = () => { closeMenus(); act(); }; }
    m.appendChild(el);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect(); if (r.right > innerWidth) m.style.left = Math.max(0, (level ? x - r.width - 230 : innerWidth - r.width - 4)) + 'px'; else m.style.left = x + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
}

// ================= shortcuts =================
export function shortcut(e) {
  const C = e.ctrlKey || e.metaKey, Sh = e.shiftKey, Al = e.altKey, k = e.key.toLowerCase();
  const map = [
    [C && !Sh && k === 'n', 'new'], [C && Sh && k === 'n', 'newLayer'], [C && k === 'o', 'open'], [C && !Sh && k === 's', 'save'], [C && Sh && k === 's', 'export'], [C && k === 'w', 'close'],
    [C && !Sh && k === 'z', 'undo'], [C && Sh && k === 'z', 'redo'], [C && k === 'y' && !Sh, 'redo'],
    [C && !Sh && k === 'x', 'cut'], [C && !Sh && k === 'c', 'copy'], [C && Sh && k === 'c', 'copyMerged'], [C && !Sh && k === 'v', 'paste'],
    [C && k === 't', 'transform'], [C && !Sh && k === 'j', 'layerViaCopy'], [C && Sh && k === 'j', 'layerViaCut'], [C && !Sh && k === 'e', 'mergeDown'], [C && Sh && !Al && k === 'e', 'mergeVisible'], [C && Sh && Al && k === 'e', 'stampVisible'],
    [C && !Sh && !Al && k === 'g', 'groupLayers'], [C && Sh && k === 'g', 'ungroup'], [C && Al && k === 'g', 'clip'],
    [C && !Sh && k === 'a', 'selectAll'], [C && !Sh && k === 'd', 'deselect'], [C && Sh && k === 'd', 'reselect'], [C && Sh && k === 'i', 'invertSel'],
    [C && !Sh && k === 'l', 'adj:levels'], [C && Sh && k === 'l', 'autoTone'], [C && !Sh && k === 'm', 'adj:curves'], [C && !Sh && k === 'u', 'adj:hueSat'], [C && Sh && k === 'u', 'adj:desaturate'], [C && !Sh && !Al && k === 'b', 'adj:colorBalance'], [C && Sh && k === 'b', 'autoColor'], [C && !Sh && !Al && k === 'i', 'adj:invert'],
    [C && Sh && k === 'a', 'adj:cameraRaw'], [C && Sh && k === 'x', 'liquify'], [C && Al && k === 'f', 'lastFilter'], [C && Al && k === 'i', 'imageSize'], [C && Al && k === 'c', 'canvasSize'],
    [C && (k === '=' || k === '+'), 'zoomIn'], [C && k === '-', 'zoomOut'], [C && k === '0', 'zoomFit'], [C && k === '1', 'zoom100'],
    [C && k === 'r', 'rulers'], [C && k === "'", 'grid'], [C && !Sh && k === ';', 'guides'], [C && Sh && k === ';', 'snap'], [C && k === 'h', 'edges'], [C && k === 'y' && Sh, 'proof'],
    [C && k === ']' && !Sh, 'up'], [C && k === '[' && !Sh, 'down'], [C && Sh && k === '}', 'top'], [C && Sh && k === '{', 'bottom'], [C && k === ']' && Sh, 'top'], [C && k === '[' && Sh, 'bottom'], [C && k === '/', 'lockLayer'],
    [!C && (k === 'delete' || k === 'backspace') && !Al, 'clear'], [Al && (k === 'backspace' || k === 'delete'), 'fillFG'], [C && (k === 'backspace' || k === 'delete'), 'fillBG'], [Sh && k === 'f5', 'fill'], [Sh && k === 'f6', 'feather'], [k === 'f11', 'fullscreen'],
  ];
  for (const [cond, c] of map) if (cond) { cmd(c); return true; }
  return false;
}

// ================= AI assistant executor =================
// Every function returns a short Russian result string or throws Error with a reason the model can read.
const AX_CMDS = {
  undo: 'Отменить последнее действие', redo: 'Повторить', autoTone: 'Автотон', autoContrast: 'Автоконтраст', autoColor: 'Автоцвет',
  aiEnhance: 'Улучшить фото (авто, ИИ на устройстве)', aiWatermark: 'Убрать водяной знак (обведите рамкой)', aiQuality2: 'Улучшить качество ×2 (размер не меняется)', aiQuality4: 'Улучшить качество ×4 (сильнее, размер не меняется)', flipH: 'Отразить холст по горизонтали', flipV: 'Отразить холст по вертикали',
  rot90: 'Повернуть холст на 90° по часовой', rot270: 'Повернуть холст на 90° против часовой', rot180: 'Повернуть холст на 180°',
  cropSel: 'Кадрировать по выделению', trim: 'Обрезать прозрачные края', newLayer: 'Новый пустой слой', dupLayer: 'Дублировать активный слой',
  delLayer: 'Удалить активный слой', mergeDown: 'Объединить с нижним', mergeVisible: 'Объединить видимые', flatten: 'Свести изображение',
  stampVisible: 'Отпечаток видимых на новый слой', rasterize: 'Растрировать активный слой', layerViaCopy: 'Скопировать выделение на новый слой',
  layerViaCut: 'Вырезать выделение на новый слой', maskFromSel: 'Маска слоя из выделения', delMask: 'Удалить маску слоя', applyMask: 'Применить маску',
  invertMask: 'Инвертировать маску', modeGray: 'Перевести в градации серого', clearStyle: 'Очистить стиль слоя', fillFG: 'Залить выделение основным цветом',
  clear: 'Удалить пиксели в выделении', up: 'Слой выше', down: 'Слой ниже', top: 'Слой наверх', bottom: 'Слой вниз', zoomFit: 'Показать целиком',
};
function axDoc() { if (!A.doc) throw new Error('Нет открытого документа. Попросите пользователя открыть фото или создайте документ (new_document).'); return A.doc; }
function axTarget(id) {
  const d = axDoc();
  if (id != null) { const L0 = d.layer(+id); if (!L0) throw new Error('Нет слоя с id ' + id); d.active = L0.id; }
  let L = d.act;
  if (L && L.editMask && L.mask) return { L, get: () => L.mask, set: c => { L.mask = c; L.touch(); } };
  if (!L || L.type !== 'raster' || L.locked) {
    if (id != null) throw new Error(`Слой «${L ? L.name : id}» не растровый или заблокирован. Сначала command rasterize.`);
    const r = [...d.layers].reverse().find(l => l.type === 'raster' && d.isVisible(l) && !l.locked);
    if (!r) throw new Error('Нет растрового слоя для обработки'); d.active = r.id; L = r;
  }
  return { L, get: () => L.canvas, set: c => { L.canvas = c; L.touch(); } };
}
function axClean(kind, REG, params, defs) {
  const p = defs(kind), spec = REG[kind].params, bad = [];
  for (const [k, v] of Object.entries(params || {})) {
    const pr = spec.find(s => s[0] === k); if (!pr) { if (REG === ADJ && ADJ[kind].def && k in ADJ[kind].def) { p[k] = v; continue; } bad.push(k); continue; }
    if (Array.isArray(pr[2])) { if (pr[2].includes(v)) p[k] = v; else bad.push(k); }
    else if (pr[2] === 'bool') p[k] = !!v; else if (pr[2] === 'color') p[k] = String(v);
    else { const n = +v; if (isNaN(n)) bad.push(k); else p[k] = Math.max(pr[2], Math.min(pr[3], n)); }
  }
  return { p, bad };
}
export function paramSpec(REG, keys) {
  return keys.map(k => `${k} — ${REG[k].ru}${REG[k].params.length ? ': ' + REG[k].params.map(pr => Array.isArray(pr[2]) ? `${pr[0]} (${pr[1]}: ${pr[2].join('|')})` : pr[2] === 'bool' ? `${pr[0]} (${pr[1]}: true|false)` : pr[2] === 'color' ? `${pr[0]} (${pr[1]}: #rrggbb)` : `${pr[0]} (${pr[1]}: ${pr[2]}..${pr[3]}, по умолч. ${pr[4]})`).join(', ') : ''}`).join('\n');
}
export const AX = {
  CMDS: AX_CMDS, ADJ, FX, STYLE_DEFS, BLEND_RU,
  state() {
    const d = A.doc; if (!d) return { document: null, open_documents: 0 };
    const b = d.sel ? selBounds(d) : null;
    return {
      document: { name: d.name, width: d.w, height: d.h },
      active_layer_id: d.active,
      selection: b ? { x: b.x, y: b.y, w: b.w, h: b.h, x_pct: +(b.x / d.w * 100).toFixed(1), y_pct: +(b.y / d.h * 100).toFixed(1), w_pct: +(b.w / d.w * 100).toFixed(1), h_pct: +(b.h / d.h * 100).toFixed(1) } : null,
      layers_top_to_bottom: [...d.layers].reverse().map(L => ({ id: L.id, name: L.name, type: L.type + (L.adjust ? ':' + L.adjust.kind : ''), visible: L.visible, opacity: Math.round(L.opacity * 100), blend: L.blend, locked: L.locked, mask: !!L.mask, ...(L.text ? { text: L.text.str } : {}), ...(L.parent ? { group: L.parent } : {}) })),
      history_steps: d.hpos + 1,
    };
  },
  snapshotJpeg(max = 1024, q = .82) {
    const d = A.doc; if (!d) return null; const c = composite(d), k = Math.min(1, max / Math.max(d.w, d.h));
    const t = mkCanvas(Math.max(1, Math.round(d.w * k)), Math.max(1, Math.round(d.h * k))), x = ctx2d(t);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, t.width, t.height); x.drawImage(c, 0, 0, t.width, t.height);
    if (d.sel) { // show selection outline so the model sees what is selected
      const s = mkCanvas(t.width, t.height), sx = ctx2d(s); sx.drawImage(d.sel, 0, 0, t.width, t.height);
      const e = mkCanvas(t.width, t.height), ex = ctx2d(e); ex.fillStyle = 'rgba(255,0,170,.28)'; ex.fillRect(0, 0, t.width, t.height); ex.globalCompositeOperation = 'destination-in'; ex.drawImage(s, 0, 0); x.drawImage(e, 0, 0);
    }
    return t.toDataURL('image/jpeg', q).split(',')[1];
  },
  historyPos() { return A.doc ? A.doc.hpos : -1; },
  undoTo(pos) { const d = A.doc; if (!d) return 0; let n = 0; while (d.hpos > pos && n < 200) { A.undo(); n++; } return n; },
  async newDocument({ width = 1080, height = 1080, background = '#ffffff', name }) {
    const w = Math.max(1, Math.min(8000, width | 0)), hh = Math.max(1, Math.min(8000, height | 0)); A.newDoc(w, hh, name, background === 'transparent' ? 'transparent' : background); return `Создан документ ${w}×${hh}`;
  },
  async select({ mode, x = 0, y = 0, w = 100, h: hh = 100, op = 'new', feather = 0, tolerance = 32 }) {
    const d = axDoc(), before = A.snapshot(), m = { new: 'new', add: 'add', subtract: 'sub', intersect: 'inter' }[op] || 'new';
    const R = () => [x / 100 * d.w, y / 100 * d.h, w / 100 * d.w, hh / 100 * d.h];
    switch (mode) {
      case 'all': applySelOp(d, c => c.fillRect(0, 0, d.w, d.h), 'new'); break;
      case 'none': d._lastSel = d.sel; d.sel = null; selChanged(d); break;
      case 'invert': { const n = mkCanvas(d.w, d.h), c = ctx2d(n); c.fillRect(0, 0, d.w, d.h); if (d.sel) { c.globalCompositeOperation = 'destination-out'; c.drawImage(d.sel, 0, 0); } d.sel = n; selChanged(d); break; }
      case 'rect': applySelOp(d, c => { const [a, b, cw, ch] = R(); c.fillRect(a, b, cw, ch); }, m); break;
      case 'ellipse': applySelOp(d, c => { const [a, b, cw, ch] = R(); c.beginPath(); c.ellipse(a + cw / 2, b + ch / 2, Math.abs(cw / 2), Math.abs(ch / 2), 0, 0, Math.PI * 2); c.fill(); }, m); break;
      case 'subject': {
        A.busy('ИИ выделяет главный объект…');
        try {
          let src = composite(d), ox = 0, oy = 0;
          if (!(x === 0 && y === 0 && w === 100 && hh === 100)) { const [a, b, cw, ch] = R().map(Math.round); src = mkCanvas(Math.max(1, cw), Math.max(1, ch)); ctx2d(src).drawImage(composite(d), -a, -b); ox = a; oy = b; }
          const mk = await subjectMask(src, f => A.busy('Загрузка модели ИИ… ' + Math.round(f * 100) + '%'));
          applySelOp(d, c => c.drawImage(thresholdMask(mk), ox, oy), m);
        } finally { A.busy(null); }
        break;
      }
      case 'color': {
        const px = x / 100 * d.w | 0, py = y / 100 * d.h | 0, im = ctx2d(composite(d)).getImageData(0, 0, d.w, d.h);
        const fm = floodMask(im, Math.min(d.w - 1, Math.max(0, px)), Math.min(d.h - 1, Math.max(0, py)), tolerance, false); applySelOp(d, c => c.drawImage(maskToCanvas(fm, d.w, d.h), 0, 0), m); break;
      }
      default: throw new Error('Неизвестный режим выделения: ' + mode);
    }
    if (feather > 0 && d.sel) { const n = mkCanvas(d.w, d.h), c = ctx2d(n); c.filter = `blur(${Math.min(250, feather)}px)`; c.drawImage(d.sel, 0, 0); d.sel = n; selChanged(d); }
    A.commit('Помощник: выделение', before);
    const b = d.sel ? selBounds(d) : null; return b ? `Выделено: x=${b.x} y=${b.y} ${b.w}×${b.h} пикс.` : 'Выделение снято (пусто)';
  },
  async adjust({ kind, params, as_layer = false, layer_id }) {
    if (!ADJ[kind] || kind === 'lut') throw new Error('Неизвестная коррекция: ' + kind);
    const d = axDoc(), { p, bad } = axClean(kind, ADJ, params, defaults);
    if (as_layer) { const before = A.snapshot(); const L = d.addLayer(ADJ[kind].ru, 'adjust'); L.adjust = { kind, p }; if (d.sel) L.mask = cloneCanvas(d.sel); A.commit('Помощник: ' + ADJ[kind].ru, before); A.layersChanged(); return `Корректирующий слой «${ADJ[kind].ru}» (id ${L.id})` + (bad.length ? `; пропущены параметры: ${bad.join(', ')}` : ''); }
    const T = axTarget(layer_id), before = A.snapshot(), o = cloneCanvas(T.get()), c = cloneCanvas(o), x = ctx2d(c), im = x.getImageData(0, 0, c.width, c.height);
    runAdjust(kind, im, p); x.putImageData(im, 0, 0); T.set(withSel(o, c)); A.commit('Помощник: ' + ADJ[kind].ru, before);
    return `${ADJ[kind].ru} применено к слою «${T.L.name}»${d.sel ? ' в выделении' : ''}` + (bad.length ? `; пропущены неверные параметры: ${bad.join(', ')}` : '');
  },
  async filter({ kind, params, layer_id }) {
    if (!FX[kind]) throw new Error('Неизвестный фильтр: ' + kind);
    const d = axDoc(), { p, bad } = axClean(kind, FX, params, fxDefaults), T = axTarget(layer_id), before = A.snapshot(), o = cloneCanvas(T.get());
    A.busy(FX[kind].ru + '…'); await new Promise(r => setTimeout(r, 20));
    try { T.set(withSel(o, FX[kind].fn(o, p, d))); } finally { A.busy(null); }
    A.commit('Помощник: ' + FX[kind].ru, before);
    return `${FX[kind].ru} применён к слою «${T.L.name}»${d.sel ? ' в выделении' : ''}` + (bad.length ? `; пропущены неверные параметры: ${bad.join(', ')}` : '');
  },
  async retouch({ kind, amount = 55, layer_id }) {
    const T = axTarget(layer_id), before = A.snapshot(), o = cloneCanvas(T.get()), a = Math.max(0, Math.min(100, +amount || 0));
    const names = { skin: 'Ретушь кожи', restore: 'Восстановление фото', enhance: 'Улучшение фото' };
    if (!names[kind]) throw new Error('Неизвестная ретушь: ' + kind);
    A.busy(names[kind] + '…'); await new Promise(r => setTimeout(r, 20));
    try { const r = kind === 'skin' ? skinSmooth(o, a) : kind === 'enhance' ? autoEnhance(o) : restorePhoto(o, { denoise: a, sharp: 80, color: true }); T.set(withSel(o, await r)); } finally { A.busy(null); }
    A.commit('Помощник: ' + names[kind], before); return names[kind] + ' выполнено';
  },
  async enhanceQuality({ level = 2, layer_id }) {
    const L = +level >= 4 ? 4 : 2, T = axTarget(layer_id), before = A.snapshot(), o = cloneCanvas(T.get());
    A.busy('Улучшаю качество ×' + L + '…'); await new Promise(r => setTimeout(r, 40));
    try { T.set(withSel(o, enhanceQuality(o, L))); } finally { A.busy(null); }
    A.commit('Улучшение качества ×' + L, before); return 'Качество улучшено ×' + L + ' (размер не менялся)';
  },
  async removeObject() {
    const d = axDoc(); if (!d.sel) throw new Error('Сначала выделите объект (select)');
    const T = axTarget(), before = A.snapshot(), m = mkCanvas(d.w, d.h), mx = ctx2d(m);
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; mx.drawImage(d.sel, Math.cos(a) * 3, Math.sin(a) * 3); }
    A.busy('Удаление объекта…'); try { await contentAwareFill(T.get(), m, f => A.busy('Удаление объекта… ' + Math.round(f * 100) + '%')); } finally { A.busy(null); }
    T.L.touch(); d.sel = null; selChanged(d); A.commit('Помощник: удаление объекта', before); return 'Объект удалён, область заполнена окружением';
  },
  async removeWatermark({ x, y, w, h, precise }) {
    const d = axDoc(), T = axTarget(), before = A.snapshot();
    const r = w ? { x: x / 100 * d.w, y: y / 100 * d.h, w: w / 100 * d.w, h: h / 100 * d.h } : d.sel ? selBounds(d) : null;
    if (!r) throw new Error('Укажите рамку водяного знака x, y, w, h в % холста (посмотрите через look)');
    A.busy('Убираю водяной знак…'); let msg; try { msg = await removeWatermark(T.get(), [r], precise !== false, f => A.busy('Убираю водяной знак… ' + Math.round(f * 100) + '%')); } finally { A.busy(null); }
    T.L.touch(); if (d.sel) { d.sel = null; selChanged(d); } A.commit('Помощник: водяной знак', before); return msg;
  },
  async generateImage({ prompt, fit }) {
    if (!prompt) throw new Error('Нужно описание (prompt)');
    const d0 = A.doc, W = d0 ? d0.w : 1920, H = d0 ? d0.h : 1080;
    A.busy('Генерация картинки…');
    let c; try { c = await hfTextToImage(prompt, W, H, n => A.busy('Генерация картинки (' + n + ')…')); } finally { A.busy(null); }
    if (!A.doc) { const nd = new Doc(c.width, c.height, prompt.slice(0, 24)); ctx2d(nd.addLayer('ИИ: ' + prompt.slice(0, 20)).canvas).drawImage(c, 0, 0); A.addDoc(nd); return 'Создан новый документ ' + c.width + '×' + c.height + ' с картинкой'; }
    const d = A.doc, before = A.snapshot(), L = d.addLayer('ИИ: ' + prompt.slice(0, 20));
    const k = fit === 'contain' ? Math.min(d.w / c.width, d.h / c.height) : Math.max(d.w / c.width, d.h / c.height), x = ctx2d(L.canvas);
    x.imageSmoothingQuality = 'high'; x.drawImage(c, (d.w - c.width * k) / 2, (d.h - c.height * k) / 2, c.width * k, c.height * k);
    L.touch(); A.commit('Помощник: генерация картинки', before); A.layersChanged();
    return 'Картинка ' + c.width + '×' + c.height + ' добавлена новым слоем (layer_id ' + L.id + ')' + (c.width < d.w ? '; холст больше картинки, она растянута' : '');
  },
  async generativeFill({ prompt }) {
    const d = axDoc(); if (!d.sel) throw new Error('Сначала выделите область (select)');
    const T = axTarget(), before = A.snapshot();
    if (!prompt) { A.busy('Заливка с учётом содержимого…'); try { await contentAwareFill(T.get(), d.sel); } finally { A.busy(null); } T.L.touch(); A.commit('Помощник: заливка с учётом содержимого', before); return 'Область заполнена окружением'; }
    A.busy('Генерация…');
    try {
      const b = selBounds(d), L = d.addLayer('ИИ: ' + prompt.slice(0, 20)); L.parent = T.L.parent;
      ctx2d(L.canvas).drawImage(composite(d), 0, 0); await generativeFill(L.canvas, d.sel, b, prompt);
      const lx = ctx2d(L.canvas); lx.globalCompositeOperation = 'destination-in'; lx.filter = 'blur(3px)'; lx.drawImage(d.sel, 0, 0); lx.filter = 'none'; L.touch();
      A.commit('Помощник: генеративная заливка', before); A.layersChanged(); return `Сгенерировано на новом слое (id ${L.id})`;
    } finally { A.busy(null); }
  },
  async background({ action, color = '#ffffff', prompt }) {
    const d = axDoc(), T = axTarget(), before = A.snapshot();
    A.busy('Удаление фона…');
    try {
      const mk = await subjectMask(composite(d), f => A.busy('Загрузка модели ИИ… ' + Math.round(f * 100) + '%')), mm = thresholdMask(mk);
      if (!T.L.mask) T.L.mask = mkCanvas(d.w, d.h); const mx = ctx2d(T.L.mask); mx.clearRect(0, 0, d.w, d.h); mx.drawImage(mm, 0, 0); T.L.maskOn = true; T.L.touch();
      if (action !== 'remove') {
        const idx = d.layers.indexOf(T.L), B = d.addLayer('Новый фон', 'raster', idx); B.parent = T.L.parent; const bx = ctx2d(B.canvas);
        if (action === 'color') { bx.fillStyle = color; bx.fillRect(0, 0, d.w, d.h); }
        else if (action === 'blur') { const f = mkCanvas(d.w, d.h), fx = ctx2d(f); fx.filter = 'blur(18px)'; fx.drawImage(T.L.canvas, 0, 0); bx.drawImage(f, 0, 0); }
        else if (action === 'generate') { A.busy('Генерация фона…'); const g = await hfTextToImage(prompt || 'beautiful studio background', d.w, d.h); const k = Math.max(d.w / g.width, d.h / g.height); bx.drawImage(g, (d.w - g.width * k) / 2, (d.h - g.height * k) / 2, g.width * k, g.height * k); }
        else throw new Error('Неизвестное действие с фоном: ' + action);
        d.active = T.L.id;
      }
    } finally { A.busy(null); }
    A.commit('Помощник: фон', before); A.layersChanged(); return action === 'remove' ? 'Фон скрыт маской слоя' : 'Фон заменён (новый слой под объектом)';
  },
  async addText({ text, x = 50, y = 50, size, color = '#ffffff', font = 'Inter', bold = false, italic = false, align = 'center', stroke_color, stroke_width = 0 }) {
    await ensureFont(font);
    const d = axDoc(), before = A.snapshot(), L = d.addLayer('Текст', 'text');
    L.text = { str: String(text || 'Текст'), font, size: +size || Math.round(Math.min(d.w, d.h) / 10), color, bold: !!bold, italic: !!italic, tracking: 0, leading: 1.2, align, x: x / 100 * d.w, y: y / 100 * d.h, arc: 0, stroke: { on: !!stroke_width, color: stroke_color || '#000000', width: +stroke_width || 3 } };
    // centre the box on the requested point
    const b = textBox(d, L.text); if (align === 'center') L.text.x -= (b.x - L.text.x) + b.w / 2; else if (align === 'right') L.text.x -= (b.x - L.text.x) + b.w; L.text.y -= (b.y - L.text.y) + b.h / 2;
    L.name = String(text).slice(0, 24); L.touch(); A.commit('Помощник: текст', before); A.layersChanged(); return `Текстовый слой id ${L.id}`;
  },
  async editText({ layer_id, text, size, color, font, bold, italic }) {
    if (font) await ensureFont(font);
    const d = axDoc(), L = d.layer(+layer_id); if (!L || L.type !== 'text') throw new Error('Нет текстового слоя ' + layer_id);
    const before = A.snapshot(), t = L.text; if (text != null) { t.str = String(text); L.name = t.str.slice(0, 24); } if (size) t.size = +size; if (color) t.color = color; if (font) t.font = font; if (bold != null) t.bold = !!bold; if (italic != null) t.italic = !!italic;
    L.touch(); A.commit('Помощник: изменить текст', before); A.layersChanged(); return 'Текст изменён';
  },
  async layer({ layer_id, opacity, blend, visible, name, style, active }) {
    const d = axDoc(), L = layer_id != null ? d.layer(+layer_id) : d.act; if (!L) throw new Error('Нет слоя ' + layer_id);
    const before = A.snapshot(), done = [];
    if (opacity != null) { L.opacity = Math.max(0, Math.min(100, +opacity)) / 100; done.push('непрозрачность'); }
    if (blend) { if (!BLEND_RU[blend]) throw new Error('Неизвестный режим наложения: ' + blend); L.blend = blend; done.push('режим ' + BLEND_RU[blend]); }
    if (visible != null) { L.visible = !!visible; done.push(visible ? 'показан' : 'скрыт'); }
    if (name) { L.name = String(name); done.push('имя'); }
    if (style) for (const [k, v] of Object.entries(style)) {
      const def = STYLE_DEFS.find(s => s[0] === k); if (!def) throw new Error('Неизвестный стиль: ' + k);
      L.style = L.style || {}; const st = L.style[k] = L.style[k] || { on: false };
      for (const pr of def[2]) if (st[pr[0]] === undefined) st[pr[0]] = Array.isArray(pr[2]) ? pr[3] : (pr[2] === 'color' ? pr[3] : pr[4]);
      if (v === false || v === null) st.on = false; else { st.on = true; if (typeof v === 'object') for (const [pk, pv] of Object.entries(v)) if (def[2].some(pr => pr[0] === pk)) st[pk] = pv; }
      done.push('стиль ' + def[1]);
    }
    if (active) { d.active = L.id; done.push('активный'); }
    L.touch(); A.commit('Помощник: слой', before); A.layersChanged(); return `Слой «${L.name}»: ${done.join(', ') || 'без изменений'}`;
  },
  async crop({ x, y, w, h: hh }) {
    const d = axDoc(), X = Math.round(x / 100 * d.w), Y = Math.round(y / 100 * d.h), W = Math.round(w / 100 * d.w), H = Math.round(hh / 100 * d.h);
    if (W < 1 || H < 1) throw new Error('Пустая рамка'); A.cropTo(X, Y, W, H); return `Кадрировано до ${W}×${H}`;
  },
  async resize({ width, height }) {
    const d = axDoc(); let W = +width | 0, H = +height | 0; if (!W && !H) throw new Error('Укажите width или height');
    if (!W) W = Math.round(H * d.w / d.h); if (!H) H = Math.round(W * d.h / d.w); W = Math.min(16000, Math.max(1, W)); H = Math.min(16000, Math.max(1, H));
    const before = A.snapshot(), sx = W / d.w, sy = H / d.h;
    const rs = cv => { const n = mkCanvas(W, H), x = ctx2d(n); x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, W, H); return n; };
    for (const L of d.layers) { L.canvas = rs(L.canvas); if (L.mask) L.mask = rs(L.mask); if (L.text) { L.text.x *= sx; L.text.y *= sy; L.text.size *= sy; } if (L.shape) { L.shape.x *= sx; L.shape.y *= sy; L.shape.w *= sx; L.shape.h *= sy; L.shape.sw *= sy; } if (L.smart) { const t = L.smart.t; t.cx *= sx; t.cy *= sy; t.sx *= sx; t.sy *= sy; } L.touch(); }
    if (d.sel) d.sel = rs(d.sel); d.w = W; d.h = H; selChanged(d); A.commit('Помощник: размер изображения', before); A.fit(); return `Размер изображения ${W}×${H}`;
  },
  async upscale({ factor = 2, enhance = true, detail = 70 }) {
    const d = axDoc(), k = Math.max(1.1, Math.min(4, +factor || 2)), before = A.snapshot();
    A.busy('Улучшаю фото ×' + k + '…'); await new Promise(r => setTimeout(r, 40));
    try { const r = upscaleDoc(k, detail, enhance !== false); A.commit('Улучшение ×' + (Math.round(r.k * 10) / 10), before); A.fit(); A.layersChanged && A.layersChanged(); return upscaleMsg(r, k); }
    finally { A.busy(null); }
  },
  async fill({ color = '#000000', new_layer = false, opacity = 100 }) {
    const d = axDoc(), before = A.snapshot(); let L;
    if (new_layer) L = d.addLayer('Заливка'); else L = axTarget().L;
    const x = ctx2d(L.canvas), t = mkCanvas(d.w, d.h), tx = ctx2d(t); tx.fillStyle = color; tx.fillRect(0, 0, d.w, d.h);
    if (d.sel) { tx.globalCompositeOperation = 'destination-in'; tx.drawImage(d.sel, 0, 0); }
    x.globalAlpha = Math.max(0, Math.min(100, opacity)) / 100; x.drawImage(t, 0, 0); x.globalAlpha = 1; L.touch();
    A.commit('Помощник: заливка', before); A.layersChanged(); return `Залито цветом ${color}` + (new_layer ? ` на новом слое id ${L.id}` : '');
  },
  async command({ name }) {
    if (!AX_CMDS[name]) throw new Error('Неизвестная команда: ' + name);
    axDoc(); const h0 = A.doc.hpos, r = cmd(name); if (r && r.then) await r;
    return AX_CMDS[name] + (A.doc && A.doc.hpos === h0 && !['undo', 'redo', 'zoomFit'].includes(name) ? ' — не выполнено (нет подходящего слоя или выделения)' : ' — готово');
  },
};
