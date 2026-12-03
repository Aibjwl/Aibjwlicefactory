// 安全暴露窗口控制 API 给页面（与客户端 erp 同一套约定）
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('winAPI', {
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  ensureMaximized: () => ipcRenderer.send('win-ensure-maximized'),
  close: () => ipcRenderer.send('win-close'),
  resize: (w, h) => ipcRenderer.send('win-resize', w, h),
});
