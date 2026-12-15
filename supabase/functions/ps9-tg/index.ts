// PhotoSiris9 Telegram bot + Mini App backend (Supabase Edge Function)
//  POST /ps9-tg           — Telegram webhook (checked by secret header)
//  POST /ps9-tg/send      — Mini App sends a finished file (multipart: initData, name, file) → bot sends it to the user
//  GET  /ps9-tg/setup     — (re)configures webhook, menu button, commands, description. Safe to call any time.
const TOKEN = Deno.env.get('PS9_BOT_TOKEN') ?? '';
const WEBAPP = Deno.env.get('PS9_WEBAPP_URL') ?? 'https://photosiris9.onrender.com';
const SELF = 'https://kpslpahpsazbwifmteqd.supabase.co/functions/v1/ps9-tg';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'content-type': 'application/json' } });
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function hmac(key: Uint8Array | ArrayBuffer, msg: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(msg));
}
async function api(method: string, body: Record<string, unknown> | FormData) {
  const isForm = body instanceof FormData;
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', body: isForm ? body : JSON.stringify(body), headers: isForm ? undefined : { 'content-type': 'application/json' } });
  return r.json();
}
const hookSecret = async () => hex(await crypto.subtle.digest('SHA-256', enc.encode('ps9:' + TOKEN))).slice(0, 48);
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
async function checkInit(initData: string) {
  const p = new URLSearchParams(initData), hash = p.get('hash'); if (!hash) return null; p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = await hmac(enc.encode('WebAppData'), TOKEN);
  if (hex(await hmac(new Uint8Array(secret), dcs)) !== hash) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date') || 0) > 86400 * 7) return null;
  try { return JSON.parse(p.get('user') || 'null'); } catch { return null; }
}
const openBtn = { inline_keyboard: [[{ text: '🎨 Открыть PhotoSiris9', web_app: { url: WEBAPP } }]] };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (!TOKEN) return json({ ok: false, error: 'Токен бота не настроен' }, 500);
  const path = new URL(req.url).pathname;

  if (path.endsWith('/setup')) {
    const sec = await hookSecret();
    const r = {
      me: await api('getMe', {}),
      webhook: await api('setWebhook', { url: SELF, secret_token: sec, allowed_updates: ['message'], drop_pending_updates: true }),
      menu: await api('setChatMenuButton', { menu_button: { type: 'web_app', text: '🎨 Редактор', web_app: { url: WEBAPP } } }),
      commands: await api('setMyCommands', { commands: [{ command: 'start', description: 'Открыть фоторедактор' }, { command: 'help', description: 'Как пользоваться' }] }),
      desc: await api('setMyDescription', { description: 'PhotoSiris9 — фоторедактор прямо в Telegram: фильтры, ретушь, удаление фона, текст, ИИ-помощник и улучшение качества ×2/×4. Нажмите «Старт».' }),
      short: await api('setMyShortDescription', { short_description: 'Фоторедактор PhotoSiris9 в Telegram' }),
    };
    return json({ ok: true, webapp: WEBAPP, bot: r.me?.result?.username, webhook: r.webhook, menu: r.menu });
  }

  if (path.endsWith('/send')) {
    if (req.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405);
    const fd = await req.formData(); const user = await checkInit(String(fd.get('initData') || ''));
    if (!user?.id) return json({ ok: false, error: 'Откройте редактор заново из бота' }, 401);
    const file = fd.get('file'); if (!(file instanceof File)) return json({ ok: false, error: 'нет файла' }, 400);
    const name = String(fd.get('name') || file.name || 'PhotoSiris9.png').slice(0, 120);
    const out = new FormData(); out.append('chat_id', String(user.id)); out.append('document', file, name); out.append('caption', '✅ Сохранено в PhotoSiris9');
    const r = await api('sendDocument', out);
    if (!r.ok) return json({ ok: false, error: r.description || 'Telegram не принял файл' }, 502);
    return json({ ok: true });
  }

  // webhook
  if (req.headers.get('x-telegram-bot-api-secret-token') !== await hookSecret()) return new Response('forbidden', { status: 403 });
  const u = await req.json().catch(() => ({})); const m = u.message; if (!m?.chat?.id) return new Response('ok');
  const t = String(m.text || '');
  if (t.startsWith('/help')) {
    await api('sendMessage', { chat_id: m.chat.id, parse_mode: 'HTML', reply_markup: openBtn, text: '<b>Как пользоваться</b>\n1. Нажмите «🎨 Открыть PhotoSiris9».\n2. Выберите фото из галереи.\n3. Редактируйте: фильтры, коррекция, ретушь, «Улучшить ×2/×4», фон, текст, ИИ-помощник.\n4. Нажмите «Сохранить» — готовое фото придёт сюда, в этот чат, файлом в полном качестве.' });
  } else if (m.photo || m.document) {
    await api('sendMessage', { chat_id: m.chat.id, reply_markup: openBtn, text: 'Откройте редактор и выберите это фото из галереи — я пришлю результат сюда.' });
  } else {
    await api('sendMessage', { chat_id: m.chat.id, reply_markup: openBtn, text: `Привет${m.from?.first_name ? ', ' + m.from.first_name : ''}! 👋\nЭто PhotoSiris9 — фоторедактор прямо в Telegram.\n\nНажмите кнопку ниже, выберите фото и редактируйте. Готовое фото я пришлю сюда.` });
  }
  return new Response('ok');
});
