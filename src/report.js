// PhotoSiris9 — error report: catches errors, keeps the last ones on the device, shows a report to copy or send
/* global __PS9_BUILD__ */
const KEY = 'ps9_errlog', MAX_ERR = 40, MAX_ACT = 40;
const BUILD = typeof __PS9_BUILD__ !== 'undefined' ? __PS9_BUILD__ : 'dev';
let log = [], acts = [], A = null, lastToast = 0;
try { log = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { log = []; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(log.slice(-MAX_ERR))); } catch { } };
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const short = s => String(s == null ? '' : s).replace(/https?:\/\/[^\s)]+\/(?=[^/\s)]+\.(js|mjs))/g, '').slice(0, 4000);

function platform() {
  const C = window.Capacitor;
  if (C && C.isNativePlatform && C.isNativePlatform()) return 'Android (APK)';
  if (window.ps9desktop) return 'Windows (программа)';
  return 'Браузер';
}
export function record(kind, err, extra) {
  const msg = err && err.message ? err.message : String(err);
  const stack = err && err.stack ? short(err.stack) : '';
  const last = log[log.length - 1];
  if (last && last.msg === msg && last.kind === kind) { last.n = (last.n || 1) + 1; last.t = now(); save(); return; }
  log.push({ t: now(), kind, msg: short(msg), stack, extra: extra ? short(extra) : '', acts: acts.slice(-8).map(a => a.n) });
  if (log.length > MAX_ERR) log = log.slice(-MAX_ERR); save();
  if (kind !== 'console' && A && Date.now() - lastToast > 20000) { lastToast = Date.now(); try { A.toast('Произошла ошибка. Отчёт: Справка → Отчёт об ошибках', 5000); } catch { } }
}
export function action(name) { acts.push({ t: now(), n: String(name).slice(0, 80) }); if (acts.length > MAX_ACT) acts.shift(); }

// catch everything as early as possible (this module is imported first)
window.addEventListener('error', e => {
  if (e.target && e.target !== window && (e.target.src || e.target.href)) return record('resource', 'Не загрузился файл: ' + (e.target.src || e.target.href));
  record('error', e.error || e.message, e.filename ? `${short(e.filename)}:${e.lineno}:${e.colno}` : '');
}, true);
window.addEventListener('unhandledrejection', e => record('promise', e.reason || 'Promise rejected'));
const ce = console.error.bind(console);
console.error = (...a) => { try { record('console', a.find(x => x instanceof Error) || a.map(x => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ')); } catch { } ce(...a); };

export function reportText() {
  const d = A && A.doc, mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' МБ' : '—';
  const L = [
    '=== Отчёт об ошибках PhotoSiris9 ===',
    `Версия: ${BUILD} · ${platform()}`,
    `Время отчёта: ${now()}`,
    `Устройство: ${navigator.userAgent}`,
    `Экран: ${screen.width}×${screen.height} @${devicePixelRatio}x, окно ${innerWidth}×${innerHeight}, память JS ${mem}`,
    `Документ: ${d ? `${d.w}×${d.h}, слоёв ${d.layers.length}` : 'нет'}`,
    '',
    `--- Ошибки (${log.length}) ---`,
  ];
  if (!log.length) L.push('Ошибок не зафиксировано.');
  log.forEach((e, i) => {
    L.push('', `#${i + 1} [${e.t}] ${e.kind}${e.n > 1 ? ` (×${e.n})` : ''}: ${e.msg}`);
    if (e.extra) L.push('  где: ' + e.extra);
    if (e.acts && e.acts.length) L.push('  перед этим: ' + e.acts.join(' → '));
    if (e.stack) L.push(e.stack.split('\n').slice(0, 12).map(s => '  ' + s.trim()).join('\n'));
  });
  L.push('', '--- Последние действия ---', ...(acts.length ? acts.slice(-20).map(a => `${a.t}  ${a.n}`) : ['нет']));
  return L.join('\n');
}
export function clearLog() { log = []; save(); }
export const errorCount = () => log.filter(e => e.kind !== 'console').length;

export function initReport(app) {
  A = app;
  // remember what the user did, so a report shows the steps before an error
  const wrap = (k, label) => { const f = A[k]; if (typeof f !== 'function') return; A[k] = function (...a) { try { const n = label(...a); if (n) action(n); } catch { } return f.apply(this, a); }; };
  wrap('commit', n => n);
  wrap('newDoc', (w, h) => `Новый документ ${w}×${h}`);
  wrap('undo', () => 'Отменить'); wrap('redo', () => 'Повторить');
  wrap('toast', m => String(m).startsWith('Произошла ошибка') ? null : 'Сообщение: ' + m);
}

export function showReport(download) {
  const m = document.querySelector('#modal'); m.innerHTML = '';
  const t = document.createElement('template');
  t.innerHTML = `<div class="dlg" style="width:min(720px,96vw)"><div class="dh">Отчёт об ошибках</div><div class="db">
    <p class="muted">Скопируйте отчёт или сохраните файл и пришлите его разработчику — по нему ошибку можно найти и исправить. В отчёте нет ваших фото и ключей API.</p>
    <textarea readonly style="width:100%;height:min(52vh,420px);font:12px/1.4 ui-monospace,Consolas,monospace;white-space:pre;user-select:text;-webkit-user-select:text"></textarea>
  </div><div class="df"><button class="btn clr">Очистить</button><span style="flex:1"></span><button class="btn cls">Закрыть</button><button class="btn sv">Сохранить файл</button><button class="btn pri cp">Копировать</button></div></div>`;
  const d = t.content.firstChild, q = s => d.querySelector(s), ta = q('textarea');
  ta.value = reportText();
  const close = () => { m.classList.remove('on'); m.innerHTML = ''; };
  q('.cls').onclick = close;
  q('.clr').onclick = () => { clearLog(); ta.value = reportText(); A.toast('Журнал ошибок очищен'); };
  q('.cp').onclick = async () => {
    try { await navigator.clipboard.writeText(ta.value); A.toast('Отчёт скопирован'); }
    catch { ta.focus(); ta.select(); document.execCommand('copy'); A.toast('Отчёт скопирован'); }
  };
  q('.sv').onclick = () => download(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }), `PS9-otchet-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`);
  m.appendChild(d); m.classList.add('on');
}
