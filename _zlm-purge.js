// 批量清理 ZLM 可能残留的拉流代理（dev*/probe* 全量 key），随后重测设备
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

  // 1) 清理在线流
  const ml = await api('/index/api/getMediaList');
  let n = 0;
  for (const m of (ml.data || [])) {
    await api('/index/api/delStreamProxy?key=' + encodeURIComponent(m.vhost + '/' + m.app + '/' + m.stream)).catch(() => {});
    n++;
  }
  out.push('在线流已清理: ' + n + ' 条');

  // 2) 盲删历史可能 key（不存在也无害）
  let m2 = 0;
  for (let id = 1; id <= 20; id++) {
    for (let ch = 1; ch <= 16; ch++) {
      const pad = String(ch).padStart(2, '0');
      for (const s of ['dev' + id, 'dev' + id + 'c' + ch, 'probe' + id + 'c' + ch, 't' + id + 'c' + ch]) {
        const r = await api('/index/api/delStreamProxy?key=' + encodeURIComponent('__defaultVhost__/monitor/' + s)).catch(() => null);
        if (r && r.code === 0) m2++;
      }
      void pad;
    }
  }
  out.push('盲删命中代理: ' + m2);

  // 3) 清理后重测：addStreamProxy 拉设备通道1
  await new Promise((s) => setTimeout(s, 2000));
  const url = 'rtsp://' + encodeURIComponent('admin') + ':' + encodeURIComponent(process.argv[2] || '') + '@192.168.50.116:554/Streaming/Channels/0101';
  const add = await api('/index/api/addStreamProxy?vhost=__defaultVhost__&app=probe&stream=final1&enable_rtsp=1&enable_rtmp=0&enable_hls=0&enable_mp4=0&timeout_sec=8&rtp_type=0&retry_count=0&url=' + encodeURIComponent(url));
  out.push('清理后 add 通道1: code=' + add.code + ' ' + (add.msg || 'OK'));
  await new Promise((s) => setTimeout(s, 3500));
  const ml2 = await api('/index/api/getMediaList?vhost=__defaultVhost__&app=probe&stream=final1');
  const item = (ml2.data || []).find ? (ml2.data || []).find((m) => m.stream === 'final1') : null;
  out.push(item ? ('✅ 拉流成功 编码=' + (item.tracks || []).map((t) => t.codec_id_name).join('+')) : '❌ 清理后仍无法拉流（设备侧问题：重启录像机或检查其 RTSP 并发设置）');
  await api('/index/api/delStreamProxy?key=' + encodeURIComponent('__defaultVhost__/probe/final1')).catch(() => {});
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})().catch((e) => { fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', 'ERR: ' + e.message, 'utf8'); process.exit(1); });
