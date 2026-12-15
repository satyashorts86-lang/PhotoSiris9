const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ps9desktop', {
  saveFile: (name, data) => ipcRenderer.invoke('save-file', name, data),
  onOpenFile: cb => ipcRenderer.on('open-file', (e, name, buf) => cb(name, buf)),
});
