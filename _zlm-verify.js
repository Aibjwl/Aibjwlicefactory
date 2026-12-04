// 验证 ZLM delStreamProxy 是否真的删除代理 + 数当前代理总数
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
  const api = async (p) => { try { return await (await fetch(zlm.apiUrl + p + '&secret=' + encodeURIComponent(zlm.secret))).json(); } catch (e) { return { err: e.message }; } };

  // 1) 注册一个指向不可达地址的测试代理（必然失败、不在线）
  const url = 'rtsp://10.255.255.1:554/nostream';
  const a1 = await api('/index/api/addStreamProxy?vhost=__defaultVhost__&app=verify&stream=v1&enable_rtsp=1&enable_rtmp=0&enable_hls=0&enable_mp4=0&timeout_sec=5&rtp_type=0&retry_count=0&url=' + encodeURIComponent(url));
  out.push('add 测试代理: code=' + a1.code + ' key=' + (a1.data && a1.data.key) + ' msg=' + (a1.msg || ''));
  const key = (a1.data && a1.data.key) || '__defaultVhost__/verify/v1';

  // 2) 删除它
  const d1 = await api('/index/api/delStreamProxy?key=' + encodeURIComponent(key));
  out.push('del 第一次: code=' + d1.code + ' msg=' + (d1.msg || ''));

  // 3) 再删同一个 key：如果还 code=0，说明 del 对不存在的 key 也返回成功（无法区分）；如果 code!=0，说明第一次确实删掉了
  const d2 = await api('/index/api/delStreamProxy?key=' + encodeURIComponent(key));
  out.push('del 第二次(同key已不存在): code=' + d2.code + ' msg=' + (d2.msg || ''));

  // 4) 数一下当前代理：尝试几个可能的列举接口
  for (const p of ['/index/api/listStreamProxy', '/index/api/getProxyList', '/index/api/getProxyInfo', '/index/api/getStreamsList']) {
    const r = await api(p);
    if (r.code !== undefined) {
      const items = Array.isArray(r.data) ? r.data : (r.data && r.data.count !== undefined ? null : null);
      out.push('接口 ' + p + ': code=' + r.code + ' keys=' + (Array.isArray(r.data) ? r.data.length + ' 条: ' + r.data.map((x) => x.key).join(' | ') : JSON.stringify(r.data).slice(0, 500)));
    }
  }
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})().catch((e) => { fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', 'ERR: ' + e.message, 'utf8'); process.exit(1); });
