const TABLE_PREFIX = 'aibjwl_';
const TABLE_NAMES = [
  'AppUser', 'Attendance', 'AttendanceDevice', 'AttGroup',
  'Config', 'Customer', 'Department', 'DeviceLog', 'DeviceReg',
  'DormBuilding', 'DormContract', 'DormRoom', 'DyeTask', 'Employee',
  'FgBatch', 'FgBatchChangeLog', 'FgCodeChangeLog',
  'GreyFabricBatch', 'GreyFabricLog', 'HRRole', 'InventoryBill', 'LeaveReq', 'License', 'LicenseReq',
  'MonitorDevice', 'MonitorGroup',
  'ProductionOrder', 'ProductionOrderEvent', 'ProductionOrderMaterial', 'ProductionProcessPreset', 'ProductionTerminal',
  'ProductionWorkRecord', 'Recipe', 'ResignHandover', 'Salary', 'SettleLine',
  'StockItem', 'StockMove', 'UserPreference',
];

const names = TABLE_NAMES.slice().sort((a, b) => b.length - a.length).join('|');
const tablePattern = new RegExp(
  `(\\b(?:FROM|JOIN|INTO|UPDATE|REFERENCES|TRUNCATE)\\s+|\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?|\\bALTER\\s+TABLE\\s+|\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?)(\`?)(${names})(\`?)`,
  'gi',
);

function prefixTables(sqlText) {
  if (typeof sqlText !== 'string') return sqlText;
  return sqlText.replace(tablePattern, (_all, lead, openQuote, table, closeQuote) => {
    const quote = openQuote || closeQuote ? '`' : '';
    return `${lead}${quote}${TABLE_PREFIX}${table.toLowerCase()}${quote}`;
  });
}

module.exports = { TABLE_PREFIX, TABLE_NAMES, prefixTables };
