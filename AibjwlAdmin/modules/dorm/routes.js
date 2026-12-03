// 智染云 ERP · API：宿舍管理
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerDorm(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;

// ---------- API：宿舍管理 ----------
app.get('/api/dorms', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q(`
      SELECT r.Id, r.RoomNo, r.Building, r.Floor, r.Capacity, r.Remark,
             DATE_FORMAT(r.CreatedAt,'%Y-%m-%d') AS CreatedAt,
             (SELECT COUNT(*) FROM Employee e WHERE e.DormRoom = r.RoomNo AND e.Status = '在职') AS Occupied
      FROM DormRoom r ORDER BY r.Building, r.RoomNo`);
    const people = await q(`SELECT e.Id, e.Name, e.Position, e.Gender, e.DormRoom AS RoomNo,
        DATE_FORMAT(MAX(c.StartDate),'%Y-%m-%d') AS StartDate
      FROM Employee e LEFT JOIN DormContract c ON c.EmpName=e.Name AND c.RoomNo=e.DormRoom AND c.Status='生效'
      WHERE e.Status='在职' AND e.DormRoom IS NOT NULL
      GROUP BY e.Id,e.Name,e.Position,e.Gender,e.DormRoom ORDER BY e.Name`);
    const byRoom = new Map();
    for (const p of people) {
      if (!byRoom.has(p.RoomNo)) byRoom.set(p.RoomNo, []);
      byRoom.get(p.RoomNo).push({ Id:p.Id, Name:p.Name, Position:p.Position, Gender:p.Gender, StartDate:p.StartDate });
    }
    for (const r of rows) r.Members = byRoom.get(r.RoomNo) || [];
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/dorms', auth, adminOnly, async (req, res) => {
  try {
    const { RoomNo, Building, Floor, Capacity, Remark } = req.body;
    if (!RoomNo || !String(RoomNo).trim()) return res.status(400).json({ ok: false, message: '房间号必填' });
    if (!Building) return res.status(400).json({ ok: false, message: '所属楼栋必填' });
    const dup = await q('SELECT Id FROM DormRoom WHERE RoomNo = ?', [String(RoomNo).trim()]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该房间已存在' });
    const r = await q('INSERT INTO DormRoom (RoomNo,Building,Floor,Capacity,Remark) VALUES (?,?,?,?,?)',
      [String(RoomNo).trim(), Building, Number(Floor) || 1, Number(Capacity) || 6, Remark || null]);
    const rows = await q('SELECT * FROM DormRoom WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/dorms/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { RoomNo, Building, Floor, Capacity, Remark } = req.body;
    if (!RoomNo || !String(RoomNo).trim()) return res.status(400).json({ ok: false, message: '房间号必填' });
    const id = req.params.id;
    const old = await q('SELECT RoomNo FROM DormRoom WHERE Id = ?', [id]);
    if (!old.length) return res.status(404).json({ ok: false, message: '房间不存在' });
    const dup = await q('SELECT Id FROM DormRoom WHERE RoomNo = ? AND Id <> ?', [String(RoomNo).trim(), id]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该房间已存在' });
    await q('UPDATE DormRoom SET RoomNo=?,Building=?,Floor=?,Capacity=?,Remark=? WHERE Id=?',
      [String(RoomNo).trim(), Building, Number(Floor) || 1, Number(Capacity) || 6, Remark || null, id]);
    if (old[0].RoomNo !== String(RoomNo).trim())
      await q('UPDATE Employee SET DormRoom = ? WHERE DormRoom = ?', [String(RoomNo).trim(), old[0].RoomNo]);
    const rows = await q('SELECT * FROM DormRoom WHERE Id = ?', [id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/dorms/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q('SELECT RoomNo FROM DormRoom WHERE Id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ ok: false, message: '房间不存在' });
    const cnt = await q("SELECT COUNT(*) n FROM Employee WHERE DormRoom = ? AND Status = '在职'", [rows[0].RoomNo]);
    if (cnt[0].n > 0) return res.status(400).json({ ok: false, message: `该房间还有 ${cnt[0].n} 人入住，请先退宿` });
    await q('DELETE FROM DormRoom WHERE Id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 员工入住/退宿
app.put('/api/employees/:id(\\d+)/dorm', auth, adminOnly, async (req, res) => {
  try {
    const { RoomNo } = req.body;
    if (RoomNo) {
      const r = await q(`SELECT r.Capacity, (SELECT COUNT(*) FROM Employee e WHERE e.DormRoom = r.RoomNo AND e.Status = '在职') AS Occ FROM DormRoom r WHERE r.RoomNo = ?`, [RoomNo]);
      if (!r.length) return res.status(400).json({ ok: false, message: '房间不存在' });
      if (r[0].Occ >= r[0].Capacity) return res.status(400).json({ ok: false, message: `该房间已满（${r[0].Capacity}人）` });
    }
    await q('UPDATE Employee SET DormRoom = ? WHERE Id = ?', [RoomNo || null, req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---------- API：宿舍楼栋 ----------
app.get('/api/dorm-buildings', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q(`
      SELECT b.Id, b.Name, b.Address, b.Floors, b.Gender, b.Manager, b.Remark,
             DATE_FORMAT(b.CreatedAt,'%Y-%m-%d') AS CreatedAt,
             (SELECT COUNT(*) FROM DormRoom r WHERE r.Building = b.Name) AS RoomCount,
             (SELECT COALESCE(SUM(r.Capacity),0) FROM DormRoom r WHERE r.Building = b.Name) AS Capacity,
             (SELECT COUNT(*) FROM Employee e WHERE e.DormRoom IN (SELECT RoomNo FROM DormRoom WHERE Building = b.Name) AND e.Status = '在职') AS StaffCount
      FROM DormBuilding b ORDER BY b.Id`);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/dorm-buildings', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Address, Floors, Gender, Manager, Remark } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '楼栋名称必填' });
    const dup = await q('SELECT Id FROM DormBuilding WHERE Name = ?', [String(Name).trim()]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该楼栋已存在' });
    const r = await q('INSERT INTO DormBuilding (Name,Address,Floors,Gender,Manager,Remark) VALUES (?,?,?,?,?,?)',
      [String(Name).trim(), Address || null, Number(Floors) || 4, Gender || '混合', Manager || null, Remark || null]);
    const rows = await q('SELECT * FROM DormBuilding WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/dorm-buildings/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { Name, Address, Floors, Gender, Manager, Remark } = req.body;
    if (!Name || !String(Name).trim()) return res.status(400).json({ ok: false, message: '楼栋名称必填' });
    const id = req.params.id;
    const old = await q('SELECT Name FROM DormBuilding WHERE Id = ?', [id]);
    if (!old.length) return res.status(404).json({ ok: false, message: '楼栋不存在' });
    const dup = await q('SELECT Id FROM DormBuilding WHERE Name = ? AND Id <> ?', [String(Name).trim(), id]);
    if (dup.length) return res.status(400).json({ ok: false, message: '该楼栋已存在' });
    await q('UPDATE DormBuilding SET Name=?,Address=?,Floors=?,Gender=?,Manager=?,Remark=? WHERE Id=?',
      [String(Name).trim(), Address || null, Number(Floors) || 4, Gender || '混合', Manager || null, Remark || null, id]);
    if (old[0].Name !== String(Name).trim())
      await q('UPDATE DormRoom SET Building = ? WHERE Building = ?', [String(Name).trim(), old[0].Name]);
    const rows = await q('SELECT * FROM DormBuilding WHERE Id = ?', [id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/dorm-buildings/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q('SELECT Name FROM DormBuilding WHERE Id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ ok: false, message: '楼栋不存在' });
    const rc = await q('SELECT COUNT(*) n FROM DormRoom WHERE Building = ?', [rows[0].Name]);
    if (rc[0].n > 0) return res.status(400).json({ ok: false, message: `该楼栋下还有 ${rc[0].n} 间房间，请先删除房间` });
    await q('DELETE FROM DormBuilding WHERE Id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// ---------- API：宿舍合同 ----------
app.get('/api/dorm-contracts', auth, adminOnly, async (req, res) => {
  try {
    const rows = await q(`
      SELECT c.Id, c.EmpName, c.RoomNo,
             DATE_FORMAT(c.StartDate,'%Y-%m-%d') AS StartDate,
             c.Months,
             DATE_FORMAT(c.EndDate,'%Y-%m-%d') AS EndDate,
             c.Deposit, c.Rent, c.Status,
             DATE_FORMAT(c.CheckoutDate,'%Y-%m-%d') AS CheckoutDate,
             c.Remark,
             DATE_FORMAT(c.CreatedAt,'%Y-%m-%d') AS CreatedAt
      FROM DormContract c ORDER BY c.Status = '生效' DESC, c.Id DESC`);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/dorm-contracts', auth, adminOnly, async (req, res) => {
  try {
    const { EmpName, RoomNo, StartDate, Months, Deposit, Rent, Status, Remark } = req.body;
    if (!EmpName || !String(EmpName).trim()) return res.status(400).json({ ok: false, message: '员工姓名必填' });
    if (!RoomNo) return res.status(400).json({ ok: false, message: '房间号必填' });
    if (!StartDate) return res.status(400).json({ ok: false, message: '入住日期必填' });
    const ms = Number(Months) || 12;
    const ed = new Date(StartDate);
    ed.setMonth(ed.getMonth() + ms);
    const endDate = ed.toISOString().slice(0, 10);
    const r = await q(`INSERT INTO DormContract (EmpName,RoomNo,StartDate,Months,EndDate,Deposit,Rent,Status,Remark)
      VALUES (?,?,?,?,?,?,?,?,?)`,
      [String(EmpName).trim(), RoomNo, StartDate, ms, endDate, Number(Deposit) || 0, Number(Rent) || 0, Status || '生效', Remark || null]);
    const rows = await q('SELECT * FROM DormContract WHERE Id = ?', [r.insertId]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/dorm-contracts/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const { EmpName, RoomNo, StartDate, Months, Deposit, Rent, Status, CheckoutDate, Remark } = req.body;
    if (!EmpName || !String(EmpName).trim()) return res.status(400).json({ ok: false, message: '员工姓名必填' });
    if (!RoomNo) return res.status(400).json({ ok: false, message: '房间号必填' });
    if (!StartDate) return res.status(400).json({ ok: false, message: '入住日期必填' });
    const ms = Number(Months) || 12;
    const ed = new Date(StartDate);
    ed.setMonth(ed.getMonth() + ms);
    const endDate = ed.toISOString().slice(0, 10);
    await q(`UPDATE DormContract SET EmpName=?,RoomNo=?,StartDate=?,Months=?,EndDate=?,Deposit=?,Rent=?,Status=?,CheckoutDate=?,Remark=? WHERE Id=?`,
      [String(EmpName).trim(), RoomNo, StartDate, ms, endDate, Number(Deposit) || 0, Number(Rent) || 0, Status || '生效', CheckoutDate || null, Remark || null, req.params.id]);
    const rows = await q('SELECT * FROM DormContract WHERE Id = ?', [req.params.id]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/dorm-contracts/:id(\\d+)', auth, adminOnly, async (req, res) => {
  try {
    const r = await q('DELETE FROM DormContract WHERE Id = ?', [req.params.id]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '合同不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
