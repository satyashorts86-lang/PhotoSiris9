// PhotoSiris9 — Windows desktop shell
const { app, BrowserWindow, protocol, net, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path'), fs = require('fs'), url = require('url'), http = require('http');
protocol.registerSchemesAsPrivileged([{ scheme: 'ps9', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
let win = null; const pending = [];
function fileArgs(argv) { return argv.slice(1).filter(a => !a.startsWith('-') && fs.existsSync(a) && fs.statSync(a).isFile()); }
function sendFile(p) { try { const buf = fs.readFileSync(p); win.webContents.send('open-file', path.basename(p), buf); } catch (e) { } }
function create() {
  win = new BrowserWindow({ width: 1500, height: 940, minWidth: 900, minHeight: 600, backgroundColor: '#0d0e12', title: 'PhotoSiris9', icon: path.join(__dirname, 'app', 'icon-512.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false } });
  Menu.setApplicationMenu(null);
  win.loadURL('ps9://app/index.html');
  win.webContents.on('did-finish-load', () => { for (const p of pending.splice(0)) sendFile(p); });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-prevent-unload', e => {
    const c = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Закрыть без сохранения', 'Отмена'], defaultId: 1, cancelId: 1, title: 'PhotoSiris9', message: 'Есть несохранённые изменения. Закрыть программу?' });
    if (c === 0) e.preventDefault();
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); for (const p of fileArgs(argv)) sendFile(p); } });
  app.whenReady().then(() => {
    protocol.handle('ps9', req => { const u = new URL(req.url); let p = decodeURIComponent(u.pathname); if (p === '/' || !p) p = '/index.html'; return net.fetch(url.pathToFileURL(path.join(__dirname, 'app', p)).toString()); });
    pending.push(...fileArgs(process.argv));
    ipcMain.handle('save-file', async (e, name, data) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'Файл', extensions: [path.extname(name).slice(1) || '*'] }] });
      if (r.canceled || !r.filePath) return null; fs.writeFileSync(r.filePath, Buffer.from(data)); return r.filePath;
    });
    // AI assistant requests to services that do not allow browser requests (Kimi)
    ipcMain.handle('http-post', async (e, u, headers, body) => {
      if (!/^https:\/\/(api\.moonshot\.(ai|cn)|api\.openai\.com)\//.test(u)) throw new Error('Адрес не разрешён');
      const r = await net.fetch(u, { method: 'POST', headers, body }); return { status: r.status, text: await r.text() };
    });
    // Google sign-in: open the system browser, catch the redirect on a one-time local page
    let oauthServer = null;
    ipcMain.handle('oauth', (e, authUrl) => new Promise((resolve, reject) => {
      if (oauthServer) { try { oauthServer.close(); } catch { } oauthServer = null; }
      const page = '<!doctype html><meta charset="utf-8"><title>PhotoSiris9</title><body style="font:16px system-ui;background:#0d0e12;color:#e8e9f0;display:grid;place-items:center;height:100vh;margin:0"><div id="m">Завершаем вход…</div><script>fetch("/done?"+location.hash.slice(1)+"&"+location.search.slice(1)).then(()=>{m.textContent="Вход выполнен. Можно вернуться в PhotoSiris9 и закрыть эту вкладку."})</script>';
      const done = (fn, v) => { clearTimeout(timer); try { oauthServer.close(); } catch { } oauthServer = null; fn(v); };
      oauthServer = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname === '/auth') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page); return; }
        if (u.pathname === '/done') { res.writeHead(200); res.end('ok'); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } done(resolve, u.search.slice(1)); return; }
        res.writeHead(404); res.end();
      });
      oauthServer.on('error', err => done(reject, new Error('Порт 53682 занят: ' + err.message)));
      const timer = setTimeout(() => done(reject, new Error('Время входа истекло')), 5 * 60 * 1000);
      oauthServer.listen(53682, '127.0.0.1', () => shell.openExternal(authUrl));
    }));
    create();
  });
  app.on('window-all-closed', () => app.quit());
}
