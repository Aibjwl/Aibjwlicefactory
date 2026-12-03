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
