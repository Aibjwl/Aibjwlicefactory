// 智染云 ERP · API：库存（染化料 dye / 配件 part）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerStock(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：库存（染化料 dye / 配件 part） ----------
app.get('/api/stock', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const kind = req.query.kind === 'part' ? 'part' : 'dye';
    const items = await q(`SELECT Id, Kind, Code, Name, Cat, Spec, Device, Unit, Qty, SafeQty, Price, Status,
                           DATE_FORMAT(LastMoveAt,'%Y-%m-%d') AS LastMove
                           FROM StockItem WHERE Kind = ? AND Status <> '停用' AND AccountSet = ? ORDER BY Code`, [kind, account]);
    const monthMoves = await q(`
      SELECT m.Kind AS MoveKind, COALESCE(SUM(m.Qty),0) AS Total
      FROM StockMove m JOIN StockItem i ON i.Id = m.ItemId
      WHERE i.Kind = ? AND i.AccountSet = ? AND m.AccountSet = ? AND m.CreatedAt >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
      GROUP BY m.Kind`, [kind, account, account]);
    const monthIn = Number((monthMoves.find(x => x.MoveKind === '入库') || {}).Total || 0);
    const monthOut = Number((monthMoves.find(x => x.MoveKind === '领用') || {}).Total || 0);
    res.json({ ok: true, data: items, monthIn, monthOut });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 建档（新增物料）
app.post('/api/stock', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Kind, Code, Name, Cat, Spec, Device, Unit, Qty, SafeQty, Price } = req.body || {};
    if (!['dye', 'part'].includes(Kind)) return res.status(400).json({ ok: false, message: '物料类别不合法' });
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '名称必填' });
    let code = String(Code || '').trim();
    if (!code) code = (Kind === 'dye' ? 'DC-' : 'PJ-') + String(Date.now()).slice(-6);
    const dup = await q('SELECT Id FROM StockItem WHERE Kind = ? AND Code = ? AND AccountSet = ?', [Kind, code, account]);
    if (dup.length) return res.status(400).json({ ok: false, message: `编码 ${code} 已存在` });
    const qty = Number(Qty) || 0;
    const r = await q(`INSERT INTO StockItem (Kind,Code,Name,Cat,Spec,Device,Unit,Qty,SafeQty,Price,LastMoveAt,AccountSet)
                       VALUES (?,?,?,?,?,?,?,?,?,?,NOW(),?)`,
      [Kind, code, String(Name).trim(), Cat || null, Spec || null, Device || null, Unit || (Kind === 'dye' ? 'kg' : '个'),
       qty, Number(SafeQty) || 0, Number(Price) || 0, account]);
    if (qty > 0) await q(`INSERT INTO StockMove (ItemId,Kind,Qty,Reason,Operator,AccountSet) VALUES (?,'入库',?,?,'建档期初',?)`, [r.insertId, qty, req.user.name, account]);
    const rows = await q('SELECT * FROM StockItem WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 编辑物料
app.put('/api/stock/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Name, Cat, Spec, Device, Unit, SafeQty, Price } = req.body || {};
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '名称必填' });
    const r = await q(`UPDATE StockItem SET Name=?, Cat=?, Spec=?, Device=?, Unit=?, SafeQty=?, Price=? WHERE Id = ? AND AccountSet = ?`,
      [String(Name).trim(), Cat || null, Spec || null, Device || null, Unit || null, Number(SafeQty) || 0, Number(Price) || 0, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '物料不存在' });
    const rows = await q('SELECT * FROM StockItem WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 停用物料
app.delete('/api/stock/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q(`UPDATE StockItem SET Status = '停用' WHERE Id = ? AND AccountSet = ?`, [req.params.id, req.accountSet]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '物料不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 入库 / 领用（事务：更新库存 + 写流水）
app.post('/api/stock/:id(\\d+)/move', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Kind, Qty, Reason, Operator } = req.body || {};
    const qty = Number(Qty);
    if (!['入库', '领用'].includes(Kind)) return res.status(400).json({ ok: false, message: '类型不合法' });
    if (!(qty > 0)) return res.status(400).json({ ok: false, message: '数量必须大于 0' });
    const rows0 = await q('SELECT * FROM StockItem WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    const item = rows0[0];
    if (!item) return res.status(404).json({ ok: false, message: '物料不存在' });
    if (Kind === '领用' && qty > Number(item.Qty))
      return res.status(400).json({ ok: false, message: `库存不足，当前仅 ${item.Qty} ${item.Unit}` });
    await withTransaction(async tx => {
      const expr = Kind === '入库' ? 'Qty + ?' : 'Qty - ?';
      const changed = await tx(`UPDATE StockItem SET Qty = ${expr}, LastMoveAt = NOW() WHERE Id = ? AND AccountSet = ?`, [qty, req.params.id, account]);
      if (!changed.affectedRows) throw Object.assign(new Error('物料不存在'), { statusCode: 404 });
      await tx(`INSERT INTO StockMove (ItemId,Kind,Qty,Reason,Operator,AccountSet) VALUES (?,?,?,?,?,?)`,
        [item.Id, Kind, qty, Reason || null, Operator || req.user.name, account]);
    });
    const rows = await q('SELECT * FROM StockItem WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 库存流水查询
app.get('/api/stock/:id(\\d+)/moves', auth, async (req, res) => {
  try {
    const rows = await q(`SELECT Id, Kind, Qty, Reason, Operator,
                          DATE_FORMAT(CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
                          FROM StockMove WHERE ItemId = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 50`, [req.params.id, req.accountSet]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 出入库单据查询（跨物料，按类别 / 类型 / 关键字 / 日期区间）
app.get('/api/stock-moves', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const kind = req.query.kind === 'dye' ? 'dye' : 'part';
    const move = ['入库', '领用'].includes(String(req.query.move || '')) ? String(req.query.move) : '';
    const kw = String(req.query.kw || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    let where = 'i.Kind = ? AND i.AccountSet = ? AND m.AccountSet = ?';
    const args = [kind, account, account];
    if (move) { where += ' AND m.Kind = ?'; args.push(move); }
    if (kw) {
      where += ' AND (i.Code LIKE ? OR i.Name LIKE ? OR i.Spec LIKE ? OR m.Reason LIKE ? OR m.Operator LIKE ?)';
      args.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
    }
    if (from) { where += ' AND m.CreatedAt >= ?'; args.push(`${from} 00:00:00`); }
    if (to) { where += ' AND m.CreatedAt <= ?'; args.push(`${to} 23:59:59`); }
    const rows = await q(`SELECT m.Id, m.ItemId, i.Code, i.Name, i.Spec, i.Unit, m.Kind, m.Qty, m.Reason, m.Operator,
                          DATE_FORMAT(m.CreatedAt,'%Y-%m-%d') AS Date,
                          DATE_FORMAT(m.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
                          FROM StockMove m JOIN StockItem i ON i.Id = m.ItemId
                          WHERE ${where} ORDER BY m.Id DESC LIMIT 500`, args);
    const sum = await q(`SELECT COUNT(*) AS Cnt, COALESCE(SUM(m.Qty),0) AS Qty, COUNT(DISTINCT m.ItemId) AS Types
                         FROM StockMove m JOIN StockItem i ON i.Id = m.ItemId WHERE ${where}`, args);
    res.json({ ok: true, data: rows, summary: sum[0] || { Cnt: 0, Qty: 0, Types: 0 } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
