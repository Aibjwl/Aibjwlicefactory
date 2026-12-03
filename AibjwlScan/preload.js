const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scanAPI', {
  getConfig: () => ipcRenderer.invoke('scan-config-get'),
  saveConfig: (config) => ipcRenderer.invoke('scan-config-save', config),
  getDeviceInfo: () => ipcRenderer.invoke('scan-device-info'),
  applyDeviceKey: (value) => ipcRenderer.invoke('scan-terminal-apply', value),
  getDeviceApplication: (value) => ipcRenderer.invoke('scan-terminal-status', value),
  getTheme: () => ipcRenderer.invoke('scan-theme-get'),
  setTheme: (theme) => ipcRenderer.invoke('scan-theme-set', theme),
  listSerialPorts: () => ipcRenderer.invoke('scan-serial-list'),
  getSerialState: () => ipcRenderer.invoke('scan-serial-state-get'),
  onSerialWeight: (callback) => {
    const listener = (event, value) => callback(value);
    ipcRenderer.on('scan-serial-weight', listener);
    return () => ipcRenderer.removeListener('scan-serial-weight', listener);
  },
  onSerialState: (callback) => {
    const listener = (event, value) => callback(value);
    ipcRenderer.on('scan-serial-state', listener);
    return () => ipcRenderer.removeListener('scan-serial-state', listener);
  },
  api: (request) => ipcRenderer.invoke('scan-api', request),
  quit: () => ipcRenderer.send('scan-quit'),
});
