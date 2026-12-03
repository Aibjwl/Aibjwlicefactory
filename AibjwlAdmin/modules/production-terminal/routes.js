// 智染云 ERP · API：流程卡工序登记
// 由 routes/business.js 按业务域拆分而来；挂载顺序见 routes/business/index.js

module.exports = function registerProductionTerminal(app, ctx, H) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const { PRODUCTION_DETAIL_PROCESSES, canViewPricing, cleanProductionCode, deviceAuth, getProductionOrder, nextProductionOrderNo, parseProductionProcesses, productionOrderForUser } = H;

// ---------- API：流程卡工序登记 ----------
// 刷卡终端使用设备密钥；ERP 汇总接口继续使用登录会话。
// ---------- API：打卷终端（设备密钥，写入现有 FgBatch 细码单） ----------
function parseRollsJson(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}

app.get('/api/rolling/context', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const tankNo = String(req.query.tankNo || '').trim().slice(0, 30);
    if (!tankNo) return res.status(400).json({ ok: false, message: '请扫描或输入缸号' });
    const rows = await q(`SELECT Id, BatchNo, TankNo, Customer, FabricName, Color, Meters, WeightKg, Grade, Status, RollsJson
      FROM FgBatch WHERE TankNo = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 1`, [tankNo, '01生产厂']);
    if (!rows.length) return res.status(404).json({ ok: false, message: '未找到缸号 ' + tankNo + ' 对应的成品批' });
    const batch = rows[0];
    // 同缸号最近的染缸任务操作员，作为标签设置里的「人员」
    let operator = '';
    try {
      const tasks = await q(`SELECT Operator FROM DyeTask WHERE TankNo = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 1`, [tankNo, '01生产厂']);
      operator = String(tasks[0] && tasks[0].Operator || '');
    } catch (e) {}
    res.json({ ok: true, data: {
      batch: { Id: batch.Id, BatchNo: batch.BatchNo, TankNo: batch.TankNo, Customer: batch.Customer,
        FabricName: batch.FabricName, Color: batch.Color, Meters: batch.Meters, WeightKg: batch.WeightKg,
        Grade: batch.Grade, Status: batch.Status, Operator: operator },
      rolls: parseRollsJson(batch.RollsJson),
    } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/rolling/rolls', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const tankNo = String(req.query.tankNo || '').trim().slice(0, 30);
    if (!tankNo) return res.status(400).json({ ok: false, message: '请扫描或输入缸号' });
    const rows = await q(`SELECT Id, RollsJson, Meters, WeightKg FROM FgBatch
      WHERE TankNo = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 1`, [tankNo, '01生产厂']);
    if (!rows.length) return res.status(404).json({ ok: false, message: '未找到缸号 ' + tankNo + ' 对应的成品批' });
    res.json({ ok: true, data: { rolls: parseRollsJson(rows[0].RollsJson), meters: rows[0].Meters, weight: rows[0].WeightKg } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

// 追加一卷到细码单，并同步汇总米数/重量；单次只加一卷，避免整单覆盖
app.post('/api/rolling/rolls', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const body = req.body || {};
    const tankNo = String(body.tankNo || '').trim().slice(0, 30);
    const no = String(body.no || '').trim().slice(0, 30);
    const meters = Number(body.meters);
    const weight = Number(body.weight);
    const grade = String(body.grade || '一等品').trim().slice(0, 20) || '一等品';
    if (!tankNo) return res.status(400).json({ ok: false, message: '缺少缸号' });
    if (!no) return res.status(400).json({ ok: false, message: '请填写卷号' });
    if (!Number.isFinite(meters) || meters <= 0) return res.status(400).json({ ok: false, message: '米数必须是正数' });
    if (!Number.isFinite(weight) || weight <= 0) return res.status(400).json({ ok: false, message: '重量必须是正数' });
    const rows = await q(`SELECT Id, BatchNo, Meters, WeightKg, RollsJson, Status FROM FgBatch
      WHERE TankNo = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 1`, [tankNo, '01生产厂']);
    if (!rows.length) return res.status(404).json({ ok: false, message: '未找到缸号 ' + tankNo + ' 对应的成品批' });
    const batch = rows[0];
    if (batch.Status === '已出库') return res.status(400).json({ ok: false, message: '成品批次已出库，不能继续打卷' });
    const rolls = parseRollsJson(batch.RollsJson);
    if (rolls.length >= 30) return res.status(400).json({ ok: false, message: '细码单最多 30 卷' });
    if (rolls.some(r => String(r.no) === no)) return res.status(400).json({ ok: false, message: '卷号 ' + no + ' 已存在' });
    const roll = { seq: rolls.length + 1, no, meters: Number(meters.toFixed(2)), weight: Number(weight.toFixed(2)), grade };
    rolls.push(roll);
    const totalMeters = rolls.reduce((sum, r) => sum + (Number(r.meters) || 0), 0);
    const totalWeight = rolls.reduce((sum, r) => sum + (Number(r.weight) || 0), 0);
    await q(`UPDATE FgBatch SET RollsJson = ?, Meters = ?, WeightKg = ? WHERE Id = ? AND AccountSet = ?`,
      [JSON.stringify(rolls), Number(totalMeters.toFixed(2)), Number(totalWeight.toFixed(2)), batch.Id, '01生产厂']);
    res.json({ ok: true, data: { roll, rolls, meters: Number(totalMeters.toFixed(2)), weight: Number(totalWeight.toFixed(2)) } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-work/support-info', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const rows = await q("SELECT V FROM Config WHERE K = 'SYS_INFO' LIMIT 1");
    let phone = '';
    try { phone = String(JSON.parse(rows[0] && rows[0].V || '{}').phone || '').trim().slice(0, 40); } catch (e) {}
    res.json({ ok: true, data: { phone } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-work/employee', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const employeeNo = cleanProductionCode(req.query.employeeNo, 12);
    if (!employeeNo) return res.status(400).json({ ok: false, message: '请输入员工工号' });
    const employee = (await q(`SELECT Id, Name, Dept, EmployeeNo, Status FROM Employee WHERE EmployeeNo = ? LIMIT 1`, [employeeNo]))[0];
    if (!employee) return res.status(404).json({ ok: false, message: '未找到工号 ' + employeeNo });
    if (employee.Status !== '在职') return res.status(400).json({ ok: false, message: '该员工不是在职状态' });
    res.json({ ok: true, data: { employee } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.get('/api/production-work/context', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const orderNo = cleanProductionCode(req.query.orderNo, 30);
    if (!orderNo) return res.status(400).json({ ok: false, message: '请扫描流程卡缸号' });
    const order = (await q(`SELECT Id, OrderNo, Customer, ProductName, OurColorNo, Pieces, Quantity, Unit, ProcessJson, Status, AccountSet
                            FROM ProductionOrder WHERE OrderNo = ? LIMIT 1`, [orderNo]))[0];
    if (!order) return res.status(404).json({ ok: false, message: '未找到缸号 ' + orderNo });
    if (order.Status === '已取消') return res.status(400).json({ ok: false, message: '该缸号已作废' });
    const processes = parseProductionProcesses(order.ProcessJson);
    if (!processes.length) return res.status(400).json({ ok: false, message: '该订单未配置生产流程' });
    const orderRecords = await q(`SELECT r.Id, r.EmployeeNo, r.EmpName, r.ProcessName, r.Quantity, r.CompletedPieces, r.Unit,
        r.CarNo, r.WeightKg, r.ProcessCompleted,
        DATE_FORMAT(r.RegisteredAt,'%m-%d %H:%i') AS RegisteredAtText
      FROM ProductionWorkRecord r WHERE r.OrderId = ? AND r.AccountSet = ?
      ORDER BY r.RegisteredAt DESC, r.Id DESC LIMIT 50`, [order.Id, order.AccountSet]);
    const orderCompletedProcesses = (await q(`SELECT DISTINCT ProcessName FROM ProductionWorkRecord
      WHERE OrderId = ? AND AccountSet = ? AND ProcessCompleted = 1`, [order.Id, order.AccountSet]))
      .map(r => r.ProcessName);

    let employee = null;
    let completedProcesses = [];
    const employeeNo = cleanProductionCode(req.query.employeeNo, 12);
    if (employeeNo) {
      employee = (await q(`SELECT Id, Name, Dept, EmployeeNo, Status FROM Employee WHERE EmployeeNo = ? LIMIT 1`, [employeeNo]))[0];
      if (!employee) return res.status(404).json({ ok: false, message: '未找到工号 ' + employeeNo });
      if (employee.Status !== '在职') return res.status(400).json({ ok: false, message: '该员工不是在职状态' });
      completedProcesses = (await q(`SELECT DISTINCT ProcessName FROM ProductionWorkRecord
                                     WHERE OrderId = ? AND EmployeeId = ? AND AccountSet = ? AND ProcessCompleted = 1`,
      [order.Id, employee.Id, order.AccountSet]))
        .map(r => r.ProcessName);
    }
    res.json({ ok: true, data: { order, processes, employee, completedProcesses, orderCompletedProcesses, orderRecords } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.post('/api/production-work/records', async (req, res) => {
  try {
    if (!(await deviceAuth(req))) return res.status(401).json({ ok: false, message: '设备密钥错误' });
    const body = req.body || {};
    const orderNo = cleanProductionCode(body.orderNo, 30);
    const employeeNo = cleanProductionCode(body.employeeNo, 12);
    const processName = String(body.processName || '').trim().slice(0, 30);
    if (!orderNo || !employeeNo || !processName) {
      return res.status(400).json({ ok: false, message: '缸号、员工工号和流程不能为空' });
    }
    const order = (await q(`SELECT Id, OrderNo, Customer, ProductName, OurColorNo, Pieces, Quantity, Unit, ProcessJson, Status, AccountSet
                            FROM ProductionOrder WHERE OrderNo = ? LIMIT 1`, [orderNo]))[0];
    if (!order) return res.status(404).json({ ok: false, message: '未找到缸号 ' + orderNo });
    if (order.Status === '已取消') return res.status(400).json({ ok: false, message: '该缸号已作废' });
    const processes = parseProductionProcesses(order.ProcessJson);
    if (!processes.includes(processName)) {
      return res.status(400).json({ ok: false, message: '该流程不属于当前缸号' });
    }
    const requestedIndex = processes.indexOf(processName);
    if (requestedIndex > 0) {
      const completedFlowRows = await q(`SELECT DISTINCT ProcessName FROM ProductionWorkRecord
        WHERE OrderId = ? AND AccountSet = ? AND ProcessCompleted = 1`,
      [order.Id, order.AccountSet]);
      const completedFlow = new Set(completedFlowRows.map(row => row.ProcessName));
      const missing = processes.slice(0, requestedIndex).filter(name => !completedFlow.has(name));
      if (missing.length) {
        return res.status(409).json({ ok: false, message: `工艺不可跨顺序，请先完成：${missing.join('、')}` });
      }
    }
    const employee = (await q(`SELECT Id, Name, Dept, EmployeeNo, Status FROM Employee WHERE EmployeeNo = ? LIMIT 1`, [employeeNo]))[0];
    if (!employee) return res.status(404).json({ ok: false, message: '未找到工号 ' + employeeNo });
    if (employee.Status !== '在职') return res.status(400).json({ ok: false, message: '该员工不是在职状态' });
    const reportedPieces = Number(body.completedPieces ?? body.pieces ?? body.Pieces ?? order.Pieces);
    const completedPieces = Math.max(0, Math.min(Number(order.Pieces) || 0,
      Number.isFinite(reportedPieces) ? Math.trunc(reportedPieces) : (Number(order.Pieces) || 0)));
    const detailProcess = PRODUCTION_DETAIL_PROCESSES.has(processName);
    const carNo = String(body.carNo ?? body.CarNo ?? '').trim().slice(0, 30);
    const weightKg = Number(body.weightKg ?? body.WeightKg);
    if (detailProcess) {
      if (!carNo) return res.status(400).json({ ok: false, message: '刷翻布/翻布必须填写车号' });
      if (!Number.isFinite(weightKg) || weightKg <= 0) {
        return res.status(400).json({ ok: false, message: '刷翻布/翻布必须填写大于 0 的重量' });
      }
    }
    const finishProcess = detailProcess ? body.finishProcess === true : true;
    const completedFlow = await q(`SELECT Id FROM ProductionWorkRecord
      WHERE OrderId = ? AND EmployeeId = ? AND ProcessName = ? AND AccountSet = ? AND ProcessCompleted = 1 LIMIT 1`,
    [order.Id, employee.Id, processName, order.AccountSet]);
    if (detailProcess && completedFlow.length) {
      return res.status(409).json({ ok: false, message: '该员工的此工艺已完成' });
    }
    const duplicate = detailProcess
      ? await q(`SELECT Id FROM ProductionWorkRecord
          WHERE OrderId = ? AND EmployeeId = ? AND ProcessName = ? AND CarNo = ? AND AccountSet = ? LIMIT 1`,
        [order.Id, employee.Id, processName, carNo, order.AccountSet])
      : await q(`SELECT Id FROM ProductionWorkRecord
          WHERE OrderId = ? AND EmployeeId = ? AND ProcessName = ? AND AccountSet = ? LIMIT 1`,
        [order.Id, employee.Id, processName, order.AccountSet]);
    const repeatRecordId = detailProcess && finishProcess && duplicate[0] ? duplicate[0].Id : 0;
    if (duplicate.length && !repeatRecordId) {
      return res.status(409).json({
        ok: false,
        message: detailProcess ? `车号 ${carNo} 已登记，不能重复` : '该员工已登记此缸号的这个流程',
      });
    }

    let deviceName = '';
    try { deviceName = decodeURIComponent(String(req.headers['x-device-name'] || '')).trim(); }
    catch (e) { deviceName = String(req.headers['x-device-name'] || '').trim(); }
    deviceName = deviceName.slice(0, 80) || null;
    const result = await withTransaction(async tx => {
      let recordId = repeatRecordId;
      if (recordId) {
        await tx(`UPDATE ProductionWorkRecord SET WeightKg = ?, ProcessCompleted = 1
          WHERE Id = ? AND AccountSet = ? AND ProcessCompleted = 0`,
        [weightKg, recordId, order.AccountSet]);
      } else {
        const inserted = await tx(`INSERT INTO ProductionWorkRecord
          (OrderId, OrderNo, EmployeeId, EmployeeNo, EmpName, Dept, ProcessName, Quantity, CompletedPieces, Unit, Source, DeviceName, CarNo, WeightKg, ProcessCompleted, AccountSet)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [order.Id, order.OrderNo, employee.Id, employee.EmployeeNo, employee.Name, employee.Dept || null,
          processName, Number(order.Quantity) || 0, completedPieces, String(order.Unit || '米').slice(0, 10),
          '刷卡终端', deviceName, carNo, detailProcess ? weightKg : 0, finishProcess ? 1 : 0, order.AccountSet]);
        recordId = inserted.insertId;
      }
      if (detailProcess && finishProcess) {
        await tx(`UPDATE ProductionWorkRecord SET ProcessCompleted = 1
          WHERE OrderId = ? AND EmployeeId = ? AND ProcessName = ? AND AccountSet = ?`,
        [order.Id, employee.Id, processName, order.AccountSet]);
      }
      const detailText = detailProcess ? `；车号 ${carNo}；重量 ${weightKg.toFixed(2)} kg` : '';
      await tx(`INSERT INTO ProductionOrderEvent (OrderId, Action, Detail, Operator, AccountSet) VALUES (?,?,?,?,?)`,
        [order.Id, '工序登记', `${employee.Name}（${employee.EmployeeNo}）${finishProcess ? '完成流程' : '登记流程'}：${processName}${detailText}`, employee.Name, order.AccountSet]);
      if (order.Status === '已排卡') {
        await tx(`UPDATE ProductionOrder SET Status='生产中' WHERE Id=? AND AccountSet=? AND Status='已排卡'`,
          [order.Id, order.AccountSet]);
      }

      const completedRows = await tx(`SELECT DISTINCT ProcessName FROM ProductionWorkRecord
        WHERE OrderId = ? AND AccountSet = ? AND ProcessCompleted = 1`, [order.Id, order.AccountSet]);
      const completed = new Set(completedRows.map(row => row.ProcessName));
      const allCompleted = processes.every(name => completed.has(name));
      if (!allCompleted) return { recordId, finishedPending: false, fgBatch: null };

      let fgBatch = (await tx(`SELECT * FROM FgBatch WHERE TankNo = ? AND AccountSet = ? ORDER BY Id DESC LIMIT 1`, [order.OrderNo, order.AccountSet]))[0] || null;
      if (!fgBatch) {
        const material = (await tx(`SELECT COALESCE(SUM(Meters),0) AS Meters, COALESCE(SUM(WeightKg),0) AS WeightKg
                                    FROM ProductionOrderMaterial WHERE OrderId = ? AND AccountSet = ?`, [order.Id, order.AccountSet]))[0] || {};
        const meters = Number(material.Meters) > 0 ? Number(material.Meters) : (Number(order.Quantity) || 0);
        const weightKg = Number(material.WeightKg) || 0;
        const batchNo = ('FG-' + order.OrderNo).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 30);
        const inserted = await tx(`INSERT INTO FgBatch
          (TankNo, BatchNo, Customer, FabricName, Color, Meters, WeightKg, Grade, Status, AccountSet)
          VALUES (?,?,?,?,?,?,?,'待检','待入库',?)`,
        [order.OrderNo, batchNo, order.Customer, String(order.ProductName || '').slice(0, 50),
          String(order.OurColorNo || '').slice(0, 30), meters, weightKg, order.AccountSet]);
        fgBatch = (await tx('SELECT * FROM FgBatch WHERE Id = ? AND AccountSet = ?', [inserted.insertId, order.AccountSet]))[0];
        await tx(`INSERT INTO ProductionOrderEvent (OrderId, Action, Detail, Operator, AccountSet) VALUES (?,?,?,?,?)`,
          [order.Id, '成品待入库', `全部流程已完成，生成成品 ${batchNo}，等待检验入库`, employee.Name, order.AccountSet]);
      }
      await tx(`UPDATE ProductionOrder SET Status='已完成' WHERE Id=? AND AccountSet=? AND Status<>'已取消'`, [order.Id, order.AccountSet]);
      return { recordId, finishedPending: true, fgBatch };
    });
    const record = (await q(`SELECT r.*, DATE_FORMAT(r.RegisteredAt,'%Y-%m-%d %H:%i:%s') AS RegisteredAtText
                             FROM ProductionWorkRecord r WHERE r.Id = ? AND r.AccountSet = ?`, [result.recordId, order.AccountSet]))[0];
    record.FinishedPending = result.finishedPending;
    record.FgBatchNo = result.fgBatch && result.fgBatch.BatchNo || '';
    res.json({ ok: true, data: record });
  } catch (e) {
    if (e && e.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ ok: false, message: '该员工已登记此缸号的这个流程' });
    }
    res.status(500).json({ ok: false, message: e.message });
  }
});

app.get('/api/production-work/records', auth, async (req, res) => {
  try {
    const account = req.accountSet;
    const month = /^\d{4}-\d{2}$/.test(String(req.query.month || ''))
      ? String(req.query.month) : new Date().toISOString().slice(0, 7);
    const keyword = String(req.query.keyword || '').trim();
    let where = `WHERE r.AccountSet = ? AND DATE_FORMAT(r.RegisteredAt,'%Y-%m') = ?`;
    const params = [account, month];
    if (keyword) {
      where += ` AND (r.OrderNo LIKE ? OR r.EmployeeNo LIKE ? OR r.EmpName LIKE ? OR r.ProcessName LIKE ? OR r.CarNo LIKE ?)`;
      const like = '%' + keyword + '%';
      params.push(like, like, like, like, like);
    }
    if (req.user.role === '操作员') {
      where += ' AND r.EmpName = ?';
      params.push(req.user.name);
    }
    const records = await q(`SELECT r.Id, r.OrderId, r.OrderNo, r.EmployeeId, r.EmployeeNo, r.EmpName, r.Dept,
        r.ProcessName, r.Quantity, r.CompletedPieces, r.Unit, r.Source, r.DeviceName, r.CarNo, r.WeightKg, r.ProcessCompleted,
        DATE_FORMAT(r.RegisteredAt,'%Y-%m-%d %H:%i:%s') AS RegisteredAtText
      FROM ProductionWorkRecord r ${where}
      ORDER BY r.RegisteredAt DESC, r.Id DESC LIMIT 1000`, params);
    const summary = await q(`SELECT r.EmployeeId, r.EmployeeNo, r.EmpName, r.Dept, r.ProcessName,
        COUNT(*) AS RecordCount, SUM(r.Quantity) AS TotalQuantity, MAX(r.CompletedPieces) AS CompletedPieces,
        SUM(r.WeightKg) AS TotalWeightKg, MAX(r.Unit) AS Unit
      FROM ProductionWorkRecord r ${where}
      GROUP BY r.EmployeeId, r.EmployeeNo, r.EmpName, r.Dept, r.ProcessName
      ORDER BY r.EmpName, r.ProcessName`, params);
    res.json({ ok: true, data: {
      month,
      records,
      summary,
      stats: {
        recordCount: records.length,
        employeeCount: new Set(records.map(r => r.EmployeeId)).size,
        processCount: new Set(records.map(r => r.ProcessName)).size,
        quantity: records.reduce((sum, r) => sum + Number(r.Quantity || 0), 0),
      },
    } });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

function normalizeGreyBatchIds(value) {
  return Array.isArray(value)
    ? [...new Set(value.map(Number).filter(Number.isInteger).filter(id => id > 0))]
    : [];
}

async function loadSelectedGreyBatches(tx, ids, account, customer, orderId, allowMixedProducts = false) {
  const placeholders = ids.map(() => '?').join(',');
  const batches = await tx(
    `SELECT * FROM GreyFabricBatch WHERE Id IN (${placeholders}) AND AccountSet=? FOR UPDATE`,
    [...ids, account],
  );
  if (batches.length !== ids.length) {
    throw Object.assign(new Error('部分白胚批次不存在'), { statusCode: 400 });
  }
  const invalid = batches.filter(b => {
    const reservedByOrder = orderId && b.Status === '已排卡' && Number(b.ReservedOrderId) === Number(orderId);
    return !((b.Status === '在库' && !b.ReservedOrderId) || reservedByOrder)
      || b.Customer !== customer;
  });
  if (invalid.length) {
    throw Object.assign(new Error('以下白胚不可用于该客户订单：' + invalid
      .map(b => `${b.BatchNo}（${b.Customer || '无客户'} / ${b.Status}）`)
      .join('、')), { statusCode: 400 });
  }
  const missingProduct = batches.filter(b => !String(b.FabricName || '').trim());
  if (missingProduct.length) {
    throw Object.assign(new Error('以下白胚缺少布种，请先补全白胚入库信息：' + missingProduct.map(b => b.BatchNo).join('、')), { statusCode: 400 });
  }
  const productNames = [...new Set(batches.map(b => String(b.FabricName).trim()))];
  if (!allowMixedProducts && productNames.length > 1) {
    throw Object.assign(new Error('所选白胚的布种不一致，请按布种分开登记订单'), { statusCode: 400 });
  }
  return { batches, productName: productNames.length === 1 ? productNames[0] : null };
}

function validateOutPieces(value, batches) {
  const outPieces = Math.trunc(Number(value) || 0);
  if (outPieces <= 0) {
    throw Object.assign(new Error('请填写出库匹数，且必须大于 0'), { statusCode: 400 });
  }
  const availablePieces = batches.reduce((sum, batch) => sum + (Number(batch.Pieces) || 0), 0);
  if (availablePieces <= 0) {
    throw Object.assign(new Error('所选白胚未登记入库匹数，请先在白胚入库中补录匹数'), { statusCode: 400 });
  }
  if (outPieces > availablePieces) {
    throw Object.assign(new Error(`出库匹数 ${outPieces} 超过所选白胚入库匹数 ${availablePieces}`), { statusCode: 400 });
  }
  return outPieces;
}

function deriveOrderQuantity(batches, outPieces) {
  const meters = batches.reduce((sum, batch) => sum + (Number(batch.Meters) || 0), 0);
  if (meters > 0) return { quantity: meters, unit: '米' };
  const weightKg = batches.reduce((sum, batch) => sum + (Number(batch.WeightKg) || 0), 0);
  if (weightKg > 0) return { quantity: weightKg, unit: '公斤' };
  return { quantity: Number(outPieces) || 0, unit: '匹' };
}

async function saveOrderGreyMaterials(tx, orderId, batches, account) {
  const ids = batches.map(b => b.Id);
  const placeholders = ids.map(() => '?').join(',');
  await tx(
    `UPDATE GreyFabricBatch SET Status='在库',ReservedOrderId=NULL,ReservedAt=NULL
     WHERE ReservedOrderId=? AND Status='已排卡' AND AccountSet=? AND Id NOT IN (${placeholders})`,
    [orderId, account, ...ids],
  );
  await tx('DELETE FROM ProductionOrderMaterial WHERE OrderId=? AND AccountSet=?', [orderId, account]);
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i];
    await tx(`UPDATE GreyFabricBatch SET Status='已排卡',ReservedOrderId=?,ReservedAt=NOW()
              WHERE Id=? AND AccountSet=?`, [orderId, b.Id, account]);
    await tx(`INSERT INTO ProductionOrderMaterial
      (OrderId,GreyBatchId,BatchNo,Customer,FabricName,Meters,WeightKg,GreyPieces,IqcStatus,Warehouse,Location,SortOrder,AccountSet)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      orderId, b.Id, b.BatchNo, b.Customer, b.FabricName, b.Meters, b.WeightKg, b.Pieces,
      b.IqcStatus, b.Warehouse, b.Location, i, account,
    ]);
  }
}

app.post('/api/production-orders', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const f = req.body || {};
    if (!String(f.Customer || '').trim()) return res.status(400).json({ ok: false, message: '请先选择客户' });
    if (!String(f.ProductName || '').trim()) return res.status(400).json({ ok: false, message: '客户加工品名必填' });
    if (!(Number(f.Quantity) > 0)) return res.status(400).json({ ok: false, message: '订单数量必须大于 0' });
    const processes = parseProductionProcesses(f.Processes);
    const created = await withTransaction(async tx => {
      const orderNo = await nextProductionOrderNo();
      const r = await tx(`INSERT INTO ProductionOrder
        (OrderNo,Customer,ProductName,OurColorNo,CustomerColorNo,FinishedWidth,FinishedGramWeight,Pieces,Quantity,Unit,
         UnitPrice,PackageFee,ProcessJson,ProcessRequirements,GreyGramWeight,PaperTube,ShrinkMethod,AdditionalRequirements,
         Status,Remark,CreatedBy,AccountSet)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'已登记',?,?,?)`, [
        orderNo, String(f.Customer).trim(), String(f.ProductName).trim(), f.OurColorNo || null, f.CustomerColorNo || null,
        f.FinishedWidth || null, f.FinishedGramWeight || null, Math.max(0, Number(f.Pieces) || 0),
        Number(f.Quantity) || 0, String(f.Unit || '米').slice(0, 10),
        canViewPricing(req.user) ? Number(f.UnitPrice) || 0 : 0,
        canViewPricing(req.user) ? Number(f.PackageFee) || 0 : 0, JSON.stringify(processes), f.ProcessRequirements || null,
        f.GreyGramWeight || null, f.PaperTube || null, f.ShrinkMethod || null,
        f.AdditionalRequirements || null, f.Remark || null, req.user.name || null, account,
      ]);
      await tx(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`,
        [r.insertId, '订单登记', `登记订单 ${orderNo} · ${f.Customer} · ${f.ProductName}`, req.user.name || null, account]);
      return r.insertId;
    });
    res.json({ ok: true, data: productionOrderForUser(await getProductionOrder(created, account), req.user) });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

// 订单登记：所选白胚必须属于当前客户，订单品名直接引用白胚布种，并同步锁定白胚。
app.post('/api/production-orders/batch', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const f = req.body || {};
    const customer = String(f.Customer || '').trim();
    if (!customer) return res.status(400).json({ ok: false, message: '请先选择客户' });
    const rawRows = Array.isArray(f.Rows) ? f.Rows : [];
    const rows = rawRows.filter(r => r && Object.values(r).some(v => v !== '' && v != null));
    if (!rows.length) return res.status(400).json({ ok: false, message: '请至少填写一行订单' });
    const greyBatchIds = normalizeGreyBatchIds(f.GreyBatchIds);
    if (!greyBatchIds.length) return res.status(400).json({ ok: false, message: '请先选择该客户的白胚' });
    const sharedTemplate = rows.length === 1 && greyBatchIds.length > 1;
    if (!sharedTemplate && rows.length !== greyBatchIds.length) {
      return res.status(400).json({ ok: false, message: '订单明细行数必须与所选白胚数量一致' });
    }
    const created = await withTransaction(async tx => {
      const selected = await loadSelectedGreyBatches(tx, greyBatchIds, account, customer, 0, true);
      const batchById = new Map(selected.batches.map(batch => [Number(batch.Id), batch]));
      const createdIds = [];
      for (let i = 0; i < greyBatchIds.length; i++) {
        const batch = batchById.get(Number(greyBatchIds[i]));
        const r = sharedTemplate ? rows[0] : rows[i];
        const outPieces = validateOutPieces(sharedTemplate ? batch.Pieces : r.Pieces, [batch]);
        const orderQuantity = deriveOrderQuantity([batch], outPieces);
        const orderNo = await nextProductionOrderNo(tx);
        const result = await tx(`INSERT INTO ProductionOrder
        (OrderNo,Customer,ProductName,OurColorNo,CustomerColorNo,FinishedWidth,FinishedGramWeight,Pieces,Quantity,Unit,
         UnitPrice,PackageFee,ProcessJson,ProcessRequirements,GreyGramWeight,PaperTube,ShrinkMethod,AdditionalRequirements,
         Status,Remark,ScheduledAt,ScheduledBy,CreatedBy,AccountSet)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'已排卡',?,NOW(),?,?,?)`, [
        orderNo, customer, batch.FabricName, r.OurColorNo || null, r.CustomerColorNo || null,
        r.FinishedWidth || null, r.FinishedGramWeight || null, outPieces,
        orderQuantity.quantity, orderQuantity.unit,
        canViewPricing(req.user) ? Number(r.UnitPrice) || 0 : 0,
        canViewPricing(req.user) ? Number(r.PackageFee) || 0 : 0, JSON.stringify(parseProductionProcesses(r.Processes)), r.ProcessRequirements || null,
        r.GreyGramWeight || null, r.PaperTube || null, r.ShrinkMethod || null,
        r.AdditionalRequirements || null, f.Remark || null, req.user.name || null,
        req.user.name || null, account,
      ]);
        await saveOrderGreyMaterials(tx, result.insertId, [batch], account);
        await tx(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`,
          [result.insertId, '订单登记', `登记订单 ${orderNo} · ${customer} · ${batch.FabricName} · 出库 ${outPieces} 匹 · 锁定白胚 ${batch.BatchNo}`,
            req.user.name || null, account]);
        createdIds.push(result.insertId);
      }
      return createdIds;
    });
    const data = [];
    for (const id of created) {
      data.push(productionOrderForUser(await getProductionOrder(id, account), req.user));
    }
    res.json({ ok: true, data, count: data.length });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

app.put('/api/production-orders/:id(\\d+)', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const f = req.body || {};
    const customer = String(f.Customer || '').trim();
    if (!customer) return res.status(400).json({ ok: false, message: '请先选择客户' });
    const greyBatchIds = normalizeGreyBatchIds(f.GreyBatchIds);
    if (!greyBatchIds.length) return res.status(400).json({ ok: false, message: '请先选择该客户的白胚' });
    await withTransaction(async tx => {
      const old = (await tx('SELECT * FROM ProductionOrder WHERE Id=? AND AccountSet=? FOR UPDATE', [req.params.id, account]))[0];
      if (!old) throw Object.assign(new Error('登记订单不存在'), { statusCode: 404 });
      if (req.user.role === '操作员' && old.CreatedBy !== req.user.name) {
        throw Object.assign(new Error('只能修改本人经手的订单'), { statusCode: 403 });
      }
      if (old.Status === '已取消' || old.Status === '已完成') throw Object.assign(new Error('当前订单状态不可修改'), { statusCode: 400 });
      if (old.CardPrintedAt) throw Object.assign(new Error('流转卡已打印，订单信息已锁定；如需修改请先作废订单后重开'), { statusCode: 400 });
      const selected = await loadSelectedGreyBatches(tx, greyBatchIds, account, customer, old.Id);
      const outPieces = validateOutPieces(f.Pieces, selected.batches);
      const orderQuantity = deriveOrderQuantity(selected.batches, outPieces);
      const unitPrice = canViewPricing(req.user) ? Number(f.UnitPrice) || 0 : old.UnitPrice;
      const packageFee = canViewPricing(req.user) ? Number(f.PackageFee) || 0 : old.PackageFee;
      await tx(`UPDATE ProductionOrder SET Customer=?,ProductName=?,OurColorNo=?,CustomerColorNo=?,FinishedWidth=?,
               FinishedGramWeight=?,Pieces=?,Quantity=?,Unit=?,UnitPrice=?,PackageFee=?,ProcessJson=?,ProcessRequirements=?,
               GreyGramWeight=?,PaperTube=?,ShrinkMethod=?,AdditionalRequirements=?,Remark=?,Status='已排卡',
               ScheduledAt=COALESCE(ScheduledAt,NOW()),ScheduledBy=COALESCE(ScheduledBy,?) WHERE Id=? AND AccountSet=?`, [
        customer, selected.productName, f.OurColorNo || null, f.CustomerColorNo || null,
        f.FinishedWidth || null, f.FinishedGramWeight || null, outPieces,
        orderQuantity.quantity, orderQuantity.unit, unitPrice,
        packageFee, JSON.stringify(parseProductionProcesses(f.Processes)), f.ProcessRequirements || null,
        f.GreyGramWeight || null, f.PaperTube || null, f.ShrinkMethod || null, f.AdditionalRequirements || null,
        f.Remark || null, req.user.name || null, req.params.id, account,
      ]);
      await saveOrderGreyMaterials(tx, old.Id, selected.batches, account);
      await tx(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`,
        [old.Id, '订单修改', `修改订单 ${old.OrderNo} 的加工信息；出库 ${outPieces} 匹；白胚 ${selected.batches.map(b => b.BatchNo).join('、')}`,
          req.user.name || null, account]);
    });
    res.json({ ok: true, data: productionOrderForUser(await getProductionOrder(req.params.id, account), req.user) });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

app.post('/api/production-orders/:id(\\d+)/schedule', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const ids = Array.isArray(req.body && req.body.GreyBatchIds)
      ? [...new Set(req.body.GreyBatchIds.map(Number).filter(Number.isInteger))] : [];
    if (!ids.length) return res.status(400).json({ ok: false, message: '请至少勾选一个白坯批次' });
    await withTransaction(async tx => {
      const order = (await tx('SELECT * FROM ProductionOrder WHERE Id=? AND AccountSet=? FOR UPDATE', [req.params.id, account]))[0];
      if (!order) throw Object.assign(new Error('登记订单不存在'), { statusCode: 404 });
      if (req.user.role === '操作员' && order.CreatedBy !== req.user.name) {
        throw Object.assign(new Error('只能操作本人经手的订单'), { statusCode: 403 });
      }
      if (order.Status === '已取消' || order.Status === '已完成') throw Object.assign(new Error('当前订单状态不可开卡'), { statusCode: 400 });
      if (order.CardPrintedAt) throw Object.assign(new Error('该订单流转卡已打印，不能重新开卡'), { statusCode: 400 });
      // 重新开卡时先释放原订单占用的批次，再按本次勾选重新锁定。
      await tx(`UPDATE GreyFabricBatch SET Status='在库',ReservedOrderId=NULL,ReservedAt=NULL
                WHERE ReservedOrderId=? AND Status='已排卡' AND AccountSet=?`, [order.Id, account]);
      await tx('DELETE FROM ProductionOrderMaterial WHERE OrderId=? AND AccountSet=?', [order.Id, account]);
      const ph = ids.map(() => '?').join(',');
      const batches = await tx(`SELECT * FROM GreyFabricBatch WHERE Id IN (${ph}) AND AccountSet=? FOR UPDATE`, [...ids, account]);
      if (batches.length !== ids.length) throw Object.assign(new Error('部分白坯批次不存在'), { statusCode: 400 });
      const invalid = batches.filter(b => b.Status !== '在库'
        || b.Customer !== order.Customer || b.FabricName !== order.ProductName);
      if (invalid.length) {
        throw Object.assign(new Error('以下批次与订单客户或布种不符，不可开卡：' + invalid
          .map(b => `${b.BatchNo}（${b.Customer} / ${b.FabricName} / ${b.Status}）`)
          .join('、')), { statusCode: 400 });
      }
      const outPieces = validateOutPieces(order.Pieces, batches);
      let i = 0;
      for (const b of batches) {
        await tx(`UPDATE GreyFabricBatch SET Status='已排卡',ReservedOrderId=?,ReservedAt=NOW() WHERE Id=? AND AccountSet=?`, [order.Id, b.Id, account]);
        await tx(`INSERT INTO ProductionOrderMaterial
          (OrderId,GreyBatchId,BatchNo,Customer,FabricName,Meters,WeightKg,GreyPieces,IqcStatus,Warehouse,Location,SortOrder,AccountSet)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
          order.Id, b.Id, b.BatchNo, b.Customer, b.FabricName, b.Meters, b.WeightKg, b.Pieces,
          b.IqcStatus, b.Warehouse, b.Location, i++, account,
        ]);
      }
      const totalMeters = batches.reduce((sum, b) => sum + Number(b.Meters || 0), 0);
      const totalWeight = batches.reduce((sum, b) => sum + Number(b.WeightKg || 0), 0);
      await tx(`UPDATE ProductionOrder SET Status='已排卡',ScheduledAt=NOW(),ScheduledBy=? WHERE Id=? AND AccountSet=?`, [req.user.name || null, order.Id, account]);
      await tx(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`, [
        order.Id, '白坯开卡', `出库 ${outPieces} 匹；匹配 ${batches.length} 个白坯批次：${batches.map(b => b.BatchNo).join('、')}；入库米数 ${totalMeters.toFixed(2)} 米 / 入库重量 ${totalWeight.toFixed(2)} kg`,
        req.user.name || null, account,
      ]);
    });
    res.json({ ok: true, data: productionOrderForUser(await getProductionOrder(req.params.id, account), req.user) });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

app.post('/api/production-orders/:id(\\d+)/card-printed', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    const order = (await q('SELECT * FROM ProductionOrder WHERE Id=? AND AccountSet=?', [req.params.id, account]))[0];
    if (!order) return res.status(404).json({ ok: false, message: '登记订单不存在' });
    if (req.user.role === '操作员' && order.CreatedBy !== req.user.name) {
      return res.status(403).json({ ok: false, message: '只能操作本人经手的订单' });
    }
    const count = await q('SELECT COUNT(*) AS n FROM ProductionOrderMaterial WHERE OrderId=? AND AccountSet=?', [order.Id, account]);
    if (!count[0].n) return res.status(400).json({ ok: false, message: '订单尚未开卡，不能打印流转卡' });
    await q(`UPDATE ProductionOrder SET CardPrintedAt=NOW(),CardPrintedBy=? WHERE Id=? AND AccountSet=?`, [req.user.name || null, order.Id, account]);
    await q(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`,
      [order.Id, '打印流转卡', `打印订单 ${order.OrderNo} 的生产流转卡`, req.user.name || null, account]);
    res.json({ ok: true, data: productionOrderForUser(await getProductionOrder(order.Id, account), req.user) });
  } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
});

app.delete('/api/production-orders/:id(\\d+)', notViewer, async (req, res) => {
  try {
    const account = req.accountSet;
    await withTransaction(async tx => {
      const order = (await tx('SELECT * FROM ProductionOrder WHERE Id=? AND AccountSet=? FOR UPDATE', [req.params.id, account]))[0];
      if (!order) throw Object.assign(new Error('登记订单不存在'), { statusCode: 404 });
      if (req.user.role === '操作员' && order.CreatedBy !== req.user.name) {
        throw Object.assign(new Error('只能操作本人经手的订单'), { statusCode: 403 });
      }
      if (order.Status === '已取消') return;
      if (order.Status === '已完成') throw Object.assign(new Error('已完成订单不能作废'), { statusCode: 400 });
      await tx(`UPDATE GreyFabricBatch SET Status='在库',ReservedOrderId=NULL,ReservedAt=NULL
                WHERE ReservedOrderId=? AND Status='已排卡' AND AccountSet=?`, [order.Id, account]);
      await tx(`UPDATE ProductionOrder SET Status='已取消' WHERE Id=? AND AccountSet=?`, [order.Id, account]);
      await tx(`INSERT INTO ProductionOrderEvent (OrderId,Action,Detail,Operator,AccountSet) VALUES (?,?,?,?,?)`,
        [order.Id, '订单作废', `订单 ${order.OrderNo} 已作废，开卡白坯已释放回在库`, req.user.name || null, account]);
    });
    res.json({ ok: true });
  } catch (e) { res.status(e.statusCode || 500).json({ ok: false, message: e.message }); }
});

};
