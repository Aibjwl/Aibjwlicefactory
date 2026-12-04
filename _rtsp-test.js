// 原生 RTSP 测试：直连录像机发 OPTIONS/DESCRIBE，区分 401 / reset / 其他
const net = require('net');
const fs = require('fs');
const HOST = '192.168.50.116', PORT = 554;
const USER = process.argv[2] || 'admin', PASS = process.argv[3] || '';
const out = [];

function rtsp(reqLine, extraHeaders) {
  return new Promise((resolve) => {
    const sock = net.connect(PORT, HOST);
    let buf = '';
    const to = setTimeout(() => { sock.destroy(); resolve('TIMEOUT 无响应'); }, 6000);
    sock.on('connect', () => {
      sock.write(reqLine + '\r\n' + (extraHeaders || '') + '\r\n');
    });
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      if (buf.includes('\r\n\r\n')) { clearTimeout(to); sock.destroy(); resolve(buf.split('\r\n\r\n')[0]); }
    });
    sock.on('error', (e) => { clearTimeout(to); resolve('SOCKET_ERROR: ' + e.code); });
    sock.on('close', (h) => { clearTimeout(to); if (!buf) resolve(h ? 'CONNECTION_CLOSED(有错误)' : 'CONNECTION_CLOSED'); });
  });
}

(async () => {
  out.push(`直连 ${HOST}:${PORT} 用户=${USER} 密码=${PASS ? PASS.length + '位' : '无'}`);
  const path = 'rtsp://' + HOST + ':' + PORT + '/Streaming/Channels/0101';
  out.push('--- OPTIONS ---');
  out.push(await rtsp('OPTIONS ' + path + ' RTSP/1.0', 'CSeq: 1\r\nUser-Agent: diag'));
  out.push('--- DESCRIBE(无认证) ---');
  out.push(await rtsp('DESCRIBE ' + path + ' RTSP/1.0', 'CSeq: 2\r\nAccept: application/sdp'));
  // Digest 认证需要 WWW-Authenticate nonce，先看无认证响应头
  fs.writeFileSync('d:/AibjwliceFactory/_dev-result.txt', out.join('\n'), 'utf8');
  process.exit(0);
})();
