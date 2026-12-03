// 智染云 ERP · API：离职交接
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerHandovers(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：离职交接 ----------
app.get('/api/handovers', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q(`
      SELECT h.Id, h.EmpName, h.Dept, h.Position, h.HandoverItems, h.Receiver,
             DATE_FORMAT(h.PlanDate,'%Y-%m-%d') AS PlanDate,
             DATE_FORMAT(h.DoneDate,'%Y-%m-%d') AS DoneDate,
             h.Status, h.Remark,
             DATE_FORMAT(h.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
      FROM ResignHandover h ORDER BY h.Status = '已交接', h.Id DESC`);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/handovers', auth, adminOnly, async (req, res) => {
  try {
    const { EmpName, Dept, Position, HandoverItems, Receiver, PlanDate, Remark } = req.body;
    if (!EmpName || !String(EmpName).trim()) return res.status(400).json({ ok: false, message: '员工姓名必填' });
    if (!HandoverItems || !String(HandoverItems).trim()) return res.status(400).json({ ok: false, message: '交接内容必填' });
    const r = await q(`INSERT INTO ResignHandover (EmpName,Dept,Position,HandoverItems,Receiver,PlanDate,Status,Remark)
      VALUES (?,?,?,?,?,?,'待交接',?)`,
      [String(EmpName).trim(), Dept || null, Position || null, String(HandoverItems).trim(), Receiver || null, PlanDate || null, Remark || null]);
    const rows = await q('SELECT * FROM ResignHandover WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/handovers/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { EmpName, Dept, Position, HandoverItems, Receiver, PlanDate, Remark, Status, DoneDate } = req.body;
    if (!EmpName || !String(EmpName).trim()) return res.status(400).json({ ok: false, message: '员工姓名必填' });
    if (!HandoverItems || !String(HandoverItems).trim()) return res.status(400).json({ ok: false, message: '交接内容必填' });
    const st = ['待交接','交接中','已交接'].includes(Status) ? Status : '待交接';
    const done = st === '已交接' ? (DoneDate || new Date().toISOString().slice(0, 10)) : null;
    await q(`UPDATE ResignHandover SET EmpName=?,Dept=?,Position=?,HandoverItems=?,Receiver=?,PlanDate=?,Status=?,DoneDate=?,Remark=? WHERE Id=?`,
      [String(EmpName).trim(), Dept || null, Position || null, String(HandoverItems).trim(), Receiver || null, PlanDate || null, st, done, Remark || null, req.params.id]);
    const rows = await q('SELECT * FROM ResignHandover WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/handovers/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q('DELETE FROM ResignHandover WHERE Id = ?', [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '记录不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
