// 智染云 ERP · Electron 客户端共享工具
// 单一真源说明：本文件在 Aibjwlfactory 与 AibjwlScan 中各有一份，内容必须保持一致。
// （electron-builder 无法打包项目目录之外的文件，故不放在工作区根目录共享。）
const path = require('path');

// 可写运行目录：portable 解压目录 > exe 所在目录 > 源码目录
function runDir(app) {
  if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR; // electron-builder portable
  if (app.isPackaged) return path.dirname(process.execPath);
  return __dirname; // 源码运行
}

// 服务端地址规整（两个客户端共用的校验口径）
function normalizeServerUrl(value) {
  let u = String(value || '').trim();
  if (!u) throw new Error('请输入服务端地址');
  if (/\s/.test(u)) throw new Error('服务端地址不能包含空格');
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
  let parsed;
  try { parsed = new URL(u); } catch (e) { throw new Error('服务端地址格式不正确'); }
  if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname) {
    throw new Error('服务端地址必须使用 http:// 或 https://');
  }
  return u.replace(/\/+$/, '');
}

module.exports = { runDir, normalizeServerUrl };
