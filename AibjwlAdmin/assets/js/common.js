// 智染云 ERP · 公共 JS 工具库（admin / erp / monitor 各页面共用）
// 由 window.ZY 命名空间承载；页面脚本通过薄封装委托到这里的实现。
window.ZY = window.ZY || {};

/* ---------------- HTTP ----------------
 * 统一的 JSON 请求封装：自动带 Content-Type，合并调用方传入的 headers。
 * request() 只发请求返回原始 Response（body 未读取）；
 * 解析 JSON 用 json()（带失败兜底）——各页面自行处理 401 / 业务码（三端会话策略不同）。
 */
ZY.http = {
  async request(url, opts = {}, headers = {}) {
    return fetch(url, Object.assign({}, opts, {
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers, opts.headers || {}),
    }));
  },
  async json(res) {
    return res.json().catch(() => ({ ok: false, message: '响应解析失败' }));
  },
};

/* ---------------- 杂项 ---------------- */
// 复制文本到剪贴板（优先 Clipboard API，退回 execCommand）
ZY.copyText = async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (e) { return false; }
};

/* ---------------- WebRTC 播放（ZLMediaKit 信令） ----------------
 * 与 ZLM 交换 SDP 后收流到 video 元素（免插件预览，延迟 <1s）。
 * signalingUrl 由服务端下发：http://zlm:8080/index/api/webrtc?app=..&stream=..&type=play
 * 返回 RTCPeerConnection（调用方持有以便关闭）；失败时 throw（message 中文）。
 */
ZY.rtc = {
  async play(signalingUrl, videoEl, onState) {
    if (!window.RTCPeerConnection) throw new Error('当前浏览器不支持 WebRTC');
    const pc = new RTCPeerConnection();
    // 纯收流：显式声明 recvonly，ZLM 才会应答媒体方向
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    const stream = new MediaStream();
    pc.addEventListener('track', (e) => {
      stream.addTrack(e.track);
      if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
      videoEl.play().catch(() => {});
    });
    pc.addEventListener('connectionstatechange', () => {
      if (onState) onState(pc.connectionState); // checking/connected/disconnected/failed/closed
    });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // 稍等候选地址收集（服务端会随 answer 回自己的候选，本端不必等全，1 秒上限）
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      const done = () => { pc.removeEventListener('icegatheringstatechange', h); resolve(); };
      const h = () => { if (pc.iceGatheringState === 'complete') done(); };
      pc.addEventListener('icegatheringstatechange', h);
      setTimeout(done, 1000);
    });
    const res = await fetch(signalingUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: pc.localDescription.sdp,
    });
    const j = await res.json().catch(() => ({ code: -1, msg: '信令响应解析失败' }));
    if (j.code !== 0) throw new Error(j.msg || ('信令失败 code=' + j.code));
    await pc.setRemoteDescription({ type: 'answer', sdp: j.sdp });
    return pc;
  },
  // 关闭某 video 元素上的播放（取回 pc 引用由调用方保存；此方法做界面级清理）
  stop(videoEl) {
    if (!videoEl) return;
    if (videoEl.srcObject) {
      (videoEl.srcObject.getTracks() || []).forEach((t) => { try { t.stop(); } catch (e) {} });
      videoEl.srcObject = null;
    }
    videoEl.pause && videoEl.pause();
  },
};
