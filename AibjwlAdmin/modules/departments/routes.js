// 智染云 ERP · API：部门
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerDepartments(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：部门 ----------
app.get('/api/departments', auth, async (req, res) => {
  try {
    const rows = await q(`
      SELECT d.Id, d.Name, d.Leader, d.Remark,
             DATE_FORMAT(d.CreatedAt,'%Y-%m-%d') AS CreatedAt,
             (SELECT COUNT(*) FROM Employee e WHERE e.Dept = d.Name AND e.Status = '在职') AS StaffCount
      FROM Department d ORDER BY d.Id`);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/departments', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Leader, Remark } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '部门名称必填' });
    const name = String(Name).trim();
    const dup = await q('SELECT Id FROM Department WHERE Name = ?', [name]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该部门已存在' });
    const r = await q('INSERT INTO Department (Name, Leader, Remark) VALUES (?,?,?)', [name, Leader || null, Remark || null]);
    const rows = await q('SELECT * FROM Department WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/departments/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Leader, Remark } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '部门名称必填' });
    const name = String(Name).trim();
    const old = await q('SELECT Name FROM Department WHERE Id = ?', [req.params.id]);
    if (!old.length) return res.status(404).json({ ok: false, message: '部门不存在' });
    const dup = await q('SELECT Id FROM Department WHERE Name = ? AND Id <> ?', [name, req.params.id]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该部门已存在' });
    await q('UPDATE Department SET Name=?, Leader=?, Remark=? WHERE Id=?', [name, Leader || null, Remark || null, req.params.id]);
    if (old[0].Name !== name) await q('UPDATE Employee SET Dept = ? WHERE Dept = ?', [name, old[0].Name]);
    const rows = await q('SELECT * FROM Department WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/departments/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q('SELECT Name FROM Department WHERE Id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ ok: false, message: '部门不存在' });
    const cnt = await q("SELECT COUNT(*) n FROM Employee WHERE Dept = ? AND Status = '在职'", [rows[0].Name]);
    if (cnt[0].n > 0) return res.status(400).json({ ok: false, message: `该部门还有 ${cnt[0].n} 名在职员工，无法删除` });
    await q('DELETE FROM Department WHERE Id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
