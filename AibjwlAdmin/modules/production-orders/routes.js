// 智染云 ERP · API：登记订单 / 白坯开卡
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerProductionOrders(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { canViewPricing, decorateProductionOrder, getProductionOrder, operatorFgScope, operatorGreyScope, parseProductionProcesses, productionOrderForUser } = H;

// ---------- API：登记订单 / 白坯开卡 ----------
const PRODUCTION_PROCESS_OPTIONS = [
  '刷翻布', '翻布', '汽平', '坯定', '染色', '分支', '开幅', '烘干', '定型', '成定', '预缩',
  '丝光', '柔软', '防水', '抗菌', '抗起球', '检验', '验布', '打卷', '入库',
];
const PRODUCTION_ORDER_STATUSES = ['已登记', '已排卡', '生产中', '已完成', '已取消'];






function productionOrderScope(user, alias = 'o') {
  if (!user || user.role !== '操作员') return { sql: '', params: [] };
  const name = user.name || user.Name || '';
  return {
    sql: ` AND (${alias}.CreatedBy = ?
      OR EXISTS (SELECT 1 FROM ProductionWorkRecord pr WHERE pr.OrderId = ${alias}.Id AND pr.EmpName = ?)
      OR EXISTS (SELECT 1 FROM ProductionOrderMaterial pom
                 JOIN DyeTask dt ON dt.BatchId = pom.GreyBatchId
                 WHERE pom.OrderId = ${alias}.Id AND dt.Operator = ?))`,
    params: [name, name, name],
  };
}

async function canAccessProductionOrder(orderId, account, user) {
  if (!user || user.role !== '操作员') return true;
  const scope = productionOrderScope(user, 'o');
  const rows = await q(`SELECT o.Id FROM ProductionOrder o
    WHERE o.Id = ? AND o.AccountSet = ?${scope.sql} LIMIT 1`,
  [orderId, account, ...scope.params]);
  return rows.length > 0;
}





function buildProductionTracking(order, workRecords) {
  const trackingTime = value => {
    if (!value) return '';
    if (value instanceof Date) {
      const pad = n => String(n).padStart(2, '0');
      return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}`;
    }
    return String(value).replace('T', ' ').replace('Z', '').slice(0, 19);
  };
  const processes = parseProductionProcesses(order.ProcessJson);
  const records = Array.isArray(workRecords) ? workRecords : [];
  const completed = new Set(records.map(r => r.ProcessName));
  const currentIndex = processes.findIndex(name => !completed.has(name));
  const steps = processes.map((name, index) => ({
    name,
    state: completed.has(name) ? 'done' : index === currentIndex ? 'current' : 'pending',
    records: records.filter(r => r.ProcessName === name),
  }));
  const latest = records.slice().sort((a, b) =>
    String(a.RegisteredAt || '').localeCompare(String(b.RegisteredAt || '')) || Number(a.Id) - Number(b.Id)).pop();
  const lastActivityAt = latest ? trackingTime(latest.RegisteredAt)
    : trackingTime(order.CardPrintedAt || order.ScheduledAt || order.CreatedAt || '');
  const lastMs = lastActivityAt ? new Date(String(lastActivityAt).replace(' ', 'T')).getTime() : 0;
  const idleHours = lastMs > 0 ? Math.max(0, Math.floor((Date.now() - lastMs) / 3600000)) : 0;
  const finished = order.Status === '已完成';
  return Object.assign({}, order, {
    ScheduledAt: trackingTime(order.ScheduledAt),
    CardPrintedAt: trackingTime(order.CardPrintedAt),
    CreatedAt: trackingTime(order.CreatedAt),
    Processes: processes,
    ProcessSteps: steps,
    WorkRecords: records,
    CompletedProcessCount: completed.size,
    CurrentProcess: finished ? '已完成' : (processes[currentIndex] || (processes.length ? processes[processes.length - 1] : '未配置流程')),
    CompletedPieces: Number(latest && latest.CompletedPieces) || 0,
    LastActivityAt: lastActivityAt || '',
    IdleHours: idleHours,
    Stalled: !finished && order.Status !== '已取消' && idleHours >= 12,
  });
}

function decorateProductionProcessPreset(row) {
  if (!row) return null;
  return Object.assign({}, row, { Processes: parseProductionProcesses(row.ProcessesJson) });
}


app.get('/api/production-process-presets', auth, async (req, res) => {
  try {
    const rows = await q(`SELECT Id,ProductName,ProcessesJson,
        DATE_FORMAT(UpdatedAt,'%Y-%m-%d %H:%i') AS UpdatedAtText
      FROM ProductionProcessPreset WHERE AccountSet=? ORDER BY Id`, [req.accountSet]);
    res.json({
      ok: true,
      data: rows.map(decorateProductionProcessPreset),
      processOptions: PRODUCTION_PROCESS_OPTIONS,
    });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.put('/api/production-process-presets', notViewer, async (req, res) => {
  try {
    const productName = String(req.body && req.body.ProductName || '').trim().slice(0, 80);
    const processes = [...new Set(parseProductionProcesses(req.body && req.body.Processes))]
      .map(x => String(x).trim().slice(0, 30)).filter(Boolean).slice(0, 30);
    if (!productName) return res.status(400).json({ ok: false, message: '请填写加工品名' });
    if (!processes.length) return res.status(400).json({ ok: false, message: '请至少选择一个工艺' });
    await q(`INSERT INTO ProductionProcessPreset (ProductName,ProcessesJson,AccountSet)
      VALUES (?,?,?) ON DUPLICATE KEY UPDATE ProcessesJson=VALUES(ProcessesJson),UpdatedAt=NOW()`,
    [productName, JSON.stringify(processes), req.accountSet]);
    const row = (await q(`SELECT Id,ProductName,ProcessesJson,
        DATE_FORMAT(UpdatedAt,'%Y-%m-%d %H:%i') AS UpdatedAtText
      FROM ProductionProcessPreset WHERE AccountSet=? AND ProductName=?`, [req.accountSet, productName]))[0];
    res.json({ ok: true, data: decorateProductionProcessPreset(row) });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

app.delete('/api/production-process-presets/:id(\\d+)', notViewer, async (req, res) => {
  try {
    const r = await q('DELETE FROM ProductionProcessPreset WHERE Id=? AND AccountSet=?',
      [req.params.id, req.accountSet]);
    if (!r.affectedRows) return res.status(404).json({ ok: false, message: '工艺预设不存在' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});



app.get('/api/production-orders', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const keyword = String(req.query.keyword || '').trim();
    const status = String(req.query.status || '').trim();
    const customer = String(req.query.customer || '').trim();
    const excludeId = Number(req.query.excludeId) || 0;
    let where = 'WHERE o.AccountSet=?';
    const params = [account];
    const scope = productionOrderScope(req.user);
    where += scope.sql;
    params.push(...scope.params);
    if (keyword) {
      where += ' AND (o.OrderNo LIKE ? OR o.Customer LIKE ? OR o.ProductName LIKE ? OR o.OurColorNo LIKE ? OR o.CustomerColorNo LIKE ?)';
      const kw = '%' + keyword + '%';
      params.push(kw, kw, kw, kw, kw);
    }
    if (status) { where += ' AND o.Status=?'; params.push(status); }
    if (customer) { where += ' AND o.Customer=?'; params.push(customer); }
    if (excludeId) { where += ' AND o.Id<>?'; params.push(excludeId); }
    const rows = await q(`SELECT o.*,
        (SELECT COUNT(*) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS MaterialCount,
        (SELECT COALESCE(SUM(m.Meters),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedMeters,
        (SELECT COALESCE(SUM(m.WeightKg),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedWeight,
        (SELECT COALESCE(SUM(m.GreyPieces),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedPieces,
        DATE_FORMAT(o.ScheduledAt,'%Y-%m-%d %H:%i') AS ScheduledAtText,
        DATE_FORMAT(o.CardPrintedAt,'%Y-%m-%d %H:%i') AS CardPrintedAtText,
        DATE_FORMAT(o.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAtText
      FROM ProductionOrder o ${where}
      ORDER BY ${customer ? 'o.Id DESC' : "FIELD(o.Status,'已登记','已排卡','生产中','已完成','已取消'), o.Id DESC"}`, params);
    const data = rows.map(decorateProductionOrder);
    const presetScope = productionOrderScope(req.user);
    const paperTubePresets = await q(`SELECT TRIM(o.PaperTube) AS value, COUNT(*) AS count
      FROM ProductionOrder o
      WHERE o.AccountSet = ? AND o.PaperTube IS NOT NULL AND TRIM(o.PaperTube) <> ''${presetScope.sql}
      GROUP BY TRIM(o.PaperTube)
      ORDER BY count DESC, value ASC
      LIMIT 5`, [account, ...presetScope.params]);
    if (!canViewPricing(req.user)) {
      data.forEach(row => { delete row.UnitPrice; delete row.PackageFee; });
    }
    res.json({ ok: true, data, processOptions: PRODUCTION_PROCESS_OPTIONS, paperTubePresets });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-tracking', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const scope = productionOrderScope(req.user);
    const orderRows = await q(`SELECT o.Id, o.OrderNo, o.Customer, o.ProductName, o.Pieces, o.Quantity, o.Unit,
        o.ProcessJson, o.Status, o.CreatedBy,
        DATE_FORMAT(o.ScheduledAt,'%Y-%m-%d %H:%i') AS ScheduledAt,
        DATE_FORMAT(o.CardPrintedAt,'%Y-%m-%d %H:%i') AS CardPrintedAt,
        DATE_FORMAT(o.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt,
        DATE_FORMAT(activity.LastWorkAt,'%Y-%m-%d %H:%i:%s') AS LastWorkAt
      FROM ProductionOrder o
      LEFT JOIN (
        SELECT OrderId, MAX(RegisteredAt) AS LastWorkAt
        FROM ProductionWorkRecord GROUP BY OrderId
      ) activity ON activity.OrderId = o.Id
      WHERE o.AccountSet = ? AND o.Status NOT IN ('已取消','已完成')${scope.sql}
      ORDER BY COALESCE(activity.LastWorkAt, o.CardPrintedAt, o.ScheduledAt, o.CreatedAt) DESC
      LIMIT 30`, [account, ...scope.params]);
    const ids = orderRows.map(o => Number(o.Id)).filter(Boolean);
    const workRecords = ids.length ? await q(`SELECT r.Id, r.OrderId, r.OrderNo, r.EmployeeNo, r.EmpName, r.Dept,
        r.ProcessName, r.Quantity, r.CompletedPieces, r.Unit, r.Source, r.DeviceName,
        DATE_FORMAT(r.RegisteredAt,'%Y-%m-%d %H:%i:%s') AS RegisteredAt,
        DATE_FORMAT(r.RegisteredAt,'%m-%d %H:%i') AS RegisteredAtText
      FROM ProductionWorkRecord r
      WHERE r.OrderId IN (${ids.map(() => '?').join(',')}) AND r.AccountSet = ?
      ORDER BY r.RegisteredAt, r.Id`, [...ids, account]) : [];
    const orders = orderRows.map(order => buildProductionTracking(order,
      workRecords.filter(r => Number(r.OrderId) === Number(order.Id))));

    const greyScope = operatorGreyScope(req.user);
    const greyToday = (await q(`SELECT COUNT(*) AS Batches, COALESCE(SUM(g.Pieces),0) AS Pieces
      FROM GreyFabricBatch g
      WHERE g.AccountSet = ? AND g.Status <> '作废' AND DATE(g.CreatedAt) = CURDATE()${greyScope.sql}`,
    [account, ...greyScope.params]))[0] || {};
    const rolledToday = (await q(`SELECT COUNT(DISTINCT r.OrderId) AS n
      FROM ProductionWorkRecord r JOIN ProductionOrder o ON o.Id = r.OrderId
      WHERE r.AccountSet = ? AND DATE(r.RegisteredAt) = CURDATE()
        AND r.ProcessName IN ('打卷','打卷完成')${scope.sql}`, [account, ...scope.params]))[0] || {};
    const fgScope = operatorFgScope(req.user);
    const fgInToday = (await q(`SELECT COUNT(*) AS n FROM FgBatch f
      WHERE f.AccountSet = ? AND DATE(f.CreatedAt) = CURDATE()
        AND f.Status IN ('待入库','在库')${fgScope.sql}`, [account, ...fgScope.params]))[0] || {};
    const fgOutToday = (await q(`SELECT COUNT(*) AS n FROM FgBatch f
      WHERE f.AccountSet = ? AND f.Status = '已出库' AND f.ShipDate = CURDATE()${fgScope.sql}`,
    [account, ...fgScope.params]))[0] || {};
    res.json({ ok: true, data: {
      summary: {
        GreyInToday: Number(greyToday.Batches || 0),
        GreyInTodayPieces: Number(greyToday.Pieces || 0),
        InProgressOrders: orders.length,
        RolledToday: Number(rolledToday.n || 0),
        FgInToday: Number(fgInToday.n || 0),
        FgOutToday: Number(fgOutToday.n || 0),
      },
      orders,
    } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-tracking/:id(\\d+)', auth, async (req, res) => {
  try {
    if (!(await canAccessProductionOrder(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权查看该订单' });
    }
    const data = await getProductionOrder(req.params.id, req.accountSet);
    if (!data) return res.status(404).json({ ok: false, message: '登记订单不存在' });
    const safeOrder = productionOrderForUser(data, req.user).order;
    const records = await q(`SELECT r.Id, r.OrderId, r.OrderNo, r.EmployeeNo, r.EmpName, r.Dept,
        r.ProcessName, r.Quantity, r.CompletedPieces, r.Unit, r.Source, r.DeviceName,
        DATE_FORMAT(r.RegisteredAt,'%Y-%m-%d %H:%i:%s') AS RegisteredAt,
        DATE_FORMAT(r.RegisteredAt,'%m-%d %H:%i') AS RegisteredAtText
      FROM ProductionWorkRecord r WHERE r.OrderId = ? AND r.AccountSet = ?
      ORDER BY r.RegisteredAt, r.Id`, [req.params.id, req.accountSet]);
    res.json({ ok: true, data: {
      order: buildProductionTracking(safeOrder, records),
      materials: data.materials,
      events: data.events,
    } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-orders/grey-stock', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const orderId = Number(req.query.orderId) || 0;
    const customer = String(req.query.customer || '').trim();
    const keyword = String(req.query.keyword || '').trim();
    const params = [account];
    let where;
    if (customer) {
      where = `WHERE g.AccountSet=? AND ((g.Status='在库' AND g.ReservedOrderId IS NULL AND g.Customer=?)
                ${orderId ? `OR (g.Status='已排卡' AND g.ReservedOrderId=?)` : ''})`;
      params.push(customer);
      if (orderId) params.push(orderId);
    } else if (orderId) {
      where = `WHERE g.AccountSet=? AND ((g.Status='在库' AND g.ReservedOrderId IS NULL)
                OR (g.Status='已排卡' AND g.ReservedOrderId=?))`;
      params.push(orderId);
    } else {
      where = `WHERE g.AccountSet=? AND g.Status='在库' AND g.ReservedOrderId IS NULL`;
    }
    const scope = operatorGreyScope(req.user, 'g');
    where += scope.sql;
    params.push(...scope.params);
    if (keyword) {
      where += ` AND (g.BatchNo LIKE ? OR g.Customer LIKE ? OR g.FabricName LIKE ? OR g.Warehouse LIKE ? OR g.Location LIKE ? OR g.Remark LIKE ?)`;
      const kw = '%' + keyword + '%';
      params.push(kw, kw, kw, kw, kw, kw);
    }
    const rows = await q(`SELECT g.Id,g.BatchNo,g.Customer,g.FabricName,g.Meters,g.WeightKg,g.Pieces,g.Unit,g.IqcStatus,
                                 g.Warehouse,g.Location,g.Remark,g.Status,g.ReservedOrderId,
                                 o.OrderNo AS ReservedOrderNo,
                                 DATE_FORMAT(g.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
                          FROM GreyFabricBatch g
                          LEFT JOIN ProductionOrder o ON o.Id=g.ReservedOrderId
                          ${where}
                          ORDER BY g.Id DESC`, params);
    res.json({ ok: true, data: rows });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-orders/:id(\\d+)', auth, async (req, res) => {
  try {
    if (!(await canAccessProductionOrder(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权查看该订单' });
    }
    const data = await getProductionOrder(req.params.id, req.accountSet);
    if (!data) return res.status(404).json({ ok: false, message: '登记订单不存在' });
    res.json({ ok: true, data: productionOrderForUser(data, req.user) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-orders/:id(\\d+)/execution-context', auth, async (req, res) => {
  try {
    if (!(await canAccessProductionOrder(req.params.id, req.accountSet, req.user))) {
      return res.status(403).json({ ok: false, message: '无权查看该订单' });
    }
    const data = await getProductionOrder(req.params.id, req.accountSet);
    if (!data) return res.status(404).json({ ok: false, message: '登记订单不存在' });
    // 后续工艺执行 / 报工 / 进度 / 出入库联动统一从这里读取订单及开卡用料快照。
    res.json({ ok: true, data: Object.assign({}, productionOrderForUser(data, req.user), {
      capabilities: { processExecution: false, workReporting: false, progressTracking: false, inventoryLinkage: false },
    }) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

};
