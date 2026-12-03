// 视频监控设备信息：录像机、IP 摄像头及其分组，不建立视频流连接。
const DEVICE_TYPES = new Set(['recorder', 'camera']);
const BRANDS = new Set(['hikvision', 'dahua', 'tplink', 'uniview', 'huawei', 'generic']);
const PROTOCOLS = new Set(['rtsp', 'rtsps', 'http', 'https']);
const STREAM_TYPES = new Set(['main', 'sub']);

function text(value, max) {
  return value == null ? null : String(value).trim().slice(0, max) || null;
}

function valueOrCurrent(value, current, max) {
  return value === undefined ? (current || null) : text(value, max);
}

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function nullableId(value, current) {
  const raw = value === undefined ? current : value;
  if (raw === '' || raw == null) return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw httpError('分组或上级设备编号不正确');
  return id;
}

function normalizeInput(body, current = {}) {
  const deviceType = String(body.DeviceType === undefined ? (current.DeviceType || 'camera') : body.DeviceType);
  if (!DEVICE_TYPES.has(deviceType)) throw httpError('设备类型不正确');

  const brand = String(body.Brand === undefined ? (current.Brand || 'generic') : body.Brand);
  if (!BRANDS.has(brand)) throw httpError('设备品牌不正确');

  const protocol = String(body.Protocol === undefined ? (current.Protocol || 'rtsp') : body.Protocol).toLowerCase();
  if (!PROTOCOLS.has(protocol)) throw httpError('接入协议仅支持 RTSP / RTSPS / HTTP / HTTPS');

  const host = valueOrCurrent(body.Host, current.Host, 255);
  if (host && (/[\s/]/.test(host) || host.includes('://'))) {
    throw httpError('设备 IP / 域名格式不正确，不要包含协议或路径');
  }

  const rawPort = body.Port === undefined ? current.Port : body.Port;
  const port = rawPort === '' || rawPort == null ? null : Number(rawPort);
  if (port != null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw httpError('端口必须是 1-65535 的整数');
  }

  const rawWebSocketPort = body.WebSocketPort === undefined ? current.WebSocketPort : body.WebSocketPort;
  const webSocketPort = rawWebSocketPort === '' || rawWebSocketPort == null ? null : Number(rawWebSocketPort);
  if (webSocketPort != null && (!Number.isInteger(webSocketPort) || webSocketPort < 1 || webSocketPort > 65535)) {
    throw httpError('WebSocket 端口必须是 1-65535 的整数');
  }

  const rawChannelCount = body.ChannelCount === undefined ? current.ChannelCount : body.ChannelCount;
  const channelCount = rawChannelCount === '' || rawChannelCount == null ? 0 : Number(rawChannelCount);
  if (!Number.isInteger(channelCount) || channelCount < 0 || channelCount > 1024) {
    throw httpError('通道数必须是 0-1024 的整数');
  }

  let streamPath = valueOrCurrent(body.StreamPath, current.StreamPath, 500);
  if (streamPath && !streamPath.startsWith('/')) streamPath = '/' + streamPath;

  const enabledRaw = body.Enabled === undefined ? current.Enabled : body.Enabled;
  const streamType = String(body.StreamType === undefined ? (current.StreamType || 'main') : body.StreamType);
  if (!STREAM_TYPES.has(streamType)) throw httpError('码流类型仅支持主码流或子码流');
  return {
    GroupId: nullableId(body.GroupId, current.GroupId),
    ParentId: nullableId(body.ParentId, current.ParentId),
    DeviceType: deviceType,
    Brand: brand,
    Name: valueOrCurrent(body.Name, current.Name, 60),
    Location: valueOrCurrent(body.Location, current.Location, 100),
    Protocol: protocol,
    Host: host,
    Port: port,
    Channel: valueOrCurrent(body.Channel, current.Channel, 30),
    StreamType: streamType,
    WebSocketPort: webSocketPort,
    ChannelCount: channelCount,
    StreamPath: streamPath,
    Username: valueOrCurrent(body.Username, current.Username, 100),
    Password: text(body.Password, 255) || current.Password || null,
    Enabled: enabledRaw === false || enabledRaw === 0 ? 0 : 1,
    Note: valueOrCurrent(body.Note, current.Note, 200),
  };
}

function validateDevice(device) {
  if (!device.Name) throw httpError('设备名称不能为空');
  if (!device.Host) throw httpError('设备 IP / 域名不能为空');
}

function publicDevice(row, names = {}) {
  if (!row) return null;
  const port = row.Port ? ':' + row.Port : '';
  const path = row.StreamPath || '';
  return {
    Id: row.Id,
    GroupId: row.GroupId,
    GroupName: row.GroupId ? (names.groups && names.groups[row.GroupId]) || '' : '',
    ParentId: row.ParentId,
    ParentName: row.ParentId ? (names.devices && names.devices[row.ParentId]) || '' : '',
    DeviceType: row.DeviceType,
    Brand: row.Brand,
    Name: row.Name,
    Location: row.Location,
    Protocol: row.Protocol,
    Host: row.Host,
    Port: row.Port,
    Channel: row.Channel,
    StreamType: row.StreamType || 'main',
    WebSocketPort: row.WebSocketPort,
    ChannelCount: row.ChannelCount,
    StreamPath: row.StreamPath,
    Address: row.Host ? `${row.Protocol}://${row.Host}${port}${path}` : '',
    Username: row.Username,
    HasPassword: !!row.Password,
    Enabled: !!row.Enabled,
    Note: row.Note,
    CreatedAt: row.CreatedAt,
    UpdatedAt: row.UpdatedAt,
  };
}

module.exports = function registerMonitorDevices(app, { q, adminAuth, auth, getSysCfg, defaultRolePages }) {
  function clientMonitorAuth(req, res, next) {
    auth(req, res, async () => {
      try {
        const cfg = await getSysCfg();
        const role = req.user.role;
        const configured = cfg.rolePages && cfg.rolePages[role];
        const pages = configured !== undefined ? configured : defaultRolePages[role];
        if (pages === '*' || (Array.isArray(pages) && pages.includes('monitor'))) return next();
        res.status(403).json({ ok: false, message: '当前角色无权访问视频监控' });
      } catch (e) {
        res.status(500).json({ ok: false, message: e.message });
      }
    });
  }

  app.get('/api/monitor/devices', clientMonitorAuth, async (req, res) => {
    try {
      const devices = await q(`SELECT d.*, g.Name AS GroupName
        FROM MonitorDevice d
        LEFT JOIN MonitorGroup g ON g.Id = d.GroupId
        WHERE d.Enabled = 1 AND d.Brand = 'hikvision'
          AND d.Protocol IN ('http', 'https')
        ORDER BY g.Id, d.DeviceType ASC, d.Id ASC`);
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true,
        data: devices.map((row) => ({
          Id: row.Id,
          GroupId: row.GroupId,
          GroupName: row.GroupName || '未分组',
          ParentId: row.ParentId,
          DeviceType: row.DeviceType,
          Name: row.Name,
          Location: row.Location,
          Protocol: row.Protocol,
          Host: row.Host,
          Port: row.Port,
          Channel: row.Channel || '1',
          StreamType: row.StreamType || 'main',
          WebSocketPort: row.WebSocketPort,
          ChannelCount: row.ChannelCount,
          Note: row.Note,
          HasCredentials: !!(row.Username && row.Password),
        })),
      });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.get('/api/monitor/devices/:id(\\d+)/config', clientMonitorAuth, async (req, res) => {
    try {
      const rows = await q(`SELECT Id, Name, Protocol, Host, Port, Channel, StreamType, Username, Password
        FROM MonitorDevice
        WHERE Id = ? AND Enabled = 1 AND Brand = 'hikvision'
          AND Protocol IN ('http', 'https')`, [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '监控设备不存在或未启用' });
      res.set('Cache-Control', 'no-store');
      res.json({
        ok: true,
        data: {
          Id: rows[0].Id,
          Name: rows[0].Name,
          Protocol: rows[0].Protocol,
          Host: rows[0].Host,
          Port: rows[0].Port,
          Channel: rows[0].Channel || '1',
          StreamType: rows[0].StreamType || 'main',
          Username: rows[0].Username,
          Password: rows[0].Password,
        },
      });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  async function validateRelations(device, currentId) {
    if (device.GroupId != null) {
      const groups = await q('SELECT Id FROM MonitorGroup WHERE Id = ?', [device.GroupId]);
      if (!groups.length) throw httpError('所选分组不存在', 404);
    }
    if (device.ParentId != null) {
      let parentId = device.ParentId;
      const visited = new Set();
      while (parentId != null) {
        if (parentId === currentId || visited.has(parentId)) throw httpError('录像机层级不能形成循环');
        visited.add(parentId);
        const parents = await q('SELECT Id, DeviceType, ParentId FROM MonitorDevice WHERE Id = ?', [parentId]);
        if (!parents.length) throw httpError('所选上级录像机不存在', 404);
        if (parents[0].DeviceType !== 'recorder') throw httpError('上级设备必须选择录像机');
        parentId = parents[0].ParentId;
      }
    }
  }

  app.get('/api/admin/monitor-groups', adminAuth, async (req, res) => {
    try {
      const [groups, counts] = await Promise.all([
        q('SELECT * FROM MonitorGroup ORDER BY Id'),
        q('SELECT GroupId, COUNT(*) AS n FROM MonitorDevice WHERE GroupId IS NOT NULL GROUP BY GroupId'),
      ]);
      const countMap = {};
      for (const item of counts) countMap[item.GroupId] = Number(item.n) || 0;
      res.json({ ok: true, data: groups.map((group) => Object.assign({}, group, { DeviceCount: countMap[group.Id] || 0 })) });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.post('/api/admin/monitor-groups', adminAuth, async (req, res) => {
    try {
      const name = text(req.body && req.body.Name, 60);
      if (!name) return res.status(400).json({ ok: false, message: '分组名称不能为空' });
      const result = await q('INSERT INTO MonitorGroup (Name, Note) VALUES (?, ?)',
        [name, text(req.body && req.body.Note, 200)]);
      const rows = await q('SELECT * FROM MonitorGroup WHERE Id = ?', [result.insertId]);
      res.json({ ok: true, data: Object.assign({}, rows[0], { DeviceCount: 0 }) });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok: false, message: '分组名称已存在' });
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.put('/api/admin/monitor-groups/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const name = text(req.body && req.body.Name, 60);
      if (!name) return res.status(400).json({ ok: false, message: '分组名称不能为空' });
      const result = await q('UPDATE MonitorGroup SET Name = ?, Note = ? WHERE Id = ?',
        [name, text(req.body && req.body.Note, 200), req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '分组不存在' });
      const rows = await q('SELECT * FROM MonitorGroup WHERE Id = ?', [req.params.id]);
      res.json({ ok: true, data: rows[0] });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ ok: false, message: '分组名称已存在' });
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.delete('/api/admin/monitor-groups/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      await q('UPDATE MonitorDevice SET GroupId = NULL WHERE GroupId = ?', [req.params.id]);
      const result = await q('DELETE FROM MonitorGroup WHERE Id = ?', [req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '分组不存在' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.get('/api/admin/monitor-devices', adminAuth, async (req, res) => {
    try {
      const [devices, groups] = await Promise.all([
        q('SELECT * FROM MonitorDevice ORDER BY Enabled DESC, DeviceType DESC, Id DESC'),
        q('SELECT Id, Name FROM MonitorGroup'),
      ]);
      const groupNames = {};
      for (const group of groups) groupNames[group.Id] = group.Name;
      const deviceNames = {};
      for (const device of devices) deviceNames[device.Id] = device.Name;
      res.json({ ok: true, data: devices.map((device) => publicDevice(device, { groups: groupNames, devices: deviceNames })) });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });

  app.post('/api/admin/monitor-devices', adminAuth, async (req, res) => {
    try {
      const device = normalizeInput(req.body || {});
      validateDevice(device);
      await validateRelations(device, null);
      const result = await q(`INSERT INTO MonitorDevice
        (GroupId,ParentId,DeviceType,Brand,Name,Location,Protocol,Host,Port,Channel,StreamType,WebSocketPort,ChannelCount,StreamPath,Username,Password,Enabled,Note)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
        device.GroupId, device.ParentId, device.DeviceType, device.Brand, device.Name, device.Location,
        device.Protocol, device.Host, device.Port, device.Channel, device.StreamType, device.WebSocketPort, device.ChannelCount, device.StreamPath,
        device.Username, device.Password, device.Enabled, device.Note,
      ]);
      const rows = await q('SELECT * FROM MonitorDevice WHERE Id = ?', [result.insertId]);
      res.json({ ok: true, data: publicDevice(rows[0]) });
    } catch (e) {
      res.status(e.statusCode || 500).json({ ok: false, message: e.message });
    }
  });

  app.put('/api/admin/monitor-devices/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT * FROM MonitorDevice WHERE Id = ?', [req.params.id]);
      const current = rows[0];
      if (!current) return res.status(404).json({ ok: false, message: '监控设备不存在' });
      const device = normalizeInput(req.body || {}, current);
      validateDevice(device);
      await validateRelations(device, current.Id);
      await q(`UPDATE MonitorDevice SET
        GroupId=?,ParentId=?,DeviceType=?,Brand=?,Name=?,Location=?,Protocol=?,Host=?,Port=?,Channel=?,
        StreamType=?,WebSocketPort=?,ChannelCount=?,StreamPath=?,Username=?,Password=?,Enabled=?,Note=? WHERE Id=?`, [
        device.GroupId, device.ParentId, device.DeviceType, device.Brand, device.Name, device.Location,
        device.Protocol, device.Host, device.Port, device.Channel, device.StreamType, device.WebSocketPort,
        device.ChannelCount, device.StreamPath,
        device.Username, device.Password, device.Enabled, device.Note, current.Id,
      ]);
      const updated = await q('SELECT * FROM MonitorDevice WHERE Id = ?', [current.Id]);
      res.json({ ok: true, data: publicDevice(updated[0]) });
    } catch (e) {
      res.status(e.statusCode || 500).json({ ok: false, message: e.message });
    }
  });

  app.delete('/api/admin/monitor-devices/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      await q('UPDATE MonitorDevice SET ParentId = NULL WHERE ParentId = ?', [req.params.id]);
      const result = await q('DELETE FROM MonitorDevice WHERE Id = ?', [req.params.id]);
      if (!result.affectedRows) return res.status(404).json({ ok: false, message: '监控设备不存在' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, message: e.message });
    }
  });
};
