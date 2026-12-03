// 智染云 ERP · API：配方库
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerRecipes(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：配方库 ----------
app.get('/api/recipes', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const kw = String(req.query.kw || '').trim();
    const rows = await q(`SELECT Id, Code, ColorName, Swatch, FabricName, DyeType, DeltaE, UseCount, Status, Customer, Note,
                          DATE_FORMAT(CreatedAt,'%Y-%m-%d') AS CreatedAt
                          FROM Recipe
                          WHERE AccountSet=? AND (? = '' OR Code LIKE ? OR ColorName LIKE ? OR FabricName LIKE ? OR DyeType LIKE ?)
                          ORDER BY Id DESC LIMIT 200`,
      [account, kw, `%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 新建配方
app.post('/api/recipes', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Code, ColorName, Swatch, FabricName, DyeType, DeltaE, Customer, Note } = req.body || {};
    if (!ColorName || !String(ColorName).trim()) return res.status(400).json({ ok: false, message: '颜色名称必填' });
    let code = String(Code || '').trim();
    if (!code) code = 'PF-' + String(Date.now()).slice(-6);
    const dup = await q('SELECT Id FROM Recipe WHERE Code = ? AND AccountSet = ?', [code, account]);
    if (dup.length) return res.status(400).json({ ok: false, message: `配方编号 ${code} 已存在` });
    const r = await q(`INSERT INTO Recipe (Code,ColorName,Swatch,FabricName,DyeType,DeltaE,Customer,Note,Status,AccountSet)
                       VALUES (?,?,?,?,?,?,?,?, '待确认',?)`,
      [code, String(ColorName).trim(), Swatch || null, FabricName || null, DyeType || null, Number(DeltaE) || null, Customer || null, Note || null, account]);
    const rows = await q('SELECT * FROM Recipe WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 编辑配方
app.put('/api/recipes/:id(\\d+)', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const { ColorName, Swatch, FabricName, DyeType, DeltaE, Customer, Note } = req.body || {};
    if (!ColorName || !String(ColorName).trim()) return res.status(400).json({ ok: false, message: '颜色名称必填' });
    const r = await q(`UPDATE Recipe SET ColorName=?, Swatch=?, FabricName=?, DyeType=?, DeltaE=?, Customer=?, Note=? WHERE Id = ? AND AccountSet = ?`,
      [String(ColorName).trim(), Swatch || null, FabricName || null, DyeType || null, Number(DeltaE) || null, Customer || null, Note || null, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '配方不存在' });
    const rows = await q('SELECT * FROM Recipe WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 配方状态流转：待确认 → 打样中 → 已放大
app.put('/api/recipes/:id(\\d+)/status', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Status } = req.body || {};
    if (!['待确认', '打样中', '已放大'].includes(Status)) return res.status(400).json({ ok: false, message: '状态不合法' });
    const r = await q('UPDATE Recipe SET Status = ? WHERE Id = ? AND AccountSet = ?', [Status, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '配方不存在' });
    const rows = await q('SELECT * FROM Recipe WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 删除配方
app.delete('/api/recipes/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q('DELETE FROM Recipe WHERE Id = ? AND AccountSet = ?', [req.params.id, req.accountSet]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '配方不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
