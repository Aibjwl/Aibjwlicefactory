// 流程卡终端：设备申请、后台审批和单机设备密钥。
const crypto = require('crypto');

function text(value, max) {
  return value == null ? null : String(value).trim().slice(0, max) || null;
}

function normalizeDeviceCode(value) {
  const raw = String(value || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  if (raw.length !== 16) return '';
  return (raw.match(/.{1,4}/g) || []).join('-');
}

function randomDeviceKey() {
  return 'scan_' + crypto.randomBytes(18).toString('hex');
}

function publicDevice(row) {
  if (!row) return null;
  return {
    Id: row.Id,
    DeviceCode: row.DeviceCode,
    StationName: row.StationName,
    HostName: row.HostName,
    Status: row.Status,
    DeviceKey: row.DeviceKey || '',
    LastIP: row.LastIP,
    RequestCount: row.RequestCount,
    LastSeen: row.LastSeen,
    ApprovedAt: row.ApprovedAt,
    ApprovedBy: row.ApprovedBy,
    CreatedAt: row.CreatedAt,
  };
}

function clientDevice(row) {
  if (!row) return { DeviceCode: '', Status: '未申请', DeviceKey: '', StationName: '' };
  return {
    DeviceCode: row.DeviceCode,
    Status: row.Status,
    DeviceKey: row.Status === '已批准' ? (row.DeviceKey || '') : '',
    StationName: row.StationName,
  };
}

module.exports = function registerTerminalDevices(app, { q, adminAuth, logAction }) {
  async function findDevice(code) {
    const rows = await q('SELECT * FROM ProductionTerminal WHERE DeviceCode = ? LIMIT 1', [code]);
    return rows[0] || null;
  }

  app.post('/api/terminal/apply', async (req, res) => {
    try {
      const code = normalizeDeviceCode(req.body && req.body.deviceCode);
      if (!code) return res.status(400).json({ ok: false, message: '设备编号格式不正确' });
      const stationName = text(req.body && req.body.stationName, 80);
      const hostName = text(req.body && req.body.hostName, 80);
      const ip = String(req.ip || '').slice(0, 45);
      let row = await findDevice(code);
      if (!row) {
        await q(`INSERT INTO ProductionTerminal
          (DeviceCode, StationName, HostName, Status, LastIP, RequestCount, LastSeen)
          VALUES (?, ?, ?, '待审批', ?, 1, NOW())`, [code, stationName, hostName, ip]);
        row = await findDevice(code);
      } else {
        const nextStatus = row.Status === '已拒绝' ? '待审批' : row.Status;
        await q(`UPDATE ProductionTerminal SET StationName=?, HostName=?, Status=?, LastIP=?,
          RequestCount=RequestCount+1, LastSeen=NOW() WHERE Id=?`,
        [stationName || row.StationName, hostName || row.HostName, nextStatus, ip, row.Id]);
        row = await findDevice(code);
      }
      res.json({ ok: true, data: clientDevice(row) });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.get('/api/terminal/status', async (req, res) => {
    try {
      const code = normalizeDeviceCode(req.query.deviceCode);
      if (!code) return res.status(400).json({ ok: false, message: '设备编号格式不正确' });
      const row = await findDevice(code);
      if (row) {
        await q('UPDATE ProductionTerminal SET LastSeen=NOW(), LastIP=? WHERE Id=?',
          [String(req.ip || '').slice(0, 45), row.Id]).catch(() => {});
      }
      res.json({ ok: true, data: clientDevice(row) });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.get('/api/admin/terminal-devices', adminAuth, async (req, res) => {
    try {
      const rows = await q(`SELECT * FROM ProductionTerminal
        ORDER BY (Status='待审批') DESC, LastSeen DESC, Id DESC LIMIT 300`);
      res.json({ ok: true, data: rows.map(publicDevice) });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/terminal-devices/:id(\\d+)/approve', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT * FROM ProductionTerminal WHERE Id = ? LIMIT 1', [req.params.id]);
      const row = rows[0];
      if (!row) return res.status(404).json({ ok: false, message: '终端申请不存在' });
      let deviceKey = text(req.body && req.body.deviceKey, 80);
      if (deviceKey && !/^[A-Za-z0-9_.:-]{8,80}$/.test(deviceKey)) {
        return res.status(400).json({ ok: false, message: '设备密钥需为 8-80 位字母、数字或 _ . : -' });
      }
      if (!deviceKey) deviceKey = randomDeviceKey();
      await q(`UPDATE ProductionTerminal SET Status='已批准', DeviceKey=?, ApprovedAt=NOW(), ApprovedBy=? WHERE Id=?`,
        [deviceKey, req.user && req.user.Name || req.user && req.user.Username || null, row.Id]);
      const updated = await q('SELECT * FROM ProductionTerminal WHERE Id = ? LIMIT 1', [row.Id]);
      if (typeof logAction === 'function') {
        await logAction('终端审批', `流程卡终端 ${row.DeviceCode} 已批准`, req.user && (req.user.Name || req.user.Username));
      }
      res.json({ ok: true, data: publicDevice(updated[0]) });
    } catch (e) {
      if (e && e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok: false, message: '该设备密钥已被其他终端使用' });
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.post('/api/admin/terminal-devices/:id(\\d+)/reject', adminAuth, async (req, res) => {
    try {
      const result = await q(`UPDATE ProductionTerminal SET Status='已拒绝', DeviceKey=NULL,
        ApprovedAt=NULL, ApprovedBy=? WHERE Id=?`,
      [req.user && (req.user.Name || req.user.Username) || null, req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '终端申请不存在' });
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/terminal-devices/:id(\\d+)/rotate-key', adminAuth, async (req, res) => {
    try {
      const key = randomDeviceKey();
      const result = await q(`UPDATE ProductionTerminal SET DeviceKey=?, ApprovedAt=NOW(), ApprovedBy=?
        WHERE Id=? AND Status='已批准'`,
      [key, req.user && (req.user.Name || req.user.Username) || null, req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '终端未批准或不存在' });
      res.json({ ok: true, data: { DeviceKey: key } });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.delete('/api/admin/terminal-devices/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const result = await q('DELETE FROM ProductionTerminal WHERE Id = ?', [req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '终端不存在' });
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
};
