// PhotoSiris9 — Google sign-in through its own Supabase project (photosiris9)
// Browser: redirect back to the page. Android: system browser + deep link com.photosiris9.app://auth.
// Windows: system browser + a one-time local page at http://127.0.0.1:53682/auth handled by the desktop shell.
export const SB = 'https://kpslpahpsazbwifmteqd.supabase.co';
export const KEY = 'sb_publishable_MIzIHNndbQ0CGIitxSBPLg_ko3bS28I';
const LS = 'ps9_session';
const APP_REDIRECT = 'com.photosiris9.app://auth';
let A, session = null, listeners = [];
try { session = JSON.parse(localStorage.getItem(LS) || 'null'); } catch { session = null; }

const native = () => { const C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); };
function setSession(s) { session = s; if (s) localStorage.setItem(LS, JSON.stringify(s)); else localStorage.removeItem(LS); for (const f of listeners) try { f(user()); } catch { } }
export const user = () => session && session.profile || null;
export const onUser = f => { listeners.push(f); };

async function api(path, o = {}) {
  const r = await fetch(`${SB}/auth/v1/${path}`, { ...o, headers: { apikey: KEY, 'Content-Type': 'application/json', ...(o.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.msg || j.error_description || j.message || ('Ошибка входа ' + r.status));
  return j;
}
function profileOf(u) {
  const m = (u && u.user_metadata) || {};
  return { id: u.id, email: u.email || m.email || '', name: m.full_name || m.name || (u.email || '').split('@')[0] || 'Пользователь', avatar: m.avatar_url || m.picture || '' };
}
async function fromTokens(p) {
  if (p.get('error')) throw new Error(p.get('error_description') || p.get('error'));
  const at = p.get('access_token'), rt = p.get('refresh_token'); if (!at || !rt) throw new Error('Сервер входа не вернул данные');
  const u = await api('user', { headers: { Authorization: 'Bearer ' + at } });
  setSession({ access_token: at, refresh_token: rt, expires_at: Math.floor(Date.now() / 1000) + Number(p.get('expires_in') || 3600), profile: profileOf(u) });
  return user();
}
async function refresh() {
  if (!session) return false;
  try {
    const t = await api('token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) });
    setSession({ access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at || Math.floor(Date.now() / 1000) + (t.expires_in || 3600), profile: t.user ? profileOf(t.user) : session.profile });
    return true;
  } catch (e) { if (/invalid|expired|not found|revoked/i.test(String(e.message))) setSession(null); return false; }
}
export async function token() { if (!session) return null; if (session.expires_at - 60 < Date.now() / 1000) await refresh(); return session && session.access_token; }

function authorizeUrl(redirect) { return `${SB}/auth/v1/authorize?${new URLSearchParams({ provider: 'google', redirect_to: redirect })}`; }
async function googleEnabled() {
  try { const r = await fetch(`${SB}/auth/v1/settings`, { headers: { apikey: KEY } }); const j = await r.json(); return !!(j.external && j.external.google); } catch { return true; }
}
export async function signIn() {
  try {
    if (!(await googleEnabled())) { A.toast('Вход через Google ещё не настроен в Supabase (проект photosiris9 → Authentication → Providers → Google).', 7000); return null; }
    if (window.ps9desktop && window.ps9desktop.oauth) {
      A.toast('Войдите в открывшемся браузере', 4000);
      const hash = await window.ps9desktop.oauth(authorizeUrl('http://127.0.0.1:53682/auth'));
      const u = await fromTokens(new URLSearchParams(hash)); A.toast('Вы вошли: ' + u.name); return u;
    }
    if (native()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: authorizeUrl(APP_REDIRECT), presentationStyle: 'popover' });
      return null; // finished in the appUrlOpen handler
    }
    location.href = authorizeUrl(location.origin + location.pathname);
  } catch (e) { console.error(e); A.toast('Не удалось войти: ' + e.message, 5000); }
  return null;
}
export async function signOut() {
  const t = session && session.access_token; setSession(null);
  if (t) fetch(`${SB}/auth/v1/logout`, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + t } }).catch(() => { });
  A.toast('Вы вышли из аккаунта');
}

// ---------------- UI ----------------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GOOGLE = '<svg viewBox="0 0 48 48" width="18" height="18"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
export function avatarHtml(u, size = 26) {
  if (!u) return `<svg viewBox="0 0 24 24" width="${size - 4}" height="${size - 4}" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>`;
  const ini = esc((u.name || '?').trim()[0] || '?').toUpperCase();
  return u.avatar ? `<img class="ava" src="${esc(u.avatar)}" referrerpolicy="no-referrer" width="${size}" height="${size}" alt="" onerror="this.outerHTML='<span class=&quot;ava ini&quot;>${ini}</span>'">` : `<span class="ava ini" style="width:${size}px;height:${size}px">${ini}</span>`;
}
export function accountDialog() {
  const m = document.querySelector('#modal'); m.innerHTML = ''; const u = user();
  const t = document.createElement('template');
  t.innerHTML = `<div class="dlg acc"><div class="dh">Аккаунт</div><div class="db">${u
    ? `<div class="accrow">${avatarHtml(u, 56)}<div><div class="nm">${esc(u.name)}</div><div class="muted">${esc(u.email)}</div></div></div><p class="muted">Проекты, сохранённые в облако, доступны на телефоне и компьютере под этим аккаунтом.</p>`
    : `<p>Войдите через Google, чтобы сохранять проекты в облако и открывать их на любом устройстве.</p><button class="btn gbtn">${GOOGLE}<span>Войти через Google</span></button>`}
  </div><div class="df">${u ? '<button class="btn out">Выйти</button><span style="flex:1"></span><button class="btn prj">Мои проекты ☁</button>' : ''}<button class="btn pri cls">Закрыть</button></div></div>`;
  const d = t.content.firstChild, close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  d.querySelector('.cls').onclick = close;
  const g = d.querySelector('.gbtn'); if (g) g.onclick = () => { close(); signIn(); };
  const o = d.querySelector('.out'); if (o) o.onclick = () => { close(); signOut(); };
  const pj = d.querySelector('.prj'); if (pj) pj.onclick = () => { close(); A.cloud.projects(); };
  m.appendChild(d); m.classList.add('on');
}

export async function initAccount(app) {
  A = app; A.account = { user, signIn, signOut, dialog: accountDialog, onUser, token };
  // desktop top bar button
  const b = document.createElement('button'); b.className = 'ibtn accbtn'; b.id = 'btnAcc'; b.title = 'Аккаунт'; b.onclick = accountDialog;
  document.querySelector('#topright').prepend(b);
  const paint = () => { const u = user(); b.innerHTML = avatarHtml(u, 24); b.title = u ? u.name + ' — аккаунт' : 'Войти через Google'; };
  onUser(paint); paint();
  // browser: tokens come back in the address hash
  if (location.hash.includes('access_token=') || location.hash.includes('error=')) {
    const p = new URLSearchParams(location.hash.slice(1)); history.replaceState(null, '', location.pathname + location.search);
    fromTokens(p).then(u => A.toast('Вы вошли: ' + u.name)).catch(e => A.toast('Не удалось войти: ' + e.message, 5000));
  }
  // Android: the system browser returns through com.photosiris9.app://auth#access_token=...
  if (native()) {
    try {
      const { App } = await import('@capacitor/app');
      App.addListener('appUrlOpen', async ({ url }) => {
        if (!url || !url.startsWith(APP_REDIRECT)) return;
        try { const { Browser } = await import('@capacitor/browser'); Browser.close().catch(() => { }); } catch { }
        const i = url.indexOf('#'), q = url.indexOf('?');
        const p = new URLSearchParams(i >= 0 ? url.slice(i + 1) : q >= 0 ? url.slice(q + 1) : '');
        try { const u = await fromTokens(p); A.toast('Вы вошли: ' + u.name); } catch (e) { A.toast('Не удалось войти: ' + e.message, 5000); }
      });
    } catch (e) { console.warn('Capacitor App plugin', e); }
  }
  if (session && session.expires_at - 60 < Date.now() / 1000) refresh();
}
