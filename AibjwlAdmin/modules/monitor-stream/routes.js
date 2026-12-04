// 功能模块：视频监控流转发（ZLMediaKit · WebRTC 免插件预览）
// ----------------------------------------------------------
// 职责：
//   1. 按需拉流：观看时把 MonitorDevice 的 RTSP 地址通过 ZLM addStreamProxy
//      注册为拉流代理（流标识 monitor/dev{id}[c{通道}]），无人观看由 ZLM 自动断流；
//   2. 给浏览器下发 WebRTC 信令地址（前端 ZY.rtc 与 ZLM 直连交换 SDP，流不经过本服务）；
//   3. 管理端"测试拉流"：验证设备 RTSP 可达性（连通 + 码流在线）。
// 配置：管理后台「系统配置 → 视频流转发」维护，存 Config.K='ZLM_CONFIG'（见 system/syscfg.js）。
// 回退：未启用 ZLM 时 monitor 端走原海康 WebSDK 插件模式，本模块接口自动返回未启用状态。
// 注意：RTSP 账号密码只在本模块使用，绝不下发浏览器；WebRTC 信令接口不带 secret。
const { normalizeZlmApiUrl } = require('../../system/syscfg');
module.exports = function registerMonitorStream(app, ctx) {
  const { q, getZlmCfg, adminAuth } = ctx;

  const STREAM_APP = 'monitor';              // ZLM 上的应用名（流标识 monitor/devN）
  const VHOST = '__defaultVhost__';          // ZLM 默认虚拟主机：addStreamProxy 必填，delStreamProxy 的 key 也要带
  const streamFullKey = (streamKey) => VHOST + '/' + STREAM_APP + '/' + streamKey;

  // 与 monitor-devices 同款角色检查：读系统配置的 rolePages，支持 '*' 通配（管理员/厂长）
  function clientMonitorAuth(req, res, next) {
    return ctx.auth(req, res, async () => {
      try {
        const cfg = await ctx.getSysCfg();
        const role = req.user.role || req.user.Role;
        const configured = cfg.rolePages && cfg.rolePages[role];
        const pages = configured !== undefined ? configured : (ctx.defaultRolePages[role] || []);
        if (pages === '*' || (Array.isArray(pages) && pages.includes('monitor'))) return next();
        return res.status(403).json({ ok: false, message: '当前角色无权访问视频监控' });
      } catch (e) {
        return res.status(500).json({ ok: false, message: e.message });
      }
    });
  }

  /* ---------------- ZLM API 客户端 ---------------- */
  async function zlmApi(zlm, path, params = {}) {
    const url = new URL(zlm.apiUrl + path);
    url.searchParams.set('secret', zlm.secret);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) {
        const err = new Error('ZLM 返回 HTTP ' + r.status + '（API 地址是否多填了 /index/api 等接口路径？正确格式 http://服务器IP:8080）');
        err.code = 'ZLM_BAD_RESPONSE';
        throw err;
      }
      return await r.json().catch(() => {
        const err = new Error('ZLM 响应不是 JSON（API 地址可能包含了接口路径，应只填 http://服务器IP:8080）');
        err.code = 'ZLM_BAD_RESPONSE';
        throw err;
      });
    } catch (e) {
      if (e.code === 'ZLM_BAD_RESPONSE') throw e;
      const reason = e.cause ? (e.cause.code || e.cause.message) : e.message;
      const err = new Error('无法连接视频流服务（' + zlm.apiUrl + '）：' + reason + '；请检查 ZLM 是否启动、IP/端口与防火墙');
      err.code = 'ZLM_UNREACHABLE';
      throw err;
    } finally { clearTimeout(timer); }
  }

  async function zlmMediaList(zlm) {
    const r = await zlmApi(zlm, '/index/api/getMediaList');
    if (r.code !== 0) throw new Error('视频流服务返回错误：' + (r.msg || r.code));
    return (r.data || []).filter((m) => m.app === STREAM_APP);
  }

  /* ---------------- RTSP 地址拼装（凭据不出服务端） ---------------- */
  const BRAND_RTSP = {
    hikvision: (ch, sub) => '/Streaming/Channels/' + ch + (sub ? '02' : '01'),
    dahua: (ch, sub) => '/cam/realmonitor?channel=' + ch + '&subtype=' + (sub ? 1 : 0),
    uniview: (ch) => '/unicast/c' + ch + '/s0/live',
    huawei: (ch) => '/LiveMedia/ch' + ch + '/Media1',
    tplink: (ch) => '/stream' + ch,
    generic: (ch) => '/live/ch' + ch,
  };
  function rtspUrlOf(row, channel) {
    const ch = Number(channel) || Number(row.Channel) || 1;
    const sub = row.StreamType === 'sub';
    const path = (row.StreamPath && String(row.StreamPath).trim())
      ? String(row.StreamPath).trim()
      : (BRAND_RTSP[row.Brand] || BRAND_RTSP.generic)(ch, sub);
    const auth = row.Username
      ? encodeURIComponent(row.Username) + ':' + encodeURIComponent(row.Password || '') + '@' : '';
    // 旧海康 WebSDK 插件时代的设备记录是 http/80、https/443（浏览器插件登录端口），
    // ZLM 走的是 RTSP 协议，这些端口一律换成 RTSP 默认 554；用户明确填了 RTSP 端口才保留。
    const proto = String(row.Protocol || '').toLowerCase();
    let port = Number(row.Port) || 554;
    if (proto === 'http' || proto === 'https' || [80, 443, 8000, 8443].includes(port)) port = 554;
    return (proto === 'rtsps' ? 'rtsps' : 'rtsp') + '://' + auth + row.Host + ':' + port + path;
  }

  /* ---------------- 拉流代理管理 ---------------- */
  // 记录各流的 RTSP 配置指纹：设备配置变化后自动重拉
  const proxyHash = new Map(); // streamKey -> url

  async function ensureProxy(row, channel) {
    const zlm = await getZlmCfg();
    if (!zlm.apiUrl) { const e = new Error('视频流转发未配置，请在管理后台「摄像头信息」页配置 ZLM 连接'); e.code = 'ZLM_DISABLED'; throw e; }
    const ch = Number(channel) || Number(row.Channel) || 1;
    const streamKey = 'dev' + row.Id + (ch > 1 ? 'c' + ch : '');
    const url = rtspUrlOf(row, ch);
    const key = streamFullKey(streamKey);
    const online = (await zlmMediaList(zlm)).some((m) => m.stream === streamKey);
    if (!(online && proxyHash.get(streamKey) === url)) {
      // 点播语义：总是先删旧代理再重建（设备配置可能已修改；ZLM 对拉流失败的代理会无限重试保留）
      await zlmApi(zlm, '/index/api/delStreamProxy', { key }).catch(() => {});
      const r = await zlmApi(zlm, '/index/api/addStreamProxy', {
        vhost: VHOST, app: STREAM_APP, stream: streamKey, url,
        enable_hls: 0, enable_mp4: 0, enable_ts: 0, enable_fmp4: 0, // 回放暂搁置，不落盘
        enable_rtsp: 1, enable_rtmp: 1,
        timeout_sec: 15, rtp_type: 0,
        // 有限重试：无限重试（-1）会在设备/凭据异常时反复轰击设备，触发海康防暴力破解封禁 RTSP
        retry_count: 3,
      });
      // already exists 视为成功（并发点播/上一次注册仍在时）
      if (r.code !== 0 && !/already exists/i.test(String(r.msg || '')) && !(r.data && r.data.key && r.data.key === key)) {
        const msg = String(r.msg || ('code=' + r.code));
        // 拉流失败立即删代理：不让残留代理在后台反复重试（401/断连会触发设备封禁）
        await zlmApi(zlm, '/index/api/delStreamProxy', { key }).catch(() => {});
        let hint = '请检查设备网络、账号与码流编码（需 H264）';
        if (/401|Unauthorized/i.test(msg)) hint = 'RTSP 账号或密码错误（设备返回 401），请在设备管理里核对摄像头的 RTSP 账号密码';
        else if (/refused|end of file|timeout|unreachable/i.test(msg)) hint = '设备 RTSP 连不上，请检查 IP、554 端口与设备 RTSP 服务是否开启';
        const e = new Error('拉流失败：' + msg + '（' + hint + '）');
        e.code = 'PROXY_FAIL';
        throw e;
      }
      proxyHash.set(streamKey, url);
    }
    return { zlm, streamKey };
  }

  function deviceToPublic(row) { // 不含账号密码
    return {
      Id: row.Id, Name: row.Name, DeviceType: row.DeviceType, Brand: row.Brand,
      GroupId: row.GroupId, GroupName: row.GroupName || '', ParentId: row.ParentId || null,
      Location: row.Location || '',
      ChannelCount: row.ChannelCount || 0, Channel: row.Channel || 1,
      StreamType: row.StreamType || 'main', Enabled: !!row.Enabled,
    };
  }

  const deviceCols = 'Id, Name, DeviceType, Brand, GroupId, ParentId, Host, Port, Username, Password, ChannelCount, Channel, StreamType, StreamPath, Enabled';

  /* ---------------- 前端接口 ---------------- */
  // 播放模式探测：前端据此切换 ZLM(WebRTC) / 海康插件 双模式
  app.get('/api/monitor/stream-mode', clientMonitorAuth, async (req, res) => {
    const zlm = await getZlmCfg();
    res.json({ ok: true, data: { enabled: !!zlm.apiUrl } }); // 默认启用：配置了 API 地址即开启
  });

  // ZLM 模式设备清单：所有已启用且配置了接入地址的设备（不限品牌）
  app.get('/api/monitor/stream-devices', clientMonitorAuth, async (req, res) => {
    try {
      const rows = await q(
        'SELECT ' + deviceCols + ', (SELECT g.Name FROM MonitorGroup g WHERE g.Id = d.GroupId) AS GroupName ' +
        'FROM MonitorDevice d WHERE Enabled = 1 AND Host IS NOT NULL AND Host <> \'\' ORDER BY GroupId, Id'
      );
      res.json({ ok: true, data: rows.map(deviceToPublic) });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  // 点播：返回 WebRTC 信令地址（浏览器与 ZLM 直连，流不经过本服务）
  app.get('/api/monitor/stream/:id(\\d+)', clientMonitorAuth, async (req, res) => {
    try {
      const rows = await q('SELECT ' + deviceCols + ' FROM MonitorDevice WHERE Id = ? AND Enabled = 1', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '设备不存在或已停用' });
      const { zlm, streamKey } = await ensureProxy(rows[0], req.query.channel);
      res.json({
        ok: true,
        data: {
          Id: rows[0].Id, Name: rows[0].Name,
          Signaling: zlm.apiUrl + '/index/api/webrtc?app=' + STREAM_APP + '&stream=' + streamKey + '&type=play&vhost=' + VHOST,
          StreamKey: streamKey,
        },
      });
    } catch (e) {
      res.status(e.code === 'ZLM_DISABLED' || e.code === 'ZLM_UNREACHABLE' || e.code === 'PROXY_FAIL' ? 502 : 500)
        .json({ ok: false, message: e.message });
    }
  });

  // 停止观看（可选调用；无人观看时 ZLM 也会按 streamNoneReaderDelayMS 自动断流）
  app.delete('/api/monitor/stream/:id(\\d+)', clientMonitorAuth, async (req, res) => {
    try {
      const ch = Number(req.query.channel) || 1;
      const streamKey = 'dev' + req.params.id + (ch > 1 ? 'c' + ch : '');
      const zlm = await getZlmCfg();
      proxyHash.delete(streamKey);
      if (zlm.apiUrl) {
        await zlmApi(zlm, '/index/api/delStreamProxy', { key: streamFullKey(streamKey) }).catch(() => {});
      }
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  /* ---------------- 管理端：录像机通道检索 ---------------- */
  // 用 ZLM 对录像机逐通道试拉 RTSP（rtspUrlOf 按品牌拼路径），在线的通道自动登记为摄像头子设备：
  // ParentId=录像机、凭据继承、端口 554、挂到录像机所在分组。已存在的 ParentId+Channel 跳过。
  app.post('/api/admin/monitor-stream/discover/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT ' + deviceCols + ' FROM MonitorDevice WHERE Id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '设备不存在' });
      const dvr = rows[0];
      if (dvr.DeviceType !== 'recorder') return res.status(400).json({ ok: false, message: '仅录像机支持通道检索' });
      const zlm = await getZlmCfg();
      if (!zlm.apiUrl) return res.status(400).json({ ok: false, message: '请先在「视频流转发」中连接 ZLM' });
      const total = Math.min(Number(dvr.ChannelCount) || 8, 32); // 上限 32，防异常配置拖死接口
      const found = [];
      for (let ch = 1; ch <= total; ch++) {
        const url = rtspUrlOf(dvr, ch);
        const streamKey = 'probe' + dvr.Id + 'c' + ch;
        const key = streamFullKey(streamKey);
        await zlmApi(zlm, '/index/api/delStreamProxy', { key }).catch(() => {});
        let added = null;
        try {
          added = await zlmApi(zlm, '/index/api/addStreamProxy', {
            vhost: VHOST, app: STREAM_APP, stream: streamKey, url,
            enable_hls: 0, enable_mp4: 0, enable_ts: 0, enable_fmp4: 0,
            enable_rtsp: 1, enable_rtmp: 1, timeout_sec: 8, rtp_type: 0, retry_count: 0,
          });
        } catch (e) { /* 网络级失败按通道不可用 */ }
        if (added && (added.code === 0 || /already exists/i.test(String(added.msg || '')))) {
          await new Promise((r) => setTimeout(r, 3000)); // 等码流到达
          const item = (await zlmMediaList(zlm)).find((m) => m.stream === streamKey);
          if (item) {
            const vTrack = (item.tracks || []).find((t) => /H264|H265|VP8|VP9|AV1/i.test(t.codec_id_name || ''));
            found.push({ channel: ch, codec: vTrack ? vTrack.codec_id_name : null });
          }
        }
        await zlmApi(zlm, '/index/api/delStreamProxy', { key }).catch(() => {});
      }
      // 在线通道登记为摄像头子设备（凭据继承录像机）
      let addedCount = 0;
      for (const f of found) {
        const exist = await q('SELECT Id FROM MonitorDevice WHERE ParentId = ? AND Channel = ?', [dvr.Id, String(f.channel)]);
        if (exist.length) continue;
        await q(`INSERT INTO MonitorDevice
          (GroupId,ParentId,DeviceType,Brand,Name,Location,Protocol,Host,Port,Channel,StreamType,Username,Password,Enabled,Note)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
          dvr.GroupId, dvr.Id, 'camera', dvr.Brand, dvr.Name + '·通道' + f.channel, dvr.Location,
          'rtsp', dvr.Host, 554, String(f.channel), 'main', dvr.Username, dvr.Password, 1,
          '通道检索自动添加',
        ]);
        addedCount++;
      }
      res.json({ ok: true, data: { channels: found, added: addedCount, probed: total } });
    } catch (e) {
      const status = e.statusCode || (e.code === 'ZLM_DISABLED' || e.code === 'ZLM_UNREACHABLE' ? 502 : 500);
      res.status(status).json({ ok: false, message: e.message });
    }
  });

  /* ---------------- 管理端：保存前测试连接 ---------------- */
  // 用传入的 apiUrl+secret 调 ZLM /index/api/version 验证连通性与密钥（不需要先保存配置）
  app.post('/api/admin/monitor-stream/check', adminAuth, async (req, res) => {
    let apiUrl;
    try { apiUrl = normalizeZlmApiUrl(req.body && req.body.apiUrl); } catch (e) {
      return res.status(400).json({ ok: false, message: e.message });
    }
    const secret = String((req.body && req.body.secret) || '');
    try {
      const r = await zlmApi({ apiUrl, secret }, '/index/api/version');
      if (r.code !== 0) {
        return res.json({ ok: false, message: 'ZLM 已连通但鉴权失败（' + (r.msg || ('code=' + r.code)) + '），请检查 secret' });
      }
      const v = r.data || {};
      const version = v.tagVersion || v.buildInCXX || (v.buildTime ? String(v.buildTime).slice(0, 10) : '') || v.commitHash || '未知版本';
      res.json({ ok: true, data: { version, commitHash: v.commitHash || '' } });
    } catch (e) {
      res.json({ ok: false, message: e.message });
    }
  });

  /* ---------------- 管理端：测试拉流 ---------------- */
  // 验证设备 RTSP 可达（拉流成功 + 码流出现即通过）
  app.post('/api/admin/monitor-stream/test/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const rows = await q('SELECT ' + deviceCols + ' FROM MonitorDevice WHERE Id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '设备不存在' });
      const { zlm, streamKey } = await ensureProxy(rows[0], req.query.channel);
      // 拉流注册后稍等码流到达（海康首次拉流略慢）
      await new Promise((r) => setTimeout(r, 3500));
      const item = (await zlmMediaList(zlm)).find((m) => m.stream === streamKey);
      const video = item && (item.tracks || []).find((t) => t.codec_id_name && /H264|H265|VP8|VP9|AV1/i.test(t.codec_id_name || ''));
      const isH265 = !!(item && (item.tracks || []).some((t) => /H265/i.test(t.codec_id_name || '')));
      res.json({
        ok: true,
        data: {
          online: !!item,
          codec: video ? video.codec_id_name : null,
          h265Warning: isH265 ? '该设备码流为 H265，浏览器 WebRTC 无法解码，请把设备码流改为 H264 后重试' : null,
          streamKey,
        },
      });
    } catch (e) {
      res.status(e.code === 'ZLM_DISABLED' || e.code === 'ZLM_UNREACHABLE' || e.code === 'PROXY_FAIL' ? 502 : 500)
        .json({ ok: false, message: e.message });
    }
  });

  // 停止测试拉流
  app.delete('/api/admin/monitor-stream/test/:id(\\d+)', adminAuth, async (req, res) => {
    try {
      const ch = Number(req.query.channel) || 1;
      const streamKey = 'dev' + req.params.id + (ch > 1 ? 'c' + ch : '');
      const zlm = await getZlmCfg();
      proxyHash.delete(streamKey);
      if (zlm.apiUrl) {
        await zlmApi(zlm, '/index/api/delStreamProxy', { key: streamFullKey(streamKey) }).catch(() => {});
      }
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });
};
