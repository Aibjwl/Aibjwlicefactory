/**
 * 智染云 ERP · 服务端管理后台（独立部署版）—— 启动装配层
 * ---------------------------------------------------------------
 * 本文件只负责「装配」：创建 Express 实例、按固定顺序挂载各层后启动监听。
 * 代码分两层存放（新增功能时对照放置）：
 *
 *   system/            【系统组件层】与业务无关的框架设施，只被 modules/ 和本文件引用
 *     env.js             运行环境（APP_DIR / 日志落盘 / 局域网地址）
 *     config.js          config.json 与数据库连接配置
 *     db.js              MySQL 连接池、q / withTransaction、建表初始化（schema.js 同层）
 *     auth.js            会话与权限中间件（auth / adminAuth / requireRole ...）
 *     constants.js       角色页面默认值、模块清单、API 目录
 *     syscfg.js          系统配置读取 / 设备密钥 / 审计日志
 *     static.js          admin.html / erp.html / monitor.html / vendor / assets 静态托管
 *     table-prefix.js    表名前缀处理
 *     routes/            系统级路由：auth-routes(登录) / admin-api(后台) / license(授权) / ddns
 *
 *   modules/           【功能模块层】按业务域可插拔，每模块一个目录，入口固定 routes.js
 *     <模块名>/routes.js 导出 register(app, ctx, H)；modules/index.js 自动发现并按 order 挂载
 *     shared.js          跨模块共享的业务辅助函数（非模块，自动跳过）
 *     新增功能模块 = 新建目录 + routes.js，无需改任何中央文件
 *
 *   前端三层与后端对应：
 *     assets/            公用库（img / css / js 公共部分）
 *     erp|admin|monitor/pages/  各端的功能模块（Vue mixin，与 modules/ 业务域对应）
 *     erp|admin/ 根下的 *-app.js / *-boot.js 为该端系统组件（组装根 / 引导）
 *
 * 启动：node server.js        默认端口 3100
 * 访问：http://<服务器IP>:3100/
 *
 * 依赖：express、mysql2（见 package.json）
 */
const express = require('express');
const registerModules = require('./modules'); // 功能模块注册表（可插拔，自动发现）
const { registerLicense } = require('./system/routes/license');
const registerDdns = require('./system/routes/ddns');

const { IS_ELECTRON, IS_PKG, APP_DIR, setupLogFile, lanAddrs } = require('./system/env');
const { PORT, ERP_BASE, DB_CONFIG, FC } = require('./system/config');
const dbx = require('./system/db'); // 引入即完成连接池创建与建表初始化
const authx = require('./system/auth');
const syscfg = require('./system/syscfg');
const { mountStatic } = require('./system/static');
const { registerAuthRoutes } = require('./system/routes/auth-routes');
const { registerAdminApi } = require('./system/routes/admin-api');

setupLogFile();

const app = express();
app.disable('x-powered-by');
// 规整 URL 路径中的重复斜杠：海康 WebSDK 内部用 szBasePath + "/jsVideoPlugin-1.0.0.min.js" 拼路径，
// 当基础路径以 / 结尾时会产生 codebase//xxx，Express static 对 // 返回 404 导致插件脚本加载失败。
// 原 nginx 会自动吞掉 //，改由 Express 托管后需在此兼容。只动路径部分，保留 query。
app.use((req, res, next) => {
  const qi = req.url.indexOf('?');
  const pathname = qi >= 0 ? req.url.slice(0, qi) : req.url;
  const query = qi >= 0 ? req.url.slice(qi) : '';
  if (pathname.indexOf('//') >= 0) req.url = pathname.replace(/\/{2,}/g, '/') + query;
  next();
});
app.use(express.json({ limit: '1mb' }));

/* ============================ 设备管理（DDNS 等） ============================ */
const ddnsService = registerDdns(app, {
  appDir: APP_DIR,
  resourcesPath: process.resourcesPath,
  adminAuth: authx.adminAuth,
});

/* ============================ 静态页面 ============================ */
mountStatic(app);

/* ============================ 认证与健康检查 ============================ */
// /api/health、/api/login 必须注册在 registerBusiness 之前——business 里有 /api 全局登录墙
registerAuthRoutes(app);

/* ============================ 管理后台 API ============================ */
registerAdminApi(app);

/* ============================ 客户端授权（机器码 + 序列号） ============================ */
// /api/license/verify 免登录（客户端激活前无账号）；管理端 /api/admin/licenses* 走 adminAuth
registerLicense(app, { q: dbx.q, adminAuth: authx.adminAuth });

/* ============================ 功能模块（可插拔） ============================ */
// 统一模块上下文：所有功能模块从 ctx 取依赖（新模块无需关心依赖来源）。
// 挂载在兜底之前：设备接入、/iclock、/api 业务接口全部由 modules/index.js 自动发现并按序挂载。
const moduleCtx = {
  q: dbx.q,
  db: dbx.db,
  withTransaction: dbx.withTransaction,
  auth: authx.auth,
  adminAuth: authx.adminAuth,
  requireRole: authx.requireRole,
  adminOnly: authx.adminOnly,
  notViewer: authx.notViewer,
  getDeviceKey: syscfg.getDeviceKey, // 设备密钥统一走 system/syscfg（后台重置后即时生效）
  getSysCfg: syscfg.getSysCfg,
  getZlmCfg: syscfg.getZlmCfg,
  logAction: syscfg.logAction,
  erpBase: ERP_BASE,
  getLanUrls: lanAddrs,
  defaultRolePages: require('./system/constants').DEFAULT_ROLE_PAGES,
};
registerModules(app, moduleCtx);

/* ============================ 兜底 ============================ */
app.use('/api', (req, res) => res.status(404).json({ ok: false, message: '接口不存在：' + req.method + ' ' + req.originalUrl }));
app.use((req, res) => res.redirect('/'));

/* ============================ 启动逻辑 ============================ */
process.title = '智染云ERP-服务端';

const ADMIN_URL = () => `http://localhost:${PORT}/admin.html`;

function openInBrowser(url) {
  if (IS_ELECTRON) {
    try { require('electron').shell.openExternal(url); return; } catch (e) {}
  }
  if (process.platform !== 'win32') return;
  try {
    require('child_process').spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch (e) {}
}

// 桌面版没有控制台，错误用系统弹窗告知用户
function notifyError(title, message) {
  console.error('[' + title + '] ' + message);
  if (IS_ELECTRON) {
    try { require('electron').dialog.showErrorBox(title, message); } catch (e) {}
  }
}

// 端口被占时判断占用者是不是「自己」（同一个后台已在运行）
function probeSelf(cb) {
  const http = require('http');
  let done = false;
  const finish = (v) => { if (!done) { done = true; cb(v); } };
  try {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/health', timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try { finish(JSON.parse(body).service === 'server-admin'); } catch (e) { finish(false); }
      });
    });
    req.on('error', () => finish(false));
    req.on('timeout', () => { req.destroy(); finish(false); });
  } catch (e) { finish(false); }
}

// 双击运行时保持窗口可见，避免用户只看到一闪而过
function holdWindow(ms, tip) {
  if (IS_ELECTRON) { setTimeout(() => process.exit(0), 400); return; } // 桌面版无控制台，直接退出
  if (!IS_PKG) return;
  if (tip) console.log('  ' + tip);
  console.log(`  窗口将在 ${Math.round(ms / 1000)} 秒后自动关闭（按任意键立即关闭）\n`);
  const t = setTimeout(() => process.exit(0), ms);
  try {
    process.stdin.resume();
    process.stdin.once('data', () => { clearTimeout(t); process.exit(0); });
  } catch (e) {}
}

let server = null;
module.exports = { getServer: () => server, ADMIN_URL };

function startServer() {
  server = app.listen(PORT, () => {
    const ips = lanAddrs();
    console.log('');
    console.log('  智染云 ERP · 服务端管理后台' + (IS_ELECTRON ? '（桌面版）' : IS_PKG ? '（单文件版）' : '（独立版）'));
    console.log('  ------------------------------------------------');
    console.log(`  本机访问   http://localhost:${PORT}/admin.html`);
    ips.forEach((ip) => console.log(`  局域网     http://${ip}:${PORT}/admin.html`));
    console.log(`  ERP 服务   ${ERP_BASE}`);
    console.log(`  数据库     ${DB_CONFIG.host}:${DB_CONFIG.port}/${DB_CONFIG.database}`);
    console.log(`  程序目录   ${APP_DIR}`);
    console.log('  ------------------------------------------------');
    console.log('  各角色均可登录；管理功能仅「厂长 / 管理员」可用；按 Ctrl+C 停止服务');
    console.log('');

    if (FC.openBrowser !== false && IS_PKG && !IS_ELECTRON) openInBrowser(ADMIN_URL());
    if (IS_ELECTRON && typeof global.__zyAdminReady === 'function') global.__zyAdminReady();
    ddnsService.start().catch(error => console.warn('[DDNS] 自动启动失败：' + error.message));
  });
  server.on('close', () => ddnsService.stop().catch(() => {}));

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n[启动失败] 端口 ${PORT} 已被占用。`);
      probeSelf((mine) => {
        if (mine) {
          // 常见情况：后台已经在运行，再点一次图标 —— 桌面版只驻托盘，不弹窗
          console.log('  检测到后台服务已经在运行（无需重复启动）。');
          if (IS_ELECTRON && typeof global.__zyAdminDup === 'function') {
            global.__zyAdminDup();
            return;
          }
          openInBrowser(ADMIN_URL());
          holdWindow(8000);
        } else {
          const tip = `端口 ${PORT} 已被其它程序占用，请修改 config.json 里的 port（例如 3101）后重新启动。`;
          console.error('  ' + tip);
          if (IS_ELECTRON) notifyError('智染云 ERP 服务端启动失败', tip);
          holdWindow(20000);
        }
      });
      return;
    }
    if (IS_ELECTRON) notifyError('智染云 ERP 服务端启动失败', e.message);
    else console.error('[启动失败]', e.message);
    holdWindow(15000);
  });
}

// Windows 允许同一端口被重复绑定，会出现两个进程抢同一端口：
// 启动前先探测，若后台已在运行就不再起第二个实例（桌面版只驻托盘，不弹窗）。
probeSelf((running) => {
  if (running) {
    console.log('');
    console.log('  后台服务已经在运行，无需重复启动。');
    if (IS_ELECTRON && typeof global.__zyAdminDup === 'function') {
      global.__zyAdminDup();
      return;
    }
    console.log('  已在浏览器打开：' + ADMIN_URL());
    openInBrowser(ADMIN_URL());
    holdWindow(10000);
    return;
  }
  startServer();
});

process.on('unhandledRejection', (e) => console.error('[未处理异常]', e && e.message ? e.message : e));
process.on('SIGINT', () => { console.log('\n[服务] 已停止'); if (server) server.close(() => process.exit(0)); else process.exit(0); });
