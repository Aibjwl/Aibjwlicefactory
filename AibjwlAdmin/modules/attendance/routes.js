// 智染云 ERP · API：考勤管理
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerAttendance(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { getAttGroupCtx, getWorkRule, hm2min, isEarlyLeave, isOvernightRule, logAction, ruleForEmp } = H;

// ---------- API：考勤管理 ----------
// 上班 08:30 / 下班 17:30（默认，后台可调）；迟到 = 上班打卡晚于规则时间，早退 = 下班打卡早于规则时间
const ATT_STATUSES = ['正常', '迟到', '早退', '缺勤', '请假', '休息'];

// GET /api/attendance?month=2026-11&dept=生产部 → 全员月度矩阵
app.get('/api/attendance', auth, async (req, res) => {
  try {
    const month = (req.query.month || new Date().toISOString().slice(0, 7)).slice(0, 7);
    const emps = await q(`SELECT Id, Name, Dept, Position, Status, GroupId FROM Employee ORDER BY Dept, Name`);
    const recs = await q('SELECT EmployeeId, Date, ClockIn, ClockOut, Status, Note FROM Attendance WHERE Date LIKE ?', [month + '%']);
    const map = {};
    for (const r of recs) map[r.EmployeeId + '|' + r.Date] = r;
    const rule = await getWorkRule();
    const groups = await q('SELECT Id, Name, WorkStart, WorkEnd FROM AttGroup').catch(() => []);
    res.json({ ok: true, data: { month, emps, recs: map, workStart: rule.workStart, workEnd: rule.workEnd, groups } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 打卡（上班 / 下班）
app.post('/api/attendance/clock', auth, async (req, res) => {
  try {
    const { EmployeeId } = req.body || {};
    const emp = await q("SELECT Id, Name FROM Employee WHERE Id = ? AND Status = '在职'", [EmployeeId]);
    if (!emp.length) return res.status(404).json({ ok: false, message: '在职员工不存在' });
    const gctx = await getAttGroupCtx();
    const rule = ruleForEmp(gctx, EmployeeId);
    const now = new Date();
    const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const hm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    const rows = await q('SELECT * FROM Attendance WHERE EmployeeId = ? AND Date = ?', [EmployeeId, date]);
    // 跨零点夜班：凌晨（早于下班时间）的打卡归入前一天的班次记录
    if (!rows.length && isOvernightRule(rule) && hm2min(hm) < hm2min(rule.workEnd)) {
      const pd = new Date(date + 'T00:00:00'); pd.setDate(pd.getDate() - 1);
      const pdate = pd.getFullYear() + '-' + String(pd.getMonth() + 1).padStart(2, '0') + '-' + String(pd.getDate()).padStart(2, '0');
      const prows = await q('SELECT * FROM Attendance WHERE EmployeeId = ? AND Date = ?', [EmployeeId, pdate]);
      if (prows.length && prows[0].ClockIn && !prows[0].ClockOut) {
        const st = prows[0].Status === '迟到' ? '迟到' : (isEarlyLeave(rule, hm) ? '早退' : '正常');
        await q('UPDATE Attendance SET ClockOut = ?, Status = ? WHERE Id = ?', [hm, st, prows[0].Id]);
        await logAction(null, '下班打卡', `${emp[0].Name} ${hm} 下班打卡（${pdate} 夜班）${st === '早退' ? '（早退）' : ''}`, req.user.name);
        return res.json({ ok: true, data: { type: 'out', date: pdate, time: hm, status: st } });
      }
    }
    if (!rows.length) {
      const status = hm > rule.workStart ? '迟到' : '正常';
      await q("INSERT INTO Attendance (EmployeeId, Date, ClockIn, Status) VALUES (?,?,?,?)", [EmployeeId, date, hm, status]);
      await logAction(null, '上班打卡', `${emp[0].Name} ${hm} 上班打卡${status === '迟到' ? '（迟到）' : ''}`, req.user.name);
      return res.json({ ok: true, data: { type: 'in', time: hm, status } });
    }
    const r0 = rows[0];
    if (!r0.ClockIn && r0.Status !== '请假' && r0.Status !== '休息') {
      const status = hm > rule.workStart ? '迟到' : '正常';
      await q('UPDATE Attendance SET ClockIn = ?, Status = ? WHERE Id = ?', [hm, status, r0.Id]);
      await logAction(null, '上班打卡', `${emp[0].Name} ${hm} 上班打卡${status === '迟到' ? '（迟到）' : ''}`, req.user.name);
      return res.json({ ok: true, data: { type: 'in', time: hm, status } });
    }
    if (!r0.ClockOut) {
      if (r0.Status === '请假' || r0.Status === '休息') return res.status(400).json({ ok: false, message: `今日为${r0.Status}，无需打卡下班` });
      const status = isEarlyLeave(rule, hm) ? '早退' : (r0.Status === '迟到' ? '迟到' : '正常');
      await q('UPDATE Attendance SET ClockOut = ?, Status = ? WHERE Id = ?', [hm, status, r0.Id]);
      await logAction(null, '下班打卡', `${emp[0].Name} ${hm} 下班打卡${status === '早退' ? '（早退）' : ''}`, req.user.name);
      return res.json({ ok: true, data: { type: 'out', time: hm, status } });
    }
    return res.status(400).json({ ok: false, message: `今日打卡已完成（${r0.ClockIn} - ${r0.ClockOut}）` });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 补录 / 修改某天考勤
app.post('/api/attendance', auth, adminOnly, async (req, res) => {
  try {
    const { EmployeeId, Date, ClockIn, ClockOut, Status, Note } = req.body || {};
    if (!EmployeeId || !Date) return res.status(400).json({ ok: false, message: '缺少员工或日期' });
    if (Status && !ATT_STATUSES.includes(Status)) return res.status(400).json({ ok: false, message: '状态不合法' });
    let st = Status || '正常';
    if (st === '正常') {
      const gctx = await getAttGroupCtx();
      const rule = ruleForEmp(gctx, EmployeeId);
      if (ClockIn && ClockIn > rule.workStart) st = '迟到';
      else if (ClockOut && isEarlyLeave(rule, ClockOut)) st = '早退';
    }
    await q(`INSERT INTO Attendance (EmployeeId, Date, ClockIn, ClockOut, Status, Note) VALUES (?,?,?,?,?,?)
             ON DUPLICATE KEY UPDATE ClockIn = VALUES(ClockIn), ClockOut = VALUES(ClockOut), Status = VALUES(Status), Note = VALUES(Note)`,
      [EmployeeId, Date, ClockIn || null, ClockOut || null, st, Note || null]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/attendance/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    await q('DELETE FROM Attendance WHERE Id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 请假单
app.get('/api/leaves', auth, async (req, res) => {
  try {
    const rows = await q(`SELECT l.Id, l.EmployeeId, e.Name, e.Dept, l.Type, l.StartDate, l.EndDate, l.Days, l.Reason, l.Status,
                          DATE_FORMAT(l.CreatedAt, '%Y-%m-%d') AS CreatedAt
                          FROM LeaveReq l LEFT JOIN Employee e ON e.Id = l.EmployeeId ORDER BY l.Id DESC LIMIT 200`);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/leaves', auth, adminOnly, async (req, res) => {
  try {
    const { EmployeeId, Type, StartDate, EndDate, Days, Reason } = req.body || {};
    if (!EmployeeId || !Type || !StartDate || !EndDate) return res.status(400).json({ ok: false, message: '缺少必要字段' });
    const emp = await q('SELECT Id, Name FROM Employee WHERE Id = ?', [EmployeeId]);
    if (!emp.length) return res.status(404).json({ ok: false, message: '员工不存在' });
    const r = await q('INSERT INTO LeaveReq (EmployeeId, Type, StartDate, EndDate, Days, Reason, Status) VALUES (?,?,?,?,?,?,?)',
      [EmployeeId, Type, StartDate, EndDate, Days || 1, Reason || null, '已批准']);
    // 起止范围内每天写请假考勤
    let d = new Date(StartDate), end = new Date(EndDate), cnt = 0;
    while (d <= end && cnt < 62) {
      const ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      await q(`INSERT INTO Attendance (EmployeeId, Date, Status, Note) VALUES (?,?, '请假', ?)
               ON DUPLICATE KEY UPDATE Status = '请假', Note = VALUES(Note)`, [EmployeeId, ds, Type + '请假']);
      d.setDate(d.getDate() + 1); cnt++;
    }
    await logAction(null, '请假登记', `${emp[0].Name} ${Type} ${StartDate} ~ ${EndDate}（${Days || 1} 天）`, req.user.name);
    res.json({ ok: true, data: { Id: r.insertId } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/leaves/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q('SELECT * FROM LeaveReq WHERE Id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ ok: false, message: '请假单不存在' });
    const l = rows[0];
    await q("DELETE FROM Attendance WHERE EmployeeId = ? AND Status = '请假' AND Date >= ? AND Date <= ?", [l.EmployeeId, l.StartDate, l.EndDate]);
    await q('DELETE FROM LeaveReq WHERE Id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
