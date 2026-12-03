// 智染云 ERP · API：薪资管理
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerSalaries(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { getAttGroupCtx, otHoursOf, ruleForEmp } = H;

// ---------- API：薪资管理 ----------
app.get('/api/salaries', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : new Date().toISOString().slice(0, 7);
    const rows = await q(`SELECT Id, EmployeeId, EmpName, Dept, Month, BasePay, OtHours, OtPay, Bonus, Deduction, Insurance, NetPay, Status, Remark
                          FROM Salary WHERE Month = ? AND AccountSet = ? ORDER BY Dept, EmpName`, [month, account]);
    res.json({ ok: true, data: rows, month });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 按月生成工资单：在职员工全量生成（已存在的跳过），加班时长按考勤下班打卡自动计算
app.post('/api/salaries/generate', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const month = /^\d{4}-\d{2}$/.test(String((req.body || {}).Month || '')) ? req.body.Month : new Date().toISOString().slice(0, 7);
    // 班次规则：员工所在考勤组优先，未分组跟随全局规则（支持跨零点夜班）
    const gctx = await getAttGroupCtx();
    // 当月考勤：正常下班打卡 → 按各自班次折算加班小时
    const att = await q(`SELECT EmployeeId, ClockOut FROM Attendance WHERE Date LIKE ? AND ClockOut IS NOT NULL AND Status = '正常'`, [month + '-%']);
    const otMap = {};
    for (const a of att) {
      const ot = otHoursOf(ruleForEmp(gctx, a.EmployeeId), a.ClockOut);
      if (ot > 0.25) otMap[a.EmployeeId] = (otMap[a.EmployeeId] || 0) + ot;
    }
    const emps = await q(`SELECT Id, Name, Dept, BasePay FROM Employee WHERE Status = '在职'`);
    let created = 0, skipped = 0;
    for (const e of emps) {
      const otHours = Math.round((otMap[e.Id] || 0) * 10) / 10;
      const base = Number(e.BasePay) || 0;
      const rate = base > 0 ? base / 21.75 / 8 : 0;
      const otPay = Math.round(otHours * rate * 1.5 * 100) / 100;
      const r = await q(`INSERT IGNORE INTO Salary (EmployeeId,EmpName,Dept,Month,BasePay,OtHours,OtPay,NetPay,AccountSet)
                         VALUES (?,?,?,?,?,?,?,?,?)`,
        [e.Id, e.Name, e.Dept || null, month, base, otHours, otPay, base + otPay, account]);
      r.affectedRows ? created++ : skipped++;
    }
    await q(`INSERT INTO Config (K,V) VALUES ('last_salary_month',?) ON DUPLICATE KEY UPDATE V = VALUES(V)`, [month]).catch(() => {});
    res.json({ ok: true, created, skipped, month, otFromAttendance: Object.keys(otMap).length });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 编辑工资单（重算加班费与实发）
app.put('/api/salaries/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const rows0 = await q('SELECT * FROM Salary WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    const s = rows0[0];
    if (!s) return res.status(404).json({ ok: false, message: '工资单不存在' });
    if (s.Status === '已发放') return res.status(400).json({ ok: false, message: '已发放的工资单不可修改' });
    const b = req.body || {};
    const base = b.BasePay !== undefined ? Number(b.BasePay) || 0 : Number(s.BasePay);
    const otHours = b.OtHours !== undefined ? Number(b.OtHours) || 0 : Number(s.OtHours);
    const bonus = b.Bonus !== undefined ? Number(b.Bonus) || 0 : Number(s.Bonus);
    const deduction = b.Deduction !== undefined ? Number(b.Deduction) || 0 : Number(s.Deduction);
    const insurance = b.Insurance !== undefined ? Number(b.Insurance) || 0 : Number(s.Insurance);
    const rate = base > 0 ? base / 21.75 / 8 : 0;
    const otPay = Math.round(otHours * rate * 1.5 * 100) / 100;
    const net = Math.round((base + otPay + bonus - deduction - insurance) * 100) / 100;
    const remark = b.Remark !== undefined ? b.Remark : s.Remark;
    const r = await q(`UPDATE Salary SET BasePay=?, OtHours=?, OtPay=?, Bonus=?, Deduction=?, Insurance=?, NetPay=?, Remark=? WHERE Id = ? AND AccountSet = ?`,
      [base, otHours, otPay, bonus, deduction, insurance, net, remark, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '工资单不存在' });
    const rows = await q('SELECT * FROM Salary WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 工资单状态流转：草稿 → 已确认 → 已发放
app.put('/api/salaries/:id(\\d+)/status', auth, adminOnly, async (req, res) => {
  try {
    const account = req.accountSet;
    const { Status } = req.body || {};
    if (!['草稿', '已确认', '已发放'].includes(Status)) return res.status(400).json({ ok: false, message: '状态不合法' });
    const r = await q('UPDATE Salary SET Status = ? WHERE Id = ? AND AccountSet = ?', [Status, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '工资单不存在' });
    const rows = await q('SELECT * FROM Salary WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 删除工资单（仅草稿可删）
app.delete('/api/salaries/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q(`DELETE FROM Salary WHERE Id = ? AND AccountSet = ? AND Status = '草稿'`, [req.params.id, req.accountSet]);
    if (!r.affectedRows) return res.status(400).json({ ok: false, message: '工资单不存在或已确认，不可删除' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

  // 业务接口注册完毕
};
