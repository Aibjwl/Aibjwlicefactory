// 智染云 ERP · API：白胚批次
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerGreyBatches(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { canAccessGreyBatch, createInventoryBill, getBatch, getSysCfg, logAction, nextGreyBatchNo, nextGreyBatchNos, operatorGreyScope, todayPrefix } = H;

// ---------- API：白胚批次 ----------
// 库存统计（KPI 实时计算）
app.get('/api/grey-stats', async (req, res) => {
  try {
    const account = req.accountSet;
    const scope = operatorGreyScope(req.user, 'GreyFabricBatch');
    const rows = await q(`
      SELECT
        COALESCE(SUM(Status IN ('在库','已排卡')), 0)                         AS InStockBatches,
        COALESCE(SUM(CASE WHEN Status IN ('在库','已排卡') THEN Meters END), 0) AS InStockMeters,
        COALESCE(SUM(CASE WHEN Status IN ('在库','已排卡') THEN WeightKg END), 0) AS InStockWeight,
        COALESCE(SUM(Status IN ('在库','已排卡') AND IqcStatus = '待检'), 0)  AS PendingIqc,
        COALESCE(SUM(Status IN ('在库','已排卡') AND IqcStatus = '不合格'), 0) AS FailedIqc,
        COALESCE(SUM(Status = '已排卡'), 0)                                  AS ScheduledBatches,
        COALESCE(SUM(CASE WHEN Status = '已排卡' THEN WeightKg END), 0)      AS ScheduledWeight,
        COALESCE(SUM(Status = '出库'), 0)                                    AS OutBatches,
        COALESCE(SUM(DATE(CreatedAt) = CURDATE()), 0)                       AS TodayIn
      FROM GreyFabricBatch WHERE AccountSet = ?${scope.sql}`, [account, ...scope.params]);
    const whScope = operatorGreyScope(req.user, 'GreyFabricBatch');
    const whRows = await q(`SELECT COALESCE(Warehouse, '未分配') AS Wh, COUNT(*) AS n
                            FROM GreyFabricBatch WHERE Status IN ('在库','已排卡') AND AccountSet = ?${whScope.sql}
                            GROUP BY Warehouse`, [account, ...whScope.params]);
    const ByWarehouse = {};
    for (const r of whRows) ByWarehouse[r.Wh] = r.n;
    res.json({ ok: true, data: { ...rows[0], ByWarehouse } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 批次详情 + 追溯日志
app.get('/api/grey-batches/:id(\\d+)', async (req, res) => {
  try {
    if (!(await canAccessGreyBatch(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权查看该白胚批次' });
    }
    const batch = await getBatch(req.params.id, req.accountSet);
    if (!batch) return res.status(404).json({ ok: false, message: '批次不存在' });
    const logs = await q(`SELECT Action, Detail, Operator,
                            DATE_FORMAT(CreatedAt,'%Y-%m-%d %H:%i') AS Time
                          FROM GreyFabricLog WHERE BatchId = ? ORDER BY Id DESC`, [req.params.id]);
    res.json({ ok: true, data: { batch, logs } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 已录入布种，用于入库输入时模糊检索
app.get('/api/grey-batches/fabric-options', auth, async (req, res) => {
  try {
    const scope = operatorGreyScope(req.user, 'g');
    const rows = await q(`SELECT g.FabricName, g.DetailsJson FROM GreyFabricBatch g
                          WHERE g.Status <> '作废' AND g.AccountSet=?${scope.sql}`,
    [req.accountSet, ...scope.params]);
    const names = new Set();
    const addNames = value => String(value || '').split(/[、,，]/)
      .map(name => name.trim()).filter(Boolean).forEach(name => names.add(name));
    for (const row of rows) {
      addNames(row.FabricName);
      try {
        const details = JSON.parse(row.DetailsJson || '[]');
        if (Array.isArray(details)) details.forEach(item => addNames(item.FabricName));
      } catch (e) {}
    }
    res.json({ ok: true, data: [...names].sort((a, b) => a.localeCompare(b, 'zh-CN')) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 预生成下一张白胚入库单号
app.get('/api/grey-batches/next-no', auth, async (req, res) => {
  try {
    res.json({ ok: true, data: { BatchNo: await nextGreyBatchNo(q) } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/grey-batches/next-nos', auth, async (req, res) => {
  try {
    res.json({ ok: true, data: await nextGreyBatchNos(q, req.query.count) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 查询列表（关键字 / 状态筛选）
app.get('/api/grey-batches', async (req, res) => {
  try {
    const account = req.accountSet;
    const { keyword = '', status = '' } = req.query;
    const requestedLimit = Number(req.query.limit);
    const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : 0;
    const params = [];
    let where = `WHERE g.Status <> '作废' AND g.AccountSet = ?`;
    params.push(account);
    const scope = operatorGreyScope(req.user);
    where += scope.sql;
    params.push(...scope.params);
    if (keyword) {
      where += ` AND (g.BatchNo LIKE ? OR g.Customer LIKE ? OR g.FabricName LIKE ? OR g.Driver LIKE ? OR g.Origin LIKE ? OR g.Unloader LIKE ? OR g.Warehouse LIKE ? OR g.Remark LIKE ? OR g.InType LIKE ? OR o.OrderNo LIKE ? OR g.DetailsJson LIKE ?)`;
      const kw = `%${keyword}%`;
      for (let i = 0; i < 11; i++) params.push(kw);
    }
    if (status) {
      where += ['在库', '已排卡', '出库'].includes(status) ? ` AND g.Status = ?` : ` AND g.IqcStatus = ?`;
      params.push(status);
    }
    const rows = await q(`
      SELECT g.Id, g.BatchNo, g.Source, g.InType, g.Origin, g.Driver, g.Unloader, g.Customer, g.FabricName, g.Meters, g.WeightKg, g.Pieces,
             g.IqcStatus, g.Inspector, g.IqcTime, g.Location, g.Warehouse, g.Remark, g.Status,
             g.AccountSet, g.Salesman, g.Unit, g.DetailsJson,
             g.ReservedOrderId, o.OrderNo AS ReservedOrderNo,
             DATE_FORMAT(g.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
      FROM GreyFabricBatch g LEFT JOIN ProductionOrder o ON o.Id=g.ReservedOrderId
      ${where} ORDER BY g.Id DESC${limit ? ` LIMIT ${limit}` : ''}`, params);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 新增进厂登记
const GREY_IN_TYPES = ['正常入库', '退货回修(本厂原因)', '退货回修(客户原因)', '客户退仓', '本厂经销入库'];
async function warehouseNames() {
  try { return (await getSysCfg()).warehouses.map(w => w.Name); } catch (e) { return []; }
}
app.post('/api/grey-batches', notViewer, async (req, res) => {
  try {
    const body = req.body || {};
    const { Source, InType, Origin, Driver, Unloader, Customer, FabricName, Meters, WeightKg, Pieces, Remark, Warehouse, Location } = body;
    const customer = String(Customer || '').trim();
    if (!customer) return res.status(400).json({ ok: false, message: '客户必填' });
    const inType = InType || '正常入库';
    if (!GREY_IN_TYPES.includes(inType)) return res.status(400).json({ ok: false, message: '入库类型不合法' });
    const wh = String(Warehouse || '').trim() || null;
    if (wh && !(await warehouseNames()).includes(wh)) return res.status(400).json({ ok: false, message: '进仓仓库不合法' });
    const unit = body.Unit === '米' ? '米' : '公斤';
    const accountSet = req.accountSet;
    const salesman = String(body.Salesman || '').trim().slice(0, 50) || null;
    const rawDetails = Array.isArray(body.Details) ? body.Details : [];
    let fabricName = String(FabricName || '').trim();
    let meters = Number(Meters) || 0;
    let weightKg = Number(WeightKg) || 0;
    let pieces = Math.max(0, Math.trunc(Number(Pieces) || 0));
    let loc = String(Location || '').trim().slice(0, 20) || null;
    let detailsJson = null;
    let rackNoSummary = '';

    if (rawDetails.length) {
      const details = rawDetails.map(d => ({
        Category: String(d.Category || '').trim().slice(0, 50),
        FabricName: String(d.FabricName || '').trim().slice(0, 80),
        PackageCount: Number(d.PackageCount) || 0,
        UnitWeight: Number(d.UnitWeight) || 0,
        Quantity: Number(d.Quantity) || 0,
        RackNo: String(d.RackNo || '').trim().slice(0, 50),
        Location: String(d.Location || '').trim().slice(0, 20),
        Spec: String(d.Spec || '').trim().slice(0, 80),
        Width: String(d.Width || '').trim().slice(0, 30),
        GramWeight: String(d.GramWeight || '').trim().slice(0, 30),
        Color: String(d.Color || '').trim().slice(0, 30),
        Density: String(d.Density || '').trim().slice(0, 30),
        Remark: String(d.Remark || '').trim().slice(0, 200),
        PieceNo: String(d.PieceNo || '').trim().slice(0, 50),
      })).filter(d => Object.values(d).some(v => v !== '' && v !== 0));
      if (!details.length) return res.status(400).json({ ok: false, message: '请至少填写一行入库明细' });
      const invalid = details.findIndex(d => !d.FabricName || !(d.Quantity > 0) || !(d.PackageCount > 0));
      if (invalid >= 0) return res.status(400).json({ ok: false, message: `第 ${invalid + 1} 行请填写布种、匹数和总数量` });
      const totalQuantity = details.reduce((sum, d) => sum + d.Quantity, 0);
      pieces = details.reduce((sum, d) => sum + d.PackageCount, 0);
      const derivedWeight = details.reduce((sum, d) => sum + d.UnitWeight * d.PackageCount, 0);
      if (unit === '米') meters = totalQuantity; else weightKg = totalQuantity;
      if (!(weightKg > 0)) weightKg = derivedWeight;
      fabricName = [...new Set(details.map(d => d.FabricName).filter(Boolean))].join('、').slice(0, 50);
      loc = details.map(d => d.Location).find(Boolean) || null;
      const rackNos = [...new Set(details.map(d => d.RackNo).filter(Boolean))];
      detailsJson = JSON.stringify(details);
      rackNoSummary = rackNos.join('、').slice(0, 200);
    } else {
      if (!fabricName) return res.status(400).json({ ok: false, message: '布种必填' });
      if (!(pieces > 0)) return res.status(400).json({ ok: false, message: '匹数必须大于 0' });
      if (!(meters > 0) && !(weightKg > 0)) return res.status(400).json({ ok: false, message: '米数与重量至少填写一项' });
    }
    // 入库单号：优先使用页面预生成单号；已被占用时自动顺延。
    const prefix = todayPrefix();
    const requestedBatchNo = String(body.BatchNo || '').trim();
    let batchNo = '';
    if (new RegExp(`^${prefix}\\d{4}$`).test(requestedBatchNo)) {
      const exists = await q('SELECT Id FROM GreyFabricBatch WHERE BatchNo=? LIMIT 1', [requestedBatchNo]);
      if (!exists.length) batchNo = requestedBatchNo;
    }
    if (!batchNo) batchNo = await nextGreyBatchNo(q);
    const r = await q(`INSERT INTO GreyFabricBatch
      (BatchNo,Source,InType,Origin,Driver,Unloader,Customer,FabricName,Meters,WeightKg,Pieces,Remark,Warehouse,Location,AccountSet,Salesman,Unit,DetailsJson)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [batchNo, Source || '来料加工', inType, Origin || null, Driver || null, Unloader || null, customer, fabricName,
        meters, weightKg, pieces, Remark || null, wh, loc, accountSet, salesman, unit, detailsJson]);
    const row = await getBatch(r.insertId, accountSet);
    const extra = row.InType !== '正常入库' ? `${row.InType} · ` : '';
    const detailCount = detailsJson ? JSON.parse(detailsJson).length : 0;
    await logAction(row.Id, '进厂登记', `${extra}${row.Customer} · ${row.FabricName} ${row.Pieces}匹；入库米数 ${row.Meters}米 / 入库重量 ${row.WeightKg}kg${detailCount ? ` · ${detailCount} 行明细` : ''}${row.Driver ? ` · 司机 ${row.Driver}` : ''}${row.Warehouse ? ` · 进仓 ${row.Warehouse}` : ''}${rackNoSummary ? ` · 架子号 ${rackNoSummary}` : ''}${row.Location ? ` · 库位 ${row.Location}` : ''}`, req.user.name);
    await createInventoryBill(q, '白胚入库', row.Id, req.user.name, { AccountSet: accountSet });
    res.json({ ok: true, data: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// IQC 检验登记
app.put('/api/grey-batches/:id/inspect', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessGreyBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该白胚批次' });
    }
    const { result: iqcResult, Inspector } = req.body;
    if (!['合格', '让步', '不合格'].includes(iqcResult)) return res.status(400).json({ ok: false, message: '检验结果不合法' });
    const r = await q(`UPDATE GreyFabricBatch
                       SET IqcStatus = ?, Inspector = ?, IqcTime = NOW()
                       WHERE Id = ? AND AccountSet = ?`, [iqcResult, Inspector || '检验员', req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '批次不存在' });
    const row = await getBatch(req.params.id, account);
    await logAction(Number(req.params.id), '检验', `IQC 结果：${iqcResult}${Inspector ? ' · 检验员 ' + Inspector : ''}`, req.user.name);
    res.json({ ok: true, data: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 编辑基础信息
app.put('/api/grey-batches/:id(\\d+)', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessGreyBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该白胚批次' });
    }
    const { InType, Origin, Driver, Unloader, Customer, FabricName, Meters, WeightKg, Pieces, Remark, Warehouse, Location, Salesman, Color, RackNo, Unit } = req.body;
    if (!Customer || !FabricName) return res.status(400).json({ ok: false, message: '客户与布种必填' });
    if (!(Number(Pieces) > 0)) return res.status(400).json({ ok: false, message: '匹数必须大于 0' });
    if (!Number(Meters) && !Number(WeightKg)) return res.status(400).json({ ok: false, message: '米数与重量至少填写一项' });
    if (InType && !GREY_IN_TYPES.includes(InType)) return res.status(400).json({ ok: false, message: '入库类型不合法' });
    const wh = String(Warehouse || '').trim() || null;
    if (wh && !(await warehouseNames()).includes(wh)) return res.status(400).json({ ok: false, message: '进仓仓库不合法' });
    const loc = String(Location || '').trim().slice(0, 20) || null;
    const current = (await q('SELECT DetailsJson FROM GreyFabricBatch WHERE Id = ? AND AccountSet = ?', [req.params.id, account]))[0];
    let oldDetail = {};
    try {
      const parsed = JSON.parse(current && current.DetailsJson || '[]');
      if (Array.isArray(parsed) && parsed.length) oldDetail = parsed[0] || {};
    } catch (e) {}
    const unit = Unit === '米' ? '米' : '公斤';
    const nextDetail = Object.assign({}, oldDetail, {
      FabricName: String(FabricName).trim().slice(0, 80),
      Color: String(Color || '').trim().slice(0, 30),
      PackageCount: Math.trunc(Number(Pieces)),
      Quantity: unit === '米' ? Number(Meters) || 0 : Number(WeightKg) || 0,
      RackNo: String(RackNo || '').trim().slice(0, 50),
      Location: loc || '',
      Remark: String(Remark || '').trim().slice(0, 200),
    });
    const detailsJson = JSON.stringify([nextDetail]);
    // 前端已移除「来源」字段：不再更新 Source，保留历史值
    const r = await q(`UPDATE GreyFabricBatch
                       SET InType=?, Origin=?, Driver=?, Unloader=?, Customer=?, FabricName=?, Meters=?, WeightKg=?, Pieces=?, Remark=?, Warehouse=COALESCE(?, Warehouse), Location=?, Salesman=?, Unit=?, DetailsJson=?
                       WHERE Id = ? AND AccountSet = ?`,
      [InType || '正常入库', Origin || null, Driver || null, Unloader || null, Customer, FabricName, Number(Meters) || 0, Number(WeightKg) || 0, Math.trunc(Number(Pieces)), Remark || null, wh, loc, String(Salesman || '').trim().slice(0, 50) || null, unit, detailsJson, req.params.id, account]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '批次不存在' });
    const row = await getBatch(req.params.id, account);
    await logAction(Number(req.params.id), '编辑', `修改基础信息：${Customer} · ${FabricName} ${Pieces}匹；入库米数 ${Meters}米 / 入库重量 ${WeightKg}kg${loc ? ` · 库位 ${loc}` : ''}`, req.user.name);
    res.json({ ok: true, data: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 出库（上机染色）
app.post('/api/grey-batches/:id(\\d+)/outbound', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    if (!(await canAccessGreyBatch(req.params.id, account, req.user))) {
      return res.status(403).json({ ok: false, message: '无权操作该白胚批次' });
    }
    const { ToTank, Operator, Remark } = req.body;
    if (!ToTank) return res.status(400).json({ ok: false, message: '请填写出库去向（缸号/车间）' });
    const row = await withTransaction(async tx => {
      const r = await tx(`UPDATE GreyFabricBatch SET Status='出库',ReservedOrderId=NULL,ReservedAt=NULL
                          WHERE Id=? AND Status='在库' AND ReservedOrderId IS NULL AND AccountSet=?`, [req.params.id, account]);
      if (!r.affectedRows) throw Object.assign(new Error('批次不存在、已出库或已被登记订单开卡占用'), { statusCode: 400 });
      const batch = (await tx(`SELECT Id,BatchNo,Source,Customer,FabricName,Meters,WeightKg,AccountSet FROM GreyFabricBatch WHERE Id=? AND AccountSet=?`, [req.params.id, account]))[0];
      await tx(`INSERT INTO DyeTask (BatchId,BatchNo,Customer,FabricName,Meters,WeightKg,TankNo,Stage,Status,Operator,AccountSet) VALUES (?,?,?,?,?,?,?,'待开机','进行中',?,?)`,
        [batch.Id,batch.BatchNo,batch.Customer,batch.FabricName,batch.Meters,batch.WeightKg,ToTank,Operator||req.user.name,account]);
      await tx(`INSERT INTO GreyFabricLog (BatchId,Action,Detail,Operator) VALUES (?,?,?,?)`,
        [batch.Id,'出库',`出库至 ${ToTank}${Operator ? ' · 经办 ' + Operator : ''}${Remark ? ' · ' + Remark : ''}（${batch.FabricName} ${batch.Meters}米）→ 已生成染色任务`,req.user.name]);
      await createInventoryBill(tx, '白胚出库', batch.Id, req.user.name, {
        Destination: ToTank, Operator: Operator || req.user.name, Remark, AccountSet: account,
      });
      return batch;
    });
    res.json({ ok: true, data: row });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
