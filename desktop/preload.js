const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ps9desktop', {
  saveFile: (name, data) => ipcRenderer.invoke('save-file', name, data),
  oauth: authUrl => ipcRenderer.invoke('oauth', authUrl),
  onOpenFile: cb => ipcRenderer.on('open-file', (e, name, buf) => cb(name, buf)),
});
