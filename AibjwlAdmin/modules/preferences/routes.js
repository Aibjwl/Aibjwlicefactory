// 智染云 ERP · 用户偏好（数据库为唯一真值）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerPreferences(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- 用户偏好（数据库为唯一真值） ----------
const USER_PREF_KEYS = new Set(['skin', 'read_notices', 'last_msg', 'flowcard_print', 'fgcode_print']);
function validPrefKey(key) {
  return USER_PREF_KEYS.has(String(key || ''));
}
app.get('/api/preferences', async (req, res) => {
  try {
    const rows = await q('SELECT PrefKey, PrefValue FROM UserPreference WHERE UserId = ?', [req.user.Id]);
    const prefs = {};
    for (const row of rows) {
      try { prefs[row.PrefKey] = JSON.parse(row.PrefValue); } catch (e) {}
    }
    res.json({ ok: true, prefs });
  } catch (e) {
    res.status(500).json({ ok: false, message: '读取用户偏好失败：' + e.message });
  }
});
app.put('/api/preferences/:key', async (req, res) => {
  const key = String(req.params.key || '');
  if (!validPrefKey(key)) return res.status(400).json({ ok: false, message: '不支持的偏好项' });
  const value = req.body && Object.prototype.hasOwnProperty.call(req.body, 'value') ? req.body.value : null;
  const text = JSON.stringify(value);
  if (text.length > 500000) return res.status(400).json({ ok: false, message: '偏好数据过大' });
  try {
    await q(`INSERT INTO UserPreference (UserId, PrefKey, PrefValue) VALUES (?,?,?)
             ON DUPLICATE KEY UPDATE PrefValue = VALUES(PrefValue), UpdatedAt = NOW()`,
      [req.user.Id, key, text]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, message: '保存用户偏好失败：' + e.message });
  }
});
app.delete('/api/preferences/:key', async (req, res) => {
  const key = String(req.params.key || '');
  if (!validPrefKey(key)) return res.status(400).json({ ok: false, message: '不支持的偏好项' });
  try {
    await q('DELETE FROM UserPreference WHERE UserId = ? AND PrefKey = ?', [req.user.Id, key]);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, message: '清除用户偏好失败：' + e.message });
  }
});

};
