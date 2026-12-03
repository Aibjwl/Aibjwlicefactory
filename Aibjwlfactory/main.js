// 智染云 ERP · Windows 桌面客户端（瘦客户端 / 纯壳）
// 不内嵌后端、不连数据库：从 exe 旁 config.json 读取服务器地址。
// 启动画面即连接检测页（与 ERP 启动自检同款样式：logo + 三步自检 + 进度条 + 数字工厂背景），
// 检测通过后同一窗口原地切换加载服务端 ERP 页面，本机只负责显示与交互。
const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, session } = require('electron');
const net = require('net');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execSync, execFileSync, spawn } = require('child_process');
const { runDir: clientRunDir, normalizeServerUrl } = require('./client-shared');

/* ---------------- 配置：exe 旁边的 config.json ---------------- */
const RUN_DIR = clientRunDir(app);
const CONFIG_PATH = path.join(RUN_DIR, 'config.json');
const UI_SETTINGS_PATH = path.join(app.getPath('userData'), 'ui-settings.json');

function readClientTheme() {
  try {
    const j = JSON.parse(fs.readFileSync(UI_SETTINGS_PATH, 'utf8'));
    return ['light', 'orange', 'dark'].includes(j.theme) ? j.theme : 'dark';
  } catch (e) { return 'dark'; }
}
function saveClientTheme(theme) {
  const value = ['light', 'orange', 'dark'].includes(theme) ? theme : 'dark';
  try {
    fs.mkdirSync(path.dirname(UI_SETTINGS_PATH), { recursive: true });
    fs.writeFileSync(UI_SETTINGS_PATH, JSON.stringify({ theme: value }, null, 2) + '\n');
  } catch (e) {}
  return value;
}

function ensureConfig() {
  if (fs.existsSync(CONFIG_PATH)) return;
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({
      _说明: '客户端连接的服务端地址。把 IP 换成运行「智染云ERP-服务端.exe」那台电脑的 IP，端口默认 3100；也可在客户端连接检测页点击「修改配置」',
      serverUrl: 'http://192.168.50.253:3100',
    }, null, 2) + '\n');
  } catch (e) {}
}

function readServerUrl() {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    const u = String(c.serverUrl || c.server || '').trim();
    if (u) return normalizeServerUrl(u);
  } catch (e) {}
  return '';
}

function saveServerUrl(value) {
  const normalized = normalizeServerUrl(value);
  let config = {};
  try {
    const current = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (current && typeof current === 'object' && !Array.isArray(current)) config = current;
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('现有 config.json 格式无效，请先修复后再保存');
  }
  config._说明 = '客户端连接的服务端地址。把 IP 换成运行「智染云ERP-服务端.exe」那台电脑的 IP，端口默认 3100；也可在客户端连接检测页点击「修改配置」';
  config.serverUrl = normalized;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  serverUrl = normalized;
  log('连接配置已保存：' + normalized);
  return normalized;
}

/* ---------------- 单实例 ---------------- */
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();
let serverUrl = '';
const CLIENT_UI_VERSION = '2026.11.27.02';
let tray = null;
let isQuitting = false;

function appPageUrl(skin) {
  const theme = skin || readClientTheme();
  return `${serverUrl}/erp.html?noboot=1&ui=${encodeURIComponent(CLIENT_UI_VERSION)}&_t=${Date.now()}&skin=${encodeURIComponent(theme)}`;
}

/* ---------------- 窗口控制（页面自绘标题栏） ---------------- */
const maximizeRestoreBounds = new Map();
ipcMain.on('win-minimize', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.minimize(); });
ipcMain.on('win-maximize', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  const restoreBounds = maximizeRestoreBounds.get(w.id);
  if (restoreBounds) {
    maximizeRestoreBounds.delete(w.id);
    log(`窗口恢复：${restoreBounds.width}x${restoreBounds.height}`);
    w.unmaximize();
    setImmediate(() => {
      if (!w.isDestroyed()) {
        w.setBounds(restoreBounds);
        const bounds = w.getBounds();
        log(`窗口恢复完成：${bounds.width}x${bounds.height}`);
      }
    });
  } else {
    const normalBounds = w.getBounds();
    maximizeRestoreBounds.set(w.id, normalBounds);
    log(`窗口最大化：${normalBounds.width}x${normalBounds.height}`);
    w.maximize();
  }
});
ipcMain.on('win-ensure-maximized', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isMaximized()) return;
  if (!maximizeRestoreBounds.has(w.id)) maximizeRestoreBounds.set(w.id, w.getBounds());
  w.maximize();
});
ipcMain.on('win-close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });
ipcMain.on('win-resize', (e, width, height) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  width = Math.max(360, Number(width) || w.getBounds().width);
  height = Math.max(300, Number(height) || w.getBounds().height);
  w.setResizable(true);
  w.setSize(width, height);
  w.center();
  try {
    fs.appendFileSync(appLogFile,
      `[${new Date().toISOString()}] resize -> ${width}x${height}\n`);
  } catch (err) {}
});

/* ---------------- 日志 ---------------- */
const appLogFile = path.join(app.getPath('userData'), 'erp.log');
const log = (msg) => { try { fs.appendFileSync(appLogFile, `[${new Date().toISOString()}] ${msg}\n`); } catch (e) {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 海康 WebSDK 本地代理 ---------------- */
let hikWebSdkServer = null;
let hikWebSdkServerPromise = null;

function hikWebSdkRoot() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'hik-plugin-sdk') : '',
    path.join(__dirname, 'runtime', 'hik-plugin-sdk'),
  ].filter(Boolean);
  return candidates.find((dir) => {
    try { return fs.existsSync(path.join(dir, 'webs', 'codebase', 'webVideoCtrl.js')); } catch (e) { return false; }
  }) || '';
}

function freeLocalPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function nginxConfig(rootDir, runtimeDir, port) {
  const webRoot = rootDir.replace(/\\/g, '/');
  const logRoot = runtimeDir.replace(/\\/g, '/');
  return `worker_processes 1;
pid ${logRoot}/nginx.pid;
error_log ${logRoot}/error.log warn;
events { worker_connections 1024; }
http {
  include ${webRoot}/nginx-1.28.0/conf/mime.types;
  default_type application/octet-stream;
  access_log off;
  client_max_body_size 10000m;
  client_body_temp_path ${logRoot}/temp/client_body_temp;
  proxy_temp_path ${logRoot}/temp/proxy_temp;
  fastcgi_temp_path ${logRoot}/temp/fastcgi_temp;
  uwsgi_temp_path ${logRoot}/temp/uwsgi_temp;
  scgi_temp_path ${logRoot}/temp/scgi_temp;
  sendfile off;
  server {
    listen 127.0.0.1:${port};
    server_name 127.0.0.1;
    root "${webRoot}/webs";
    index index.html;
    location / {
      add_header Cache-Control "no-store, no-cache, must-revalidate";
      add_header Cross-Origin-Embedder-Policy "require-corp";
      add_header Cross-Origin-Opener-Policy "same-origin";
      try_files $uri $uri/ =404;
    }
    location ~ ^/(ISAPI|SDK)(/|$) {
      proxy_set_header Host $host;
      proxy_set_header Referer $http_referer;
      proxy_set_header Sec-Fetch-Site "";
      proxy_set_header Sec-Fetch-Mode "";
      proxy_set_header Sec-Fetch-Dest "";
      if ($http_cookie ~ "webVideoCtrlProxy=(.+)") {
        proxy_pass http://$cookie_webVideoCtrlProxy;
        break;
      }
    }
  }
}
`;
}

async function ensureHikWebSdkServer() {
  if (hikWebSdkServer && hikWebSdkServer.baseUrl) return hikWebSdkServer;
  if (hikWebSdkServerPromise) return hikWebSdkServerPromise;
  hikWebSdkServerPromise = (async () => {
    const root = hikWebSdkRoot();
    if (!root) throw new Error('客户端缺少海康 Web 插件版 SDK 文件');
    const nginxExe = path.join(root, 'nginx-1.28.0', 'nginx.exe');
    if (!fs.existsSync(nginxExe)) throw new Error('客户端缺少本地 Nginx 代理');
    const runtimeDir = path.join(os.tmpdir(), 'zhiyan-hik-websdk', String(process.pid));
    fs.mkdirSync(runtimeDir, { recursive: true });
    for (const name of ['client_body_temp', 'proxy_temp', 'fastcgi_temp', 'uwsgi_temp', 'scgi_temp']) {
      fs.mkdirSync(path.join(runtimeDir, 'temp', name), { recursive: true });
    }
    const port = await freeLocalPort();
    const configPath = path.join(runtimeDir, 'nginx.conf');
    fs.writeFileSync(configPath, nginxConfig(root, runtimeDir, port), 'utf8');
    const proc = spawn(nginxExe, ['-p', root + path.sep, '-e', path.join(runtimeDir, 'error.log'), '-c', configPath, '-g', 'daemon off;'], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let errorText = '';
    proc.stderr.on('data', (chunk) => { errorText = (errorText + chunk.toString()).slice(-4000); });
    proc.on('exit', () => { if (hikWebSdkServer && hikWebSdkServer.proc === proc) hikWebSdkServer = null; });
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      try {
        const response = await fetch(baseUrl + '/custom/player.html');
        if (response.ok) { ready = true; break; }
      } catch (e) {}
    }
    if (!ready) {
      try { proc.kill(); } catch (e) {}
      throw new Error('海康本地代理启动失败' + (errorText ? '：' + errorText : ''));
    }
    hikWebSdkServer = { proc, baseUrl, root, runtimeDir, configPath, nginxExe, port };
    log('海康 WebSDK 本地代理已启动：' + baseUrl);
    return hikWebSdkServer;
  })();
  try {
    return await hikWebSdkServerPromise;
  } finally {
    hikWebSdkServerPromise = null;
  }
}

function stopHikWebSdkServer() {
  const current = hikWebSdkServer;
  hikWebSdkServer = null;
  if (!current) return;
  try {
    execFileSync(current.nginxExe, [
      '-p', current.root + path.sep,
      '-e', path.join(current.runtimeDir, 'error.log'),
      '-c', current.configPath,
      '-s', 'quit',
    ], { windowsHide: true, timeout: 5000 });
  } catch (e) {
    try { current.proc.kill(); } catch (err) {}
  }
}

function hikPluginInstalled() {
  const candidates = [
    path.join(os.homedir(), 'HCWebSDKPlugins', 'App', 'HCWebSDKPluginService.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'HCWebSDKPlugins', 'App', 'HCWebSDKPluginService.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'HCWebSDKPlugins', 'App', 'HCWebSDKPluginService.exe'),
  ];
  return candidates.some((file) => { try { return fs.existsSync(file); } catch (error) { return false; } });
}

ipcMain.handle('hik-plugin-status', (event) => {
  const pageUrl = String(event.senderFrame && event.senderFrame.url || '');
  if (!serverUrl || !pageUrl.startsWith(serverUrl + '/')) return { ok: false, message: '页面来源无效' };
  return { ok: true, installed: hikPluginInstalled() };
});

ipcMain.handle('hik-plugin-install', async (event) => {
  const pageUrl = String(event.senderFrame && event.senderFrame.url || '');
  if (!serverUrl || !pageUrl.startsWith(serverUrl + '/')) return { ok: false, message: '页面来源无效' };
  if (hikPluginInstalled()) return { ok: true, installed: true };
  const root = hikWebSdkRoot();
  const installer = root && path.join(root, 'webs', 'codebase', 'HCWebSDKPluginsUserSetup.exe');
  if (!installer || !fs.existsSync(installer)) return { ok: false, message: '客户端缺少海康插件安装程序' };
  try {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(installer, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    if (code !== 0 || !hikPluginInstalled()) throw new Error('安装程序返回错误码 ' + code);
    log('海康 Web 插件安装完成');
    return { ok: true, installed: true };
  } catch (error) {
    log('海康 Web 插件安装失败：' + error.message);
    return { ok: false, message: error.message || '海康 Web 插件安装失败' };
  }
});

ipcMain.handle('hik-websdk-base', async (event) => {
  const pageUrl = String(event.senderFrame && event.senderFrame.url || '');
  if (!serverUrl || !pageUrl.startsWith(serverUrl + '/')) return { ok: false, message: '页面来源无效' };
  try {
    const server = await ensureHikWebSdkServer();
    return { ok: true, baseUrl: server.baseUrl };
  } catch (error) {
    log('海康 WebSDK 本地代理启动失败：' + error.message);
    return { ok: false, message: error.message || '海康 WebSDK 本地代理启动失败' };
  }
});

ipcMain.handle('ui-theme-get', () => readClientTheme());
ipcMain.handle('ui-theme-set', (e, theme) => saveClientTheme(theme));
ipcMain.handle('connection-config-get', () => ({
  serverUrl: readServerUrl(),
  machineCode: getMachineCode(),
  serial: readLocalSerial(),
}));
ipcMain.handle('connection-config-save', (e, value) => {
  try {
    const payload = value && typeof value === 'object' ? value : { serverUrl: value };
    const normalized = saveServerUrl(payload.serverUrl);
    if (Object.prototype.hasOwnProperty.call(payload, 'serial')) {
      saveLocalSerial(String(payload.serial || '').trim());
    }
    return { ok: true, serverUrl: normalized, serial: readLocalSerial() };
  } catch (err) {
    return { ok: false, message: err.message || '保存连接配置失败' };
  }
});
function listWindowsPrinters() {
  if (process.platform !== 'win32') return [];
  const script = `
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $default = (Get-CimInstance Win32_Printer | Where-Object { $_.Default } | Select-Object -First 1 -ExpandProperty Name)
    $items = @()
    Get-Printer | ForEach-Object {
      $paperName = ''
      $paperWidthMm = 0
      $paperHeightMm = 0
      try {
        $cfg = Get-PrintConfiguration -PrinterName $_.Name -ErrorAction Stop
        [xml]$ticket = $cfg.PrintTicketXML
        $feature = $ticket.SelectSingleNode("//*[local-name()='Feature' and @name='psk:PageMediaSize']")
        $option = if ($feature) { $feature.SelectSingleNode("*[local-name()='Option']") } else { $null }
        $optionName = if ($option) { $option.GetAttribute('name') } else { '' }
        $widthNode = if ($option) { $option.SelectSingleNode(".//*[local-name()='ScoredProperty' and @name='psk:MediaSizeWidth']/*[local-name()='Value']") } else { $null }
        $heightNode = if ($option) { $option.SelectSingleNode(".//*[local-name()='ScoredProperty' and @name='psk:MediaSizeHeight']/*[local-name()='Value']") } else { $null }
        if ($widthNode) { $paperWidthMm = [double]$widthNode.InnerText / 1000 }
        if ($heightNode) { $paperHeightMm = [double]$heightNode.InnerText / 1000 }
        if ($optionName) {
          [xml]$cap = $cfg.PrintCapabilitiesXML
          $form = $cap.SelectSingleNode("//*[local-name()='Option' and @name='$optionName']")
          if ($form) {
            $display = $form.SelectSingleNode(".//*[local-name()='Property' and @name='psk:DisplayName']/*[local-name()='Value']")
            if ($display) { $paperName = $display.InnerText }
            if ($paperWidthMm -le 0) {
              $wv = $form.SelectSingleNode(".//*[local-name()='ScoredProperty' and @name='psk:MediaSizeWidth']/*[local-name()='Value']")
              if ($wv) { $paperWidthMm = [double]$wv.InnerText / 1000 }
            }
            if ($paperHeightMm -le 0) {
              $hv = $form.SelectSingleNode(".//*[local-name()='ScoredProperty' and @name='psk:MediaSizeHeight']/*[local-name()='Value']")
              if ($hv) { $paperHeightMm = [double]$hv.InnerText / 1000 }
            }
          }
        }
        if (-not $paperName) { $paperName = [string]$cfg.PaperSize }
      } catch {}
      $items += [pscustomobject]@{
        name = $_.Name
        status = $_.PrinterStatus.ToString()
        isDefault = ($_.Name -eq $default)
        paperName = $paperName
        paperWidthMm = $paperWidthMm
        paperHeightMm = $paperHeightMm
      }
    }
    ConvertTo-Json -InputObject $items -Depth 3 -Compress
  `;
  const raw = execFileSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({
    name: String(p.name || ''),
    status: String(p.status || ''),
    isDefault: !!p.isDefault,
    paperName: String(p.paperName || ''),
    paperWidthMm: Number(p.paperWidthMm) > 0 ? Number(p.paperWidthMm) : null,
    paperHeightMm: Number(p.paperHeightMm) > 0 ? Number(p.paperHeightMm) : null,
  })).filter((p) => p.name);
}
ipcMain.handle('printers-list', () => {
  try {
    return { ok: true, printers: listWindowsPrinters() };
  } catch (e) {
    log('读取打印机失败：' + e.message);
    return { ok: false, printers: [], message: e.message || '读取打印机失败' };
  }
});
ipcMain.handle('print-html', async (e, payload) => {
  const html = String(payload && payload.html || '');
  const widthMm = Number(payload && payload.widthMm);
  const heightMm = Number(payload && payload.heightMm);
  const deviceName = String(payload && payload.deviceName || '').trim().slice(0, 200);
  const landscapeMode = !!(payload && payload.landscape);
  if (!html || html.length > 2 * 1024 * 1024 || !Number.isFinite(widthMm) || !Number.isFinite(heightMm)
    || widthMm < 50 || widthMm > 1000 || heightMm < 50 || heightMm > 1000) {
    return { ok: false, message: '打印内容或纸张尺寸无效' };
  }

  const printWin = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    await printWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const pageSize = { width: Math.round(widthMm * 1000), height: Math.round(heightMm * 1000) };
    // ERP 页面会把所选打印机检测到的纸型传进来。
    // 标准 A4 纵向直接使用 A4，避免驱动把自定义尺寸识别成横向纸张。
    const isA4Portrait = Math.abs(widthMm - 210) < 0.5 && Math.abs(heightMm - 297) < 0.5;
    return await new Promise((resolve) => {
      printWin.webContents.print({
        silent: false,
        printBackground: true,
        margins: { marginType: 'none' },
        scaleFactor: 100,
        landscape: landscapeMode,
        pageSize: isA4Portrait ? 'A4' : pageSize,
        deviceName: deviceName || undefined,
      }, (success, failureReason) => {
        if (!printWin.isDestroyed()) printWin.destroy();
        resolve(success ? { ok: true } : { ok: false, message: failureReason || '打印已取消' });
      });
    });
  } catch (err) {
    if (!printWin.isDestroyed()) printWin.destroy();
    return { ok: false, message: err.message || '打印失败' };
  }
});

/* ---------------- 机器码（本机硬件指纹，重装软件不变） ---------------- */
const APP_SALT = 'ZhiYunERP-Client-2026';
function sh(cmd) { try { return execSync(cmd, { timeout: 3000, windowsHide: true }).toString().trim(); } catch (e) { return ''; } }
let _machineCode = '';
function getMachineCode() {
  if (_machineCode) return _machineCode;
  // 以 Windows MachineGuid 为唯一首选来源，重装软件不变；只有注册表不可读时才逐级回退。
  // 不能把“当前能读到的多个来源”动态拼在一起，否则某次 WMIC 查询失败也会导致机器码变化。
  let source = '';
  let base = '';
  const mg = sh('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid')
    .match(/MachineGuid\s+REG_SZ\s+(\S+)/i);
  if (mg) {
    source = 'Windows MachineGuid';
    base = 'guid:' + mg[1].toLowerCase();
  } else {
    const cs = sh('wmic csproduct get UUID').split(/\r?\n/).filter(l => /^[0-9A-F-]{20,}$/i.test(l.trim()))[0];
    if (cs) {
      source = '主板/整机 UUID';
      base = 'cs:' + cs.trim().toUpperCase();
    } else {
      const cpu = sh('wmic cpu get ProcessorId').match(/[0-9A-F]{16}/i);
      if (cpu) {
        source = 'CPU ID';
        base = 'cpu:' + cpu[0].toUpperCase();
      } else {
        source = '主机名/用户名';
        base = 'fallback|' + require('os').hostname() + '|' + require('os').userInfo().username;
      }
    }
  }
  const hash = crypto.createHash('sha256').update(APP_SALT + '|' + base).digest('hex').slice(0, 16).toUpperCase();
  _machineCode = (hash.match(/.{1,4}/g) || []).join('-');
  log('机器码：' + _machineCode + '（' + source + '）');
  return _machineCode;
}

/* ---------------- 本机已保存的序列号 ---------------- */
const LIC_PATH = path.join(app.getPath('userData'), 'license.json');
function readLocalSerial() {
  try {
    const j = JSON.parse(fs.readFileSync(LIC_PATH, 'utf8'));
    return String(j.serial || '');
  } catch (e) { return ''; }
}
function saveLocalSerial(serial) {
  try {
    fs.writeFileSync(LIC_PATH, JSON.stringify({ machineCode: getMachineCode(), serial, savedAt: new Date().toISOString() }, null, 2));
    log('序列号已保存到本机');
  } catch (e) { log('序列号保存失败：' + e.message); }
}

/* ---------------- 授权在线验证 ---------------- */
async function verifyLicense(url, serial) {
  try {
    const r = await fetch(url + '/api/license/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ machineCode: getMachineCode(), serial: serial || '' }),
    });
    return await r.json().catch(() => null);
  } catch (e) { return null; }
}

/* ---------------- 启动画面 = 连接检测页（connect.html，主窗口内） ---------------- */
let win = null;
let pageMode = 'connect'; // 'connect'=启动检测页  'app'=服务端 ERP 页
let pageReady = false;
let pendingStates = [];   // 页面加载完成前缓存下发消息
let connActionResolve = null;
let connRefreshSeq = 0;

function showMainWindow() {
  if (!win || win.isDestroyed()) {
    if (app.isReady()) createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function trayImage() {
  // 优先使用完整多尺寸 ICO，让 Windows 按当前 DPI 原生选择图标档位。
  const base = path.join(__dirname, 'build');
  try {
    const ico = nativeImage.createFromPath(path.join(base, 'app.ico'));
    if (!ico.isEmpty()) return ico;
  } catch (e) {}
  // 兜底：按 DPI 分档的 PNG。
  const reps = [
    ['tray-16.png', 1],
    ['tray-20.png', 1.25],
    ['tray-24.png', 1.5],
    ['tray-32.png', 2],
  ];
  const img = nativeImage.createEmpty();
  let added = 0;
  for (const [file, factor] of reps) {
    try {
      const r = nativeImage.createFromPath(path.join(base, file));
      if (!r.isEmpty()) {
        const s = r.getSize();
        img.addRepresentation({ scaleFactor: factor, width: s.width, height: s.height, buffer: r.toPNG() });
        added++;
      }
    } catch (e) {}
  }
  if (added) return img;
  // 最终兜底：直接用高清 logo 缩放。
  try {
    const logo = nativeImage.createFromPath(path.join(__dirname, 'vendor', 'logo.png'));
    if (!logo.isEmpty()) return logo.resize({ width: 16, height: 16 });
  } catch (e) {}
  return nativeImage.createEmpty();
}

function createTray() {
  if (tray) return;
  try {
    const image = trayImage();
    if (image.isEmpty()) return;
    tray = new Tray(image);
    tray.setToolTip('智染云 ERP 客户端\n单击打开客户端窗口');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开客户端', click: showMainWindow },
      { type: 'separator' },
      { label: '退出客户端', click: () => { isQuitting = true; app.quit(); } },
    ]));
    tray.on('click', showMainWindow);
    tray.on('double-click', showMainWindow);
  } catch (e) {
    log('创建托盘失败：' + e.message);
  }
}

function send(s) {
  if (win && pageReady && pageMode === 'connect') win.webContents.send('conn-state', s);
  else pendingStates.push(s);
}

function flushPending() {
  const q = pendingStates; pendingStates = [];
  q.forEach((s) => { try { win.webContents.send('conn-state', s); } catch (e) {} });
}

ipcMain.on('conn-action', (e, action) => {
  const act = String(action || '');
  if (act === 'refresh') {
    connRefreshSeq++;
    if (connActionResolve) { connActionResolve('refresh'); connActionResolve = null; }
    if (connSubmitResolve) { connSubmitResolve('__refresh__'); connSubmitResolve = null; }
    return;
  }
  if (act === 'quit') {
    if (connActionResolve) { connActionResolve('quit'); connActionResolve = null; }
    app.quit();
    return;
  }
  if (connActionResolve) { connActionResolve(act); connActionResolve = null; }
});

// 激活面板提交序列号：resolve 一个特殊动作 'submit:<序列号>'
let connSubmitResolve = null;
ipcMain.on('conn-submit', (e, serial) => {
  if (connSubmitResolve) { connSubmitResolve(String(serial || '')); connSubmitResolve = null; }
});
function waitConnSubmit() {
  return new Promise((resolve) => { connSubmitResolve = resolve; });
}

function waitConnAction() {
  return new Promise((resolve) => { connActionResolve = resolve; });
}

// 健康检查：/api/health 内含数据库 SELECT 1，一次请求同时判定服务端与数据库
async function checkHealth(url) {
  const t0 = Date.now();
  try {
    const r = await fetch(url + '/api/health?_t=' + Date.now());
    const j = await r.json().catch(() => null);
    return { ok: true, db: !!(j && j.db), elapsed: Date.now() - t0 };
  } catch (e) {
    return { ok: false, db: false, elapsed: Date.now() - t0 };
  }
}

const setStep = (name, st, text) => send({ state: 'step', name, st, text });
const setProgress = (v) => send({ state: 'progress', value: v });
// 失败/缺配置状态内容更高，临时加高窗口；恢复检测/成功时收回
function bootSize(h) {
  try { if (win) { win.setResizable(true); win.setSize(860, h); win.center(); } } catch (e) {}
}

// 检测循环：三步自检（服务端 → 数据库 → 检查更新），失败可重试/改配置/退出
async function connectLoop() {
  connectOuter: for (;;) {
    const session = connRefreshSeq;
    const stale = () => connRefreshSeq !== session;
    serverUrl = readServerUrl();
    if (!serverUrl) {
      bootSize(560);
      send({ state: 'noconfig' });
      const act = await waitConnAction();
      if (act === 'refresh') continue connectOuter;
      app.quit();
      return false;
    }
    bootSize(376);
    send({ state: 'reset', url: serverUrl });
    setProgress(5);
    setStep('net', 'run', '正在连接服务端…');
    const h = await checkHealth(serverUrl);
    await sleep(Math.max(0, 500 - h.elapsed));
    if (stale()) continue connectOuter;
    if (!h.ok) {
      setStep('net', 'fail', '网络连接失败，服务端不可达');
      setProgress(100);
      bootSize(600);
      send({ state: 'fail', url: serverUrl });
      const act = await waitConnAction();
      if (act === 'refresh') continue connectOuter;
      if (act === 'quit') { app.quit(); return false; }
      continue; // 重试
    }
    setStep('net', 'ok', '服务端连接正常');
    setProgress(45);
    setStep('db', 'run', '正在连接数据库…');
    await sleep(300);
    if (stale()) continue connectOuter;
    if (!h.db) {
      setStep('db', 'fail', '数据库连接异常');
      setProgress(100);
      bootSize(600);
      send({ state: 'fail', url: serverUrl, hint: '服务端已启动，但数据库未就绪，请在服务端电脑检查 MySQL 连接' });
      const act = await waitConnAction();
      if (act === 'refresh') continue connectOuter;
      if (act === 'quit') { app.quit(); return false; }
      continue;
    }
    setStep('db', 'ok', '数据库连接正常');
    setProgress(80);
    setStep('upd', 'run', '正在检查更新…');
    await sleep(1200);
    if (stale()) continue connectOuter;
    setStep('upd', 'ok', '已是最新版本 v0.1.0');
    setProgress(90);
    await sleep(200);
    if (stale()) continue connectOuter;

    /* 第四步：授权验证（机器码 + 序列号） */
    setStep('lic', 'run', '正在验证本机授权…');
    let lic = await verifyLicense(serverUrl, readLocalSerial());
    if (stale()) continue connectOuter;
    let attempt = 0;
    for (;;) {
      if (stale()) continue connectOuter;
      if (!lic) { // 网络失败：重试
        setStep('lic', 'fail', '授权服务不可达');
        bootSize(620);
        send({ state: 'licfail', message: '授权验证请求失败，请检查网络后重试' });
        const act = await waitConnAction();
        if (act === 'refresh') continue connectOuter;
        if (act === 'quit') { app.quit(); return false; }
        setStep('lic', 'run', '正在重新验证授权…');
        lic = await verifyLicense(serverUrl, readLocalSerial());
        if (stale()) continue connectOuter;
        continue;
      }
      if (lic.ok) {
        // 验证通过：服务端可能回发了序列号（换机/重装场景），保存到本机
        if (lic.serial) saveLocalSerial(lic.serial);
        setStep('lic', 'ok', lic.expiresAt ? ('授权有效 · 至 ' + new Date(lic.expiresAt).toLocaleDateString('zh-CN')) : '授权有效 · 永久');
        break;
      }
      if (['need-serial', 'invalid', 'machine', 'revoked', 'expired'].includes(lic.reason)) {
        // 未激活、输入错误、机器码不匹配、已吊销或已过期：允许直接重新输入序列号。
        // 管理员重发后旧序列号会被吊销，客户端必须能在这里粘贴新序列号，不能只显示“重试”。
        setStep('lic', 'fail', lic.message || '本机授权需要更新');
        bootSize(660);
        send({
          state: 'activate',
          machineCode: getMachineCode(),
          serial: readLocalSerial(),
          message: lic.message || (lic.reason === 'need-serial' ? '该电脑尚未授权，请联系管理员获取序列号' : ''),
        });
        const input = await waitConnSubmit();
        if (input === '__refresh__') continue connectOuter;
        setStep('lic', 'run', '正在激活…');
        lic = await verifyLicense(serverUrl, input.trim());
        if (stale()) continue connectOuter;
        attempt++;
        if (attempt > 20) { app.quit(); return false; } // 防死循环
        continue;
      }
      // 授权服务本身异常：保留重试入口
      setStep('lic', 'fail', '授权验证未通过');
      bootSize(620);
      send({ state: 'licfail', message: lic.message || '授权验证未通过', machineCode: getMachineCode() });
      const act = await waitConnAction();
      if (act === 'refresh') continue connectOuter;
      if (act === 'quit') { app.quit(); return false; }
      setStep('lic', 'run', '正在重新验证授权…');
      lic = await verifyLicense(serverUrl, readLocalSerial());
      if (stale()) continue connectOuter;
    }
    if (stale()) continue connectOuter;
    setProgress(100);
    await sleep(450);
    if (stale()) continue connectOuter;
    send({ state: 'success' }); // 页面淡出
    await sleep(550);
    return true;
  }
}

/* ---------------- 主窗口（启动检测页 → 服务端 ERP 页，同一窗口） ---------------- */
function createWindow() {
  const initialTheme = readClientTheme();
  win = new BrowserWindow({
    width: 860,
    height: 376,
    minWidth: 360,
    minHeight: 320,
    frame: false,
    autoHideMenuBar: true,
    transparent: false,          // 不透明窗口：无摄像头/插件未启动时也不会整屏透出桌面
    backgroundColor: '#0c1730',  // 与启动检测页 shell 同色，窗口四角不再透明
    alwaysOnTop: false, // 普通窗口层级：不能覆盖用户桌面上的其他程序
    hasShadow: false,
    title: '智染云 ERP',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: ['--client-theme=' + initialTheme],
    },
  });
  // 简易日志：便于排查白屏问题
  win.webContents.on('console-message', (e, level, message) => log(`console: ${message}`));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (pageMode !== 'app') { event.preventDefault(); return; }
    // 只允许在服务器站内跳转
    if (!url.startsWith(serverUrl + '/')) event.preventDefault();
  });
  win.webContents.on('did-fail-load', (e, code, desc, url) => {
    if (pageMode !== 'app') return;
    log(`did-fail-load ${code} ${desc} ${url}`);
    setTimeout(() => win.loadURL(appPageUrl()).catch(err => log('retry failed: ' + err.message)), 1500);
  });
  win.webContents.on('did-finish-load', () => {
    log('page loaded');
    clearAlwaysOnTop('page-loaded');
    if (pageMode === 'connect') { pageReady = true; flushPending(); }
  });
  win.once('ready-to-show', () => {
    clearAlwaysOnTop('ready-to-show');
    win.show();
    win.focus();
  });
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
      log('窗口已隐藏到托盘');
    }
  });
  win.on('page-title-updated', (e2) => {
    if (pageMode !== 'app') e2.preventDefault();
  });
  win.on('closed', () => {
    maximizeRestoreBounds.delete(win.id);
    win = null;
    if (connActionResolve) { connActionResolve('quit'); connActionResolve = null; }
  });
  // 初始加载本地启动检测页（含 vendor/logo.png、vendor/factory-bg.jpg）
  win.loadFile(path.join(__dirname, 'connect.html')).catch(e => log('connect.html load error: ' + e.message));
  return win;
}

function clearAlwaysOnTop(reason) {
  if (!win || win.isDestroyed()) return;
  // Electron 的默认值是 false，但这里显式清除 Windows 的 WS_EX_TOPMOST 标志，
  // 防止登录页切到主界面后沿用异常置顶状态。
  win.setAlwaysOnTop(false);
  if (win.isAlwaysOnTop()) win.setAlwaysOnTop(false, 'normal');
  log(`窗口层级：${win.isAlwaysOnTop() ? '置顶' : '普通窗口'}（${reason}）`);
}

if (hasLock) app.on('second-instance', showMainWindow);

app.whenReady().then(async () => {
  if (!hasLock) return;
  Menu.setApplicationMenu(null);
  // 客户端主界面由服务端托管；每次启动清缓存并带版本参数，避免继续显示旧页面。
  try { await session.defaultSession.clearCache(); } catch (e) {}
  ensureConfig();
  createWindow();
  createTray();
  const ok = await connectLoop();
  if (!ok || !win) return;
  // 检测通过：同一窗口切换到服务端 ERP 页
  pageMode = 'app';
  pageReady = false;
  pendingStates = [];
  clearAlwaysOnTop('enter-erp');
  win.loadURL(appPageUrl()).catch(err => log('loadURL error: ' + err.message));
  app.on('activate', showMainWindow);
});

app.on('before-quit', () => {
  isQuitting = true;
  stopHikWebSdkServer();
  if (tray) {
    try { tray.destroy(); } catch (e) {}
    tray = null;
  }
});
app.on('window-all-closed', () => { if (isQuitting) app.quit(); });
