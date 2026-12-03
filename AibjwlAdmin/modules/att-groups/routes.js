// 智染云 ERP · API：考勤组管理
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerAttGroups(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { invalidateAttGroupCache } = H;

// ---------- API：考勤组管理 ----------
const timeRe2 = /^([01]\d|2[0-3]):[0-5]\d$/;

app.get('/api/att-groups', auth, async (req, res) => {
  try {
    const groups = await q(`SELECT g.Id, g.Name, g.WorkStart, g.WorkEnd, g.WorkDays, g.Remark,
                            (SELECT COUNT(*) FROM Employee e WHERE e.GroupId = g.Id) AS MemberCount,
                            DATE_FORMAT(g.CreatedAt,'%Y-%m-%d') AS CreatedAt
                            FROM AttGroup g ORDER BY g.Id`);
    const unassigned = (await q(`SELECT COUNT(*) AS n FROM Employee WHERE Status = '在职' AND GroupId IS NULL`))[0].n;
    res.json({ ok: true, data: groups, unassigned });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/att-groups', auth, adminOnly, async (req, res) => {
  try {
    const { Name, WorkStart, WorkEnd, WorkDays, Remark } = req.body || {};
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '组名必填' });
    if (!timeRe2.test(WorkStart || '') || !timeRe2.test(WorkEnd || '')) return res.status(400).json({ ok: false, message: '班次时间格式应为 HH:MM' });
    const r = await q('INSERT INTO AttGroup (Name,WorkStart,WorkEnd,WorkDays,Remark) VALUES (?,?,?,?,?)',
      [String(Name).trim(), WorkStart, WorkEnd, WorkDays || '1,2,3,4,5', Remark || null]);
    invalidateAttGroupCache();
    const rows = await q('SELECT * FROM AttGroup WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/att-groups/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { Name, WorkStart, WorkEnd, WorkDays, Remark } = req.body || {};
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '组名必填' });
    const r = await q('UPDATE AttGroup SET Name=?, WorkStart=?, WorkEnd=?, WorkDays=?, Remark=? WHERE Id = ?',
      [String(Name).trim(), WorkStart, WorkEnd, WorkDays || '1,2,3,4,5', Remark || null, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '考勤组不存在' });
    invalidateAttGroupCache();
    const rows = await q('SELECT * FROM AttGroup WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/att-groups/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const members = await q('SELECT COUNT(*) AS n FROM Employee WHERE GroupId = ?', [req.params.id]);
    if (members[0].n > 0) return res.status(400).json({ ok: false, message: `该组还有 ${members[0].n} 名成员，请先移出成员再删除` });
    const r = await q('DELETE FROM AttGroup WHERE Id = ?', [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '考勤组不存在' });
    invalidateAttGroupCache();
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成员分配：EmployeeIds 数量可多可少；GroupId 传 0 表示移出（跟随全局规则）
app.post('/api/att-groups/assign', auth, adminOnly, async (req, res) => {
  try {
    const { GroupId, EmployeeIds } = req.body || {};
    const ids = Array.isArray(EmployeeIds) ? EmployeeIds.map(Number).filter(Number.isInteger) : [];
    if (!ids.length) return res.status(400).json({ ok: false, message: '未选择员工' });
    const gid = Number(GroupId) > 0 ? Number(GroupId) : null;
    if (gid) {
      const g = await q('SELECT Id FROM AttGroup WHERE Id = ?', [gid]);
      if (!g.length) return res.status(404).json({ ok: false, message: '考勤组不存在' });
    }
    const ph = ids.map(() => '?').join(',');
    const r = await q(`UPDATE Employee SET GroupId = ? WHERE Id IN (${ph})`, [gid, ...ids]);
    invalidateAttGroupCache();
    res.json({ ok: true, updated: r.affectedRows, GroupId: gid });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
