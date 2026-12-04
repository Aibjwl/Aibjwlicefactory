// 查最近的监控设备记录 + ZLM 拉流实测
const fs = require('fs');
const mysql = require('d:/AibjwliceFactory/AibjwlAdmin/node_modules/mysql2/promise');
const cfg = require('d:/AibjwliceFactory/AibjwlAdmin/config.json');
const db = cfg.db || cfg.database || cfg;
const out = [];
(async () => {
  const c = await mysql.createConnection({
    host: db.host || '127.0.0.1', port: db.port || 3306,
    user: db.user || db.username, password: db.password,
    database: db.database || db.name,
  });
  const [rows] = await c.query('SELECT Id, DeviceType, Brand, Name, Host, Port, Protocol, Channel, ChannelCount, StreamType, StreamPath, Username, Password, Enabled, GroupId, ParentId, DATE_FORMAT(CreatedAt, "%m-%d %H:%i") AS Created FROM aibjwl_monitordevice ORDER BY Id DESC LIMIT 6');
  out.push('=== 最近设备 ===');
  for (const r of rows) {
    out.push(`#${r.Id} ${r.DeviceType} ${r.Brand} "${r.Name}" ${r.Protocol}//${r.Host}:${r.Port} ch=${r.Channel}/${r.ChannelCount} ${r.StreamType} path=${r.StreamPath || '-'} user=${r.Username} pwd=${r.Password ? '有(' + r.Password.length + '位)' : '无'} enabled=${r.Enabled} group=${r.GroupId} parent=${r.ParentId} added=${r.Created}`);
  }
  // ZLM 配置
  const [zlm] = await c.query("SELECT V FROM aibjwl_config WHERE K='ZLM_CONFIG'");
  const z = JSON.parse(zlm[0].V);
  out.push('ZLM: ' + z.apiUrl + ' secret=' + (z.secret ? '有' : '无'));
  await c.end();

  // 用 fetch 实测 ZLM addStreamProxy（对该设备逐通道试拉）
  for (const r of rows.filter((x) => x.DeviceType === 'recorder' && x.Host)) {
    const count = Math.min(Number(r.ChannelCount) || 8, 8);
    out.push(`=== 实测 #${r.Id} ${r.Host} 通道1~${count} ===`);
    for (let ch = 1; ch <= count; ch++) {
      const num = String(ch).padStart(2, '0');
      const auth = r.Username ? encodeURIComponent(r.Username) + ':' + encodeURIComponent(r.Password || '') + '@' : '';
      let port = Number(r.Port) || 554;
      const proto = String(r.Protocol || '').toLowerCase();
      if (proto === 'http' || proto === 'https' || port === 80 || port === 443) port = 554;
      const url = (proto === 'rtsps' ? 'rtsps' : 'rtsp') + '://' + auth + r.Host + ':' + port + '/Streaming/Channels/' + num + '01';
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 8000);
      try {
        const res = await fetch(z.apiUrl + '/index/api/addStreamProxy?secret=' + encodeURIComponent(z.secret) + '&vhost=__defaultVhost__&app=probe&stream=t' + r.Id + 'c' + ch + '&enable_rtsp=1&enable_rtmp=0&enable_hls=0&enable_mp4=0&timeout_sec=8&rtp_type=0&retry_count=0&url=' + encodeURIComponent(url), { signal: ctl.signal });
        const j = await res.json();
        let status = 'add code=' + j.code + ' ' + (j.msg || '');
        if (j.code === 0) {
          await new Promise((s) => setTimeout(s, 3000));
          const ml = await (await fetch(z.apiUrl + '/index/api/getMediaList?secret=' + encodeURIComponent(z.secret) + '&vhost=__defaultVhost__&app=probe&stream=t' + r.Id + 'c' + ch)).json();
          const item = (ml.data || []).find ? (ml.data || []).find((m) => m.stream === 't' + r.Id + 'c' + ch) : null;
          if (item) {
            const v = (item.tracks || []).map((x) => x.codec_id_name).join('+');
            status = '✅ 在线 编码=' + v;
          } else status = 'add成功但码流未出现（拉流进行中或设备无此通道）';
          await fetch(z.apiUrl + '/index/api/delStreamProxy?secret=' + encodeURIComponent(z.secret) + '&key=__defaultVhost__/probe/t' + r.Id + 'c' + ch).catch(() => {});
        } else {
          await fetch(z.apiUrl + '/index/api/delStreamProxy?secret=' + encodeURIComponent(z.secret) + '&key=__defaultVhost__/probe/t' + r.Id + 'c' + ch).catch(() => {});
        }
        out.push(`  通道${ch}: ${url.replace(/\/\/[^@]+@/, '//***@')} → ${status}`);
      } catch (e) {
        out.push(`  通道${ch}: 请求异常 ${e.message}`);
      } finally { clearTimeout(t); }
    }
  }
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})().catch((e) => { fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', 'ERR: ' + e.message, 'utf8'); process.exit(1); });
