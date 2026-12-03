// 智染云 ERP · 会话与权限中间件（由 server.js 拆出）
const ADMIN_ROLES = ['厂长', '管理员'];
const SESSION_TTL = 12 * 3600 * 1000; // 12 小时
const sessions = new Map(); // token -> { Id, Username, Name, Role, at }
const loginFails = new Map(); // ip -> { n, until }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (now - v.at > SESSION_TTL) sessions.delete(k);
  for (const [k, v] of loginFails) if (v.until && now > v.until) loginFails.delete(k);
}, 10 * 60 * 1000).unref();

// 登录校验：任何角色都可通过（业务接口的权限由 requireRole 按路由控制）
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const user = sessions.get(token);
  if (!user) return res.status(401).json({ ok: false, message: '未登录或会话已过期' });
  if (Date.now() - user.at > SESSION_TTL) {
    sessions.delete(token);
    return res.status(401).json({ ok: false, message: '登录已过期，请重新登录' });
  }
  // 同时提供两套字段：大写开头供后台页面用，小写供业务模块用（历史原因，勿删任一套）
  user.id = user.Id; user.username = user.Username;
  user.name = user.Name; user.role = user.Role;
  req.user = user;
  req.token = token;
  next();
}

// 管理后台专用：仅「厂长 / 管理员」
function adminAuth(req, res, next) {
  auth(req, res, () => {
    if (!ADMIN_ROLES.includes(req.user.role)) {
      return res.status(403).json({ ok: false, message: '仅「厂长 / 管理员」可访问该功能' });
    }
    next();
  });
}

// 角色限定（业务接口用）
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ ok: false, message: `无权限操作（需要角色：${roles.join(' / ')}，当前：${req.user.role}）` });
  }
  next();
};
const adminOnly = requireRole('厂长', '管理员');
// 老板为纯只读：业务写操作排除「老板」
const notViewer = requireRole('厂长', '管理员', '车间主任', '操作员', '业务员');

module.exports = { ADMIN_ROLES, SESSION_TTL, sessions, loginFails, auth, adminAuth, requireRole, adminOnly, notViewer };
