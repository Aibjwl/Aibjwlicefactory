// 智染云 ERP · API：质量检验记录（IQC 来坯 + FQC 成品定等聚合）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerQuality(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { canAccessGreyBatch, getBatch, logAction } = H;

// ---------- API：质量检验记录（IQC 来坯 + FQC 成品定等聚合） ----------
app.get('/api/quality-records', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const iqc = await q(`
      SELECT 'IQC 来坯检验' AS Stage, BatchNo AS Obj, CONCAT(FabricName, ' · ', Meters, 'm') AS Item,
             IqcStatus AS Result, Inspector AS Who,
             DATE_FORMAT(IqcTime, '%Y-%m-%d %H:%i') AS AtTime
      FROM GreyFabricBatch
      WHERE AccountSet = ? AND IqcStatus IN ('合格', '让步', '不合格')
      ORDER BY IqcTime DESC LIMIT 100`, [account]);
    const fqc = await q(`
      SELECT 'FQC 成品检验' AS Stage, CONCAT(f.BatchNo, ' · ', f.TankNo) AS Obj,
             CONCAT(f.FabricName, ' · ', f.Meters, 'm') AS Item, f.Grade AS Result,
             t.Operator AS Who, DATE_FORMAT(t.EndAt, '%Y-%m-%d %H:%i') AS AtTime
      FROM FgBatch f LEFT JOIN DyeTask t ON t.Id = f.TaskId
      WHERE f.AccountSet = ? AND f.Grade IN ('一等品', '二等品', '回修')
      ORDER BY COALESCE(t.EndAt, f.Id) DESC LIMIT 100`, [account]);
    res.json({ ok: true, data: [...iqc, ...fqc] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 作废
app.delete('/api/grey-batches/:id(\\d+)', notViewer, async (req, res) => {
  try {
    if (!(await canAccessGreyBatch(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该白胚批次' });
    }
    const r = await q(`UPDATE GreyFabricBatch SET Status = '作废' WHERE Id = ? AND AccountSet = ?`, [req.params.id, req.accountSet]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '批次不存在' });
    const row = await getBatch(req.params.id, req.accountSet);
    await logAction(Number(req.params.id), '作废', `批次 ${row.BatchNo} 作废`, req.user.name);
    res.json({ ok: true, data: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
