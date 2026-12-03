// 智染云 ERP · API：人事 / 员工
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerEmployees(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { logAction } = H;

// ---------- API：人事 / 员工 ----------
app.get('/api/employees', auth, async (req, res) => {
  try {
    const roleName = String(req.query.role || '').trim();
    if (!roleName && !['厂长', '管理员'].includes(req.user.role)) {
      return res.status(403).json({ ok: false, message: '仅「厂长 / 管理员」可查看员工档案' });
    }
    let sql = roleName
      ? `SELECT e.Id, e.Name, e.Dept, e.Position, e.Status
         FROM Employee e LEFT JOIN HRRole r ON r.Id = e.RoleId`
      : `
        SELECT e.Id, e.Name, e.Gender, e.Dept, e.Position, e.Phone, e.Status, e.Remark,
               e.IdCard, e.NativePlace, e.Education, e.MaritalStatus, e.EmergencyContact, e.EmergencyPhone, e.BankAccount, e.DormRoom, e.EmployeeNo, e.BasePay, e.GroupId, e.RoleId,
               r.Name AS RoleName,
               DATE_FORMAT(e.HireDate,'%Y-%m-%d') AS HireDate,
               DATE_FORMAT(e.Birthday,'%Y-%m-%d') AS Birthday
        FROM Employee e LEFT JOIN HRRole r ON r.Id = e.RoleId`;
    const params = [];
    if (roleName) { sql += ` WHERE r.Name = ?`; params.push(roleName); }
    sql += ` ORDER BY e.Status = '在职' DESC, e.HireDate DESC`;
    const rows = await q(sql, params);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/employees', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Gender, Dept, Position, Phone, HireDate, Remark,
            IdCard, NativePlace, Birthday, MaritalStatus, Education, EmergencyContact, EmergencyPhone, BankAccount, EmployeeNo, BasePay, RoleId } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '姓名必填' });
    if (!Dept) return res.status(400).json({ ok: false, message: '部门必填' });
    if (EmployeeNo) {
      const dupNo = await q('SELECT Id FROM Employee WHERE EmployeeNo = ?', [EmployeeNo]);
      if (dupNo.length) return res.status(400).json({ ok: false, message: '该设备工号已被使用' });
    }
    const r = await q(`INSERT INTO Employee (Name,Gender,Dept,Position,Phone,HireDate,Status,Remark,IdCard,NativePlace,Birthday,MaritalStatus,Education,EmergencyContact,EmergencyPhone,BankAccount,EmployeeNo,BasePay,RoleId)
                       VALUES (?,?,?,?,?,?,'在职',?,?,?,?,?,?,?,?,?,?,?,?)`,
      [String(Name).trim(), Gender || '男', Dept, Position || '', Phone || null, HireDate || null, Remark || null,
       IdCard || null, NativePlace || null, Birthday || null, MaritalStatus || '未婚', Education || null, EmergencyContact || null, EmergencyPhone || null, BankAccount || null, EmployeeNo || null, Number(BasePay) || 0,
       (RoleId === undefined || RoleId === null || RoleId === '') ? null : Number(RoleId)]);
    const rows = await q('SELECT * FROM Employee WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 批量导入（CSV 解析后逐行提交；姓名+部门相同视为已存在，跳过）
app.post('/api/employees/import', auth, adminOnly, async (req, res) => {
  try {
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (!rows.length) return res.status(400).json({ ok: false, message: '没有可导入的数据' });
    let inserted = 0, skipped = 0; const errors = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const Name = String(r.Name || '').trim(), Dept = String(r.Dept || '').trim();
      if (!Name || !Dept) { errors.push(`第 ${i + 1} 条：姓名或部门为空`); continue; }
      try {
        const dup = await q('SELECT Id FROM Employee WHERE Name = ? AND Dept = ?', [Name, Dept]);
        if (dup.length) { skipped++; continue; }
        await q(`INSERT INTO Employee (Name,Gender,Dept,Position,Phone,HireDate,Status,Remark,IdCard,NativePlace,Birthday,MaritalStatus,Education,EmergencyContact,EmergencyPhone,BankAccount)
                 VALUES (?,?,?,?,?,?,'在职',?,?,?,?,?,?,?,?,?)`,
          [Name, r.Gender || '男', Dept, r.Position || '', r.Phone || null, r.HireDate || null, r.Remark || null,
           r.IdCard || null, r.NativePlace || null, r.Birthday || null, r.MaritalStatus || '未婚', r.Education || null,
           r.EmergencyContact || null, r.EmergencyPhone || null, r.BankAccount || null]);
        inserted++;
      } catch (e) { errors.push(`第 ${i + 1} 条（${Name}）：${e.message}`); }
    }
    await logAction(null, '员工导入', `导入 ${rows.length} 条：新增 ${inserted}、跳过 ${skipped}、失败 ${errors.length}`, req.user.name);
    res.json({ ok: true, inserted, skipped, errors });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/employees/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Gender, Dept, Position, Phone, HireDate, Remark,
            IdCard, NativePlace, Birthday, MaritalStatus, Education, EmergencyContact, EmergencyPhone, BankAccount, EmployeeNo, BasePay, RoleId } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '姓名必填' });
    if (EmployeeNo) {
      const dupNo = await q('SELECT Id FROM Employee WHERE EmployeeNo = ? AND Id <> ?', [EmployeeNo, req.params.id]);
      if (dupNo.length) return res.status(400).json({ ok: false, message: '该设备工号已被使用' });
    }
    const r = await q(`UPDATE Employee SET Name=?, Gender=?, Dept=?, Position=?, Phone=?, HireDate=?, Remark=?,
                       IdCard=?, NativePlace=?, Birthday=?, MaritalStatus=?, Education=?, EmergencyContact=?, EmergencyPhone=?, BankAccount=?, EmployeeNo=?, BasePay=?, RoleId=?
                       WHERE Id = ?`,
      [String(Name).trim(), Gender || '男', Dept, Position || '', Phone || null, HireDate || null, Remark || null,
       IdCard || null, NativePlace || null, Birthday || null, MaritalStatus || '未婚', Education || null, EmergencyContact || null, EmergencyPhone || null, BankAccount || null, EmployeeNo || null, Number(BasePay) || 0,
       (RoleId === undefined || RoleId === null || RoleId === '') ? null : Number(RoleId), req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '员工不存在' });
    const rows = await q('SELECT * FROM Employee WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 离职 / 复职
app.put('/api/employees/:id(\\d+)/status', auth, adminOnly, async (req, res) => {
  try {
    const { Status, Remark } = req.body;
    if (!['在职', '离职'].includes(Status)) return res.status(400).json({ ok: false, message: '状态不合法' });
    const r = await q('UPDATE Employee SET Status = ?, Remark = ? WHERE Id = ?',
      [Status, Remark !== undefined ? Remark : null, req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '员工不存在' });
    const rows = await q('SELECT * FROM Employee WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/employees/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q('DELETE FROM Employee WHERE Id = ?', [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '员工不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
