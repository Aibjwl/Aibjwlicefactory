// 智染云 ERP · API：染色任务（主链路）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerDyeTasks(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { createInventoryBill } = H;

// ---------- API：染色任务（主链路） ----------
app.get('/api/dye-tasks', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const operatorFilter = req.user.role === '操作员' ? ' AND t.Operator = ?' : '';
    const params = req.user.role === '操作员' ? [account, req.user.name] : [account];
    const rows = await q(`
      SELECT t.Id, t.BatchId, t.BatchNo, t.Customer, t.FabricName, t.Color, t.Meters, t.WeightKg,
             t.TankNo, t.Stage, t.Status, t.Operator,
             DATE_FORMAT(t.StartAt,'%Y-%m-%d %H:%i') AS StartAt,
             DATE_FORMAT(t.EndAt,'%Y-%m-%d %H:%i') AS EndAt,
             DATE_FORMAT(t.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
      FROM DyeTask t WHERE t.Status <> '已取消' AND t.AccountSet=?${operatorFilter}
      ORDER BY t.Id DESC LIMIT 50`, params);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 开始染色
app.put('/api/dye-tasks/:id(\\d+)/start', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const current = (await q('SELECT Operator FROM DyeTask WHERE Id=? AND AccountSet=?', [req.params.id, account]))[0];
    if (!current) return res.status(404).json({ ok: false, message: '任务不存在' });
    if (req.user.role === '操作员' && current.Operator && current.Operator !== req.user.name) {
      return res.status(403).json({ ok: false, message: '只能操作分配给本人的染色任务' });
    }
    const r = await q(`UPDATE DyeTask SET Stage='染色中', StartAt=NOW(), Operator=COALESCE(?, Operator) WHERE Id=? AND Stage='待开机' AND AccountSet=?`,
      [req.body && req.body.Operator || req.user.name, req.params.id, account]);
    if (!r.affectedRows) return res.status(400).json({ ok: false, message: '任务不存在或已开始' });
    const rows = await q('SELECT * FROM DyeTask WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 完成 → 自动生成成品批（待检）
app.put('/api/dye-tasks/:id(\\d+)/finish', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Grade, Operator } = req.body || {};
    const rows0 = await q('SELECT * FROM DyeTask WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    const t = rows0[0];
    if (!t) return res.status(404).json({ ok: false, message: '任务不存在' });
    if (req.user.role === '操作员' && t.Operator && t.Operator !== req.user.name) {
      return res.status(403).json({ ok: false, message: '只能操作分配给本人的染色任务' });
    }
    if (t.Stage === '已完成') return res.status(400).json({ ok: false, message: '该任务已完成' });
    const fgNo = 'FG-' + String(t.BatchNo || '').replace(/^PB-/, '');
    const fg = await withTransaction(async tx => {
      const updated = await tx(`UPDATE DyeTask SET Stage='已完成',Status='已完工',EndAt=NOW(),Operator=COALESCE(?,Operator) WHERE Id=? AND Stage<>'已完成' AND AccountSet=?`, [Operator||null,req.params.id,account]);
      if (!updated.affectedRows) throw Object.assign(new Error('该任务已完成'), { statusCode: 400 });
      await tx(`INSERT INTO FgBatch (TaskId,TankNo,BatchNo,Customer,FabricName,Color,Meters,WeightKg,Grade,Status,AccountSet) VALUES (?,?,?,?,?,?,?,?,?,'在库',?)`,
        [t.Id,t.TankNo,fgNo,t.Customer,t.FabricName,t.Color,t.Meters,t.WeightKg,Grade||'待检',account]);
      const created = (await tx('SELECT * FROM FgBatch WHERE TaskId=? AND AccountSet=? ORDER BY Id DESC LIMIT 1',[t.Id,account]))[0];
      await tx(`INSERT INTO GreyFabricLog (BatchId,Action,Detail,Operator) VALUES (?,?,?,?)`, [t.BatchId,'染色完工',`${t.TankNo} 完成染色 → 成品 ${fgNo} 待检`,Operator||req.user.name]);
      await createInventoryBill(tx, '成品入库', created.Id, Operator || req.user.name, { AccountSet: account });
      return created;
    });
    res.json({ ok: true, data: fg });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
