// 智染云 ERP · API：考勤采集硬件接入
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js
const express = require('express');

module.exports = function registerAttendanceIngest(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { deviceAuth, getAttGroupCtx, getDeviceKey, hm2min, isEarlyLeave, ruleForEmp } = H;

// ---------- API：考勤采集硬件接入 ----------
// 设备密钥：优先取 Config 表（后台可重置），否则环境变量 / 默认值

// 考勤工作时间规则（后台可调）

// ---------- 考勤组 ----------
// 员工挂到考勤组后按组班次判迟到/早退/折算加班，未分组员工跟随全局规则（WORK_RULE）

// 跨零点夜班支持（如 20:00 - 次日 04:00）：下班时间 <= 上班时间即视为跨天班次
// 早退判定：常规班次 = 下班打卡早于下班时间；跨零点 = 未过零点下班必然早退，过零点后与下班时间比较
// 加班小时：下班打卡超出班次的部分（跨零点：次日凌晨打卡 - 班次结束时间）

// 设备上报登记与日志
async function logDeviceReport(sn, protocol, total, accepted, skipped, ip) {
  try {
    const s = String(sn || 'unknown');
    await q(`INSERT INTO DeviceReg (Sn, Protocol, LastIP, RecCount, LastSeen) VALUES (?,?,?,?,NOW())
             ON DUPLICATE KEY UPDATE Protocol = VALUES(Protocol), LastIP = VALUES(LastIP), RecCount = RecCount + VALUES(RecCount), LastSeen = NOW()`,
      [s, protocol, ip || '', accepted]);
    await q('INSERT INTO DeviceLog (Sn, Protocol, Total, Accepted, Skipped) VALUES (?,?,?,?,?)', [s, protocol, total, accepted, skipped]);
    // 只保留最近 500 条日志
    await q('DELETE FROM DeviceLog WHERE Id <= ((SELECT m - 500 FROM (SELECT IFNULL(MAX(Id), 0) AS m FROM DeviceLog) x))').catch(() => {});
  } catch (e) { console.error('[设备] 登记失败:', e.message); }
}

async function findAttendanceDevice(req, sn) {
  const key = String(req.headers['x-device-key'] || req.query.key || req.query.deviceKey || '').trim();
  if (!key) return null;
  const globalKey = await getDeviceKey();
  if (key === globalKey) return { Id: null, Provider: '通用', Name: '全局密钥', Legacy: true };
  try {
    const rows = sn
      ? await q('SELECT * FROM AttendanceDevice WHERE DeviceSn = ? AND IngestKey = ? LIMIT 1', [String(sn), key])
      : await q('SELECT * FROM AttendanceDevice WHERE IngestKey = ? LIMIT 1', [key]);
    if (!rows.length || !rows[0].Enabled) return null;
    return rows[0];
  } catch (e) {
    return null;
  }
}

async function validateZktecoDevice(req, sn) {
  if (!sn) return null;
  const suppliedKey = String(req.headers['x-device-key'] || req.query.key || req.query.deviceKey || '').trim();
  if (suppliedKey && suppliedKey === await getDeviceKey()) return { Provider: 'zkteco', Legacy: true };
  try {
    const rows = await q('SELECT * FROM AttendanceDevice WHERE DeviceSn = ? AND Provider = ? LIMIT 1', [String(sn), 'zkteco']);
    return rows.length && rows[0].Enabled ? rows[0] : null;
  } catch (e) {
    return null;
  }
}

function normalizeDeviceTime(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'number' || /^\d{10,13}$/.test(String(value))) {
    const n = Number(value);
    const d = new Date(n < 1e12 ? n * 1000 : n);
    if (Number.isNaN(d.getTime())) return '';
    const p = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  const text = String(value).trim();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})(?::\d{2})?/.exec(text);
  return m ? `${m[1]} ${m[2]}` : text;
}

function collectAttendanceRecords(node, out = [], depth = 0) {
  if (!node || depth > 6) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectAttendanceRecords(item, out, depth + 1);
    return out;
  }
  if (typeof node !== 'object') return out;
  const no = node.no || node.empNo || node.userNo || node.userid || node.userId ||
    node.employeeNoString || node.employeeNo || node.personId || node.EmployeeNo;
  const time = node.time || node.punchTime || node.dateTime || node.eventTime ||
    node.user_check_time || node.checkTime || node.occurTime;
  if (no != null && time != null) {
    out.push({ no: String(no), time: normalizeDeviceTime(time), raw: node });
    return out;
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') collectAttendanceRecords(value, out, depth + 1);
  }
  return out;
}

// 设备打卡合并：同日多条取最早上班 / 最晚下班
async function ingestDeviceRecord(empNo, timeStr, sn) {
  // timeStr: 'YYYY-MM-DD HH:MM:SS' 或 'YYYY-MM-DD HH:MM'
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(String(timeStr || ''));
  if (!m) throw new Error('时间格式不合法: ' + timeStr);
  const date = m[1], hm = m[2];
  const gctx = await getAttGroupCtx();
  const emps = await q('SELECT Id, Name FROM Employee WHERE EmployeeNo = ?', [String(empNo)]);
  if (!emps.length) return { skipped: true, reason: '未找到工号 ' + empNo };
  const emp = emps[0];
  const rule = ruleForEmp(gctx, emp.Id);
  const rows = await q('SELECT * FROM Attendance WHERE EmployeeId = ? AND Date = ?', [emp.Id, date]);
  if (!rows.length) {
    // 跨零点夜班：凌晨（早于下班时间）的打卡归入前一天的班次记录
    const o = hm2min(hm), s = hm2min(rule.workStart), e = hm2min(rule.workEnd);
    if (o != null && s != null && e != null && e <= s && o < e) {
      const pd = new Date(date + 'T00:00:00'); pd.setDate(pd.getDate() - 1);
      const pdate = pd.getFullYear() + '-' + String(pd.getMonth() + 1).padStart(2, '0') + '-' + String(pd.getDate()).padStart(2, '0');
      const prows = await q('SELECT * FROM Attendance WHERE EmployeeId = ? AND Date = ?', [emp.Id, pdate]);
      if (prows.length && prows[0].ClockIn && !prows[0].ClockOut) {
        const st = (prows[0].Status === '迟到' ? '迟到' : '') || (isEarlyLeave(rule, hm) ? '早退' : '正常');
        await q('UPDATE Attendance SET ClockOut = ?, Status = ? WHERE Id = ?', [hm, st, prows[0].Id]);
        return { ok: true, emp: emp.Name, date: pdate, out: hm };
      }
    }
    const status = hm > rule.workStart ? '迟到' : '正常';
    await q('INSERT INTO Attendance (EmployeeId, Date, ClockIn, ClockOut, Status, Source) VALUES (?,?,?,?,?,?)',
      [emp.Id, date, hm, hm < rule.workEnd ? null : hm, status, sn ? '设备' + sn : '设备']);
    return { ok: true, emp: emp.Name, date, in: hm };
  }
  const r0 = rows[0];
  let inT = r0.ClockIn, outT = r0.ClockOut;
  if (!inT || hm < inT) inT = hm;
  if (!outT || hm > outT) outT = hm;
  let status = '正常';
  if (inT > rule.workStart) status = '迟到';
  if (outT && isEarlyLeave(rule, outT) && status === '正常') status = '早退';
  await q('UPDATE Attendance SET ClockIn = ?, ClockOut = ?, Status = ?, Source = ? WHERE Id = ?',
    [inT, outT, status, sn ? '设备' + sn : '设备', r0.Id]);
  return { ok: true, emp: emp.Name, date, in: inT, out: outT };
}

/* [考勤机功能-暂时移除 2026-11-13，恢复时删除本注释对即可]
// 通用 JSON 推送（海康 ISAPI 转发 / 自研网关 / 厂商 webhook 均可适配）
// Header: X-Device-Key: <密钥>
// Body: { "sn": "设备序列号", "records": [ { "no": "工号", "time": "2026-11-11 08:05:00" } ] }
app.post('/api/attendance/device', async (req, res) => {
  try {
    if (!deviceAuth(req)) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const { sn, records } = req.body || {};
    if (!Array.isArray(records) || !records.length) return res.status(400).json({ ok: false, message: 'records 为空' });
    const results = [];
    for (const rec of records.slice(0, 500)) {
      try { results.push(await ingestDeviceRecord(rec.no || rec.empNo || rec.userNo, rec.time || rec.punchTime, sn)); }
      catch (e) { results.push({ skipped: true, reason: e.message }); }
    }
    const accepted = results.filter(x => x.ok).length, skipped = results.filter(x => x.skipped).length;
    await logDeviceReport(sn, 'JSON推送', records.length, accepted, skipped, req.ip);
    res.json({ ok: true, accepted, skipped, results });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ZKTeco 中控 PUSH 协议（指纹/人脸一体机常用）
// 设备端配置：服务器 IP=本机, 端口=本 ERP 端口, 通讯密钥可留空
app.get('/iclock/cdata', (req, res) => {
  const sn = req.query.SN || '';
  console.log('[设备] 注册握手 SN=' + sn + ' IP=' + req.ip);
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.send('OK');
});
app.get(['/iclock/cdata.aspx', '/on_record_added'], (req, res) => res.send('OK'));
// ZKTeco 设备以 text/plain 上报，显式解析为文本（默认 express.json() 不处理）
app.post('/iclock/cdata', express.text({ type: () => true, limit: '2mb' }), async (req, res) => {
  try {
    const sn = req.query.SN || 'unknown';
    const raw = String(req.body || '');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let accepted = 0, skipped = 0;
    for (const line of lines) {
      // 常见格式：工号\tYYYY-MM-DD HH:MM:SS\t状态\t验证方式（其余列忽略）
      const parts = line.split(/\t| {2,}/).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      try {
        const r = await ingestDeviceRecord(parts[0], parts[1], sn);
        if (r.ok) accepted++; else skipped++;
      } catch (e) { skipped++; }
    }
    if (accepted) console.log(`[设备] SN=${sn} 写入 ${accepted} 条考勤（跳过 ${skipped}）`);
    await logDeviceReport(sn, 'ZKTeco', lines.length, accepted, skipped, req.ip);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.send('OK');
  } catch (e) { res.status(500).send('ERROR'); }
});
// 兼容部分固件的打卡上报路径
app.post(['/iclock/cdata.aspx', '/on_record_added'], express.text({ type: () => true, limit: '2mb' }), async (req, res) => {
  try {
    const sn = req.query.SN || 'unknown';
    const raw = String(req.body || '');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let accepted = 0, skipped = 0;
    for (const line of lines) {
      // 常见格式：工号\tYYYY-MM-DD HH:MM:SS\t状态\t验证方式（其余列忽略）
      const parts = line.split(/\t| {2,}/).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      try {
        const r = await ingestDeviceRecord(parts[0], parts[1], sn);
        if (r.ok) accepted++; else skipped++;
      } catch (e) { skipped++; }
    }
    if (accepted) console.log(`[设备] SN=${sn} 写入 ${accepted} 条考勤（跳过 ${skipped}）`);
    await logDeviceReport(sn, 'ZKTeco', lines.length, accepted, skipped, req.ip);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.send('OK');
  } catch (e) { res.status(500).send('ERROR'); }
});
// 兼容部分固件的打卡上报路径
app.post(['/iclock/cdata.aspx', '/on_record_added'], express.text({ type: () => true, limit: '2mb' }), async (req, res) => {
  try {
    const sn = req.query.SN || 'unknown';
    const raw = String(req.body || '');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let accepted = 0, skipped = 0;
    for (const line of lines) {
      const parts = line.split(/\t| {2,}/).map(s => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        try { const r = await ingestDeviceRecord(parts[0], parts[1], sn); if (r.ok) accepted++; else skipped++; }
        catch (e) { skipped++; }
      }
    }
    await logDeviceReport(sn, 'ZKTeco', lines.length, accepted, skipped, req.ip);
    res.send('OK');
  } catch (e) { res.status(500).send('ERROR'); }
});
[考勤机功能-暂时移除 2026-11-13 结束] */

// 通用 JSON 推送：支持标准 records，也兼容海康 AcsEvent / InfoList 等常见结构。
app.post('/api/attendance/device', async (req, res) => {
  try {
    const body = req.body || {};
    const sn = String(body.sn || body.SN || body.deviceSn || req.headers['x-device-sn'] || req.query.SN || '').trim();
    const device = await findAttendanceDevice(req, sn);
    if (!device) return res.status(401).json({ ok: false, message: '设备未登记、已停用或接入密钥错误' });
    const records = collectAttendanceRecords(body);
    if (!records.length) return res.status(400).json({ ok: false, message: '没有识别到工号和打卡时间' });
    const protocol = String(device.Provider || 'JSON').slice(0, 20);
    const results = [];
    for (const rec of records.slice(0, 500)) {
      try { results.push(await ingestDeviceRecord(rec.no, rec.time, sn || device.DeviceSn || device.Name)); }
      catch (e) { results.push({ skipped: true, reason: e.message }); }
    }
    const accepted = results.filter(x => x.ok).length, skipped = results.filter(x => x.skipped).length;
    await logDeviceReport(sn || device.DeviceSn || device.Name, protocol, records.length, accepted, skipped, req.ip);
    res.json({ ok: accepted > 0, accepted, skipped, results });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

function zktecoPushResponse(sn) {
  return `GET OPTION FROM: ${sn || ''}
ATTLOGStamp=None
OPERLOGStamp=None
ATTPHOTOStamp=None
ErrorDelay=30
Delay=10
TransTimes=00:00;14:05
TransInterval=1
TransFlag=TransData AttLog
Realtime=1
Encrypt=None
OK`;
}

// 中控 ZKTeco PUSH：设备端配置服务器 IP、端口和已登记的设备序列号。
app.get('/iclock/cdata', async (req, res) => {
  const sn = String(req.query.SN || '').trim();
  const device = await validateZktecoDevice(req, sn);
  res.set('Content-Type', 'text/plain; charset=utf-8');
  if (!device) return res.status(401).send('DEVICE NOT REGISTERED');
  console.log('[考勤设备] 中控握手 SN=' + sn + ' IP=' + req.ip);
  await logDeviceReport(sn, '中控握手', 1, 0, 0, req.ip);
  res.send(zktecoPushResponse(sn));
});
app.get(['/iclock/cdata.aspx', '/iclock/getrequest', '/iclock/ping'], async (req, res) => {
  const sn = String(req.query.SN || '').trim();
  const device = await validateZktecoDevice(req, sn);
  res.set('Content-Type', 'text/plain; charset=utf-8');
  if (!device) return res.status(401).send('DEVICE NOT REGISTERED');
  res.send(req.path === '/iclock/cdata.aspx' ? zktecoPushResponse(sn) : 'OK');
});
app.post(['/iclock/devicecmd', '/on_record_added'], (req, res) => {
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.send('OK');
});

app.post(['/iclock/cdata', '/iclock/cdata.aspx'], express.text({ type: () => true, limit: '2mb' }), async (req, res) => {
  try {
    const sn = String(req.query.SN || req.headers['x-device-sn'] || '').trim();
    const device = await validateZktecoDevice(req, sn);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    if (!device) return res.status(401).send('DEVICE NOT REGISTERED');
    const raw = String(req.body || '');
    const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    let accepted = 0, skipped = 0;
    for (const line of lines) {
      const parts = line.split(/\t| {2,}/).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      const no = parts[0].replace(/^[^:=]+[=:]\s*/, '');
      const timeText = parts.find((v, i) => i > 0 && /^\d{4}-\d{2}-\d{2}/.test(v)) || parts[1];
      try {
        const r = await ingestDeviceRecord(no, normalizeDeviceTime(timeText), sn);
        if (r.ok) accepted++; else skipped++;
      } catch (e) { skipped++; }
    }
    if (accepted) console.log(`[考勤设备] 中控 SN=${sn} 写入 ${accepted} 条（跳过 ${skipped}）`);
    await logDeviceReport(sn, 'ZKTeco', lines.length, accepted, skipped, req.ip);
    res.send('OK');
  } catch (e) { res.status(500).send('ERROR'); }
});


// 修改密码
app.post('/api/change-password', auth, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body || {};
    if (!oldPassword || !newPassword) return res.status(400).json({ ok: false, message: '请填写完整' });
    if (String(newPassword).length < 6) return res.status(400).json({ ok: false, message: '新密码至少 6 位' });
    const rows = await q('SELECT * FROM AppUser WHERE Username = ?', [req.user.username]);
    const u = rows[0];
    if (!u || u.PasswordHash !== sha256(oldPassword))
      return res.status(400).json({ ok: false, message: '原密码不正确' });
    if (sha256(oldPassword) === sha256(newPassword))
      return res.status(400).json({ ok: false, message: '新密码不能与原密码相同' });
    await q('UPDATE AppUser SET PasswordHash = ? WHERE Id = ?', [sha256(newPassword), u.Id]);
    res.json({ ok: true });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.statusCode ? e.message : '服务器内部错误' }); }
});


// 以下业务接口均需登录；流程卡终端接口使用设备密钥，单独放行并在路由内校验。
app.use('/api', (req, res, next) => {
  const devicePublic =
    (req.method === 'GET' && ['/production-work/context', '/production-work/employee', '/production-work/support-info'].includes(req.path)) ||
    (req.method === 'GET' && ['/rolling/context', '/rolling/rolls'].includes(req.path)) ||
    (req.method === 'POST' && req.path === '/rolling/rolls') ||
    (req.method === 'POST' && req.path === '/production-work/records');
  if (devicePublic) return next();
  return auth(req, res, next);
});

// 历史账套字段保留用于兼容既有数据；业务界面不再提供账套区分，统一使用同一数据集。
app.use('/api', (req, res, next) => {
  req.accountSet = '01生产厂';
  next();
});

};
