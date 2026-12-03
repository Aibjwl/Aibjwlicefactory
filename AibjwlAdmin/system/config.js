// 智染云 ERP · 配置加载（由 server.js 拆出）
// 端口、ERP 业务地址、数据库连接；改完重启生效。也可用环境变量 PORT / ERP_BASE_URL / DB_* 覆盖。
const fs = require('fs');
const path = require('path');
const { APP_DIR } = require('./env');

const DEFAULT_CONFIG = {
  _说明: '端口、ERP 业务地址、数据库连接；改完重启生效。也可用环境变量 PORT / ERP_BASE_URL / DB_HOST 覆盖。',
  port: 3100,
  erpBaseUrl: 'http://127.0.0.1:3000',
  openBrowser: true,
  db: { host: '192.168.50.253', port: 3307, user: 'root', password: 'DyeERP#2026', database: 'dyeerp' },
};
const CONFIG_PATH = path.join(APP_DIR, 'config.json');

function ensureConfigFile() {
  try {
    if (fs.existsSync(CONFIG_PATH)) return;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
    console.log('[配置] 已生成默认配置文件：' + CONFIG_PATH);
  } catch (e) {
    console.warn('[配置] 无法写入 config.json（' + e.message + '），将使用默认配置');
  }
}

function loadFileConfig() {
  const p = CONFIG_PATH;
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.warn('[配置] config.json 解析失败，已忽略：', e.message);
    return {};
  }
}
ensureConfigFile();
const FC = loadFileConfig();
const PORT = Number(process.env.PORT || FC.port || DEFAULT_CONFIG.port);
// ERP 业务地址：合并后业务接口就在本进程内，默认指向自己；config.json 里的旧 erpBaseUrl 已废弃不再读取
const ERP_BASE = String(process.env.ERP_BASE_URL || '').replace(/\/+$/, '') || `http://127.0.0.1:${PORT}`;
const DB_CONFIG = {
  host: process.env.DB_HOST || (FC.db && FC.db.host) || DEFAULT_CONFIG.db.host,
  port: Number(process.env.DB_PORT || (FC.db && FC.db.port) || DEFAULT_CONFIG.db.port),
  user: process.env.DB_USER || (FC.db && FC.db.user) || DEFAULT_CONFIG.db.user,
  password: process.env.DB_PASS || (FC.db && FC.db.password) || DEFAULT_CONFIG.db.password,
  database: process.env.DB_NAME || (FC.db && FC.db.database) || DEFAULT_CONFIG.db.database,
  waitForConnections: true,
  connectionLimit: 8,
  charset: 'utf8mb4',
  decimalNumbers: true,
  // MySQL 8.4 在握手阶段选择库会被误判为无权限，连接后由 init_connect 选择 dyearp。
  ...(process.env.DB_SKIP_HANDSHAKE_DB === '1' ? { flags: '-CONNECT_WITH_DB' } : {}),
};

module.exports = { DEFAULT_CONFIG, CONFIG_PATH, FC, PORT, ERP_BASE, DB_CONFIG };
