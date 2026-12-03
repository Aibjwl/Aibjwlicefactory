// 智染云 ERP · 业务路由共享辅助函数
// 由原 routes/business.js 拆分而来：被多个业务域模块共同引用的顶层声明集中于此。
const crypto = require('crypto');

module.exports = function createSharedHelpers(ctx) {
  const { q, db, withTransaction, auth, requireRole, adminOnly, notViewer } = ctx;
  const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

// 设备密钥：优先使用 core/syscfg 提供的统一实现（后台重置后即时生效）；
// 未提供时（独立测试 / 旧调用方式）回退到本地实现。
const DEVICE_KEY_DEFAULT = process.env.DEVICE_KEY || 'dyeerp-att-2026';
let _deviceKeyCache = null;
async function localGetDeviceKey() {
  if (_deviceKeyCache) return _deviceKeyCache;
  try {
    const r = await q("SELECT V FROM Config WHERE K = 'DEVICE_KEY'");
    _deviceKeyCache = r.length ? r[0].V : DEVICE_KEY_DEFAULT;
  } catch (e) { _deviceKeyCache = DEVICE_KEY_DEFAULT; }
  return _deviceKeyCache;
}
const getDeviceKey = ctx.getDeviceKey || localGetDeviceKey;
async function deviceAuth(req) {
  const suppliedKey = String(req.headers['x-device-key'] || '').trim();
  const suppliedCode = String(req.headers['x-device-code'] || '').trim().toUpperCase();
  if (!suppliedKey || !/^[A-Z0-9-]{4,40}$/.test(suppliedCode)) return false;
  try {
    const rows = await q(`SELECT Id FROM ProductionTerminal
      WHERE DeviceCode = ? AND DeviceKey = ? AND Status = '已批准' LIMIT 1`, [suppliedCode, suppliedKey]);
    return rows.length > 0;
  } catch (e) { return false; }
}
let _workRuleCache = null;
async function getWorkRule() {
  if (_workRuleCache) return _workRuleCache;
  let rule = { workStart: '08:30', workEnd: '17:30' };
  try {
    const r = await q("SELECT V FROM Config WHERE K = 'WORK_RULE'");
    if (r.length) { const v = JSON.parse(r[0].V); if (v.workStart) rule = { workStart: v.workStart, workEnd: v.workEnd || '17:30' }; }
  } catch (e) {}
  _workRuleCache = rule;
  return rule;
}
let _attGroupCache = null, _attGroupCacheAt = 0;
async function getAttGroupCtx() {
  if (_attGroupCache && Date.now() - _attGroupCacheAt < 30000) return _attGroupCache;
  const ctx = { byId: {}, empGroup: {}, global: await getWorkRule() };
  try {
    const groups = await q('SELECT * FROM AttGroup');
    for (const g of groups) ctx.byId[g.Id] = { ...g, workStart: g.WorkStart, workEnd: g.WorkEnd };
    const emps = await q('SELECT Id, GroupId FROM Employee');
    for (const e of emps) if (e.GroupId && ctx.byId[e.GroupId]) ctx.empGroup[e.Id] = ctx.byId[e.GroupId];
  } catch (e) { /* 表未就绪时退回全局规则 */ }
  _attGroupCache = ctx; _attGroupCacheAt = Date.now();
  return ctx;
}
function ruleForEmp(ctx, empId) { return (ctx && ctx.empGroup[empId]) || ctx.global; }
function invalidateAttGroupCache() { _attGroupCache = null; _attGroupCacheAt = 0; }
const hm2min = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const isOvernightRule = (rule) => { const s = hm2min(rule.workStart), e = hm2min(rule.workEnd); return s != null && e != null && e <= s; };
function isEarlyLeave(rule, clockOut) {
  const s = hm2min(rule.workStart), e = hm2min(rule.workEnd), o = hm2min(clockOut);
  if (e == null || o == null || s == null) return false;
  if (e > s) return o < e;
  return o >= s ? true : o < e;
}
function otHoursOf(rule, clockOut) {
  const s = hm2min(rule.workStart), e = hm2min(rule.workEnd), o = hm2min(clockOut);
  if (s == null || e == null || o == null) return 0;
  if (e > s) return Math.max(0, o - e) / 60;
  return o < s ? Math.max(0, o - e) / 60 : 0;
}
function todayPrefix() {
  const d = new Date();
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}
async function nextGreyBatchNos(executor, count) {
  const n = Math.max(1, Math.min(50, Math.trunc(Number(count) || 1)));
  const prefix = todayPrefix();
  const rows = await executor(`SELECT COALESCE(MAX(CAST(RIGHT(BatchNo,4) AS UNSIGNED)),0) AS n
                                FROM GreyFabricBatch WHERE BatchNo LIKE ?`, [prefix + '%']);
  const start = (Number(rows[0].n) || 0) + 1;
  return Array.from({ length: n }, (_, i) => `${prefix}${String(start + i).padStart(4, '0')}`);
}
async function nextGreyBatchNo(executor) {
  return (await nextGreyBatchNos(executor, 1))[0];
}
async function logAction(batchId, action, detail, operator) {
  try {
    await q(`INSERT INTO GreyFabricLog (BatchId,Action,Detail,Operator) VALUES (?,?,?,?)`,
      [batchId, action, detail || null, operator || null]);
  } catch (e) { console.error('[LOG] 写日志失败:', e.message); }
}
async function getBatch(id, account) {
  const rows = await q(`SELECT g.Id, g.BatchNo, g.Source, g.InType, g.Origin, g.Driver, g.Unloader, g.Customer, g.FabricName,
      g.Meters, g.WeightKg, g.Pieces, g.IqcStatus, g.Inspector, g.IqcTime, g.Location, g.Warehouse, g.Remark, g.Status,
      g.AccountSet, g.Salesman, g.Unit, g.DetailsJson,
      g.ReservedOrderId, o.OrderNo AS ReservedOrderNo,
      DATE_FORMAT(g.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAt
    FROM GreyFabricBatch g LEFT JOIN ProductionOrder o ON o.Id=g.ReservedOrderId
    WHERE g.Id = ? ${account ? 'AND g.AccountSet = ?' : ''}`, account ? [id, account] : [id]);
  return rows[0] || null;
}
const INVENTORY_BILL_TYPES = {
  '白胚入库': { prefix: 'PBRK', kind: 'grey' },
  '白胚出库': { prefix: 'PBCK', kind: 'grey' },
  '成品入库': { prefix: 'FGRK', kind: 'fg' },
  '成品出库': { prefix: 'FGCK', kind: 'fg' },
};
function localDateString() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
async function createInventoryBill(executor, billType, sourceId, operator, extra = {}) {
  const meta = INVENTORY_BILL_TYPES[billType];
  const id = Number(sourceId);
  const account = String(extra.AccountSet || '').trim() || null;
  if (!meta) throw Object.assign(new Error('业务单类型不合法'), { statusCode: 400 });
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('来源批次不合法'), { statusCode: 400 });

  const existing = await executor(`SELECT * FROM InventoryBill WHERE BillType = ? AND SourceId = ?${account ? ' AND AccountSet = ?' : ''} LIMIT 1`,
    account ? [billType, id, account] : [billType, id]);
  if (existing.length) return existing[0];

  let row;
  if (meta.kind === 'grey') {
    row = (await executor(`SELECT Id, BatchNo, Customer, FabricName, Meters, WeightKg, InType, Driver,
        Warehouse, Location, Remark, AccountSet, DATE_FORMAT(CreatedAt,'%Y-%m-%d') AS BillDate
      FROM GreyFabricBatch WHERE Id = ?${account ? ' AND AccountSet = ?' : ''}`, account ? [id, account] : [id]))[0];
    if (!row) throw Object.assign(new Error('白胚批次不存在'), { statusCode: 404 });
    const operationLog = (await executor(`SELECT Detail, Operator, DATE_FORMAT(CreatedAt,'%Y-%m-%d') AS BillDate
      FROM GreyFabricLog WHERE BatchId = ? AND Action = ? ORDER BY Id DESC LIMIT 1`,
      [id, billType === '白胚入库' ? '进厂登记' : '出库']))[0];
    if (operationLog) {
      row.BillDate = operationLog.BillDate || row.BillDate;
      row.Operator = operationLog.Operator || operator;
      if (billType === '白胚出库') row.Remark = operationLog.Detail || row.Remark;
    }
    if (billType === '白胚出库') {
      const task = (await executor('SELECT TankNo FROM DyeTask WHERE BatchId = ? ORDER BY Id DESC LIMIT 1', [id]))[0];
      row.Destination = task && task.TankNo;
    }
  } else {
    row = (await executor(`SELECT Id, BatchNo, TankNo, Customer, FabricName, Color, Meters, WeightKg, Grade,
        Location, CarNo, ShipDate, AccountSet, DATE_FORMAT(COALESCE(ShipDate, CreatedAt),'%Y-%m-%d') AS BillDate
      FROM FgBatch WHERE Id = ?${account ? ' AND AccountSet = ?' : ''}`, account ? [id, account] : [id]))[0];
    if (!row) throw Object.assign(new Error('成品批次不存在'), { statusCode: 404 });
    if (billType === '成品出库') {
      const settle = (await executor('SELECT Remark FROM SettleLine WHERE FgId = ? ORDER BY Id DESC LIMIT 1', [id]))[0];
      row.Destination = row.CarNo;
      row.Remark = settle && settle.Remark;
    }
  }

  const billDate = String(extra.BillDate || row.BillDate || localDateString()).slice(0, 10);
  const billNo = `${meta.prefix}-${billDate.replace(/\D/g, '')}-${String(id).padStart(6, '0')}`;
  const savedOperator = String(extra.Operator || row.Operator || operator || '').trim().slice(0, 30) || null;
  const destination = String(extra.Destination || row.Destination || '').trim().slice(0, 100) || null;
  const driver = String(extra.Driver || row.Driver || '').trim().slice(0, 50) || null;
  const remark = String(extra.Remark || row.Remark || '').trim().slice(0, 500) || null;

  await executor(`INSERT IGNORE INTO InventoryBill
    (BillNo, BillType, SourceId, BatchNo, TankNo, Customer, FabricName, Color, Meters, WeightKg, Grade, InType,
     Warehouse, Location, Destination, Driver, Remark, Operator, BillDate, AccountSet)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  [
    billNo, billType, id, row.BatchNo, row.TankNo || null, row.Customer || null, row.FabricName || null,
    row.Color || null, Number(row.Meters) || 0, Number(row.WeightKg) || 0, row.Grade || null,
    row.InType || null, row.Warehouse || null, row.Location || null, destination, driver, remark,
    savedOperator, billDate, row.AccountSet || null,
  ]);
  const saved = await executor('SELECT * FROM InventoryBill WHERE BillType = ? AND SourceId = ? LIMIT 1', [billType, id]);
  if (!saved.length) throw new Error('业务单创建失败');
  return saved[0];
}
const CFG_KEYS = ['SYS_INFO', 'WORK_RULE', 'MODULES', 'ROLE_PAGES', 'WAREHOUSES'];
const DEFAULT_ROLE_PAGES = {
  '厂长': '*',
  '管理员': '*',
  '车间主任': ['dashboard', 'production', 'greystock', 'fgstock', 'dyes'],
  '业务员': ['dashboard', 'production', 'fgstock', 'customers', 'settlement'],
  '操作员': ['dashboard', 'production', 'greystock', 'fgstock'],
  '老板': ['dashboard', 'production', 'greystock', 'fgstock', 'parts', 'dyes', 'customers', 'purchase', 'settlement'],
};
async function getSysCfg() {
  const rows = await q('SELECT K, V FROM Config WHERE K IN (?, ?, ?, ?, ?)', CFG_KEYS);
  const map = {};
  for (const r of rows) { try { map[r.K] = JSON.parse(r.V); } catch (e) {} }
  return {
    company: (map.SYS_INFO && map.SYS_INFO.company) || '智染云科技',
    factory: (map.SYS_INFO && map.SYS_INFO.factory) || '染色一厂',
    workStart: (map.WORK_RULE && map.WORK_RULE.workStart) || '08:30',
    workEnd: (map.WORK_RULE && map.WORK_RULE.workEnd) || '17:30',
    modules: map.MODULES || {},
    rolePages: (map.ROLE_PAGES && typeof map.ROLE_PAGES === 'object') ? map.ROLE_PAGES : DEFAULT_ROLE_PAGES,
    warehouses: (Array.isArray(map.WAREHOUSES) && map.WAREHOUSES.length) ? map.WAREHOUSES : [{ Name: '白胚仓库', Capacity: 100 }],
  };
}
const PRODUCTION_DETAIL_PROCESSES = new Set(['刷翻布', '翻布']);
function cleanProductionCode(value, max) {
  let text = String(value == null ? '' : value).trim();
  if (!text) return '';
  if (/^\{/.test(text)) {
    try {
      const obj = JSON.parse(text);
      text = String(obj.OrderNo || obj.orderNo || obj.缸号 || '').trim() || text;
    } catch (e) {}
  }
  try {
    const url = new URL(text);
    text = String(url.searchParams.get('orderNo') || url.searchParams.get('OrderNo') ||
      url.searchParams.get('tankNo') || '').trim() || text;
  } catch (e) {}
  return text.slice(0, max);
}
function parseProductionProcesses(value) {
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean).slice(0, 30);
  if (!value) return [];
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.map(v => String(v).trim()).filter(Boolean).slice(0, 30) : [];
  } catch (e) {
    return String(value).split(/[，,]/).map(v => v.trim()).filter(Boolean).slice(0, 30);
  }
}
function decorateProductionOrder(row) {
  if (!row) return null;
  return Object.assign({}, row, { Processes: parseProductionProcesses(row.ProcessJson) });
}
function canViewPricing(user) {
  return !!user && ['厂长', '管理员', '老板', '业务员'].includes(user.role);
}
function productionOrderForUser(data, user) {
  if (!data || canViewPricing(user)) return data;
  const order = Object.assign({}, data.order);
  delete order.UnitPrice;
  delete order.PackageFee;
  return Object.assign({}, data, { order });
}
function operatorGreyScope(user, alias = 'g') {
  if (!user || user.role !== '操作员') return { sql: '', params: [] };
  const name = user.name || user.Name || '';
  return {
    sql: ` AND EXISTS (SELECT 1 FROM GreyFabricLog gl
            WHERE gl.BatchId = ${alias}.Id AND gl.Operator = ?)
      OR EXISTS (SELECT 1 FROM ProductionOrder po
                 WHERE po.Id = ${alias}.ReservedOrderId
                   AND (po.CreatedBy = ?
                     OR EXISTS (SELECT 1 FROM ProductionWorkRecord pr
                                WHERE pr.OrderId = po.Id AND pr.EmpName = ?)))`,
    params: [name, name, name],
  };
}
function operatorFgScope(user, alias = 'f') {
  if (!user || user.role !== '操作员') return { sql: '', params: [] };
  const name = user.name || user.Name || '';
  return {
    sql: ` AND (EXISTS (SELECT 1 FROM DyeTask dt WHERE dt.Id = ${alias}.TaskId AND dt.Operator = ?)
      OR EXISTS (SELECT 1 FROM ProductionWorkRecord pr
                 JOIN ProductionOrder po ON po.Id = pr.OrderId
                 WHERE po.OrderNo = ${alias}.TankNo AND pr.EmpName = ?)
      OR EXISTS (SELECT 1 FROM InventoryBill ib
                 WHERE ib.SourceId = ${alias}.Id
                   AND ib.BillType IN ('成品入库','成品出库')
                   AND ib.Operator = ?))`,
    params: [name, name, name],
  };
}
async function canAccessGreyBatch(batchId, account, user) {
  if (!user || user.role !== '操作员') return true;
  const scope = operatorGreyScope(user, 'g');
  const rows = await q(`SELECT g.Id FROM GreyFabricBatch g
    WHERE g.Id = ? AND g.AccountSet = ?${scope.sql} LIMIT 1`,
  [batchId, account, ...scope.params]);
  return rows.length > 0;
}
async function canAccessFgBatch(batchId, account, user) {
  if (!user || user.role !== '操作员') return true;
  const scope = operatorFgScope(user, 'f');
  const rows = await q(`SELECT f.Id FROM FgBatch f
    WHERE f.Id = ? AND f.AccountSet = ?${scope.sql} LIMIT 1`,
  [batchId, account, ...scope.params]);
  return rows.length > 0;
}
async function getProductionOrder(id, account) {
  const rows = await q(`SELECT o.*,
      (SELECT COUNT(*) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS MaterialCount,
      (SELECT COALESCE(SUM(m.Meters),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedMeters,
      (SELECT COALESCE(SUM(m.WeightKg),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedWeight,
      (SELECT COALESCE(SUM(m.GreyPieces),0) FROM ProductionOrderMaterial m WHERE m.OrderId=o.Id) AS ReservedPieces,
      DATE_FORMAT(o.ScheduledAt,'%Y-%m-%d %H:%i') AS ScheduledAtText,
      DATE_FORMAT(o.CardPrintedAt,'%Y-%m-%d %H:%i') AS CardPrintedAtText,
      DATE_FORMAT(o.CreatedAt,'%Y-%m-%d %H:%i') AS CreatedAtText
    FROM ProductionOrder o WHERE o.Id=? ${account ? 'AND o.AccountSet=?' : ''}`, account ? [id, account] : [id]);
  if (!rows.length) return null;
  const materials = await q(`SELECT Id,OrderId,GreyBatchId,BatchNo,Customer,FabricName,Meters,WeightKg,GreyPieces,
                                    IqcStatus,Warehouse,Location,SortOrder
                             FROM ProductionOrderMaterial WHERE OrderId=? ${account ? 'AND AccountSet=?' : ''} ORDER BY SortOrder,Id`, account ? [id, account] : [id]);
  const events = await q(`SELECT Id,Action,Detail,Operator,
                                 DATE_FORMAT(CreatedAt,'%Y-%m-%d %H:%i:%s') AS CreatedAt
                          FROM ProductionOrderEvent WHERE OrderId=? ${account ? 'AND AccountSet=?' : ''} ORDER BY Id DESC`, account ? [id, account] : [id]);
  return { order: decorateProductionOrder(rows[0]), materials, events };
}
function productionOrderDatePrefix(date) {
  const d = date || new Date();
  return String(d.getFullYear()).slice(-2) +
    String(d.getMonth() + 1).padStart(2, '0') +
    String(d.getDate()).padStart(2, '0');
}
async function nextProductionOrderNo(db = q) {
  const prefix = productionOrderDatePrefix();
  const used = new Set((await db('SELECT OrderNo FROM ProductionOrder WHERE OrderNo LIKE ?', [prefix + '%'])).map(x => x.OrderNo));
  for (let i = 1; i <= 9999; i++) {
    const no = prefix + String(i).padStart(4, '0');
    if (!used.has(no)) return no;
  }
  throw Object.assign(new Error('当天缸号已用完（超过 9999 个）'), { statusCode: 400 });
}

function invalidateWorkRuleCache() { _workRuleCache = null; }

  return {
    CFG_KEYS,
    DEFAULT_ROLE_PAGES,
    DEVICE_KEY_DEFAULT,
    INVENTORY_BILL_TYPES,
    PRODUCTION_DETAIL_PROCESSES,
    _attGroupCache,
    _attGroupCacheAt,
    _deviceKeyCache,
    _workRuleCache,
    canAccessFgBatch,
    canAccessGreyBatch,
    canViewPricing,
    cleanProductionCode,
    createInventoryBill,
    decorateProductionOrder,
    deviceAuth,
    getAttGroupCtx,
    getBatch,
    getDeviceKey,
    getProductionOrder,
    getSysCfg,
    getWorkRule,
    hm2min,
    invalidateAttGroupCache,
    invalidateWorkRuleCache,
    isEarlyLeave,
    isOvernightRule,
    localDateString,
    logAction,
    nextGreyBatchNo,
    nextGreyBatchNos,
    nextProductionOrderNo,
    operatorFgScope,
    operatorGreyScope,
    otHoursOf,
    parseProductionProcesses,
    productionOrderDatePrefix,
    productionOrderForUser,
    ruleForEmp,
    sha256,
    todayPrefix,
  };
};
