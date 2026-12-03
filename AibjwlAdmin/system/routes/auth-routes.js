// 智染云 ERP · 认证与健康检查路由（由 server.js 拆出）
const crypto = require('crypto');
const { q, sha256 } = require('../db');
const { PORT } = require('../config');
const { sessions, loginFails, auth } = require('../auth');
const { logAction } = require('../syscfg');

// 挂载顺序注意：/api/health 与 /api/login 必须注册在 business 登录墙之前（免登录接口）
function registerAuthRoutes(app) {
  app.get('/api/health', async (req, res) => {
    try { await q('SELECT 1'); res.json({ ok: true, db: true, service: 'server-admin', port: PORT }); }
    catch (e) { res.json({ ok: true, db: false, message: e.message, service: 'server-admin', port: PORT }); }
  });

  app.post('/api/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    const f = loginFails.get(ip);
    if (f && f.until && Date.now() < f.until) {
      const sec = Math.ceil((f.until - Date.now()) / 1000);
      return res.status(429).json({ ok: false, message: `尝试次数过多，请 ${sec} 秒后再试` });
    }
    try {
      const { username, password } = req.body || {};
      if (!username || !password) return res.status(400).json({ ok: false, message: '请输入账号和密码' });
      const rows = await q('SELECT * FROM AppUser WHERE Username = ?', [String(username).trim()]);
      if (!rows.length || rows[0].PasswordHash !== sha256(password)) {
        const n = (f ? f.n : 0) + 1;
        loginFails.set(ip, { n, until: n >= 5 ? Date.now() + 60 * 1000 : 0 });
        return res.status(401).json({ ok: false, message: '账号或密码错误' });
      }
      const u = rows[0];
      if (u.Status && u.Status !== '启用') return res.status(403).json({ ok: false, message: '该账号已停用，请联系管理员' });
      // 各角色均可登录（车间主任 / 操作员 / 业务员 / 老板进入 ERP 业务页，管理功能由 adminAuth 另行限制）
      loginFails.delete(ip);
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, { Id: u.Id, Username: u.Username, Name: u.Name, Role: u.Role, at: Date.now(), EmployeeId: u.EmployeeId });
      await logAction('登录', `账号 ${u.Username}（${u.Role}）登录`, u.Name);
      res.json({ ok: true, token, user: { id: u.Id, username: u.Username, name: u.Name, role: u.Role, employeeId: u.EmployeeId } });
    } catch (e) {
      res.status(500).json({ ok: false, message: '数据库异常：' + e.message });
    }
  });

  app.post('/api/logout', auth, async (req, res) => {
    sessions.delete(req.token);
    res.json({ ok: true });
  });

  app.get('/api/me', auth, (req, res) => {
    const u = req.user;
    res.json({ ok: true, user: { id: u.Id, username: u.Username, name: u.Name, role: u.Role, employeeId: u.EmployeeId } });
  });
}

module.exports = { registerAuthRoutes };
