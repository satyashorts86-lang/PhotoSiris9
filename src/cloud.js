// PhotoSiris9 — cloud projects in the user's Google account (Supabase: table ps9_projects + private bucket ps9-projects)
import { SB, KEY, user, token, onUser, signIn } from './account.js';
import { saveProject, openProject } from './io.js';
import { composite, mkCanvas, ctx2d } from './core.js';

const BUCKET = 'ps9-projects', MAX = 50 * 1024 * 1024;
let A, autoTimer = 0, saving = new Set();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function auth() { const t = await token(); if (!t) throw new Error('NO_LOGIN'); return { apikey: KEY, Authorization: 'Bearer ' + t }; }
async function rest(method, q, body, extra = {}) {
  const r = await fetch(`${SB}/rest/v1/ps9_projects${q}`, { method, headers: { ...(await auth()), 'Content-Type': 'application/json', Prefer: 'return=representation', ...extra }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.error)) || 'Ошибка облака ' + r.status);
  return j;
}
async function put(path, blob, type) {
  const r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: { ...(await auth()), 'Content-Type': type, 'x-upsert': 'true', 'cache-control': '60' }, body: blob });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(r.status === 413 || /size/i.test(j.message || '') ? 'Проект больше 50 МБ — облако его не примет' : (j.message || j.error || 'Ошибка загрузки ' + r.status)); }
}
async function get(path) {
  const r = await fetch(`${SB}/storage/v1/object/authenticated/${BUCKET}/${path}`, { headers: await auth() });
  if (!r.ok) throw new Error(r.status === 404 || r.status === 400 ? 'Файл проекта не найден в облаке' : 'Ошибка загрузки ' + r.status);
  return r.blob();
}
async function del(paths) { await fetch(`${SB}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { ...(await auth()), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) }); }
function thumb(d) {
  const c = composite(d), k = Math.min(1, 480 / Math.max(d.w, d.h)), t = mkCanvas(Math.max(1, Math.round(d.w * k)), Math.max(1, Math.round(d.h * k))), x = ctx2d(t);
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, t.width, t.height); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, t.width, t.height);
  return new Promise(r => t.toBlob(r, 'image/jpeg', .8));
}
const baseName = d => (d.name || 'Без названия').replace(/\.(ps9|psd|psb|png|jpe?g|webp|tiff?|bmp|gif|svg|pdf)$/i, '');

export async function saveToCloud(d = A.doc, { quiet = false } = {}) {
  if (!d) return;
  if (!user()) { if (!quiet) askLogin('Чтобы сохранять проекты в облако, войдите через Google.'); return; }
  if (saving.has(d)) return; saving.add(d);
  const ver = d.hpos + ':' + d.history.length;
  if (!quiet) A.busy('Сохранение в облако…');
  try {
    const blob = await saveProject(d);
    if (blob.size > MAX) throw new Error('Проект больше 50 МБ — облако его не примет. Уменьшите размер изображения или сохраните на устройство.');
    const uid = user().id, row = { name: baseName(d), width: d.w, height: d.h, size: blob.size, updated_at: new Date().toISOString() };
    if (d.cloudId && d.cloudUser === uid) { const r = await rest('PATCH', `?id=eq.${d.cloudId}`, row); if (!r || !r.length) d.cloudId = null; }
    if (!d.cloudId || d.cloudUser !== uid) { const [r] = await rest('POST', '', row); d.cloudId = r.id; d.cloudUser = uid; }
    await put(`${uid}/${d.cloudId}.ps9`, blob, 'application/octet-stream');
    await put(`${uid}/${d.cloudId}.jpg`, await thumb(d), 'image/jpeg');
    d.cloudVer = ver; d.dirty = false; A.tabs && A.tabs();
    if (!quiet) A.toast('Сохранено в облако: ' + row.name);
    return true;
  } catch (e) {
    if (e.message === 'NO_LOGIN') { if (!quiet) askLogin('Вход истёк — войдите через Google ещё раз.'); }
    else { console.error(e); if (!quiet) A.toast('Не удалось сохранить в облако: ' + e.message, 6000); }
    return false;
  } finally { saving.delete(d); if (!quiet) A.busy(null); }
}
export async function openFromCloud(p) {
  A.busy('Загрузка «' + p.name + '»…');
  try {
    const open = A.docs.find(d => d.cloudId === p.id); if (open) { A.setDoc(open); return; }
    const blob = await get(`${user().id}/${p.id}.ps9`), d = await openProject(await blob.arrayBuffer());
    d.name = p.name; d.cloudId = p.id; d.cloudUser = user().id; d.cloudVer = d.hpos + ':' + d.history.length; d.dirty = false;
    A.addDoc(d);
  } catch (e) { console.error(e); A.toast('Не удалось открыть: ' + e.message, 6000); }
  finally { A.busy(null); }
}

// ---------------- "My projects" ----------------
function askLogin(text) {
  const m = document.querySelector('#modal'); m.innerHTML = '';
  const t = document.createElement('template');
  t.innerHTML = `<div class="dlg acc"><div class="dh">Облако PhotoSiris9</div><div class="db"><p>${esc(text)}</p><p class="muted">Проекты сохраняются в вашем аккаунте и открываются на телефоне и компьютере.</p><button class="btn gbtn"><span>Войти через Google</span></button></div><div class="df"><button class="btn cls">Отмена</button></div></div>`;
  const d = t.content.firstChild, close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  d.querySelector('.cls').onclick = close; d.querySelector('.gbtn').onclick = () => { close(); signIn(); };
  m.appendChild(d); m.classList.add('on');
}
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
const fmtDate = s => { const d = new Date(s), n = new Date(); return d.toDateString() === n.toDateString() ? 'сегодня, ' + d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('ru', { day: 'numeric', month: 'short', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' }); };
const thumbs = new Map();
async function thumbUrl(p) {
  const k = p.id + p.updated_at; if (thumbs.has(k)) return thumbs.get(k);
  const u = URL.createObjectURL(await get(`${user().id}/${p.id}.jpg`)); thumbs.set(k, u); return u;
}
export async function projectsDialog() {
  if (!user()) return askLogin('Войдите через Google, чтобы видеть свои проекты на любом устройстве.');
  const m = document.querySelector('#modal'); m.innerHTML = '';
  const t = document.createElement('template');
  t.innerHTML = `<div class="dlg cloudp"><div class="dh">Мои проекты</div><div class="db"><div class="cgrid"><div class="muted">Загрузка…</div></div></div>
    <div class="df"><span class="muted cu"></span><span style="flex:1"></span>${A.doc ? '<button class="btn sv">Сохранить текущий</button>' : ''}<button class="btn pri cls">Закрыть</button></div></div>`;
  const d = t.content.firstChild, grid = d.querySelector('.cgrid'), close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  d.querySelector('.cu').textContent = user().email;
  d.querySelector('.cls').onclick = close;
  const sv = d.querySelector('.sv'); if (sv) sv.onclick = async () => { if (await saveToCloud()) load(); };
  m.appendChild(d); m.classList.add('on');
  async function load() {
    let list;
    try { list = await rest('GET', '?select=*&order=updated_at.desc'); }
    catch (e) { grid.innerHTML = `<div class="err">${esc(e.message === 'NO_LOGIN' ? 'Войдите заново.' : e.message)}</div>`; return; }
    grid.innerHTML = '';
    if (!list.length) { grid.innerHTML = '<div class="muted cempty">Здесь пока пусто. Откройте фото и нажмите «Сохранить в облако» — проект появится здесь и на других ваших устройствах.</div>'; return; }
    for (const p of list) {
      const c = document.createElement('div'); c.className = 'cproj';
      c.innerHTML = `<div class="cimg"></div><div class="cinfo"><div class="cn">${esc(p.name)}</div><div class="muted">${fmtDate(p.updated_at)} · ${p.width}×${p.height} · ${fmtSize(p.size || 0)}</div></div><div class="cact"><button class="ren" title="Переименовать">✎</button><button class="rm" title="Удалить">🗑</button></div>`;
      c.querySelector('.cimg').onclick = c.querySelector('.cinfo').onclick = () => { close(); openFromCloud(p); };
      c.querySelector('.ren').onclick = () => {
        const cn = c.querySelector('.cn'); cn.innerHTML = `<input type="text" value="${esc(p.name)}">`; const inp = cn.querySelector('input'); inp.onclick = e => e.stopPropagation(); inp.focus(); inp.select();
        const save = async () => { const n = inp.value.trim(); inp.onblur = null; if (!n || n === p.name) { cn.textContent = p.name; return; }
          try { await rest('PATCH', `?id=eq.${p.id}`, { name: n }); const od = A.docs.find(x => x.cloudId === p.id); if (od) { od.name = n; A.tabs(); } p.name = n; cn.textContent = n; } catch (e) { A.toast(e.message); cn.textContent = p.name; } };
        inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') { inp.onblur = null; cn.textContent = p.name; } }; inp.onblur = save;
      };
      c.querySelector('.rm').onclick = async e => {
        const b = e.currentTarget; if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Удалить?'; setTimeout(() => { b.classList.remove('sure'); b.textContent = '🗑'; }, 3000); return; }
        try { await rest('DELETE', `?id=eq.${p.id}`); await del([`${user().id}/${p.id}.ps9`, `${user().id}/${p.id}.jpg`]); const od = A.docs.find(x => x.cloudId === p.id); if (od) od.cloudId = null; load(); } catch (e) { A.toast(e.message); }
      };
      grid.appendChild(c);
      thumbUrl(p).then(u => { c.querySelector('.cimg').style.backgroundImage = `url("${u}")`; }).catch(() => { });
    }
  }
  load();
}

// ---------------- autosave ----------------
// a project saved to the cloud once is saved again automatically every 2 minutes while it has changes
function autosave() {
  if (!user()) return;
  for (const d of A.docs) if (d.cloudId && d.cloudUser === user().id && d.cloudVer !== d.hpos + ':' + d.history.length && !saving.has(d)) saveToCloud(d, { quiet: true }).then(ok => { if (ok && d === A.doc && A.status) A.status('Сохранено в облако ' + new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })); });
}

export function initCloud(app) {
  A = app; A.cloud = { save: saveToCloud, projects: projectsDialog, open: openFromCloud };
  clearInterval(autoTimer); autoTimer = setInterval(autosave, 120000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autosave(); });
  // start screen: "My projects" button
  const paintWelcome = () => {
    const row = document.querySelector('#welcome .row'); if (!row) return;
    let b = row.querySelector('#wCloud');
    if (!b) { b = document.createElement('button'); b.className = 'btn'; b.id = 'wCloud'; b.onclick = projectsDialog; row.appendChild(b); }
    b.textContent = user() ? 'Мои проекты ☁' : 'Войти и открыть мои проекты ☁';
  };
  onUser(paintWelcome); paintWelcome();
}
