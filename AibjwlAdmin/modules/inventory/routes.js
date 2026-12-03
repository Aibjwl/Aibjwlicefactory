// 智染云 ERP · 工具
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerInventory(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { createInventoryBill } = H;

// ---------- 工具 ----------



// 操作日志埋点




// 业务单是开单时的打印快照；同一类型、同一来源批次只允许一张，重复调用返回原单。

app.post('/api/inventory-bills/ensure', auth, async (req, res) => {
  try {
    const { Type, SourceId } = req.body || {};
    const bill = await createInventoryBill(q, Type, SourceId, req.user.name, { AccountSet: req.accountSet });
    res.json({ ok: true, data: bill });
  } catch (e) {
    res.status(e.statusCode || 500).json({ ok: false, message: e.message });
  }
});

};
