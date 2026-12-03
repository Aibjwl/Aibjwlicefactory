// 智染云 ERP · API：加工费结算（主链路）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerSettlement(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：加工费结算（主链路） ----------
app.get('/api/settle-lines', auth, requireRole('厂长', '管理员', '业务员', '老板'), async (req, res) => {
  try {
    const rows = await q(`
      SELECT s.Id, s.FgBatchNo, s.Customer, s.Meters, s.UnitPrice, s.Amount, s.Status, s.Remark,
             DATE_FORMAT(s.ShipDate,'%Y-%m-%d') AS ShipDate,
             DATE_FORMAT(s.CreatedAt,'%Y-%m-%d') AS CreatedAt
      FROM SettleLine s WHERE s.AccountSet=? ORDER BY s.Status = '待确认' DESC, s.Id DESC LIMIT 50`, [req.accountSet]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 确认对账 / 开票
app.put('/api/settle-lines/:id(\\d+)/status', auth, requireRole('厂长', '管理员', '业务员'), async (req, res) => {
  try {
    const account = req.accountSet;
    const { Status } = req.body || {};
    if (!['待确认','已确认','已开票'].includes(Status)) return res.status(400).json({ ok: false, message: '状态不合法' });
    const r = await q('UPDATE SettleLine SET Status = ? WHERE Id = ? AND AccountSet = ?', [Status, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '结算单不存在' });
    const rows = await q('SELECT * FROM SettleLine WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
