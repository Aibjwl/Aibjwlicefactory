/**
 * 智染云 ERP · 服务端管理后台（桌面版启动器）
 * -----------------------------------------------------------------
 * 与客户端一致的无控制台体验：双击 exe → 系统托盘出现图标 → 仅在托盘运行（不弹窗），
 * 单击托盘图标或右键菜单「弹出主窗口」打开管理页面。
 * 服务本体仍是 server.js（同一套 Express 接口），这里只负责：
 *   1. 指定用户目录（portable exe 解压到临时目录，配置必须落在 exe 旁边）
 *   2. 单实例锁（重复双击不产生第二个服务进程）
 *   3. 托盘菜单（打开后台 / 打开目录 / 查看日志 / 退出）
 */
const { app, BrowserWindow, Tray, Menu, shell, dialog, nativeImage, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// portable exe 的 process.execPath 在临时解压目录，PORTABLE_EXECUTABLE_DIR 才是用户看到的目录
const USER_DIR =
  process.env.PORTABLE_EXECUTABLE_DIR ||
  (app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..'));
process.env.ERP_ADMIN_DIR = USER_DIR;

app.setAppUserModelId('com.zhiranyun.erp.admin');

// 启动追踪（GUI 无控制台，出问题时看 boot.log 定位）
const BOOT_LOG = path.join(USER_DIR, 'logs', 'boot.log');
function boot(msg) {
  try {
    fs.mkdirSync(path.dirname(BOOT_LOG), { recursive: true });
    fs.appendFileSync(BOOT_LOG, new Date().toLocaleString('zh-CN', { hour12: false }) + '  ' + msg + '\n');
  } catch (e) {}
}
boot('main.js 启动 · isPackaged=' + app.isPackaged + ' · USER_DIR=' + USER_DIR);

// 窗口控制（自定义标题栏按钮，与客户端同一套协议）
ipcMain.on('win-minimize', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.minimize(); });
ipcMain.on('win-maximize', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (w.isMaximized()) w.unmaximize(); else w.maximize();
});
ipcMain.on('win-ensure-maximized', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isMaximized()) w.maximize();
});
ipcMain.on('win-close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });
ipcMain.on('win-resize', (e, width, height) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  width = Math.max(420, Number(width) || w.getBounds().width);
  height = Math.max(360, Number(height) || w.getBounds().height);
  w.setResizable(true);
  w.setSize(width, height);
  w.center();
});

let tray = null;
let srvApi = null;
let adminReady = false;
let mainWin = null;
let portOccupied = false; // 端口已被其它进程占用：本程序只驻托盘，不自动弹窗

function readPort() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(USER_DIR, 'config.json'), 'utf8'));
    return Number(c.port) || 3100;
  } catch (e) { return 3100; }
}
const ADMIN_URL = () => `http://localhost:${readPort()}/admin.html`;

/* ============================ 主窗口（Windows 窗口版） ============================ */
function windowIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'vendor', 'logo.png'),
  ];
  for (const p of candidates) {
    try {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    } catch (e) {}
  }
  return undefined;
}

function createWindow() {
  if (mainWin && !mainWin.isDestroyed()) {
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
    return;
  }
  boot('创建主窗口 → ' + ADMIN_URL());
  try {
  mainWin = new BrowserWindow({
    width: 880,
    height: 600,
    minWidth: 480,
    minHeight: 420,
    frame: false,            // 无边框：标题栏由页面自绘（与客户端一致）
    transparent: false,      // 不透明：页面空白/插件浮层未启动时也不透桌面
    hasShadow: false,
    title: '智染云 ERP · 服务端管理后台',
    icon: windowIcon(),
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0c1730',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  mainWin.setMenuBarVisibility(false);
  mainWin.once('ready-to-show', () => { if (mainWin && !mainWin.isDestroyed()) mainWin.show(); });
  mainWin.on('page-title-updated', (e) => e.preventDefault());
  mainWin.loadURL(ADMIN_URL());

  // 服务尚未监听完成时加载会失败，自动重试
  mainWin.webContents.on('did-fail-load', () => {
    boot('页面加载失败，1.5 秒后重试');
    setTimeout(() => { if (mainWin && !mainWin.isDestroyed()) mainWin.loadURL(ADMIN_URL()); }, 1500);
  });
  // 页面里点外链（如 ERP 客户端入口）用系统浏览器打开，窗口内只留后台
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !url.startsWith(`http://localhost:${readPort()}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // 关闭窗口 = 最小化到托盘（服务不停），从托盘菜单退出
  mainWin.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWin.hide();
    }
  });
  mainWin.on('closed', () => { mainWin = null; });
  mainWin.webContents.on('did-finish-load', () => {
    boot('页面加载完成');
    mainWin.webContents.executeJavaScript('!!window.winAPI')
      .then((v) => boot('winAPI 注入' + (v ? '成功（桌面无边框模式）' : '失败（退回浏览器模式！）')))
      .catch(() => boot('winAPI 检测失败'));
  });
  } catch (e) {
    boot('创建窗口失败：' + ((e && e.stack) || e));
    mainWin = null;
  }
}

function openAdmin() {
  createWindow();
}

function trayImage() {
  // 托盘图标：首选完整多尺寸 app.ico（16/20/24/32/40/48/64/96/128/256 十档，
  // 由专业源图标原样组装），Windows 托盘按当前 DPI 原生挑选最合适档位，
  // 与参考程序渲染路径一致，小尺寸不发虚。
  const base = path.join(__dirname, '..', 'build');
  try {
    const ico = nativeImage.createFromPath(path.join(base, 'app.ico'));
    if (!ico.isEmpty()) return ico;
  } catch (e) {}
  // 兜底 1：按 DPI 分档的 PNG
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
  // 兜底 2：多档图缺失时直接用高清 logo 缩放
  try {
    const logo = nativeImage.createFromPath(path.join(__dirname, '..', 'vendor', 'logo.png'));
    if (!logo.isEmpty()) return logo.resize({ width: 16, height: 16 });
  } catch (e) {}
  return nativeImage.createEmpty();
}

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: '弹出主窗口', click: openAdmin },
    { label: '在浏览器中打开（网页端）', click: () => shell.openExternal(ADMIN_URL()) },
    { label: portOccupied
        ? `端口 ${readPort()} 已有服务在运行（本程序仅驻托盘）`
        : (adminReady ? `运行中：localhost:${readPort()}` : '服务启动中…'), enabled: false },
    { type: 'separator' },
    { label: '打开程序目录', click: () => shell.openPath(USER_DIR) },
    { label: '查看运行日志', click: () => shell.openPath(path.join(USER_DIR, 'logs', 'server.log')) },
    { type: 'separator' },
    { label: '退出服务端', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('智染云 ERP 服务端\n单击打开管理后台窗口');
  tray.setContextMenu(buildMenu());
  tray.on('click', openAdmin);
  tray.on('double-click', openAdmin);
}

function refreshMenu() {
  if (tray) tray.setContextMenu(buildMenu());
}

/* ============================ 生命周期 ============================ */
if (!app.requestSingleInstanceLock()) {
  boot('单实例锁获取失败，退出');
  // 已有实例在跑：让它打开页面，本进程直接退出
  app.quit();
} else {
  boot('单实例锁已获取');
  app.on('second-instance', () => { boot('检测到第二个实例'); openAdmin(); });

  app.whenReady().then(() => {
    boot('app ready');
    Menu.setApplicationMenu(null);
    createTray();
    boot('托盘已创建');
    boot('启动服务端…');

    // server.js 启动成功 / 发现已有实例时的回调
    global.__zyAdminReady = () => {
      adminReady = true;
      refreshMenu(); // 只进托盘，不自动弹窗（用户从托盘菜单/单击图标打开）
    };
    // 端口已被其它进程占用（常见：运维用 node 直接跑着 server.js，或后台已在运行）：
    // 本程序不启动服务、也不自动弹出管理后台登录窗口。
    // 之前这里会 openAdmin()，透明无边框窗口会盖在客户端 / 视频监控页上，
    // 看起来像"视频预览弹出了登录框"。需要后台时由用户单击托盘图标或菜单打开。
    global.__zyAdminDup = () => {
      portOccupied = true;
      adminReady = true;
      boot('端口已被占用：不重复启动服务，也不自动打开窗口（仅托盘）');
      refreshMenu();
    };

    try {
      srvApi = require('../server.js');
      boot('server.js 已加载');
    } catch (e) {
      boot('server.js 加载失败：' + ((e && e.stack) || e));
      dialog.showErrorBox('智染云 ERP 服务端启动失败', String((e && e.stack) || e));
      app.quit();
      return;
    }

    // 启动后若 3 秒仍未标记就绪，也只更新菜单状态（不弹窗，保持托盘运行）
    setTimeout(() => {
      if (!adminReady) {
        adminReady = true;
        refreshMenu();
      }
    }, 3000);
  });

  // 托盘常驻：不因窗口关闭而退出
  app.on('window-all-closed', () => { /* 保持托盘运行 */ });

  app.on('before-quit', () => {
    try {
      const s = srvApi && srvApi.getServer && srvApi.getServer();
      if (s) s.close();
    } catch (e) {}
    if (tray) { try { tray.destroy(); } catch (e) {} }
  });
}
