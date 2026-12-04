// 用设备 Web(80) HTTP Digest 认证验证库里存的密码是否正确（独立于 RTSP 封禁）
const crypto = require('crypto');
const fs = require('fs');
const mysql = require('d:/AibjwliceFactory/AibjwlAdmin/node_modules/mysql2/promise');
const cfg = require('d:/AibjwliceFactory/AibjwlAdmin/config.json');
const db = cfg.db || cfg.database || cfg;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function digestFetch(host, port, path, user, pass, attempt) {
  return new Promise((resolve) => {
    const req = require('http').request({ host, port, path, method: 'GET', timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bodyLen: Buffer.concat(chunks).length }));
    });
    req.on('error', (e) => resolve({ err: e.code }));
    req.on('timeout', () => { req.destroy(); resolve({ err: 'TIMEOUT' }); });
    if (attempt) req.setHeader('Authorization', attempt);
    req.end();
  });
}

(async () => {
  const out = [];
  const c = await mysql.createConnection({ host: db.host || '127.0.0.1', port: db.port || 3306, user: db.user || db.username, password: db.password, database: db.database || db.name });
  const [rows] = await c.query('SELECT Id, Name, Host, Username, Password FROM aibjwl_monitordevice ORDER BY Id DESC');
  await c.end();
  for (const r of rows) {
    out.push(`#${r.Id} "${r.Name}" ${r.Host} user=${r.Username} pwd="${r.Password}"`);
    const first = await digestFetch(r.Host, 80, '/', r.Username, r.Password);
    if (first.err) { out.push('  Web(80): ' + first.err); continue; }
    if (first.status !== 401 || !first.headers['www-authenticate']) {
      out.push('  Web(80): ' + first.status + '（无 Digest 要求）'); continue;
    }
    // 解析 Digest 参数
    const h = first.headers['www-authenticate'];
    const realm = (h.match(/realm="([^"]+)"/) || [])[1];
    const nonce = (h.match(/nonce="([^"]+)"/) || [])[1];
    const qop = (h.match(/qop="([^"]+)"/) || [])[1] || '';
    const path = '/';
    const nc = '00000001';
    const cnonce = crypto.randomBytes(8).toString('hex');
    const HA1 = md5(r.Username + ':' + realm + ':' + r.Password);
    const HA2 = md5('GET:' + path);
    const response = qop.includes('auth')
      ? md5(HA1 + ':' + nonce + ':' + nc + ':' + cnonce + ':' + qop + ':' + HA2)
      : md5(HA1 + ':' + nonce + ':' + HA2);
    let auth = `Digest username="${r.Username}", realm="${realm}", nonce="${nonce}", uri="${path}", response="${response}"`;
    if (qop.includes('auth')) auth += `, qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
    const second = await digestFetch(r.Host, 80, path, r.Username, r.Password, auth);
    if (second.err) { out.push('  认证请求: ' + second.err); continue; }
    out.push(second.status === 200
      ? '  ✅ 密码正确（Web Digest 认证通过，HTTP ' + second.status + '）→ RTSP 密码就是这个，设备当前只是被防暴力锁定'
      : '  ❌ 密码错误（Web 认证 HTTP ' + second.status + '）→ 库里密码与设备不符，请核对后更新设备信息');
  }
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})().catch((e) => { fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', 'ERR: ' + e.message, 'utf8'); process.exit(1); });
