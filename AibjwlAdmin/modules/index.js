// 智染云 ERP · 功能模块注册表（可插拔 / 自动发现）
// ------------------------------------------------------------------
// 扩展方式：在 modules/ 下新建目录并写 routes.js，导出 register(app, ctx, H) 即可，
// 无需修改任何中央文件——本注册表启动时自动发现并按 order 从小到大挂载。
//
// order 约定：
//   5   = 设备接入类模块（须在登录墙之前挂载，自身已带 auth/adminAuth 保护）
//   10  = attendance-ingest（内含 /api 全局登录墙，必须在其余业务模块之前）
//   100 = 默认业务模块
// 模块也可以在 routes.js 里导出 { order, register } 自定义顺序。
//
// 模块目录约定：modules/<模块名>/routes.js（后端路由）；该模块未来若需存放
// 领域内的共享代码、前端片段等，直接在模块目录内扩展，不影响其他模块。
const fs = require('fs');
const path = require('path');
const createSharedHelpers = require('./shared');

const DEFAULT_ORDER = 100;
const ORDER = {
  'attendance-devices': 5,
  'monitor-devices': 5,
  'terminal-devices': 5,
  'attendance-ingest': 10,
};

function discover() {
  const mods = [];
  for (const entry of fs.readdirSync(__dirname, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue; // shared.js 等共享文件自动跳过
    const file = path.join(__dirname, entry.name, 'routes.js');
    if (!fs.existsSync(file)) continue;
    const mod = require(file);
    if (typeof mod === 'function') {
      mods.push({ name: entry.name, order: ORDER[entry.name] ?? DEFAULT_ORDER, register: mod });
    } else if (mod && typeof mod.register === 'function') {
      mods.push({ name: entry.name, order: mod.order ?? ORDER[entry.name] ?? DEFAULT_ORDER, register: mod.register });
    } else {
      throw new Error('[模块] ' + entry.name + ' 未导出 register(app, ctx, H)');
    }
  }
  mods.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return mods;
}

module.exports = function registerModules(app, ctx) {
  const H = createSharedHelpers(ctx); // 跨模块共享的业务辅助函数（modules/shared.js）
  const mods = discover();
  if (process.env.ERP_MODULE_LOG === '1') {
    console.log('[模块挂载顺序]', mods.map((m) => m.order + ':' + m.name).join('  '));
  }
  for (const m of mods) m.register(app, ctx, H);
};
