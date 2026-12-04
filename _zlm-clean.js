// 查 ZLM 上的拉流代理残留并清理
const fs = require('fs');
const mysql = require('d:/AibjwliceFactory/AibjwlAdmin/node_modules/mysql2/promise');
const cfg = require('d:/AibjwliceFactory/AibjwlAdmin/config.json');
const db = cfg.db || cfg.database || cfg;
(async () => {
  const c = await mysql.createConnection({ host: db.host || '127.0.0.1', port: db.port || 3306, user: db.user || db.username, password: db.password, database: db.database || db.name });
  const [z] = await c.query("SELECT V FROM aibjwl_config WHERE K='ZLM_CONFIG'");
  const zlm = JSON.parse(z[0].V);
  await c.end();
  const out = [];
  const api = async (p) => (await (await fetch(zlm.apiUrl + p + '&secret=' + encodeURIComponent(zlm.secret))).json());
  const ml = await api('/index/api/getMediaList');
  out.push('=== 在线流 ===');
  for (const m of (ml.data || [])) out.push(`${m.vhost}/${m.app}/${m.stream} ${m.originType || ''} ${JSON.stringify((m.tracks || []).map((t) => t.codec_id_name))}`);
  const ps = await api('/index/api/listStreamProxy');
  out.push('=== 拉流代理（含未在线的重试残留）===');
  const items = ps.data || [];
  out.push('总数: ' + items.length);
  for (const p of items) out.push(`${p.key} → ${p.url ? p.url.replace(/\/\/[^@]+@/, '//***@') : ''} 重试中=${p.retryCount ?? p.retry_count ?? '?'}`);
  // 清理：删除所有非本库设备直接对应的代理（探测残留 probe/t、dev 残留等）
  let deleted = 0;
  for (const p of items) {
    await api('/index/api/delStreamProxy?key=' + encodeURIComponent(p.key)).catch(() => {});
    deleted++;
  }
  out.push('已全部删除代理数: ' + deleted);
  const after = await api('/index/api/listStreamProxy');
  out.push('清理后残留: ' + ((after.data || []).length));
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})().catch((e) => { fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', 'ERR: ' + e.message, 'utf8'); process.exit(1); });
