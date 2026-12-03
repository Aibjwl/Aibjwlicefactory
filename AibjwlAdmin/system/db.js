// 智染云 ERP · 数据库连接池与初始化（由 server.js 拆出）
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const { DB_CONFIG } = require('./config');
const { TABLE_PREFIX, prefixTables } = require('./table-prefix');
const initBusinessSchema = require('./schema');

const db = mysql.createPool(DB_CONFIG);
const q = (sqlText, params) => db.query(prefixTables(sqlText), params).then(([rows]) => rows);
// 事务包装（白胚入仓、染缸开工/完工、库存移动等跨表写入必须走事务）
async function withTransaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work((sqlText, params) => conn.query(prefixTables(sqlText), params).then(([rows]) => rows));
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally { conn.release(); }
}
const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

let dbReady = false;
async function migrateTablePrefix() {
  const conn = await db.getConnection();
  try {
    const [rows] = await conn.query(
      'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
      [DB_CONFIG.database],
    );
    const existing = new Set(rows.map((row) => row.TABLE_NAME));
    const oldTables = rows
      .map((row) => row.TABLE_NAME)
      .filter((name) => !String(name).toLowerCase().startsWith(TABLE_PREFIX));
    if (!oldTables.length) return;

    const collisions = oldTables.filter((name) => existing.has(TABLE_PREFIX + name));
    if (collisions.length) {
      // 已有前缀表是当前正式数据；残留的旧表不再迁移，避免新旧表并存导致业务初始化整体中断。
      console.warn('[DB] 检测到新旧表并存，已保留旧表并继续使用前缀表：' + collisions.join(', '));
      return;
    }

    const clauses = oldTables.map((name) =>
      `\`${name.replace(/`/g, '``')}\` TO \`${(TABLE_PREFIX + name.toLowerCase()).replace(/`/g, '``')}\``);
    await conn.query('RENAME TABLE ' + clauses.join(', '));
    console.log(`[DB] 已迁移 ${oldTables.length} 张表到前缀 ${TABLE_PREFIX}`);
  } finally {
    conn.release();
  }
}
async function initDb() {
  await migrateTablePrefix();
  await q('SELECT 1');
  dbReady = true;
  console.log(`[DB] 已连接 MySQL ${DB_CONFIG.host}:${DB_CONFIG.port}/${DB_CONFIG.database}`);
  // 后台自己的配置表
  await q(`CREATE TABLE IF NOT EXISTS Config (
    K VARCHAR(50) PRIMARY KEY, V TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
  await q(`CREATE TABLE IF NOT EXISTS GreyFabricLog (
    Id INT AUTO_INCREMENT PRIMARY KEY,
    BatchId INT NOT NULL DEFAULT 0,
    Action VARCHAR(20) NULL,
    Detail VARCHAR(300) NULL,
    Operator VARCHAR(20) NULL,
    CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
  // 业务表（原业务服务端负责，合并后由本进程统一建表，避免两边 schema 不一致）
  await initBusinessSchema(q, sha256);
  // 欢迎通知只启用一次，按首次启用时间计算 10 天有效期，重启不重新计时。
  await q("INSERT IGNORE INTO Config (K, V) VALUES ('WELCOME_NOTICE_START', ?)", [new Date().toISOString()]);
}
// 启动时探测一次；失败不退出，页面会显示数据库异常（可改配置后重启）
initDb().catch((e) => {
  console.error('[DB] 连接失败：', e.message);
  console.error('     请检查 config.json 里的数据库配置，或设置 DB_HOST / DB_USER / DB_PASS 环境变量');
});
// 断线自动重连探测
setInterval(() => { if (!dbReady) initDb().catch(() => {}); }, 15000).unref();

module.exports = { db, q, withTransaction, sha256 };
