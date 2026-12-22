'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('aura', {
  info: () => ipcRenderer.invoke('app:info'),
  listSources: () => ipcRenderer.invoke('sources:list'),
  prepareCapture: (options) => ipcRenderer.invoke('capture:prepare', options),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  log: (message) => ipcRenderer.send('log:write', String(message)),
  openLog: () => ipcRenderer.invoke('log:open'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  openPath: (target) => ipcRenderer.invoke('shell:open-path', target),
  showItemInFolder: (target) => ipcRenderer.invoke('shell:show-item', target),

  recording: {
    begin: (meta) => ipcRenderer.invoke('recording:begin', meta),
    chunk: (token, data) => ipcRenderer.send('recording:chunk', { token, data }),
    finish: (token, meta) => ipcRenderer.invoke('recording:finish', { token, meta }),
    cancel: (token) => ipcRenderer.invoke('recording:cancel', { token }),
    setActive: (active) => ipcRenderer.invoke('recording:active', active),
  },

  library: {
    list: () => ipcRenderer.invoke('library:list'),
    remove: (id) => ipcRenderer.invoke('library:delete', id),
    convert: (id) => ipcRenderer.invoke('library:convert', id),
    extractAudio: (id) => ipcRenderer.invoke('library:extract-audio', id),
    reveal: (id) => ipcRenderer.invoke('library:reveal', id),
    openFolder: () => ipcRenderer.invoke('library:open-folder'),
  },

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    restore: () => ipcRenderer.send('window:restore'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    getState: () => ipcRenderer.invoke('window:state'),
    onState: (callback) => subscribe('window:state', callback),
  },

  onShortcut: (callback) => subscribe('shortcut', callback),
  onConvertProgress: (callback) => subscribe('convert:progress', callback),
  onThemeChanged: (callback) => subscribe('theme:changed', callback),
});
