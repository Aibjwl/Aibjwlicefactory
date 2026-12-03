// 智染云 ERP · 静态页面托管（由 server.js 拆出）
// 打包后快照只读，首次运行把页面与前端依赖解到 exe 同级 www/，之后直接用外部文件
// （外部文件优先，方便运维直接替换页面而不必重新打包）
// 单文件 exe（Node SEA）里页面与依赖被嵌进可执行文件，用 node:sea 读出
const path = require('path');
const fs = require('fs');
const express = require('express');
const { PROJECT_ROOT, RES_DIR } = require('./env');

function isSea() {
  try { const s = require('node:sea'); return typeof s.isSea === 'function' && s.isSea(); } catch (e) { return false; }
}
function seaGet(key) {
  try {
    const s = require('node:sea');
    if (typeof s.getAsset !== 'function') return null;
    const raw = s.getAsset(key);
    return raw ? Buffer.from(raw) : null;
  } catch (e) { return null; }
}
// 先找磁盘（开发 / 外部覆盖），再找内嵌资源
function readLocalOrSea(rel) {
  try {
    const p = path.join(PROJECT_ROOT, rel);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  } catch (e) {}
  return seaGet(rel.split(path.sep).join('/'));
}

/* ---------------- 页面渲染（SSI 风格 include 拼装） ----------------
 * 页面文件用 <!--#include file="admin/views/xxx.html"--> 引入拆分出的功能块，
 * 每次请求实时拼装：改功能块文件后刷新即生效；磁盘 / SEA 内嵌 / 内存兜底三种模式一致。
 * include 路径相对页面所在目录（以 / 开头则相对项目根），最多嵌套 5 层防循环。
 */
function readPageBuf(rel) {
  const key = rel.split(path.sep).join('/');
  for (const base of [PROJECT_ROOT, RES_DIR]) {
    try { const p = path.join(base, rel); if (fs.existsSync(p)) return fs.readFileSync(p); } catch (e) {}
  }
  return seaGet(key) || memAssets.get(key) || null;
}
function renderPage(name, depth) {
  if (depth === undefined) depth = 0;
  if (depth > 5) return '<!-- include 层级过深: ' + name + ' -->';
  const raw = readPageBuf(name);
  if (!raw) return null;
  const base = path.posix.dirname(name.split(path.sep).join('/'));
  return raw.toString('utf8').replace(/<!--#include\s+file="([^"]+)"\s*-->/g, (m, ref) => {
    const rel = ref.startsWith('/') ? ref.slice(1) : path.posix.join(base, ref);
    const part = renderPage(rel, depth + 1);
    return part === null ? '<!-- include 缺失: ' + ref + ' -->' : part;
  });
}
function vendorFiles() {
  try {
    const d = path.join(PROJECT_ROOT, 'vendor');
    if (fs.existsSync(d)) return fs.readdirSync(d).filter((f) => !fs.statSync(path.join(d, f)).isDirectory());
  } catch (e) {}
  const mf = seaGet('vendor-manifest.json'); // 打包时生成的清单
  if (mf) { try { return JSON.parse(mf.toString('utf8')); } catch (e) {} }
  return [];
}
function hikPluginFiles() {
  const root = path.join(PROJECT_ROOT, 'hik-plugin');
  try {
    if (fs.existsSync(root)) {
      const out = [];
      const walk = (dir, prefix) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? prefix + '/' + entry.name : entry.name;
          if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
          else out.push(rel);
        }
      };
      walk(root, '');
      return out;
    }
  } catch (e) {}
  const manifest = seaGet('hik-plugin-manifest.json');
  if (manifest) {
    try { return JSON.parse(manifest.toString('utf8')); } catch (e) {}
  }
  return [];
}
// 页面拆分出的子资源目录（erp/、admin/、monitor/、assets/，含 pages 等子目录，递归枚举）
// 开发态直接 readdir；SEA 打包态用构建时生成的清单读出
function walkFiles(root, prefix, out) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walkFiles(path.join(root, entry.name), rel, out);
    else out.push(rel);
  }
}
function dirFiles(dirName, manifestKey) {
  const root = path.join(PROJECT_ROOT, dirName);
  try {
    if (fs.existsSync(root)) {
      const out = [];
      walkFiles(root, '', out);
      return out;
    }
  } catch (e) {}
  const mf = seaGet(manifestKey);
  if (mf) { try { return JSON.parse(mf.toString('utf8')); } catch (e) {} }
  return [];
}
const erpFiles = () => dirFiles('erp', 'erp-manifest.json');
const adminFiles = () => dirFiles('admin', 'admin-manifest.json');
const monitorFiles = () => dirFiles('monitor', 'monitor-manifest.json');
const assetFiles = () => dirFiles('assets', 'assets-manifest.json');

const memAssets = new Map(); // 兜底：写不出外部文件时直接由内存响应
function resolveStaticDir() {
  const htmlDisk = path.join(PROJECT_ROOT, 'admin.html');
  if (fs.existsSync(htmlDisk) && path.resolve(PROJECT_ROOT) === path.resolve(RES_DIR)) return RES_DIR; // 开发模式
  // 之前已解出：仅当与当前内置副本一致才复用；不一致（换了新 exe）则重新解出，防止吃旧页面
  if (fs.existsSync(path.join(RES_DIR, 'admin.html'))) {
    const srcAdmin = readLocalOrSea('admin.html');
    const srcErp = readLocalOrSea('erp.html');
    let same = true;
    try {
      const curAdmin = fs.readFileSync(path.join(RES_DIR, 'admin.html'));
      const curErp = fs.readFileSync(path.join(RES_DIR, 'erp.html'));
      same = !!(srcAdmin && srcAdmin.equals(curAdmin) && srcErp && srcErp.equals(curErp));
      // erp/、admin/、monitor/、assets/ 子资源有变化也要重新解出
      for (const [dir, list] of [['erp', erpFiles()], ['admin', adminFiles()], ['monitor', monitorFiles()], ['assets', assetFiles()]]) {
        for (const f of list) {
          const buf = readLocalOrSea(dir + '/' + f);
          const cur = fs.readFileSync(path.join(RES_DIR, dir, f));
          if (!(buf && buf.equals(cur))) { same = false; break; }
        }
        if (!same) break;
      }
    } catch (e) { same = false; }
    if (same) return RES_DIR;
    console.log('[资源] 检测到内置页面版本变化，重新解出覆盖旧副本');
  }
  const html = readLocalOrSea('admin.html');
  if (!html) return PROJECT_ROOT;
  memAssets.set('admin.html', html);
  // ERP 业务页（原由已删除的业务服务端托管，合并后由本进程提供）
  const erp = readLocalOrSea('erp.html');
  if (erp) memAssets.set('erp.html', erp);
  const monitor = readLocalOrSea('monitor.html');
  if (monitor) memAssets.set('monitor.html', monitor);
  for (const f of vendorFiles()) {
    const buf = readLocalOrSea(path.posix.join('vendor', f));
    if (buf) memAssets.set('vendor/' + f, buf);
  }
  for (const f of hikPluginFiles()) {
    const buf = readLocalOrSea(path.posix.join('hik-plugin', f));
    if (buf) memAssets.set('hik-plugin/' + f, buf);
  }
  for (const f of erpFiles()) {
    const buf = readLocalOrSea(path.posix.join('erp', f));
    if (buf) memAssets.set('erp/' + f, buf);
  }
  for (const f of adminFiles()) {
    const buf = readLocalOrSea(path.posix.join('admin', f));
    if (buf) memAssets.set('admin/' + f, buf);
  }
  for (const f of monitorFiles()) {
    const buf = readLocalOrSea(path.posix.join('monitor', f));
    if (buf) memAssets.set('monitor/' + f, buf);
  }
  for (const f of assetFiles()) {
    const buf = readLocalOrSea(path.posix.join('assets', f));
    if (buf) memAssets.set('assets/' + f, buf);
  }
  try {
    for (const [k, v] of memAssets) {
      fs.mkdirSync(path.join(RES_DIR, path.dirname(k)), { recursive: true }); // 支持 admin/views 等子目录
      fs.writeFileSync(path.join(RES_DIR, k), v);
    }
    console.log('[资源] 已解出后台页面：' + RES_DIR);
    return RES_DIR;
  } catch (e) {
    console.warn('[资源] 无法解出外部页面（' + e.message + '），改用内置副本');
    return '\0mem'; // 标记为内存模式
  }
}

// 只开放 vendor 与页面本身，避免把 config.json（含数据库口令）暴露出去
function mountStatic(app) {
  const STATIC_DIR = resolveStaticDir();
  // 页面统一走 include 拼装（renderPage 支持磁盘 / SEA / 内存三种读取来源）
  const sendPage = (name) => (req, res) => {
    const html = renderPage(name);
    if (html === null) return res.status(404).send('Not Found');
    res.set('Cache-Control', 'no-store'); // 页面含 include 拼装，禁止缓存
    res.type('html').send(html);
  };
  if (STATIC_DIR === '\0mem') {
    app.get(['/', '/index.html', '/admin.html'], sendPage('admin.html'));
    app.get('/erp.html', sendPage('erp.html'));
    app.get('/monitor.html', sendPage('monitor.html'));
    app.get(/^\/vendor\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.type(path.extname(key)).send(buf);
    });
    app.get(/^\/hik-plugin\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.set('Cache-Control', 'no-store');
      res.type(path.extname(key)).send(buf);
    });
    app.get(/^\/erp\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.type(path.extname(key)).send(buf);
    });
    app.get(/^\/admin\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.type(path.extname(key)).send(buf);
    });
    app.get(/^\/monitor\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.type(path.extname(key)).send(buf);
    });
    app.get(/^\/assets\/[^?]+$/, (req, res) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, '');
      const buf = memAssets.get(key);
      if (!buf) return res.status(404).send('Not Found');
      res.type(path.extname(key)).send(buf);
    });
    return;
  }
  // 播放器脚本改动后必须让客户端立刻拿到新版，禁止缓存（原来 max-age=1d 会缓存旧代码）
  app.use('/hik-plugin', express.static(path.join(PROJECT_ROOT, 'hik-plugin'), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-store'),
  }));
  // 页面拆分出的子资源（erp/、admin/、monitor/、assets/）：开发态直接读源文件（改完刷新即生效），禁止缓存
  const assetDir = (dir) => (fs.existsSync(path.join(PROJECT_ROOT, dir)) ? path.join(PROJECT_ROOT, dir) : path.join(STATIC_DIR, dir));
  const noCache = { setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') };
  app.use('/erp', express.static(assetDir('erp'), noCache));
  app.use('/admin', express.static(assetDir('admin'), noCache));
  app.use('/monitor', express.static(assetDir('monitor'), noCache));
  app.use('/assets', express.static(assetDir('assets'), noCache));
  app.use('/vendor', express.static(path.join(STATIC_DIR, 'vendor'), { maxAge: '7d' }));
  app.get(['/', '/index.html', '/admin.html'], sendPage('admin.html'));
  app.get('/erp.html', sendPage('erp.html'));
  app.get('/monitor.html', sendPage('monitor.html'));
}

module.exports = { mountStatic, renderPage };
