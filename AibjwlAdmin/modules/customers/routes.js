// 智染云 ERP · API：客户档案
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerCustomers(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：客户档案 ----------
app.get('/api/customers', async (req, res) => {
  try {
    const account = req.accountSet;
    const rows = req.user.role === '操作员'
      ? await q(`SELECT c.Id, c.Name, c.Type FROM Customer c
          WHERE c.Status = '正常' AND c.AccountSet = ? ORDER BY c.Id DESC`, [account])
      : await q(`
        SELECT c.Id, c.Name, c.Title, c.Salesman, c.Contact, c.Phone, c.Address, c.Type, c.Status,
               DATE_FORMAT(c.CreatedAt,'%Y-%m-%d') AS CreatedAt,
               (SELECT COUNT(*) FROM GreyFabricBatch b
                 WHERE b.Customer = c.Name AND b.AccountSet = c.AccountSet AND b.Status <> '作废') AS BatchCount
        FROM Customer c WHERE c.Status = '正常' AND c.AccountSet = ? ORDER BY c.Id DESC`, [account]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/customers', requireRole('厂长','管理员','业务员'), async (req, res) => {
  try {
    const account = req.accountSet;
    const { Name, Title, Salesman, Contact, Phone, Address, Type } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '客户名称必填' });
    const dup = await q(`SELECT Id FROM Customer WHERE Name = ? AND Status = '正常' AND AccountSet = ?`, [String(Name).trim(), account]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该客户已存在' });
    const r = await q(`INSERT INTO Customer (Name,Title,Salesman,Contact,Phone,Address,Type,AccountSet)
                       VALUES (?,?,?,?,?,?,?,?)`,
      [String(Name).trim(), Title || null, Salesman || null, Contact || null, Phone || null, Address || null, Type || '客户', account]);
    const rows = await q(`SELECT * FROM Customer WHERE Id = ?`, [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/customers/:id(\\d+)', requireRole('厂长','管理员','业务员'), async (req, res) => {
  try {
    const account = req.accountSet;
    const { Name, Title, Salesman, Contact, Phone, Address, Type } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '客户名称必填' });
    const r = await q(`UPDATE Customer SET Name=?, Title=?, Salesman=?, Contact=?, Phone=?, Address=?, Type=?
                       WHERE Id = ? AND AccountSet = ?`,
      [String(Name).trim(), Title || null, Salesman || null, Contact || null, Phone || null, Address || null, Type || '客户', req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '客户不存在' });
    const rows = await q(`SELECT * FROM Customer WHERE Id = ?`, [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/customers/:id(\\d+)', requireRole('厂长','管理员','业务员'), async (req, res) => {
  try {
    const account = req.accountSet;
    const r = await q(`UPDATE Customer SET Status = '停用' WHERE Id = ? AND Status = '正常' AND AccountSet = ?`, [req.params.id, account]);
    if (!r.affectedRows) return res.status(400).json({ ok: false, message: '客户不存在或已停用' });
    const rows = await q(`SELECT Name FROM Customer WHERE Id = ?`, [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
