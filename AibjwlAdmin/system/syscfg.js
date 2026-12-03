// 智染云 ERP · 系统配置 / 设备密钥 / 审计日志（由 server.js 拆出）
const { q } = require('./db');
const { FC } = require('./config');
const { CFG_KEYS, DEFAULT_ROLE_PAGES } = require('./constants');

async function getSysCfg() {
  const rows = await q(`SELECT K, V FROM Config WHERE K IN (${CFG_KEYS.map(() => '?').join(', ')})`, CFG_KEYS);
  const map = {};
  for (const r of rows) { try { map[r.K] = JSON.parse(r.V); } catch (e) {} }
  let welcomeNotice = null;
  try {
    const wr = await q("SELECT V FROM Config WHERE K = 'WELCOME_NOTICE_START'");
    const startedAt = wr.length ? new Date(wr[0].V) : null;
    const expiresAt = startedAt && !isNaN(startedAt) ? new Date(startedAt.getTime() + 10 * 86400000) : null;
    if (expiresAt && Date.now() < expiresAt.getTime()) {
      welcomeNotice = {
        text: '欢迎使用本系统，祝您工作顺利！',
        startedAt: startedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
    }
  } catch (e) {}
  return {
    company: (map.SYS_INFO && map.SYS_INFO.company) || '智染云科技',
    factory: (map.SYS_INFO && map.SYS_INFO.factory) || '染色一厂',
    address: (map.SYS_INFO && map.SYS_INFO.address) || '',
    phone: (map.SYS_INFO && map.SYS_INFO.phone) || '',
    workStart: (map.WORK_RULE && map.WORK_RULE.workStart) || '08:30',
    workEnd: (map.WORK_RULE && map.WORK_RULE.workEnd) || '17:30',
    modules: map.MODULES || {},
    rolePages: (map.ROLE_PAGES && typeof map.ROLE_PAGES === 'object') ? map.ROLE_PAGES : DEFAULT_ROLE_PAGES,
    warehouses: (Array.isArray(map.WAREHOUSES) && map.WAREHOUSES.length) ? map.WAREHOUSES : [{ Name: '白胚仓库', Capacity: 100 }],
    welcomeNotice,
  };
}

let _deviceKeyCache = null;
// 与 ERP 服务保持同一个默认密钥（未在 Config 中设置时使用）
const DEVICE_KEY_DEFAULT = process.env.DEVICE_KEY || FC.deviceKey || 'dyeerp-att-2026';
async function getDeviceKey() {
  if (_deviceKeyCache) return _deviceKeyCache;
  try {
    const r = await q("SELECT V FROM Config WHERE K = 'DEVICE_KEY'");
    _deviceKeyCache = r.length && r[0].V ? r[0].V : DEVICE_KEY_DEFAULT;
  } catch (e) { _deviceKeyCache = DEVICE_KEY_DEFAULT; }
  return _deviceKeyCache;
}
// 后台重置密钥后立即生效
function setDeviceKeyCache(key) { _deviceKeyCache = key; }

/* ---------------- 视频流转发（ZLMediaKit）配置 ----------------
 * 管理后台「系统配置」维护，存 Config.K = 'ZLM_CONFIG'：
 * { enabled, apiUrl, secret }；功能模块（monitor-stream）通过 ctx.getZlmCfg 读取。
 */
async function getZlmCfg() {
  try {
    const r = await q("SELECT V FROM Config WHERE K = 'ZLM_CONFIG'");
    let cfg = {};
    try { cfg = JSON.parse(r[0].V) || {}; } catch (e) {}
    return {
      enabled: !!cfg.enabled,
      apiUrl: String(cfg.apiUrl || '').trim().replace(/\/+$/, ''),
      secret: String(cfg.secret || ''),
    };
  } catch (e) { return { enabled: false, apiUrl: '', secret: '' }; }
}

async function saveZlmCfg(z) {
  const apiUrl = String(z.apiUrl || '').trim().replace(/\/+$/, '');
  if (z.enabled && !/^https?:\/\//i.test(apiUrl)) throw new Error('ZLM API 地址必须以 http:// 或 https:// 开头');
  await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)',
    ['ZLM_CONFIG', JSON.stringify({ enabled: !!z.enabled, apiUrl, secret: String(z.secret || '').trim() })]);
}

// 写审计日志：GreyFabricLog.BatchId 为 NOT NULL，后台操作统一记 BatchId = 0（非批次操作）
async function logAction(action, detail, operator) {
  try {
    await q('INSERT INTO GreyFabricLog (BatchId,Action,Detail,Operator) VALUES (0,?,?,?)',
      [String(action || '').slice(0, 20), detail ? String(detail).slice(0, 300) : null, operator ? String(operator).slice(0, 20) : null]);
  } catch (e) { console.error('[LOG] 写日志失败:', e.message); }
}

// 首次启动补齐配置默认值（不覆盖已有值）
(async () => {
  try {
    await q("INSERT IGNORE INTO Config (K, V) VALUES ('SYS_INFO', ?)", [JSON.stringify({ company: '智染云科技', factory: '染色一厂', address: '', phone: '' })]);
    await q("INSERT IGNORE INTO Config (K, V) VALUES ('WORK_RULE', ?)", [JSON.stringify({ workStart: '08:30', workEnd: '17:30' })]);
    await q("INSERT IGNORE INTO Config (K, V) VALUES ('MODULES', '{}')");
  } catch (e) {}
})();

module.exports = { getSysCfg, getDeviceKey, setDeviceKeyCache, logAction, getZlmCfg, saveZlmCfg };
