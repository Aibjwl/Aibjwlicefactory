// 智染云 ERP · API：成品批（主链路）
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerFgBatches(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { canAccessFgBatch, canViewPricing, createInventoryBill, operatorFgScope } = H;

// ---------- API：成品批（主链路） ----------
app.get('/api/fg-batches', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const scope = operatorFgScope(req.user);
    const rows = await q(`
      SELECT f.Id, f.TaskId, f.TankNo, f.BatchNo, f.Customer, f.FabricName, f.Color,
             f.Meters, f.WeightKg, f.Grade, f.Status, f.Location, f.CarNo,
             f.RollsJson, f.CodeRemark,
             DATE_FORMAT(f.ShipDate,'%Y-%m-%d') AS ShipDate,
             DATE_FORMAT(f.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
      FROM FgBatch f WHERE f.AccountSet=?${scope.sql}
      ORDER BY f.Status = '在库' DESC, f.Id DESC LIMIT 50`, [account, ...scope.params]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成品检验定等
app.put('/api/fg-batches/:id(\\d+)/grade', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessFgBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该成品批次' });
    }
    const { Grade, Location } = req.body || {};
    if (!['待检','一等品','二等品','回修'].includes(Grade)) return res.status(400).json({ ok: false, message: '等级不合法' });
    const r = await q(`UPDATE FgBatch SET Grade = ?, Location = COALESCE(?, Location),
      Status = CASE WHEN Status='待入库' AND ? <> '待检' THEN '在库' ELSE Status END WHERE Id = ? AND AccountSet = ?`,
    [Grade, Location || null, Grade, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '成品不存在' });
    const rows = await q('SELECT * FROM FgBatch WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    res.json({ ok: true, data: rows[0] });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成品仓库：修改在库批次资料，并保留修改前后快照
app.put('/api/fg-batches/:id(\\d+)', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessFgBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该成品批次' });
    }
    const body = req.body || {};
    const customer = String(body.Customer || '').trim().slice(0, 50);
    const tankNo = String(body.TankNo || '').trim().slice(0, 20);
    const fabricName = String(body.FabricName || '').trim().slice(0, 50);
    const color = String(body.Color || '').trim().slice(0, 30);
    const grade = String(body.Grade || '').trim();
    const location = String(body.Location || '').trim().slice(0, 20);
    const meters = Number(body.Meters);
    const weightKg = Number(body.WeightKg);
    if (!customer || !fabricName) return res.status(400).json({ ok: false, message: '客户和布种不能为空' });
    if (!['待检','一等品','二等品','回修'].includes(grade)) return res.status(400).json({ ok: false, message: '等级不合法' });
    if (!Number.isFinite(meters) || meters < 0 || !Number.isFinite(weightKg) || weightKg < 0) {
      return res.status(400).json({ ok: false, message: '米数和重量必须是非负数字' });
    }
    const before = (await q(`SELECT Id, BatchNo, TankNo, Customer, FabricName, Color,
      Meters, WeightKg, Grade, Location, Status FROM FgBatch WHERE Id = ? AND AccountSet = ?`, [req.params.id, account]))[0];
    if (!before) return res.status(404).json({ ok: false, message: '成品批次不存在' });
    if (!['待入库', '在库'].includes(before.Status)) return res.status(400).json({ ok: false, message: '已出库成品不能修改库存资料' });
    const after = { ...before, TankNo:tankNo, Customer:customer, FabricName:fabricName, Color:color, Meters:meters, WeightKg:weightKg, Grade:grade, Location:location };
    await withTransaction(async tx => {
      await tx(`UPDATE FgBatch SET TankNo=?, Customer=?, FabricName=?, Color=?, Meters=?, WeightKg=?, Grade=?, Location=? WHERE Id=? AND AccountSet=? AND Status IN ('待入库','在库')`,
        [tankNo, customer, fabricName, color, meters, weightKg, grade, location || null, req.params.id, account]);
      await tx(`INSERT INTO FgBatchChangeLog (FgBatchId, BatchNo, BeforeJson, AfterJson, Operator, AccountSet) VALUES (?,?,?,?,?,?)`,
        [before.Id, before.BatchNo, JSON.stringify(before), JSON.stringify(after), req.user.name, account]);
    });
    res.json({ ok: true, data: after });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成品细码单：保存人工校正后的分卷明细
app.put('/api/fg-batches/:id(\\d+)/code-rolls', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessFgBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该成品批次' });
    }
    const raw = Array.isArray(req.body && req.body.rolls) ? req.body.rolls : [];
    const remark = String(req.body && req.body.remark || '').trim().slice(0, 2000);
    if (!raw.length || raw.length > 30) return res.status(400).json({ ok: false, message: '分卷数量需为 1 到 30 卷' });
    const rolls = raw.map((r, i) => {
      const no = String(r && r.no || '').trim().slice(0, 30);
      const meters = Number(r && r.meters);
      const weight = Number(r && r.weight);
      const grade = String(r && r.grade || '').trim().slice(0, 10);
      return { seq:i + 1, no, meters, weight, grade };
    });
    if (rolls.some(r => !r.no)) return res.status(400).json({ ok: false, message: '卷号不能为空' });
    if (new Set(rolls.map(r => r.no)).size !== rolls.length) return res.status(400).json({ ok: false, message: '卷号不能重复' });
    if (rolls.some(r => !Number.isFinite(r.meters) || r.meters < 0 || !Number.isFinite(r.weight) || r.weight < 0)) {
      return res.status(400).json({ ok: false, message: '米数和重量必须是非负数字' });
    }
    const current = (await q('SELECT Id, BatchNo, RollsJson, CodeRemark FROM FgBatch WHERE Id = ? AND AccountSet = ?', [req.params.id, account]))[0];
    if (!current) return res.status(404).json({ ok: false, message: '成品批次不存在' });
    let beforeRolls = [];
    try { beforeRolls = JSON.parse(current.RollsJson || '[]'); } catch (e) {}
    const beforeJson = JSON.stringify({ remark: current.CodeRemark || '', rolls: Array.isArray(beforeRolls) ? beforeRolls : [] });
    const afterJson = JSON.stringify({ remark, rolls });
    await withTransaction(async tx => {
      await tx('UPDATE FgBatch SET RollsJson = ?, CodeRemark = ? WHERE Id = ? AND AccountSet = ?', [JSON.stringify(rolls), remark, req.params.id, account]);
      await tx(`INSERT INTO FgCodeChangeLog
        (FgBatchId, BatchNo, BeforeRemark, AfterRemark, BeforeJson, AfterJson, Operator, AccountSet)
        VALUES (?,?,?,?,?,?,?,?)`,
        [current.Id, current.BatchNo, current.CodeRemark || '', remark, beforeJson, afterJson, req.user.name, account]);
    });
    res.json({ ok: true, data: { rolls, remark } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成品细码单：查看修改记录（保留修改前后的完整快照）
app.get('/api/fg-batches/:id(\\d+)/code-rolls/history', auth, async (req, res) => {
  try {
    if (!(await canAccessFgBatch(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权查看该成品批次' });
    }
    const rows = await q(`
      SELECT Id, Operator, BeforeRemark, AfterRemark, BeforeJson, AfterJson,
             DATE_FORMAT(CreatedAt,'%Y-%m-%d %H:%i:%s') AS CreatedAt
      FROM FgCodeChangeLog WHERE FgBatchId = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 50`,
      [req.params.id, req.accountSet]);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 成品出库 → 自动生成结算单（米数 × 单价）
app.post('/api/fg-batches/:id(\\d+)/outbound', auth, notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessFgBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该成品批次' });
    }
    const { CarNo, Driver, UnitPrice, Remark } = req.body || {};
    const rows0 = await q('SELECT * FROM FgBatch WHERE Id = ? AND AccountSet = ?', [req.params.id, account]);
    const f = rows0[0];
    if (!f) return res.status(404).json({ ok: false, message: '成品不存在' });
    if (f.Status !== '在库') return res.status(400).json({ ok: false, message: '该成品已出库' });
    if (f.Grade === '待检') return res.status(400).json({ ok: false, message: '成品未检验定等，不能出库' });
    if (f.Grade === '回修') return res.status(400).json({ ok: false, message: '回修品不能出库发货' });
    const price = canViewPricing(req.user) && Number(UnitPrice) > 0 ? Number(UnitPrice) : 3.5;
    await withTransaction(async tx => {
    const changed = await tx(`UPDATE FgBatch SET Status='已出库',CarNo=?,ShipDate=CURDATE() WHERE Id=? AND Status='在库' AND AccountSet=?`, [CarNo||null,req.params.id,account]);
    if (!changed.affectedRows) throw Object.assign(new Error('该成品已出库'), { statusCode: 400 });
    await tx(`INSERT INTO SettleLine (FgId, FgBatchNo, Customer, Meters, UnitPrice, Amount, Status, ShipDate, Remark, AccountSet)
             VALUES (?,?,?,?,?,?,'待确认',CURDATE(),?,?)`,
      [f.Id, f.BatchNo, f.Customer, f.Meters, price, (Number(f.Meters) * price).toFixed(2),
       (Remark || '') + (CarNo ? ' · ' + CarNo : '') + (Driver ? ' · 司机 ' + Driver : ''), account]);
    const tsk = f.TaskId ? await tx('SELECT BatchId FROM DyeTask WHERE Id=?',[f.TaskId]) : [];
    await tx(`INSERT INTO GreyFabricLog (BatchId,Action,Detail,Operator) VALUES (?,?,?,?)`, [tsk.length?tsk[0].BatchId:null,'成品出库',`成品 ${f.BatchNo} 出库发货（${f.Meters}米 × ${price}元 = ${(Number(f.Meters)*price).toFixed(2)}元）${CarNo||''}`,req.user.name]);
    await createInventoryBill(tx, '成品出库', f.Id, req.user.name, {
      Destination: CarNo || null, Driver: Driver || null, AccountSet: account,
    });
    });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
