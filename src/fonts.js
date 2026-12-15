// Google Fonts library: every free Google font, loaded on demand (needs internet the first time)
import GF from './gfonts.json';

const CATS = [['all', 'Все'], ['cyr', 'Кириллица'], ['pop', 'Популярные'], [0, 'Без засечек'], [1, 'С засечками'], [2, 'Рукописные'], [3, 'Декоративные'], [4, 'Моноширинные'], ['rec', 'Недавние']];
const POPULAR = ['Montserrat', 'Roboto', 'Open Sans', 'Lato', 'Poppins', 'Oswald', 'Playfair Display', 'Raleway', 'Bebas Neue', 'Lobster', 'Pacifico', 'Dancing Script', 'Great Vibes', 'Anton', 'Comfortaa', 'Caveat', 'Rubik', 'Nunito', 'Merriweather', 'Abril Fatface', 'Alfa Slab One', 'Russo One', 'Press Start 2P', 'Amatic SC', 'Kaushan Script', 'Permanent Marker', 'Righteous', 'Bangers', 'Cinzel', 'Marck Script', 'Ruslan Display', 'Yeseva One', 'Exo 2', 'Fira Sans', 'PT Sans', 'Inter', 'Unbounded', 'Manrope', 'Prata', 'Lora', 'Cormorant Garamond', 'Philosopher', 'Neucha', 'Pangolin', 'Rubik Mono One', 'Bad Script', 'Kelly Slab', 'Seymour One', 'Stalinist One', 'Jost'];
const byName = new Map(GF.map(f => [f[0], f]));
const loaded = new Set(), pending = new Map(), previewed = new Set();
let onReady = null;
export const isGoogleFont = name => byName.has(name);
export const fontCount = () => GF.length;
export function setFontReadyHandler(fn) { onReady = fn; }
const enc = n => n.replace(/ /g, '+');
function cssUrl(f) {
  const [name, , , flags] = f; const m = /^(\d+):/.exec(flags), w = m ? +m[1] : 400, b = flags.includes('b'), i = flags.includes('i');
  const ws = [w, ...(b ? [700] : [])];
  const spec = i ? 'ital,wght@' + [...ws.map(x => '0,' + x), ...ws.map(x => '1,' + x)].join(';') : 'wght@' + ws.join(';');
  return 'https://fonts.googleapis.com/css2?family=' + enc(name) + ':' + spec + '&display=swap';
}
function addCss(href) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); return new Promise(r => { l.onload = r; l.onerror = r; }); }
// full font (all scripts the font has) for drawing on the canvas
export function ensureFont(name) {
  const f = byName.get(name); if (!f || loaded.has(name)) return Promise.resolve(true);
  if (pending.has(name)) return pending.get(name);
  const p = (async () => {
    await addCss(cssUrl(f));
    try { await Promise.all([document.fonts.load(`400 40px "${name}"`, 'AaЯя'), document.fonts.load(`700 40px "${name}"`, 'AaЯя')]); } catch (e) { }
    const ok = document.fonts.check(`40px "${name}"`); if (ok) { loaded.add(name); if (onReady) onReady(name); }
    pending.delete(name); return ok;
  })();
  pending.set(name, p); return p;
}
// tiny preview: only the glyphs of the sample text
// (own family name "pv:<name>", so it never replaces the full font on the canvas)
const pvName = n => 'pv:' + n;
function preview(name, text) {
  if (previewed.has(name)) return; previewed.add(name);
  fetch('https://fonts.googleapis.com/css2?family=' + enc(name) + '&text=' + encodeURIComponent(text) + '&display=swap').then(r => r.ok ? r.text() : '').then(css => {
    if (!css) return; const st = document.createElement('style'); st.textContent = css.replace(/font-family:\s*'[^']*'/g, `font-family: '${pvName(name)}'`); document.head.appendChild(st);
  }).catch(() => { });
}
// called by the renderer: start loading a font that is not available yet
export function needFont(name) { if (byName.has(name) && !loaded.has(name)) ensureFont(name); }
function recent() { try { return JSON.parse(localStorage.getItem('ps9_recent_fonts') || '[]'); } catch { return []; } }
function addRecent(n) { const r = [n, ...recent().filter(x => x !== n)].slice(0, 24); localStorage.setItem('ps9_recent_fonts', JSON.stringify(r)); }
export const recentFonts = recent;

// font picker; cb(name) is called after the font is loaded
export function pickFont(current, cb, A) {
  const m = document.querySelector('#modal'); m.innerHTML = '';
  const d = document.createElement('div'); d.className = 'dlg fontp';
  d.innerHTML = `<div class="dh">Шрифты Google Fonts · ${GF.length}</div><div class="db"><input type="search" class="fq" placeholder="Поиск шрифта…"><div class="fcats"></div><div class="fsmp"><input type="text" class="fs" placeholder="Текст для примера" value="Привет Hello"></div><div class="flist"></div></div><div class="df"><span class="l muted">Бесплатные шрифты, нужен интернет при первом выборе</span><button class="btn cancel">Закрыть</button></div>`;
  m.appendChild(d); m.classList.add('on');
  const q = d.querySelector('.fq'), cats = d.querySelector('.fcats'), list = d.querySelector('.flist'), smp = d.querySelector('.fs');
  let cat = recent().length ? 'rec' : 'pop', shown = 0, items = [];
  const close = () => { m.classList.remove('on'); m.innerHTML = ''; io.disconnect(); };
  d.querySelector('.cancel').onclick = close;
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { const n = e.target.dataset.f; preview(n, sample()); io.unobserve(e.target); } }, { root: list, rootMargin: '200px' });
  const sample = () => (smp.value || 'Привет Hello').slice(0, 40);
  for (const [k, t] of CATS) { const b = document.createElement('button'); b.textContent = t; b.dataset.k = k; b.onclick = () => { cat = k; q.value = ''; refresh(); }; cats.appendChild(b); }
  function filter() {
    const s = q.value.trim().toLowerCase();
    if (s) return GF.filter(f => f[0].toLowerCase().includes(s));
    if (cat === 'all') return GF;
    if (cat === 'cyr') return GF.filter(f => f[2]);
    if (cat === 'pop') return POPULAR.map(n => byName.get(n)).filter(Boolean);
    if (cat === 'rec') return recent().map(n => byName.get(n) || [n, 0, 1, 'b']);
    return GF.filter(f => f[1] === +cat);
  }
  function more() {
    const txt = sample();
    for (const f of items.slice(shown, shown + 40)) {
      const r = document.createElement('button'); r.className = 'frow' + (f[0] === current ? ' on' : ''); r.dataset.f = f[0];
      r.innerHTML = `<span class="fp" style="font-family:'${pvName(f[0])}','${f[0]}',sans-serif"></span><span class="fn"></span>`;
      r.querySelector('.fp').textContent = txt; r.querySelector('.fn').textContent = f[0] + (f[2] ? ' · кириллица' : '');
      r.onclick = async () => {
        r.classList.add('busy'); const ok = byName.has(f[0]) ? await ensureFont(f[0]) : true; r.classList.remove('busy');
        if (!ok) { A && A.toast('Шрифт не загрузился. Проверьте интернет', 5000); return; }
        addRecent(f[0]); close(); cb(f[0]);
      };
      list.appendChild(r); if (byName.has(f[0])) io.observe(r);
    }
    shown += 40;
  }
  function refresh() {
    for (const b of cats.children) b.classList.toggle('on', String(b.dataset.k) === String(cat) && !q.value.trim());
    list.innerHTML = ''; list.scrollTop = 0; shown = 0; items = filter();
    if (!items.length) list.innerHTML = '<div class="muted" style="padding:16px">Ничего не найдено</div>'; else more();
  }
  list.onscroll = () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 300 && shown < items.length) more(); };
  q.oninput = refresh; q.onkeydown = e => e.stopPropagation();
  smp.onkeydown = e => e.stopPropagation(); smp.onchange = () => { previewed.clear(); refresh(); };
  refresh();
}
