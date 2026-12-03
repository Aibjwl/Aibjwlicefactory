// 安全暴露窗口控制 API 给页面
const { contextBridge, ipcRenderer } = require('electron');
const initialTheme = (() => {
  const arg = process.argv.find(v => v.startsWith('--client-theme='));
  const value = arg ? arg.slice('--client-theme='.length) : 'dark';
  return ['light', 'orange', 'dark'].includes(value) ? value : 'dark';
})();
contextBridge.exposeInMainWorld('winAPI', {
  initialTheme,
  getTheme: () => ipcRenderer.invoke('ui-theme-get'),
  setTheme: (theme) => ipcRenderer.invoke('ui-theme-set', theme),
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  ensureMaximized: () => ipcRenderer.send('win-ensure-maximized'),
  close: () => ipcRenderer.send('win-close'),
  resize: (w, h) => ipcRenderer.send('win-resize', w, h),
  // 连接提示页专用
  connAction: (action) => ipcRenderer.send('conn-action', action),
  getConnectionConfig: () => ipcRenderer.invoke('connection-config-get'),
  saveConnectionConfig: (config) => ipcRenderer.invoke('connection-config-save', config),
  getHikWebSdkBase: () => ipcRenderer.invoke('hik-websdk-base'),
  getHikPluginStatus: () => ipcRenderer.invoke('hik-plugin-status'),
  installHikPlugin: () => ipcRenderer.invoke('hik-plugin-install'),
  listPrinters: () => ipcRenderer.invoke('printers-list'),
  // 激活页：提交输入的序列号
  connSubmit: (serial) => ipcRenderer.send('conn-submit', serial),
  onConnState: (cb) => ipcRenderer.on('conn-state', (e, data) => cb(data)),
  printHtml: (html, widthMm, heightMm, deviceName, landscape) => ipcRenderer.invoke('print-html', { html, widthMm, heightMm, deviceName, landscape }),
});
