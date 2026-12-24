'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('boot', {
  onView: (callback) => ipcRenderer.on('boot:view', (event, view) => callback(view)),
  pick: (id) => ipcRenderer.send('boot:pick', id),
});
