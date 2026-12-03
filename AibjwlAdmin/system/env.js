// 智染云 ERP · 运行环境与日志落盘（由 server.js 拆出）
const path = require('path');
const fs = require('fs');

/* ============================ 运行环境 ============================ */
// 打包成单文件 exe 后，脚本目录位于只读的虚拟容器内：
// 可写目录（config.json、解出的页面）统一放到 exe 所在目录。
const IS_SEA = (() => { try { const s = require('node:sea'); return typeof s.isSea === 'function' && s.isSea(); } catch (e) { return false; } })();
const IS_ELECTRON = !!process.versions.electron; // Electron 桌面版（无控制台窗口）
const IS_PKG = !!process.pkg || IS_SEA || IS_ELECTRON;
// Electron portable 每次解压到临时目录，用户可见目录由 main.js 通过 ERP_ADMIN_DIR 指定
const APP_DIR = process.env.ERP_ADMIN_DIR
  ? path.resolve(process.env.ERP_ADMIN_DIR)
  : (IS_PKG ? path.dirname(process.execPath) : path.join(__dirname, '..'));
const RES_DIR = path.join(APP_DIR, 'www');
// 源码工程根目录（server.js 原所在目录），用于读取内嵌页面 / vendor / hik-plugin
const PROJECT_ROOT = path.join(__dirname, '..');
const LOG_DIR = path.join(APP_DIR, 'logs');

/* ============================ 日志落盘 ============================ */
// 双击 exe 时窗口可能一闪而过，日志同时写入 logs/server.log 便于排查
function setupLogFile() {
  let stream;
  const stamp = () => new Date().toLocaleString('zh-CN', { hour12: false });
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const file = path.join(LOG_DIR, 'server.log');
    try { if (fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.1'); } catch (e) {}
    stream = fs.createWriteStream(file, { flags: 'a' });
  } catch (e) {
    process.stderr.write('[日志] 无法创建日志文件：' + e.message + '\n');
    return;
  }
  const fmt = (a) => (a && a.stack ? a.stack : (a instanceof Error ? a.message : (typeof a === 'object' ? JSON.stringify(a) : String(a))));
  for (const k of ['log', 'warn', 'error']) {
    const orig = console[k].bind(console);
    console[k] = (...args) => {
      orig(...args);
      try { stream.write('[' + stamp() + '][' + k + '] ' + args.map(fmt).join(' ') + '\n'); } catch (e) {}
    };
  }
  stream.write('\n===== ' + stamp() + ' 启动 =====\n');
}

// 本机局域网 IPv4 列表（DDNS / 打印机提示用）
function lanAddrs() {
  const os = require('os');
  const out = [];
  for (const list of Object.values(os.networkInterfaces() || {})) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

module.exports = { IS_SEA, IS_ELECTRON, IS_PKG, APP_DIR, RES_DIR, PROJECT_ROOT, LOG_DIR, setupLogFile, lanAddrs };
