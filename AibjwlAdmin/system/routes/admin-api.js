// 智染云 ERP · 管理后台 API（由 server.js 拆出）
// 范围：/api/admin/*、/api/accounts*、/api/devices*、/api/logs、/api/sysconfig、/api/admin/role-pages、/api/admin/api-catalog
const crypto = require('crypto');
const { q, sha256 } = require('../db');
const { PORT, ERP_BASE, DB_CONFIG } = require('../config');
const { auth, adminAuth, sessions, ADMIN_ROLES } = require('../auth');
const { getSysCfg, getDeviceKey, setDeviceKeyCache, logAction, getZlmCfg, saveZlmCfg } = require('../syscfg');
const { MODULE_LIST, API_CATALOG, DEFAULT_ROLE_PAGES } = require('../constants');

function registerAdminApi(app) {
  /* ============================ 接口：概览 ============================ */
  app.get('/api/admin/overview', adminAuth, async (req, res) => {
    try {
      let dbOk = true, dbMsg = '';
      try { await q('SELECT 1'); } catch (e) { dbOk = false; dbMsg = e.message; }
      const TABLES = ['Employee', 'Customer', 'GreyFabricBatch', 'ProductionOrder', 'DyeTask', 'FgBatch', 'InventoryBill', 'StockItem', 'StockMove',
        'Recipe', 'Salary', 'Attendance', 'AttGroup', 'AppUser', 'GreyFabricLog', 'DeviceReg', 'Department', 'Dorm'];
      const counts = {};
      for (const t of TABLES) {
        try { const r = await q(`SELECT COUNT(*) AS n FROM ${t}`); counts[t] = r[0].n; } catch (e) { counts[t] = null; }
      }
      const today = new Date().toISOString().slice(0, 10);
      const [attToday] = await q('SELECT COUNT(*) AS n FROM Attendance WHERE Date = ?', [today]).catch(() => [{ n: 0 }]);
      const [dev24] = await q('SELECT COUNT(*) AS n FROM DeviceReg WHERE LastSeen >= DATE_SUB(NOW(), INTERVAL 24 HOUR)').catch(() => [{ n: 0 }]);
      const mem = process.memoryUsage();
      const os = require('os');
      let dbLatencyMs = null;
      if (dbOk) {
        const t0 = Date.now();
        try { await q('SELECT 1'); dbLatencyMs = Date.now() - t0; } catch (e) {}
      }
      let cpuModel = '';
      try { cpuModel = (os.cpus()[0] && os.cpus()[0].model || '').replace(/\s+/g, ' ').trim(); } catch (e) {}
      res.json({
        ok: true,
        data: {
          service: {
            name: 'server-admin',
            port: PORT,
            node: process.version,
            platform: process.platform,
            arch: process.arch,
            pid: process.pid,
            uptimeSec: Math.floor(process.uptime()),
            memoryMB: Math.round(mem.rss / 1024 / 1024),
            heapMB: Math.round(mem.heapUsed / 1024 / 1024),
            startedAt: new Date(Date.now() - process.uptime() * 1000).toLocaleString('zh-CN', { hour12: false }),
            erpBase: ERP_BASE,
          },
          sys: {
            hostname: os.hostname(),
            cpuModel,
            cpuCores: os.cpus().length,
            totalMemGB: +(os.totalmem() / 1073741824).toFixed(1),
            freeMemGB: +(os.freemem() / 1073741824).toFixed(1),
            osType: (os.type() === 'Windows_NT' ? 'Windows' : os.type()) + ' ' + os.release(),
          },
          db: { ok: dbOk, message: dbMsg, host: DB_CONFIG.host + ':' + DB_CONFIG.port, name: DB_CONFIG.database, latencyMs: dbLatencyMs },
          counts,
          attendanceToday: attToday.n || 0,
          devicesOnline24h: dev24.n || 0,
          accounts: counts.AppUser || 0,
          modules: MODULE_LIST,
        },
      });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ============================ 接口：操作日志 ============================ */
  app.get('/api/admin/logs', adminAuth, async (req, res) => {
    try {
      const size = Math.min(100, Math.max(10, Number(req.query.size) || 20));
      const page = Math.max(1, Number(req.query.page) || 1);
      const kw = String(req.query.kw || '').trim();
      let where = 'WHERE 1 = 1', params = [];
      if (kw) {
        where += ' AND (l.Action LIKE ? OR l.Detail LIKE ? OR l.Operator LIKE ?)';
        params = ['%' + kw + '%', '%' + kw + '%', '%' + kw + '%'];
      }
      const [{ n: total }] = await q(`SELECT COUNT(*) AS n FROM GreyFabricLog l ${where}`, params);
      const rows = await q(`SELECT l.Id, l.Action, l.Detail, l.Operator,
          DATE_FORMAT(l.CreatedAt, '%Y-%m-%d %H:%i:%s') AS CreatedAt, b.BatchNo
        FROM GreyFabricLog l LEFT JOIN GreyFabricBatch b ON b.Id = l.BatchId
        ${where} ORDER BY l.Id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size])
        .catch(async () => q(`SELECT l.Id, l.Action, l.Detail, l.Operator,
          DATE_FORMAT(l.CreatedAt, '%Y-%m-%d %H:%i:%s') AS CreatedAt, NULL AS BatchNo
          FROM GreyFabricLog l ${where} ORDER BY l.Id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]));
      res.json({ ok: true, data: { rows, total, page, size } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  // ERP 顶部操作动态：普通角色只看本人记录，生产管理角色可查看全厂记录。
  app.get('/api/logs', auth, async (req, res) => {
    try {
      const params = [];
      let where = 'WHERE b.AccountSet = ?';
      params.push('01生产厂');
      if (req.user.role === '操作员') {
        where += ' AND l.Operator = ?';
        params.push(req.user.Name);
      }
      const rows = await q(`SELECT l.Id, l.Action, l.Detail, l.Operator,
          DATE_FORMAT(l.CreatedAt, '%Y-%m-%d %H:%i:%s') AS CreatedAt, b.BatchNo
        FROM GreyFabricLog l LEFT JOIN GreyFabricBatch b ON b.Id = l.BatchId
        ${where} ORDER BY l.Id DESC LIMIT 30`, params);
      const data = req.user.role === '操作员'
        ? rows.map(row => Object.assign({}, row, {
          Detail: String(row.Detail || '').replace(/（[^）]*(?:元|¥)[^）]*）/g, '').replace(/¥\s*[\d,.]+/g, ''),
        }))
        : rows;
      res.json({ ok: true, data });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ============================ 接口：系统配置 ============================ */
  // 注：此版本为生效版本（注册在前）；routes/business/sysconfig.js 为拆分前的旧副本（注册在后，永不命中）。
  app.get('/api/sysconfig', auth, async (req, res) => {
    try {
      const cfg = await getSysCfg();
      // 设备密钥属敏感项，仅「厂长 / 管理员」可见（原业务服务端的规则，合并后保留）
      if (ADMIN_ROLES.includes(req.user.role)) {
        cfg.deviceKey = await getDeviceKey();
        cfg.zlm = await getZlmCfg(); // 视频流转发配置（仅管理员可见/可改）
      }
      cfg.erpBase = ERP_BASE;
      res.json({ ok: true, data: cfg });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.put('/api/sysconfig', adminAuth, async (req, res) => {
    try {
      const { company, factory, address, phone, workStart, workEnd, modules, warehouses, zlm } = req.body || {};
      const timeRe = /^([01]?\d|2[0-3]):[0-5]\d$/;
      if (workStart !== undefined && !timeRe.test(workStart)) return res.status(400).json({ ok: false, message: '上班时间格式应为 HH:MM' });
      if (workEnd !== undefined && !timeRe.test(workEnd)) return res.status(400).json({ ok: false, message: '下班时间格式应为 HH:MM' });
      if (company !== undefined || factory !== undefined || address !== undefined || phone !== undefined) {
        const cur = await getSysCfg();
        const str = (v, len) => v === undefined ? undefined : String(v).trim().slice(0, len);
        const nc = str(company, 60), nf = str(factory, 60), na = str(address, 120), np = str(phone, 40);
        if (nc === '' || nf === '') return res.status(400).json({ ok: false, message: '公司名称与厂区名称不能为空' });
        await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)',
          ['SYS_INFO', JSON.stringify({
            company: nc !== undefined ? nc : cur.company,
            factory: nf !== undefined ? nf : cur.factory,
            address: na !== undefined ? na : cur.address,
            phone: np !== undefined ? np : cur.phone,
          })]);
      }
      if (workStart !== undefined || workEnd !== undefined) {
        const cur = await getSysCfg();
        await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)',
          ['WORK_RULE', JSON.stringify({ workStart: workStart !== undefined ? workStart : cur.workStart, workEnd: workEnd !== undefined ? workEnd : cur.workEnd })]);
      }
      if (modules !== undefined) {
        if (typeof modules !== 'object' || Array.isArray(modules)) return res.status(400).json({ ok: false, message: 'modules 格式错误' });
        await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)', ['MODULES', JSON.stringify(modules)]);
      }
      if (warehouses !== undefined) {
        if (!Array.isArray(warehouses) || !warehouses.length) return res.status(400).json({ ok: false, message: '仓库列表不能为空' });
        for (const w of warehouses) {
          if (!w || !String(w.Name || '').trim() || !(Number(w.Capacity) > 0))
            return res.status(400).json({ ok: false, message: '每个仓库需填写仓库名和大于 0 的容量（批）' });
        }
        await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)',
          ['WAREHOUSES', JSON.stringify(warehouses.map(w => ({ Name: String(w.Name).trim(), Capacity: Number(w.Capacity) })))]);
      }
      if (zlm !== undefined) {
        if (typeof zlm !== 'object' || Array.isArray(zlm)) return res.status(400).json({ ok: false, message: 'zlm 格式错误' });
        await saveZlmCfg(zlm);
      }
      await logAction('系统配置', zlm !== undefined ? '视频流转发（ZLM）配置已更新' : '系统参数已更新（公司信息 / 考勤规则 / 功能开放）', req.user.Name);
      res.json({ ok: true, data: await getSysCfg() });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ============================ 接口：角色权限 ============================ */
  app.get('/api/admin/role-pages', adminAuth, async (req, res) => {
    try {
      const cfg = await getSysCfg();
      res.json({ ok: true, data: { rolePages: cfg.rolePages, modules: MODULE_LIST, defaults: DEFAULT_ROLE_PAGES } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.put('/api/admin/role-pages', adminAuth, async (req, res) => {
    try {
      const rp = (req.body || {}).rolePages;
      if (!rp || typeof rp !== 'object' || Array.isArray(rp)) return res.status(400).json({ ok: false, message: 'rolePages 格式错误' });
      const allowed = new Set(MODULE_LIST.map(m => m.key));
      const clean = {};
      for (const [role, pages] of Object.entries(rp)) {
        clean[role] = pages === '*' ? '*' : [...new Set((Array.isArray(pages) ? pages : []).filter(p => allowed.has(p)))];
      }
      await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)', ['ROLE_PAGES', JSON.stringify(clean)]);
      await logAction('角色权限', `角色页面权限已更新（涉及 ${Object.keys(clean).length} 个角色）`, req.user.Name);
      res.json({ ok: true, data: clean });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ============================ 接口：请求清单 ============================ */
  app.get('/api/admin/api-catalog', adminAuth, (req, res) => {
    res.json({ ok: true, data: API_CATALOG });
  });

  /* ============================ 接口：账号管理 ============================ */
  app.get('/api/accounts', adminAuth, async (req, res) => {
    try {
      const rows = await q(`SELECT Id, Username, Name, Role, Status, EmployeeId,
                            DATE_FORMAT(CreatedAt,'%Y-%m-%d') AS CreatedAt FROM AppUser ORDER BY Id`);
      res.json({ ok: true, data: rows });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/accounts', adminAuth, async (req, res) => {
    try {
      const { EmployeeId, Username, Password, Role } = req.body || {};
      if (!EmployeeId) return res.status(400).json({ ok: false, message: '缺少员工' });
      if (!/^[a-zA-Z0-9_]{2,20}$/.test(Username || '')) return res.status(400).json({ ok: false, message: '用户名须为 2-20 位字母 / 数字 / 下划线' });
      if (!Password || String(Password).length < 6) return res.status(400).json({ ok: false, message: '初始密码至少 6 位' });
      const emp = await q('SELECT Id, Name, Status FROM Employee WHERE Id = ?', [EmployeeId]);
      if (!emp.length) return res.status(404).json({ ok: false, message: '员工不存在' });
      if ((await q('SELECT Id FROM AppUser WHERE Username = ?', [Username])).length) return res.status(400).json({ ok: false, message: '用户名已存在，请换一个' });
      if ((await q('SELECT Id FROM AppUser WHERE EmployeeId = ?', [EmployeeId])).length) return res.status(400).json({ ok: false, message: '该员工已开通账号' });
      const r = await q(`INSERT INTO AppUser (Username,PasswordHash,Name,Role,Status,EmployeeId) VALUES (?,?,?,?,'启用',?)`,
        [Username, sha256(Password), emp[0].Name, Role || '操作员', EmployeeId]);
      await logAction('开通账号', `员工「${emp[0].Name}」开通账号 ${Username}（${Role || '操作员'}）`, req.user.Name);
      res.json({ ok: true, data: { Id: r.insertId, Username, Name: emp[0].Name, Role: Role || '操作员', Status: '启用', EmployeeId } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.put('/api/accounts/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT * FROM AppUser WHERE Id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '账号不存在' });
      const u = rows[0];
      const { Password, Role, Status } = req.body || {};
      if (Password !== undefined) {
        if (!Password || String(Password).length < 6) return res.status(400).json({ ok: false, message: '新密码至少 6 位' });
        await q('UPDATE AppUser SET PasswordHash = ? WHERE Id = ?', [sha256(Password), u.Id]);
        await logAction('重置密码', `账号 ${u.Username} 密码已重置`, req.user.Name);
        // 该账号的旧会话立即失效
        for (const [k, v] of sessions) if (v.Id === u.Id) sessions.delete(k);
      }
      if (Role !== undefined) {
        if (!Role) return res.status(400).json({ ok: false, message: '角色不能为空' });
        await q('UPDATE AppUser SET Role = ? WHERE Id = ?', [Role, u.Id]);
        await logAction('调整角色', `账号 ${u.Username} 角色改为 ${Role}`, req.user.Name);
      }
      if (Status !== undefined) {
        if (!['启用', '停用'].includes(Status)) return res.status(400).json({ ok: false, message: '状态仅支持 启用 / 停用' });
        if (u.Username === 'admin' && Status === '停用') return res.status(400).json({ ok: false, message: '不能停用超级管理员' });
        await q('UPDATE AppUser SET Status = ? WHERE Id = ?', [Status, u.Id]);
        await logAction('账号状态', `账号 ${u.Username} 已${Status}`, req.user.Name);
        if (Status === '停用') for (const [k, v] of sessions) if (v.Id === u.Id) sessions.delete(k);
      }
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.delete('/api/accounts/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT * FROM AppUser WHERE Id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '账号不存在' });
      if (rows[0].Username === 'admin') return res.status(400).json({ ok: false, message: '不能删除超级管理员' });
      if (rows[0].Id === req.user.Id) return res.status(400).json({ ok: false, message: '不能删除当前登录的账号' });
      await q('DELETE FROM AppUser WHERE Id = ?', [req.params.id]);
      await logAction('删除账号', `账号 ${rows[0].Username} 已删除`, req.user.Name);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ============================ 接口：采集设备 ============================ */
  app.get('/api/devices', adminAuth, async (req, res) => {
    try {
      const devices = await q(`SELECT Sn, Protocol, LastIP, RecCount,
                             DATE_FORMAT(FirstSeen, '%Y-%m-%d %H:%i') AS FirstSeen,
                             DATE_FORMAT(LastSeen, '%Y-%m-%d %H:%i') AS LastSeen
                             FROM DeviceReg ORDER BY LastSeen DESC`).catch(() => []);
      res.json({
        ok: true,
        data: {
          key: await getDeviceKey(),
          port: Number((ERP_BASE.match(/:(\d+)$/) || [])[1] || 3000),
          erpBase: ERP_BASE,
          endpoints: {
            zkteco: '/iclock/cdata (设备端配置 PUSH 模式)',
            json: '/api/attendance/device (Header: X-Device-Key)',
          },
          devices,
        },
      });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.get('/api/devices/logs', adminAuth, async (req, res) => {
    try {
      const logs = await q(`SELECT Id, Sn, Protocol, Total, Accepted, Skipped,
                          DATE_FORMAT(CreatedAt, '%Y-%m-%d %H:%i:%s') AS CreatedAt
                          FROM DeviceLog ORDER BY Id DESC LIMIT 50`).catch(() => []);
      res.json({ ok: true, data: logs });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.delete('/api/devices/:sn', adminAuth, async (req, res) => {
    try {
      await q('DELETE FROM DeviceReg WHERE Sn = ?', [req.params.sn]);
      await logAction('删除设备', `设备 ${req.params.sn} 登记已移除`, req.user.Name);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/devices/key', adminAuth, async (req, res) => {
    try {
      const nk = crypto.randomBytes(12).toString('hex');
      await q('INSERT INTO Config (K, V) VALUES (?, ?) ON DUPLICATE KEY UPDATE V = VALUES(V)', ['DEVICE_KEY', nk]);
      setDeviceKeyCache(nk);
      await logAction('重置设备密钥', '采集接口设备密钥已重新生成', req.user.Name);
      res.json({ ok: true, data: { key: nk } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  // 模拟推送：后台本身不处理考勤业务，代理到 ERP 服务的设备接口
  app.post('/api/devices/test', adminAuth, async (req, res) => {
    try {
      const { no, time } = req.body || {};
      if (!no || !time) return res.status(400).json({ ok: false, message: '需要工号和时间' });
      const key = await getDeviceKey();
      if (!key) return res.status(400).json({ ok: false, message: '尚未生成设备密钥，请先点击「重置密钥」' });
      let r, j;
      try {
        r = await fetch(ERP_BASE + '/api/attendance/device', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Device-Key': key },
          body: JSON.stringify({ sn: 'ADMIN-TEST', records: [{ no: String(no), time: String(time) }] }),
        });
        j = await r.json();
      } catch (e) {
        return res.status(502).json({ ok: false, message: `无法连接 ERP 服务（${ERP_BASE}）：${e.message}` });
      }
      if (!r.ok) return res.status(502).json({ ok: false, message: j.message || 'ERP 服务返回错误' });
      const first = (j.results || [])[0] || {};
      res.json({ ok: !!first.ok, data: first, message: first.skipped ? first.reason : (first.ok ? '' : '推送失败') });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
}

module.exports = { registerAdminApi };
