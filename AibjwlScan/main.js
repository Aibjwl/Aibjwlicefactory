const { app, BrowserWindow, Menu, ipcMain, globalShortcut, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { execSync } = require('child_process');
const { DEFAULT_SERIAL, normalizeSerialConfig, parseWeightKg } = require('./serial-weight');
const { runDir: clientRunDir, normalizeServerUrl } = require('./client-shared');

let SerialPortCtor = null;
try {
  ({ SerialPort: SerialPortCtor } = require('serialport'));
} catch (e) {}

const RUN_DIR = clientRunDir(app);
const LEGACY_CONFIG_PATH = path.join(RUN_DIR, 'config.json');
const CONFIG_PATH = path.join(app.getPath('userData'), 'terminal-config.bin');
const UI_SETTINGS_PATH = path.join(app.getPath('userData'), 'ui-settings.bin');
const LEGACY_UI_SETTINGS_PATH = path.join(app.getPath('userData'), 'ui-settings.json');
const DEFAULT_CONFIG = {
  serverUrl: 'http://127.0.0.1:3100',
  deviceKey: '',
  stationName: '流程卡登记终端',
  serial: DEFAULT_SERIAL,
};

function normalizeConfig(raw) {
  return {
    serverUrl: normalizeServerUrl(raw && raw.serverUrl || DEFAULT_CONFIG.serverUrl),
    deviceKey: String(raw && raw.deviceKey || DEFAULT_CONFIG.deviceKey).trim(),
    stationName: String(raw && raw.stationName || DEFAULT_CONFIG.stationName).trim().slice(0, 80),
    serial: normalizeSerialConfig(raw && raw.serial),
  };
}

function writeEncryptedConfig(config) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不支持配置加密存储');
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, safeStorage.encryptString(JSON.stringify(config)), { mode: 0o600 });
}

function readConfig() {
  try {
    return normalizeConfig(JSON.parse(safeStorage.decryptString(fs.readFileSync(CONFIG_PATH))));
  } catch (e) {}
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(LEGACY_CONFIG_PATH, 'utf8')));
  } catch (e) {}
  return normalizeConfig(DEFAULT_CONFIG);
}

function ensureConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    const config = readConfig();
    writeEncryptedConfig(config);
    try { fs.rmSync(LEGACY_CONFIG_PATH, { force: true }); } catch (e) {}
  }
  if (!fs.existsSync(UI_SETTINGS_PATH) && fs.existsSync(LEGACY_UI_SETTINGS_PATH)) {
    saveTheme(readTheme());
    try { fs.rmSync(LEGACY_UI_SETTINGS_PATH, { force: true }); } catch (e) {}
  }
}

function saveConfig(value) {
  const config = normalizeConfig({
    serverUrl: normalizeServerUrl(value && value.serverUrl),
    deviceKey: String(value && value.deviceKey || '').trim(),
    stationName: String(value && value.stationName || '').trim().slice(0, 80) || DEFAULT_CONFIG.stationName,
    serial: normalizeSerialConfig(value && value.serial),
  });
  if (!config.deviceKey) throw new Error('请输入设备密钥');
  if (config.serial.enabled && !config.serial.path) throw new Error('启用 RS232 后必须填写串口');
  writeEncryptedConfig(config);
  return readConfig();
}

let serialPort = null;
let serialBuffer = '';
let lastSerialWeight = null;
let serialState = { connected: false, enabled: false, message: 'RS232 未启用', path: '' };

function publishSerialState(value) {
  serialState = Object.assign({}, serialState, value || {});
  if (win && !win.isDestroyed()) win.webContents.send('scan-serial-state', serialState);
}

function publishSerialWeight(value) {
  lastSerialWeight = value;
  if (win && !win.isDestroyed()) win.webContents.send('scan-serial-weight', value);
}

function stopSerial() {
  const port = serialPort;
  serialPort = null;
  serialBuffer = '';
  if (port && port.isOpen) {
    try { port.close(() => {}); } catch (e) {}
  }
}

function startSerial() {
  stopSerial();
  const config = readConfig().serial;
  if (!config.enabled) {
    publishSerialState({ connected: false, enabled: false, message: 'RS232 未启用', path: '' });
    return;
  }
  if (!SerialPortCtor) {
    publishSerialState({ connected: false, enabled: true, path: config.path, message: '串口组件未安装' });
    return;
  }

  publishSerialState({ connected: false, enabled: true, path: config.path, message: '正在连接 ' + config.path });
  let port;
  try {
    port = new SerialPortCtor({
      path: config.path,
      baudRate: config.baudRate,
      dataBits: config.dataBits,
      stopBits: config.stopBits,
      parity: config.parity,
      autoOpen: false,
    });
  } catch (err) {
    publishSerialState({ connected: false, enabled: true, path: config.path, message: '串口初始化失败：' + err.message });
    return;
  }
  serialPort = port;
  port.on('open', () => {
    publishSerialState({ connected: true, enabled: true, path: config.path, message: 'RS232 已连接 ' + config.path });
  });
  port.on('data', (chunk) => {
    serialBuffer += chunk.toString('utf8');
    if (serialBuffer.length > 1024) serialBuffer = serialBuffer.slice(-512);
    const lines = serialBuffer.split(/\r\n|\n|\r/);
    serialBuffer = lines.pop() || '';
    const candidates = lines.filter(line => String(line).trim());
    if (!candidates.length && (serialBuffer.length >= 32 || /(?:kg|g)\s*$/i.test(serialBuffer))) {
      candidates.push(serialBuffer);
      serialBuffer = '';
    }
    for (const line of candidates) {
      const weightKg = parseWeightKg(line, config.unit);
      if (weightKg == null) continue;
      publishSerialWeight({
        weightKg,
        raw: String(line).trim().slice(0, 120),
        readingAt: new Date().toISOString(),
      });
    }
  });
  port.on('error', (err) => {
    if (serialPort === port) {
      publishSerialState({ connected: false, enabled: true, path: config.path, message: 'RS232 异常：' + err.message });
    }
  });
  port.on('close', () => {
    if (serialPort === port) {
      serialPort = null;
      publishSerialState({ connected: false, enabled: true, path: config.path, message: 'RS232 已断开' });
    }
  });
  port.open((err) => {
    if (err) publishSerialState({ connected: false, enabled: true, path: config.path, message: '串口打开失败：' + err.message });
  });
}

const DEVICE_SALT = 'ZhiYanERP-FlowScan-2026';
let _deviceCode = '';
function getDeviceCode() {
  if (_deviceCode) return _deviceCode;
  let source = '';
  try {
    const out = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid',
      { timeout: 3000, windowsHide: true }).toString();
    const match = out.match(/MachineGuid\s+REG_SZ\s+(\S+)/i);
    if (match) source = 'guid:' + match[1].toLowerCase();
  } catch (e) {}
  if (!source) source = 'host:' + os.hostname() + '|' + os.userInfo().username;
  const hash = crypto.createHash('sha256').update(DEVICE_SALT + '|' + source).digest('hex').slice(0, 16).toUpperCase();
  _deviceCode = (hash.match(/.{1,4}/g) || []).join('-');
  return _deviceCode;
}

async function callTerminalApi(serverUrl, route, method, body) {
  try {
    const response = await fetch(normalizeServerUrl(serverUrl) + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    return { ok: response.ok && !!(json && json.ok), status: response.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, message: '无法连接服务端：' + err.message };
  }
}

function readTheme() {
  try {
    const value = JSON.parse(safeStorage.decryptString(fs.readFileSync(UI_SETTINGS_PATH)));
    return value.theme === 'light' ? 'light' : 'dark';
  } catch (e) {}
  try {
    const value = JSON.parse(fs.readFileSync(LEGACY_UI_SETTINGS_PATH, 'utf8'));
    return value.theme === 'light' ? 'light' : 'dark';
  } catch (e) { return 'dark'; }
}

function saveTheme(theme) {
  const value = theme === 'light' ? 'light' : 'dark';
  try {
    fs.mkdirSync(path.dirname(UI_SETTINGS_PATH), { recursive: true });
    if (!safeStorage.isEncryptionAvailable()) return value;
    fs.writeFileSync(UI_SETTINGS_PATH, safeStorage.encryptString(JSON.stringify({ theme: value })), { mode: 0o600 });
  } catch (e) {}
  return value;
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();
let win = null;
let quitting = false;

ipcMain.handle('scan-config-get', () => readConfig());
ipcMain.handle('scan-config-save', (e, value) => {
  try {
    const config = saveConfig(value);
    startSerial();
    return { ok: true, config };
  }
  catch (err) { return { ok: false, message: err.message }; }
});
ipcMain.handle('scan-serial-list', async () => {
  if (!SerialPortCtor || typeof SerialPortCtor.list !== 'function') {
    return { ok: false, message: '串口组件未安装', ports: [] };
  }
  try {
    const ports = await SerialPortCtor.list();
    return {
      ok: true,
      ports: ports.map(port => ({
        path: String(port.path || ''),
        manufacturer: String(port.manufacturer || '').slice(0, 80),
      })).filter(port => port.path),
    };
  } catch (err) {
    return { ok: false, message: err.message, ports: [] };
  }
});
ipcMain.handle('scan-serial-state-get', () => ({ ...serialState, lastWeight: lastSerialWeight }));
ipcMain.handle('scan-device-info', () => ({ deviceCode: getDeviceCode(), hostName: os.hostname() }));
ipcMain.handle('scan-terminal-apply', (e, value) => callTerminalApi(value && value.serverUrl, '/api/terminal/apply', 'POST', {
  deviceCode: getDeviceCode(),
  stationName: String(value && value.stationName || '').trim().slice(0, 80),
  hostName: os.hostname().slice(0, 80),
}));
ipcMain.handle('scan-terminal-status', (e, value) => callTerminalApi(
  value && value.serverUrl,
  '/api/terminal/status?deviceCode=' + encodeURIComponent(getDeviceCode()),
  'GET'
));
ipcMain.handle('scan-theme-get', () => readTheme());
ipcMain.handle('scan-theme-set', (e, theme) => saveTheme(theme));
ipcMain.handle('scan-api', async (e, request) => {
  try {
    const route = String(request && request.path || '');
    const routePath = route.split('?')[0];
    if (!routePath.startsWith('/api/production-work/') && !routePath.startsWith('/api/terminal/') && routePath !== '/api/health') {
      return { ok: false, status: 400, message: '不允许的接口路径' };
    }
    const config = readConfig();
    const response = await fetch(config.serverUrl + route, {
      method: request && request.method === 'POST' ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Key': config.deviceKey,
        'X-Device-Code': getDeviceCode(),
        'X-Device-Name': encodeURIComponent(config.stationName),
      },
      body: request && request.body != null ? JSON.stringify(request.body) : undefined,
    });
    const json = await response.json().catch(() => null);
    return { ok: response.ok && !!(json && json.ok), status: response.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, message: '无法连接服务端：' + err.message };
  }
});
ipcMain.on('scan-quit', () => {
  quitting = true;
  app.quit();
});

function createWindow() {
  win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 600,
    frame: false,
    fullscreen: true,
    kiosk: true,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#07101f',
    title: '智染云流程卡终端',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    const key = String(input.key || '').toLowerCase();
    const functionKey = /^f(?:[1-9]|1[0-2])$/.test(key);
    const blocked = input.control || input.alt || input.meta || functionKey ||
      ['escape', 'browserback', 'browserforward'].includes(key);
    if (blocked) event.preventDefault();
  });
  win.once('ready-to-show', () => {
    win.setFullScreen(true);
    win.show();
    win.focus();
  });
  win.on('closed', () => { win = null; });
  win.on('close', (event) => {
    if (!quitting) event.preventDefault();
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

if (hasLock) app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.whenReady().then(() => {
  if (!hasLock) return;
  Menu.setApplicationMenu(null);
  [
    'CommandOrControl+R', 'CommandOrControl+Shift+R', 'F5', 'F11', 'F12',
    'CommandOrControl+W', 'CommandOrControl+N', 'CommandOrControl+T',
    'CommandOrControl+Shift+I', 'CommandOrControl+Shift+J', 'CommandOrControl+Shift+C',
    'CommandOrControl+Plus', 'CommandOrControl+-', 'CommandOrControl+0',
    'Alt+F4', 'Alt+Left', 'Alt+Right',
  ].forEach((accelerator) => {
    try { globalShortcut.register(accelerator, () => {}); } catch (e) {}
  });
  ensureConfig();
  createWindow();
  startSerial();
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
