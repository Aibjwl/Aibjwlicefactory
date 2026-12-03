// 考勤设备集中管理：设备凭据、人员映射和厂商同步均在服务端完成。
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { URL } = require('url');

const PROVIDERS = new Set(['zkteco', 'hikvision', 'dingtalk']);
const MODES = new Set(['push', 'pull', 'cloud']);

function text(value, max = 255) {
  return value == null ? null : String(value).trim().slice(0, max) || null;
}

function randomIngestKey() {
  return 'att_' + crypto.randomBytes(18).toString('hex');
}

function publicDevice(row, serverUrls) {
  if (!row) return null;
  return {
    Id: row.Id,
    Name: row.Name,
    Provider: row.Provider,
    Mode: row.Mode,
    DeviceSn: row.DeviceSn,
    Location: row.Location,
    Host: row.Host,
    Port: row.Port,
    Username: row.Username,
    AppKey: row.AppKey,
    CorpId: row.CorpId,
    AgentId: row.AgentId,
    IngestKey: row.IngestKey,
    Enabled: !!row.Enabled,
    LastSyncAt: row.LastSyncAt,
    LastStatus: row.LastStatus,
    LastError: row.LastError,
    Note: row.Note,
    HasPassword: !!row.Password,
    HasAppSecret: !!row.AppSecret,
    Config: (() => {
      try { return row.ConfigJson ? JSON.parse(row.ConfigJson) : {}; } catch (e) { return {}; }
    })(),
    PushUrl: row.Provider === 'zkteco'
      ? (serverUrls[0] || '') + '/iclock/cdata'
      : (serverUrls[0] || '') + '/api/attendance/device',
  };
}

function providerPayload(f, current = {}) {
  const provider = PROVIDERS.has(String(f.Provider)) ? String(f.Provider) : 'zkteco';
  let mode = MODES.has(String(f.Mode)) ? String(f.Mode) : 'push';
  if (provider === 'zkteco') mode = 'push';
  if (provider === 'dingtalk') mode = 'cloud';
  return {
    Name: text(f.Name, 60),
    Provider: provider,
    Mode: mode,
    DeviceSn: text(f.DeviceSn, 100),
    Location: text(f.Location, 80),
    Host: text(f.Host, 120),
    Port: f.Port === '' || f.Port == null ? null : Number(f.Port),
    Username: text(f.Username, 100),
    Password: text(f.Password, 255) || current.Password || null,
    AppKey: text(f.AppKey, 160),
    AppSecret: text(f.AppSecret, 255) || current.AppSecret || null,
    CorpId: text(f.CorpId, 120),
    AgentId: text(f.AgentId, 80),
    IngestKey: current.IngestKey || text(f.IngestKey, 120) || randomIngestKey(),
    ConfigJson: f.ConfigJson && typeof f.ConfigJson === 'object' ? JSON.stringify(f.ConfigJson) : (current.ConfigJson || null),
    Enabled: f.Enabled === false || f.Enabled === 0 ? 0 : 1,
    Note: text(f.Note, 200),
  };
}

function validateDevice(d) {
  if (!d.Name) throw Object.assign(new Error('设备名称必填'), { statusCode: 400 });
  if (d.Provider === 'zkteco' && !d.DeviceSn) throw Object.assign(new Error('中控设备序列号必填'), { statusCode: 400 });
  if (d.Provider === 'hikvision') {
    if (d.Mode === 'push' && !d.DeviceSn) throw Object.assign(new Error('海康推送设备序列号必填'), { statusCode: 400 });
    if (d.Mode === 'pull' && !d.Host) throw Object.assign(new Error('海康拉取模式必须填写设备 IP / 主机'), { statusCode: 400 });
  }
  if (d.Provider === 'dingtalk' && (!d.AppKey || !d.AppSecret)) {
    throw Object.assign(new Error('钉钉应用 AppKey 和 AppSecret 必填'), { statusCode: 400 });
  }
}

function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function localDateTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}+08:00`;
}

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const bodyText = await response.text();
    let body;
    try { body = JSON.parse(bodyText); } catch (e) { body = bodyText; }
    if (!response.ok) {
      const message = body && body.errmsg ? body.errmsg : String(body || response.statusText);
      throw new Error(`HTTP ${response.status}: ${message}`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function dingtalkToken(device) {
  if (!device.AppKey || !device.AppSecret) throw new Error('未配置钉钉 AppKey / AppSecret');
  const u = new URL('https://oapi.dingtalk.com/gettoken');
  u.searchParams.set('appkey', device.AppKey);
  u.searchParams.set('appsecret', device.AppSecret);
  const body = await fetchJson(u.toString());
  if (!body || body.errcode !== 0 || !body.access_token) {
    throw new Error(`钉钉鉴权失败：${(body && body.errmsg) || '未返回 access_token'}`);
  }
  return body.access_token;
}

async function postRecords(ctx, device, records) {
  if (!records.length) return { accepted: 0, skipped: 0 };
  const sn = device.DeviceSn || device.Name;
  const body = await fetchJson(ctx.erpBase + '/api/attendance/device', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Key': device.IngestKey || '' },
    body: JSON.stringify({ sn, records }),
  }, 30000);
  if (!body || body.ok === false) throw new Error((body && body.message) || '考勤写入失败');
  return { accepted: Number(body.accepted) || 0, skipped: Number(body.skipped) || 0 };
}

async function syncDingTalk(ctx, device, days) {
  const token = await dingtalkToken(device);
  const employees = await ctx.q(
    "SELECT Id, Name, EmployeeNo FROM Employee WHERE Status = '在职' AND EmployeeNo IS NOT NULL AND EmployeeNo <> '' ORDER BY Id"
  );
  if (!employees.length) throw new Error('没有可用于钉钉匹配的在职员工：请先在员工档案填写设备工号 / 钉钉 UserId');
  const span = Math.min(7, Math.max(1, Number(days) || 1));
  let accepted = 0, skipped = 0, queried = 0;
  const errors = [];
  for (let offset = -(span - 1); offset <= 0; offset++) {
    const workDate = localDate(offset) + ' 00:00:00';
    for (const emp of employees) {
      try {
        const form = new URLSearchParams({ userid: String(emp.EmployeeNo), work_date: workDate });
        const body = await fetchJson('https://oapi.dingtalk.com/topapi/attendance/getupdatedata?access_token=' + encodeURIComponent(token), {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
          body: form.toString(),
        });
        if (!body || body.errcode !== 0) throw new Error((body && body.errmsg) || '查询失败');
        const result = body.result || {};
        const source = [];
        if (Array.isArray(result.check_record_list)) source.push(...result.check_record_list);
        if (Array.isArray(result.attendance_result_list)) source.push(...result.attendance_result_list);
        const seen = new Set();
        const records = [];
        for (const item of source) {
          const punchTime = item.user_check_time || item.base_check_time;
          if (!punchTime) continue;
          const key = emp.EmployeeNo + '|' + String(punchTime).slice(0, 19);
          if (seen.has(key)) continue;
          seen.add(key);
          records.push({ no: String(emp.EmployeeNo), time: punchTime });
        }
        queried += records.length;
        const saved = await postRecords(ctx, device, records);
        accepted += saved.accepted;
        skipped += saved.skipped;
      } catch (e) {
        errors.push(`${workDate.slice(0, 10)} ${emp.Name}：${e.message}`);
        if (errors.length >= 8) break;
      }
    }
  }
  return { queried, accepted, skipped, employees: employees.length, days: span, errors };
}

function parseDigestChallenge(header) {
  if (!/^Digest\s/i.test(String(header || ''))) return null;
  const values = {};
  const re = /([a-z0-9_-]+)=("([^"]*)"|([^,\s]+))/gi;
  let m;
  while ((m = re.exec(header))) values[m[1].toLowerCase()] = m[3] != null ? m[3] : m[4];
  return values;
}

function digestAuthorization(method, path, username, password, challenge) {
  const realm = challenge.realm || '';
  const nonce = challenge.nonce || '';
  const algorithm = (challenge.algorithm || 'MD5').toUpperCase();
  const qop = String(challenge.qop || '').split(',').map(s => s.trim()).find(x => x === 'auth') || '';
  if (algorithm !== 'MD5' && algorithm !== 'MD5-SESS') throw new Error('设备 Digest 算法不受支持：' + algorithm);
  const md5 = (value) => crypto.createHash('md5').update(value).digest('hex');
  const ha1 = md5(`${username}:${realm}:${password}`);
  const cnonce = crypto.randomBytes(8).toString('hex');
  const nc = '00000001';
  const ha2 = md5(`${method}:${path}`);
  const response = qop
    ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);
  const parts = [
    `username="${username}"`, `realm="${realm}"`, `nonce="${nonce}"`, `uri="${path}"`,
    `response="${response}"`, `algorithm=${challenge.algorithm || 'MD5'}`,
  ];
  if (qop) parts.push('qop=auth', `nc=${nc}`, `cnonce="${cnonce}"`);
  if (challenge.opaque) parts.push(`opaque="${challenge.opaque}"`);
  return 'Digest ' + parts.join(', ');
}

function rawRequest(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const mod = target.protocol === 'https:' ? https : http;
    const payload = body == null ? null : Buffer.from(String(body));
    const req = mod.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      method,
      headers: { ...headers, ...(payload ? { 'Content-Length': payload.length } : {}) },
      rejectUnauthorized: false,
      timeout: 10000,
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('timeout', () => req.destroy(new Error('设备连接超时')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function hikvisionRequest(device, path, method = 'GET', body = null) {
  const protocol = Number(device.Port) === 443 ? 'https' : 'http';
  const port = Number(device.Port) || (protocol === 'https' ? 443 : 80);
  const url = `${protocol}://${device.Host}:${port}${path}`;
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  let response = await rawRequest(url, method, headers, body);
  if (response.status === 401) {
    const challenge = parseDigestChallenge(response.headers['www-authenticate']);
    if (challenge) {
      const auth = digestAuthorization(method, path, device.Username || '', device.Password || '', challenge);
      response = await rawRequest(url, method, { ...headers, Authorization: auth }, body);
    } else if (String(response.headers['www-authenticate'] || '').toLowerCase().startsWith('basic')) {
      const auth = Buffer.from(`${device.Username || ''}:${device.Password || ''}`).toString('base64');
      response = await rawRequest(url, method, { ...headers, Authorization: 'Basic ' + auth }, body);
    }
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`海康设备返回 HTTP ${response.status}${response.body ? '：' + response.body.slice(0, 160) : ''}`);
  }
  try { return JSON.parse(response.body); } catch (e) { throw new Error('海康设备未返回有效 JSON'); }
}

async function syncHikvision(ctx, device, hours) {
  if (!device.Host) throw new Error('请先填写海康设备 IP / 主机');
  const span = Math.min(168, Math.max(1, Number(hours) || 24));
  const end = new Date();
  const start = new Date(end.getTime() - span * 3600 * 1000);
  const searchID = crypto.randomUUID();
  let position = 0, queried = 0, accepted = 0, skipped = 0;
  for (let page = 0; page < 20; page++) {
    const condition = {
      searchID,
      searchResultPosition: position,
      maxResults: 50,
      major: 5,
      minor: 0,
      startTime: localDateTime(start),
      endTime: localDateTime(end),
    };
    const result = await hikvisionRequest(device, '/ISAPI/AccessControl/AcsEvent?format=json', 'POST', JSON.stringify({ AcsEventCond: condition }));
    if (result.statusString && result.statusString !== 'OK') throw new Error('海康事件查询失败：' + result.statusString);
    const events = result.AcsEvent || result;
    const list = Array.isArray(events.InfoList) ? events.InfoList : (events.InfoList ? [events.InfoList] : []);
    const records = [];
    for (const event of list) {
      const no = event.employeeNoString || event.employeeNo || event.personId;
      const time = event.time || event.eventTime;
      if (no != null && time) records.push({ no: String(no), time });
    }
    queried += records.length;
    const saved = await postRecords(ctx, device, records);
    accepted += saved.accepted;
    skipped += saved.skipped;
    const matches = Number(events.NumOfMatches || events.totalMatches || 0);
    position += list.length;
    if (!list.length || list.length < condition.maxResults || (matches && position >= matches)) break;
  }
  return { queried, accepted, skipped, hours: span };
}

module.exports = function registerAttendanceDevices(app, ctx) {
  const { q, adminAuth, erpBase, getLanUrls } = ctx;

  function serverUrls(req) {
    const port = (() => {
      try { return new URL(erpBase).port || '3100'; } catch (e) { return '3100'; }
    })();
    const ips = typeof getLanUrls === 'function' ? getLanUrls() : [];
    const list = ips.map(ip => `http://${ip}:${port}`);
    const ownHost = String(req.get('host') || '').replace(/^localhost(?=:)/i, '127.0.0.1');
    if (ownHost) list.unshift(`http://${ownHost}`);
    return [...new Set(list)];
  }

  app.get('/api/admin/attendance-devices', adminAuth, async (req, res) => {
    try {
      const rows = await q(`SELECT * FROM AttendanceDevice ORDER BY Enabled DESC, Id DESC`);
      const urls = serverUrls(req);
      res.json({ ok: true, data: rows.map(r => publicDevice(r, urls)), serverUrls: urls });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/attendance-devices', adminAuth, async (req, res) => {
    try {
      const d = providerPayload(req.body || {});
      validateDevice(d);
      const result = await q(`INSERT INTO AttendanceDevice
        (Name,Provider,Mode,DeviceSn,Location,Host,Port,Username,Password,AppKey,AppSecret,CorpId,AgentId,IngestKey,ConfigJson,Enabled,Note)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
        d.Name, d.Provider, d.Mode, d.DeviceSn, d.Location, d.Host, d.Port, d.Username, d.Password,
        d.AppKey, d.AppSecret, d.CorpId, d.AgentId, d.IngestKey, d.ConfigJson, d.Enabled, d.Note,
      ]);
      const rows = await q('SELECT * FROM AttendanceDevice WHERE Id = ?', [result.insertId]);
      res.json({ ok: true, data: publicDevice(rows[0], serverUrls(req)) });
    } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
  });

  app.put('/api/admin/attendance-devices/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const old = (await q('SELECT * FROM AttendanceDevice WHERE Id = ?', [req.params.id]))[0];
      if (!old) return res.status(404).json({ ok: false, message: '考勤设备不存在' });
      const d = providerPayload(req.body || {}, old);
      validateDevice(d);
      await q(`UPDATE AttendanceDevice SET
        Name=?,Provider=?,Mode=?,DeviceSn=?,Location=?,Host=?,Port=?,Username=?,Password=?,
        AppKey=?,AppSecret=?,CorpId=?,AgentId=?,ConfigJson=?,Enabled=?,Note=? WHERE Id=?`, [
        d.Name, d.Provider, d.Mode, d.DeviceSn, d.Location, d.Host, d.Port, d.Username, d.Password,
        d.AppKey, d.AppSecret, d.CorpId, d.AgentId, d.ConfigJson, d.Enabled, d.Note, req.params.id,
      ]);
      const rows = await q('SELECT * FROM AttendanceDevice WHERE Id = ?', [req.params.id]);
      res.json({ ok: true, data: publicDevice(rows[0], serverUrls(req)) });
    } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
  });

  app.delete('/api/admin/attendance-devices/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      await q('DELETE FROM AttendanceDevice WHERE Id = ?', [req.params.id]);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/attendance-devices/:id(\\d+)/rotate-key', adminAuth, async (req, res) => {
    try {
      const key = randomIngestKey();
      const result = await q('UPDATE AttendanceDevice SET IngestKey=?, LastStatus=? WHERE Id=?', [key, '密钥已重置', req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '考勤设备不存在' });
      res.json({ ok: true, data: { IngestKey: key } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/attendance-devices/:id(\\d+)/test', adminAuth, async (req, res) => {
    try {
      const device = (await q('SELECT * FROM AttendanceDevice WHERE Id = ?', [req.params.id]))[0];
      if (!device) return res.status(404).json({ ok: false, message: '考勤设备不存在' });
      let message = '';
      if (device.Provider === 'dingtalk') {
        await dingtalkToken(device);
        message = '钉钉应用鉴权成功';
      } else if (device.Provider === 'hikvision' && device.Mode === 'pull') {
        const info = await hikvisionRequest(device, '/ISAPI/System/deviceInfo?format=json');
        message = '海康设备连接成功' + (info.deviceName ? '：' + info.deviceName : '');
      } else {
        const seen = device.DeviceSn ? await q('SELECT LastSeen FROM DeviceReg WHERE Sn = ? LIMIT 1', [device.DeviceSn]) : [];
        message = seen.length && seen[0].LastSeen ? '设备已上报过：' + seen[0].LastSeen : '接入地址可用，等待设备首次上报';
      }
      await q("UPDATE AttendanceDevice SET LastStatus='连接正常',LastError=NULL WHERE Id=?", [device.Id]);
      res.json({ ok: true, message });
    } catch (e) {
      await q("UPDATE AttendanceDevice SET LastStatus='连接失败',LastError=? WHERE Id=?", [String(e.message).slice(0, 500), req.params.id]).catch(() => {});
      res.status(502).json({ ok: false, message: e.message });
    }
  });

  app.post('/api/admin/attendance-devices/:id(\\d+)/sync', adminAuth, async (req, res) => {
    try {
      const device = (await q('SELECT * FROM AttendanceDevice WHERE Id = ?', [req.params.id]))[0];
      if (!device) return res.status(404).json({ ok: false, message: '考勤设备不存在' });
      if (!device.Enabled) return res.status(400).json({ ok: false, message: '设备已停用' });
      let data;
      if (device.Provider === 'dingtalk') data = await syncDingTalk({ q, erpBase }, device, req.body && req.body.days);
      else if (device.Provider === 'hikvision' && device.Mode === 'pull') data = await syncHikvision({ q, erpBase }, device, req.body && req.body.hours);
      else return res.status(400).json({ ok: false, message: '该设备使用主动推送模式，无需手动拉取；请检查最近上报日志' });
      const summary = `拉取 ${data.queried} 条，写入 ${data.accepted} 条，跳过 ${data.skipped} 条`;
      await q("UPDATE AttendanceDevice SET LastSyncAt=NOW(),LastStatus=?,LastError=? WHERE Id=?",
        [data.errors && data.errors.length ? '部分成功' : '同步成功', data.errors && data.errors.length ? data.errors.join('；').slice(0, 500) : null, device.Id]);
      res.json({ ok: true, data, message: summary });
    } catch (e) {
      await q("UPDATE AttendanceDevice SET LastSyncAt=NOW(),LastStatus='同步失败',LastError=? WHERE Id=?", [String(e.message).slice(0, 500), req.params.id]).catch(() => {});
      res.status(502).json({ ok: false, message: e.message });
    }
  });
};
