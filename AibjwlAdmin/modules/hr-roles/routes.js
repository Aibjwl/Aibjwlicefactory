// 智染云 ERP · API：人事角色管理
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerHrRoles(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { logAction } = H;

// ---------- API：人事角色管理 ----------
// 列表：带在职人数与成员名单
app.get('/api/hr-roles', auth, async (req, res) => {
  try {
    const roles = await q(`SELECT Id, Name, Remark,
                                  DATE_FORMAT(CreatedAt,'%Y-%m-%d') AS CreatedAt
                           FROM HRRole ORDER BY Id`);
    const emps = await q(`SELECT e.Id, e.Name, e.Dept, e.Position, e.Status, e.RoleId FROM Employee e`);
    const data = roles.map(r => {
      const members = emps.filter(e => Number(e.RoleId) === r.Id);
      return { ...r, count: members.length, activeCount: members.filter(e => e.Status === '在职').length, members };
    });
    res.json({ ok: true, data });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/hr-roles', auth, adminOnly, async (req, res) => {
  try {
    const Name = String(req.body.Name || '').trim();
    const Remark = String(req.body.Remark || '').trim() || null;
    if (!Name) return res.status(400).json({ ok: false, message: '角色名必填' });
    if (Name.length > 30) return res.status(400).json({ ok: false, message: '角色名过长' });
    const dup = await q('SELECT Id FROM HRRole WHERE Name = ?', [Name]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该角色已存在' });
    const r = await q('INSERT INTO HRRole (Name, Remark) VALUES (?, ?)', [Name, Remark]);
    await logAction(null, '新增人事角色', `角色「${Name}」`, req.user.name);
    const rows = await q('SELECT * FROM HRRole WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/hr-roles/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const Name = String(req.body.Name || '').trim();
    const Remark = String(req.body.Remark || '').trim() || null;
    if (!Name) return res.status(400).json({ ok: false, message: '角色名必填' });
    const dup = await q('SELECT Id FROM HRRole WHERE Name = ? AND Id <> ?', [Name, req.params.id]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该角色已存在' });
    const r = await q('UPDATE HRRole SET Name = ?, Remark = ? WHERE Id = ?', [Name, Remark, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '角色不存在' });
    await logAction(null, '修改人事角色', `角色「${Name}」`, req.user.name);
    const rows = await q('SELECT * FROM HRRole WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/hr-roles/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const used = await q('SELECT COUNT(*) AS n FROM Employee WHERE RoleId = ?', [req.params.id]);
    if (used[0].n > 0) return res.status(400).json({ ok: false, message: `还有 ${used[0].n} 名员工使用该角色，请先移除成员` });
    const r = await q('DELETE FROM HRRole WHERE Id = ?', [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '角色不存在' });
    await logAction(null, '删除人事角色', `角色 Id=${req.params.id}`, req.user.name);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 批量添加成员（覆盖式：名单内员工 RoleId 全部指向该角色）
app.post('/api/hr-roles/:id(\\d+)/members', auth, adminOnly, async (req, res) => {
  try {
    const role = await q('SELECT * FROM HRRole WHERE Id = ?', [req.params.id]);
    if (!role.length) return res.status(404).json({ ok: false, message: '角色不存在' });
    const ids = (Array.isArray(req.body.Ids) ? req.body.Ids : []).map(Number).filter(n => n > 0);
    if (!ids.length) return res.status(400).json({ ok: false, message: '请选择员工' });
    await q(`UPDATE Employee SET RoleId = ? WHERE Id IN (${ids.join(',')})`, [req.params.id]);
    await logAction(null, '角色成员调整', `「${role[0].Name}」添加 ${ids.length} 名成员`, req.user.name);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 移除成员（RoleId 置空）
app.delete('/api/hr-roles/:id(\\d+)/members/:empId(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    await q('UPDATE Employee SET RoleId = NULL WHERE Id = ? AND RoleId = ?', [req.params.empId, req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
