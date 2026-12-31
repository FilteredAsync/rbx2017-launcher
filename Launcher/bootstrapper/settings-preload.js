'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('radon', {
  get: () => ipcRenderer.invoke('standalone:get'),
  set: (change) => ipcRenderer.invoke('standalone:set', change),
  openLog: () => ipcRenderer.invoke('standalone:log'),
});
