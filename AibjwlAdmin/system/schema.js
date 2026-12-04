// 业务表结构初始化
// 由 server-admin/server.js 的 initDb() 调用。所有语句都是 IF NOT EXISTS / 带 catch 的 ALTER，
// 重复执行安全；种子数据仅在表为空时写入（INSERT IGNORE + COUNT 判断）。
module.exports = async function initBusinessSchema(q, sha256) {
  try {
    await q('ALTER TABLE AppUser ADD COLUMN EmployeeId INT NULL').catch(() => {});
    await q('ALTER TABLE Employee ADD COLUMN EmployeeNo VARCHAR(20) NULL').catch(() => {});
    await q('ALTER TABLE Employee ADD COLUMN RoleId INT NULL').catch(() => {});
    // 人事角色（如：司机）。员工经 Employee.RoleId 关联；登录权限仍由 AppUser.Role 控制，两者互不影响。
    await q(`CREATE TABLE IF NOT EXISTS HRRole (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Name VARCHAR(30) NOT NULL UNIQUE,
      Remark VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 视频监控信息：分组（支持多级，ParentId 关联上级分组，组织架构式树形）、录像机和 IP 摄像头。
    await q(`CREATE TABLE IF NOT EXISTS MonitorGroup (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      ParentId INT NULL,
      Name VARCHAR(60) NOT NULL UNIQUE,
      Note VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 旧库兼容：已建表但无 ParentId 列时补列
    await q('ALTER TABLE MonitorGroup ADD COLUMN ParentId INT NULL').catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS MonitorDevice (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      GroupId INT NULL,
      ParentId INT NULL,
      DeviceType VARCHAR(20) NOT NULL DEFAULT 'camera',
      Brand VARCHAR(30) NOT NULL DEFAULT 'generic',
      Name VARCHAR(60) NOT NULL,
      Location VARCHAR(100) NULL,
      Protocol VARCHAR(10) NOT NULL DEFAULT 'rtsp',
      Host VARCHAR(255) NOT NULL,
      Port INT NULL,
      Channel VARCHAR(30) NULL,
      StreamType VARCHAR(10) NOT NULL DEFAULT 'main',
      WebSocketPort INT NULL,
      ChannelCount INT NOT NULL DEFAULT 0,
      StreamPath VARCHAR(500) NULL,
      Username VARCHAR(100) NULL,
      Password VARCHAR(255) NULL,
      Enabled TINYINT NOT NULL DEFAULT 1,
      Note VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_monitor_device_group (GroupId, Id),
      KEY idx_monitor_device_parent (ParentId, Id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q("ALTER TABLE MonitorDevice ADD COLUMN StreamType VARCHAR(10) NOT NULL DEFAULT 'main'").catch(() => {});
    await q('ALTER TABLE MonitorDevice ADD COLUMN WebSocketPort INT NULL').catch(() => {});
    await q(`INSERT IGNORE INTO HRRole (Name, Remark) VALUES
      ('司机', '送货司机 · 白胚入库单据可选'),
      ('业务员', '客户业务员 · 客户档案业务员可选')`).catch(() => {});
    await q('ALTER TABLE Attendance ADD COLUMN Source VARCHAR(30) NULL').catch(() => {});
    // 设备登记 / 采集日志 / 系统配置
    await q(`CREATE TABLE IF NOT EXISTS DeviceReg (
      Sn VARCHAR(50) PRIMARY KEY,
      Protocol VARCHAR(20) NULL,
      LastIP VARCHAR(45) NULL,
      RecCount INT NOT NULL DEFAULT 0,
      FirstSeen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      LastSeen DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS DeviceLog (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Sn VARCHAR(50) NULL, Protocol VARCHAR(20) NULL,
      Total INT NOT NULL DEFAULT 0, Accepted INT NOT NULL DEFAULT 0, Skipped INT NOT NULL DEFAULT 0,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 考勤设备集中配置：中控/海康由服务端接收或拉取，钉钉由服务端调用开放平台同步。
    // 客户端只读取 Attendance，不保存任何设备地址、账号或密钥。
    await q(`CREATE TABLE IF NOT EXISTS AttendanceDevice (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Name VARCHAR(60) NOT NULL,
      Provider VARCHAR(20) NOT NULL DEFAULT 'zkteco',
      Mode VARCHAR(20) NOT NULL DEFAULT 'push',
      DeviceSn VARCHAR(100) NULL,
      Location VARCHAR(80) NULL,
      Host VARCHAR(120) NULL,
      Port INT NULL,
      Username VARCHAR(100) NULL,
      Password VARCHAR(255) NULL,
      AppKey VARCHAR(160) NULL,
      AppSecret VARCHAR(255) NULL,
      CorpId VARCHAR(120) NULL,
      AgentId VARCHAR(80) NULL,
      IngestKey VARCHAR(120) NULL,
      ConfigJson TEXT NULL,
      Enabled TINYINT NOT NULL DEFAULT 1,
      LastSyncAt DATETIME NULL,
      LastStatus VARCHAR(30) NULL,
      LastError VARCHAR(500) NULL,
      Note VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uk_attendance_device_key (IngestKey),
      KEY idx_attendance_device_sn (DeviceSn),
      KEY idx_attendance_device_provider (Provider)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 登记订单：白坯入库后的客户加工订单与加工要求。
    await q(`CREATE TABLE IF NOT EXISTS ProductionOrder (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      OrderNo VARCHAR(30) NOT NULL UNIQUE,
      Customer VARCHAR(50) NOT NULL,
      ProductName VARCHAR(80) NOT NULL,
      OurColorNo VARCHAR(50) NULL,
      CustomerColorNo VARCHAR(50) NULL,
      FinishedWidth VARCHAR(30) NULL,
      FinishedGramWeight VARCHAR(30) NULL,
      Pieces INT NOT NULL DEFAULT 0,
      Quantity DECIMAL(12,2) NOT NULL DEFAULT 0,
      Unit VARCHAR(10) NOT NULL DEFAULT '米',
      UnitPrice DECIMAL(10,2) NOT NULL DEFAULT 0,
      PackageFee DECIMAL(10,2) NOT NULL DEFAULT 0,
      ProcessJson TEXT NULL,
      ProcessRequirements TEXT NULL,
      GreyGramWeight VARCHAR(30) NULL,
      PaperTube VARCHAR(30) NULL,
      ShrinkMethod VARCHAR(30) NULL,
      AdditionalRequirements TEXT NULL,
      Status VARCHAR(20) NOT NULL DEFAULT '已登记',
      Remark TEXT NULL,
      ScheduledAt DATETIME NULL,
      ScheduledBy VARCHAR(30) NULL,
      CardPrintedAt DATETIME NULL,
      CardPrintedBy VARCHAR(30) NULL,
      CreatedBy VARCHAR(30) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_production_order_customer (Customer),
      KEY idx_production_order_status (Status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 工艺预设：按账套和加工品名保存默认工艺，登记订单时自动带出。
    await q(`CREATE TABLE IF NOT EXISTS ProductionProcessPreset (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      ProductName VARCHAR(80) NOT NULL,
      ProcessesJson TEXT NOT NULL,
      AccountSet VARCHAR(50) NOT NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uk_production_process_preset (AccountSet, ProductName)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 开卡用料快照：保存订单确认时选中的白坯批次，流转卡打印后仍可完整追溯。
    await q(`CREATE TABLE IF NOT EXISTS ProductionOrderMaterial (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      OrderId INT NOT NULL,
      GreyBatchId INT NOT NULL,
      BatchNo VARCHAR(30) NULL,
      Customer VARCHAR(50) NULL,
      FabricName VARCHAR(80) NULL,
      Meters DECIMAL(12,2) NOT NULL DEFAULT 0,
      WeightKg DECIMAL(12,2) NOT NULL DEFAULT 0,
      GreyPieces INT NOT NULL DEFAULT 0,
      IqcStatus VARCHAR(10) NULL,
      Warehouse VARCHAR(50) NULL,
      Location VARCHAR(30) NULL,
      SortOrder INT NOT NULL DEFAULT 0,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_production_order_grey (OrderId, GreyBatchId),
      KEY idx_production_material_grey (GreyBatchId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS ProductionOrderEvent (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      OrderId INT NOT NULL,
      Action VARCHAR(30) NOT NULL,
      Detail VARCHAR(500) NULL,
      Operator VARCHAR(30) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_production_event_order (OrderId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 生产工序登记：流程卡扫码识别缸号，工号识别实际作业人员，用于计件/工作量财务统计。
    await q(`CREATE TABLE IF NOT EXISTS ProductionWorkRecord (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      OrderId INT NOT NULL,
      OrderNo VARCHAR(30) NOT NULL,
      EmployeeId INT NOT NULL,
      EmployeeNo VARCHAR(20) NOT NULL,
      EmpName VARCHAR(30) NOT NULL,
      Dept VARCHAR(30) NULL,
      ProcessName VARCHAR(30) NOT NULL,
      Quantity DECIMAL(12,2) NOT NULL DEFAULT 0,
      CompletedPieces INT NOT NULL DEFAULT 0,
      Unit VARCHAR(10) NOT NULL DEFAULT '米',
      Source VARCHAR(20) NOT NULL DEFAULT '刷卡终端',
      DeviceName VARCHAR(80) NULL,
      CarNo VARCHAR(30) NOT NULL DEFAULT '',
      WeightKg DECIMAL(12,2) NOT NULL DEFAULT 0,
      ProcessCompleted TINYINT NOT NULL DEFAULT 0,
      RegisteredAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_work_order_emp_process_car (OrderId, EmployeeId, ProcessName, CarNo),
      KEY idx_work_employee_date (EmployeeId, RegisteredAt),
      KEY idx_work_order (OrderId),
      KEY idx_work_process (ProcessName)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN ReservedOrderId INT NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN ReservedAt DATETIME NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD INDEX idx_grey_reserved_order (ReservedOrderId)').catch(() => {});
    await q('ALTER TABLE ProductionWorkRecord ADD COLUMN CompletedPieces INT NOT NULL DEFAULT 0').catch(() => {});
    await q('ALTER TABLE ProductionWorkRecord ADD COLUMN CarNo VARCHAR(30) NULL').catch(() => {});
    await q('ALTER TABLE ProductionWorkRecord ADD COLUMN WeightKg DECIMAL(12,2) NOT NULL DEFAULT 0').catch(() => {});
    let processCompletedAdded = false;
    try {
      await q('ALTER TABLE ProductionWorkRecord ADD COLUMN ProcessCompleted TINYINT NOT NULL DEFAULT 0');
      processCompletedAdded = true;
    } catch (e) {}
    if (processCompletedAdded) {
      await q('UPDATE ProductionWorkRecord SET ProcessCompleted = 1').catch(() => {});
    }
    await q("UPDATE ProductionWorkRecord SET CarNo = '' WHERE CarNo IS NULL").catch(() => {});
    await q("ALTER TABLE ProductionWorkRecord MODIFY COLUMN CarNo VARCHAR(30) NOT NULL DEFAULT ''").catch(() => {});
    await q('ALTER TABLE ProductionWorkRecord DROP INDEX uk_work_order_emp_process').catch(() => {});
    await q('ALTER TABLE ProductionWorkRecord ADD UNIQUE KEY uk_work_order_emp_process_car (OrderId, EmployeeId, ProcessName, CarNo)').catch(() => {});
    await q(`UPDATE ProductionWorkRecord r JOIN ProductionOrder o ON o.Id = r.OrderId
      SET r.CompletedPieces = o.Pieces WHERE r.CompletedPieces = 0 AND o.Pieces > 0`).catch(() => {});
    // 白胚库存以匹数为准；重量、米数作为入库时的参考数据。
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Pieces INT NOT NULL DEFAULT 0').catch(() => {});
    await q('ALTER TABLE ProductionOrderMaterial ADD COLUMN GreyPieces INT NOT NULL DEFAULT 0').catch(() => {});
    try {
      const legacyGreyRows = await q(`SELECT Id, DetailsJson FROM GreyFabricBatch
        WHERE Pieces = 0 AND DetailsJson IS NOT NULL AND DetailsJson <> ''`);
      for (const row of legacyGreyRows) {
        try {
          const details = JSON.parse(row.DetailsJson);
          const pieces = (Array.isArray(details) ? details : [])
            .reduce((sum, item) => sum + (Number(item.PackageCount) || 0), 0);
          if (pieces > 0) await q('UPDATE GreyFabricBatch SET Pieces=? WHERE Id=?', [pieces, row.Id]);
        } catch (e) {}
      }
      await q(`UPDATE ProductionOrderMaterial m
        JOIN GreyFabricBatch g ON g.Id = m.GreyBatchId
        SET m.GreyPieces = g.Pieces
        WHERE m.GreyPieces = 0 AND g.Pieces > 0`).catch(() => {});
    } catch (e) {}
    await q(`CREATE TABLE IF NOT EXISTS Config (
      K VARCHAR(50) PRIMARY KEY, V TEXT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 仓库业务单：白胚/成品出入库的打印快照，每个业务方向与来源批次唯一。
    await q(`CREATE TABLE IF NOT EXISTS InventoryBill (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      BillNo VARCHAR(30) NOT NULL,
      BillType VARCHAR(20) NOT NULL,
      SourceId INT NOT NULL,
      BatchNo VARCHAR(30) NOT NULL,
      TankNo VARCHAR(20) NULL,
      Customer VARCHAR(50) NULL,
      FabricName VARCHAR(50) NULL,
      Color VARCHAR(30) NULL,
      Meters DECIMAL(12,2) NOT NULL DEFAULT 0,
      WeightKg DECIMAL(12,2) NOT NULL DEFAULT 0,
      Grade VARCHAR(10) NULL,
      InType VARCHAR(30) NULL,
      Warehouse VARCHAR(50) NULL,
      Location VARCHAR(20) NULL,
      Destination VARCHAR(100) NULL,
      Driver VARCHAR(50) NULL,
      Remark VARCHAR(500) NULL,
      Operator VARCHAR(30) NULL,
      BillDate DATE NOT NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_inventory_bill_no (BillNo),
      UNIQUE KEY uk_inventory_bill_source (BillType, SourceId),
      KEY idx_inventory_bill_date (BillDate, Id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 用户级界面与打印偏好：数据库为真值，客户端本地仅作启动/离线缓存。
    await q(`CREATE TABLE IF NOT EXISTS UserPreference (
      UserId INT NOT NULL,
      PrefKey VARCHAR(40) NOT NULL,
      PrefValue LONGTEXT NULL,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (UserId, PrefKey),
      KEY idx_user_preference_key (PrefKey)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 客户端授权：序列号（绑定机器码，支持有效期/吊销）+ 机器码申请记录
    await q(`CREATE TABLE IF NOT EXISTS License (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Serial VARCHAR(100) NOT NULL UNIQUE,      -- 完整序列号（含连字符）
      MachineCode VARCHAR(30) NOT NULL,          -- 绑定机器码（显示格式 XXXX-XXXX-XXXX-XXXX）
      MachineHash VARBINARY(10) NOT NULL,        -- 机器码指纹（解密校验用）
      Note VARCHAR(100) NULL,                    -- 备注（如 使用人/电脑名）
      ExpiresAt DATETIME NULL,                   -- 到期时间（NULL = 永久）
      Status VARCHAR(10) NOT NULL DEFAULT '启用', -- 启用 / 吊销
      VerifyCount INT NOT NULL DEFAULT 0,        -- 客户端验证次数
      LastVerifyAt DATETIME NULL,
      LastVerifyIP VARCHAR(45) NULL,
      IssuedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS LicenseReq (
      MachineCode VARCHAR(30) PRIMARY KEY,
      FirstSeen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      LastSeen DATETIME NULL,
      LastIP VARCHAR(45) NULL,
      ReqCount INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 流程卡终端：一键申请、后台审批、单机设备密钥。
    await q(`CREATE TABLE IF NOT EXISTS ProductionTerminal (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      DeviceCode VARCHAR(32) NOT NULL UNIQUE,
      StationName VARCHAR(80) NULL,
      HostName VARCHAR(80) NULL,
      Status VARCHAR(20) NOT NULL DEFAULT '待审批',
      DeviceKey VARCHAR(80) NULL UNIQUE,
      LastIP VARCHAR(45) NULL,
      RequestCount INT NOT NULL DEFAULT 0,
      ApprovedAt DATETIME NULL,
      ApprovedBy VARCHAR(50) NULL,
      LastSeen DATETIME NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS Attendance (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      EmployeeId INT NOT NULL,
      Date CHAR(10) NOT NULL,
      ClockIn VARCHAR(5) NULL,
      ClockOut VARCHAR(5) NULL,
      Status VARCHAR(10) NOT NULL DEFAULT '正常',
      Note VARCHAR(200) NULL,
      UNIQUE KEY uk_emp_date (EmployeeId, Date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS LeaveReq (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      EmployeeId INT NOT NULL,
      Type VARCHAR(10) NOT NULL,
      StartDate CHAR(10) NOT NULL,
      EndDate CHAR(10) NOT NULL,
      Days DECIMAL(4,1) NOT NULL DEFAULT 1,
      Reason VARCHAR(200) NULL,
      Status VARCHAR(10) NOT NULL DEFAULT '已批准',
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 库存（染化料 / 配件）+ 库存流水
    await q(`CREATE TABLE IF NOT EXISTS StockItem (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Kind VARCHAR(10) NOT NULL,
      Code VARCHAR(30) NOT NULL,
      Name VARCHAR(50) NOT NULL,
      Cat VARCHAR(10) NULL,
      Spec VARCHAR(60) NULL,
      Device VARCHAR(50) NULL,
      Unit VARCHAR(10) NOT NULL DEFAULT 'kg',
      Qty DECIMAL(12,2) NOT NULL DEFAULT 0,
      SafeQty DECIMAL(12,2) NOT NULL DEFAULT 0,
      Price DECIMAL(12,2) NOT NULL DEFAULT 0,
      Status VARCHAR(10) NOT NULL DEFAULT '正常',
      LastMoveAt DATETIME NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_kind_code (Kind, Code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS StockMove (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      ItemId INT NOT NULL,
      Kind VARCHAR(10) NOT NULL,
      Qty DECIMAL(12,2) NOT NULL,
      Reason VARCHAR(100) NULL,
      Operator VARCHAR(20) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_item (ItemId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 配方库
    await q(`CREATE TABLE IF NOT EXISTS Recipe (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Code VARCHAR(30) NOT NULL UNIQUE,
      ColorName VARCHAR(30) NOT NULL,
      Swatch VARCHAR(10) NULL,
      FabricName VARCHAR(50) NULL,
      DyeType VARCHAR(20) NULL,
      DeltaE DECIMAL(4,2) NULL,
      UseCount INT NOT NULL DEFAULT 0,
      Status VARCHAR(10) NOT NULL DEFAULT '待确认',
      Customer VARCHAR(50) NULL,
      Note VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UpdatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 员工基本工资（薪资管理用）
    await q('ALTER TABLE Employee ADD COLUMN BasePay DECIMAL(10,2) NOT NULL DEFAULT 0').catch(() => {});
    // 考勤组（分组班次）
    await q(`CREATE TABLE IF NOT EXISTS AttGroup (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      Name VARCHAR(30) NOT NULL,
      WorkStart VARCHAR(5) NOT NULL DEFAULT '08:30',
      WorkEnd VARCHAR(5) NOT NULL DEFAULT '17:30',
      WorkDays VARCHAR(20) NOT NULL DEFAULT '1,2,3,4,5',
      Remark VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q('ALTER TABLE Employee ADD COLUMN GroupId INT NULL').catch(() => {});
    // 白胚批次：入库类型 / 物料来源 / 送货司机 / 装卸人员（入库登记扩展字段）
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN InType VARCHAR(30) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Origin VARCHAR(100) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Driver VARCHAR(50) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Unloader VARCHAR(100) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Warehouse VARCHAR(50) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN AccountSet VARCHAR(50) NULL').catch(() => {});
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN Salesman VARCHAR(50) NULL').catch(() => {});
    await q("ALTER TABLE GreyFabricBatch ADD COLUMN Unit VARCHAR(10) NOT NULL DEFAULT '公斤'").catch(() => {});
    // 白坯入库单明细：一张入库单可登记多行坯布，米数/重量仍写回主记录供库存链路使用。
    await q('ALTER TABLE GreyFabricBatch ADD COLUMN DetailsJson LONGTEXT NULL').catch(() => {});
    // 多账套：两个工厂共用一套系统与登录账号，业务数据按账套隔离。
    const accountTables = [
      'Customer', 'GreyFabricBatch', 'ProductionOrder', 'ProductionOrderMaterial',
      'ProductionOrderEvent', 'DyeTask', 'FgBatch', 'FgBatchChangeLog', 'FgCodeChangeLog',
      'InventoryBill', 'SettleLine', 'StockItem', 'StockMove', 'ProductionWorkRecord', 'Recipe', 'Salary'
    ];
    for (const table of accountTables) {
      await q(`ALTER TABLE ${table} ADD COLUMN AccountSet VARCHAR(50) NULL`).catch(() => {});
      await q(`ALTER TABLE ${table} ADD INDEX idx_${table.toLowerCase()}_account (AccountSet)`).catch(() => {});
    }
    for (const table of accountTables) {
      await q(`UPDATE ${table} SET AccountSet = '01生产厂' WHERE AccountSet IS NULL OR AccountSet = ''`).catch(() => {});
    }
    // 成品细码单人工校正后的分卷明细（JSON）；为空时继续按批次总量自动分卷。
    await q('ALTER TABLE FgBatch ADD COLUMN RollsJson LONGTEXT NULL').catch(() => {});
    await q('ALTER TABLE FgBatch ADD COLUMN CodeRemark TEXT NULL').catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS FgCodeChangeLog (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      FgBatchId INT NOT NULL,
      BatchNo VARCHAR(30) NULL,
      BeforeRemark TEXT NULL,
      AfterRemark TEXT NULL,
      BeforeJson LONGTEXT NULL,
      AfterJson LONGTEXT NULL,
      Operator VARCHAR(30) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_fg_code_log_batch (FgBatchId, CreatedAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    await q(`CREATE TABLE IF NOT EXISTS FgBatchChangeLog (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      FgBatchId INT NOT NULL,
      BatchNo VARCHAR(30) NULL,
      BeforeJson LONGTEXT NULL,
      AfterJson LONGTEXT NULL,
      Operator VARCHAR(30) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_fg_batch_log_batch (FgBatchId, CreatedAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    // 月度工资单
    await q(`CREATE TABLE IF NOT EXISTS Salary (
      Id INT AUTO_INCREMENT PRIMARY KEY,
      EmployeeId INT NOT NULL,
      EmpName VARCHAR(30) NOT NULL,
      Dept VARCHAR(30) NULL,
      Month CHAR(7) NOT NULL,
      BasePay DECIMAL(10,2) NOT NULL DEFAULT 0,
      OtHours DECIMAL(6,1) NOT NULL DEFAULT 0,
      OtPay DECIMAL(10,2) NOT NULL DEFAULT 0,
      Bonus DECIMAL(10,2) NOT NULL DEFAULT 0,
      Deduction DECIMAL(10,2) NOT NULL DEFAULT 0,
      Insurance DECIMAL(10,2) NOT NULL DEFAULT 0,
      NetPay DECIMAL(10,2) NOT NULL DEFAULT 0,
      Status VARCHAR(10) NOT NULL DEFAULT '草稿',
      Remark VARCHAR(200) NULL,
      CreatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_emp_month (EmployeeId, Month)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => {});
    const rows = await q('SELECT COUNT(*) AS n FROM AppUser');
    if (rows[0].n === 0 && process.env.INIT_ADMIN_PASSWORD) {
      await q(`INSERT INTO AppUser (Username,PasswordHash,Name,Role) VALUES (?,?,?,?)`,
        [process.env.INIT_ADMIN_USERNAME || 'admin', sha256(process.env.INIT_ADMIN_PASSWORD), process.env.INIT_ADMIN_NAME || '管理员', '厂长']);
      console.log('[DB] 已按环境配置创建初始管理员');
    } else if (rows[0].n === 0) {
      console.warn('[DB] 用户表为空；设置 INIT_ADMIN_PASSWORD 后重启以创建管理员');
    }
    // 清理已下线模块，并补齐当前业务页面权限；未知角色及其可见范围保持不动。
    try {
      const rpRows = await q("SELECT V FROM Config WHERE K = 'ROLE_PAGES'");
      if (rpRows.length && rpRows[0].V) {
        const rp = JSON.parse(rpRows[0].V);
        let changed = false;
        const allowed = new Set([
          'dashboard', 'production', 'greystock', 'fgstock', 'parts', 'dyes',
          'customers', 'purchase', 'settlement', 'hr',
        ]);
        const roleBaseline = {
          '车间主任': ['dashboard','production','greystock','fgstock','dyes'],
          '业务员': ['dashboard','production','fgstock','customers','settlement'],
          '操作员': ['dashboard','production','greystock','fgstock'],
          '老板': ['dashboard','production','greystock','fgstock','parts','dyes','customers','purchase','settlement'],
        };
        for (const [role, pages] of Object.entries(rp)) {
          if (!Array.isArray(pages)) continue;
          const next = pages.filter(page => allowed.has(page));
          for (const page of (roleBaseline[role] || [])) {
            if (!next.includes(page)) next.push(page);
          }
          if (JSON.stringify(next) !== JSON.stringify(pages)) {
            rp[role] = next;
            changed = true;
          }
        }
        if (changed) {
          await q("INSERT INTO Config (K, V) VALUES ('ROLE_PAGES', ?) ON DUPLICATE KEY UPDATE V = VALUES(V)", [JSON.stringify(rp)]);
        }
      }
    } catch (e) {}
  } catch (e) { console.error('[DB] 业务表初始化失败:', e.message); }
};
