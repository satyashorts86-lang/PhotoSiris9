// Telegram Mini App integration: full-height, no swipe-to-close while drawing, saving goes to the chat with the bot
export const TG_FN = 'https://kpslpahpsazbwifmteqd.supabase.co/functions/v1/ps9-tg';
export const tg = () => { const W = window.Telegram && window.Telegram.WebApp; return W && W.initData ? W : null; };
export function initTG() {
  const W = tg(); if (!W) return;
  document.documentElement.classList.add('tg');
  try { W.ready(); W.expand(); } catch (e) { }
  try { W.disableVerticalSwipes && W.disableVerticalSwipes(); } catch (e) { }
  try { W.setHeaderColor && W.setHeaderColor('#121318'); W.setBackgroundColor && W.setBackgroundColor('#121318'); W.setBottomBarColor && W.setBottomBarColor('#121318'); } catch (e) { }
  try { W.enableClosingConfirmation && W.enableClosingConfirmation(); } catch (e) { }
}
// send a finished file to the user's chat with the bot
export async function tgSend(blob, name) {
  const W = tg(), toast = (m, t) => window.PS9 && window.PS9.toast(m, t);
  if (blob.size > 49e6) throw new Error('Файл больше 50 МБ — Telegram не примет. Сохраните в JPG или уменьшите размер');
  window.PS9 && window.PS9.busy && window.PS9.busy('Отправляю в чат…');
  try {
    const fd = new FormData(); fd.append('initData', W.initData); fd.append('name', name); fd.append('file', blob, name);
    const r = await fetch(TG_FN + '/send', { method: 'POST', body: fd }); const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || ('ошибка ' + r.status));
    toast('Готово! Файл «' + name + '» в чате с ботом', 4000);
    try { W.HapticFeedback && W.HapticFeedback.notificationOccurred('success'); } catch (e) { }
  } finally { window.PS9 && window.PS9.busy && window.PS9.busy(null); }
}
