# 智染云 ERP · 唯一服务端（管理后台 + ERP 业务）

2026-11-13 起为**两层架构**：本目录是项目里唯一的服务端进程，同时提供
① 管理后台（账号 / 权限 / 设备 / 日志 / 系统配置）和 ② ERP 全部业务接口
（客户、宿舍、员工、考勤、白胚仓、染缸任务、成品仓、结算、质检、库存、配方、薪资）。
原来的独立业务服务端（server-erp / app/server.js）已合并进来并删除，
源码留档在 `../_已删除_业务服务端_备份_20261113/`。

`app/` 目录只是 Electron 纯壳客户端：读 `config.json` 的 `serverUrl`，加载本服务端托管的 `/erp.html`，不内嵌后端、不连数据库。

```
server-admin/
├── server.js              服务端主程序（Express，默认 3100）
├── routes/business.js     ERP 业务路由模块（86 个接口，由 server.js 挂载）
├── routes/schema.js       业务表建表 + 种子数据（由 initDb 调用）
├── admin.html             管理后台页面
├── erp.html               ERP 业务页面（客户端加载的页面）
├── vendor/                Vue3 + Element Plus + ECharts 离线资源
├── electron/main.js       桌面版启动器（托盘 + 单实例 + 用户目录）
├── build/                 应用图标 icon.ico、托盘图标 tray.png
├── config.json            本机配置（数据库、端口）※不要提交到仓库
├── config.example.json    配置模板
├── build-sea.js           备选：无 Electron 的控制台版 exe 构建脚本
└── package.json
```

## 快速启动

```bash
cd server-admin
npm install     # 首次
npm start       # 或 node server.js
```

- 管理后台：浏览器打开 `http://<服务器IP>:3100/`（等同 `/admin.html`），**厂长 / 管理员**账号登录。
- ERP 业务页：`http://<服务器IP>:3100/erp.html`，**任意角色**均可登录（车间主任 / 操作员 / 业务员 / 老板），管理类接口仍限厂长 / 管理员。
- 客户端 exe：读 `app/config.json` 的 `serverUrl`（默认端口 3100），加载 `/erp.html`。

## 打包成 exe（与客户端一致的桌面版）

```bash
cd server-admin
npm install
npm run build   # 产物：dist/智染云ERP-服务端.exe
```

- 与客户端同一套打包方式（Electron portable）与同一套窗口效果：**无边框窗口**，标题栏由页面自绘（顶部拖拽移动，右上角最小化 / 最大化 / 关闭按钮），登录时小窗、进入主界面自动放大。
- 关闭窗口只是最小化到系统托盘（服务不停）；托盘右键菜单：打开管理后台 / 在浏览器中打开（网页端）/ 打开程序目录 / 查看运行日志 / 退出服务端。
- 网页端同时可用：窗口版启动后，局域网内任何电脑可用浏览器访问 `http://<本机IP>:3100/`，界面里不会出现窗口控制按钮。
- 单实例：重复双击不会起第二个服务进程，只会把已有窗口调出来。
- 首次运行在 exe 同目录生成 `config.json`（数据库等配置，可编辑后重启）与 `www/`（后台页面，可替换更新而无需重新打包），另有 `logs/`（`server.log` 运行日志、`boot.log` 启动追踪）。
- 目标机器**无需安装 Node**；产物约 270 MB（Electron 运行时）。
- 打包原理：`electron-builder --win portable`，入口 `electron/main.js`；portable 每次运行解压到临时目录，所以用户目录用 `PORTABLE_EXECUTABLE_DIR` 定位到 exe 旁边。
- 备选：`npm run build:console` 会产出 Node SEA 单文件控制台版（约 88 MB，有黑窗口，适合当 Windows 服务托管）。

## 配置（config.json）

```json
{
  "port": 3100,
  "erpBaseUrl": "http://192.168.50.253:3000",
  "db": { "host": "192.168.50.253", "port": 3307, "user": "root", "password": "******", "database": "dyeerp" }
}
```

| 字段 | 说明 |
|---|---|
| `port` | 本后台监听端口，默认 3100 |
| `erpBaseUrl` | ERP 业务服务地址。客户端入口、健康检查、设备推送点、模拟推送都指向它 |
| `openBrowser` | exe 启动后是否自动打开浏览器（默认 true，服务器上可设 false） |
| `db` | MySQL 连接信息，与 ERP 服务共用同一个库 |

也可以用环境变量覆盖（优先级更高）：`PORT`、`ERP_BASE_URL`、`DB_HOST`、`DB_PORT`、`DB_USER`、`DB_PASS`、`DB_NAME`。

## 功能

| 板块 | 内容 |
|---|---|
| 服务概览 | 后台服务运行状态、数据库连接、各表数据量、今日考勤、24h 活跃设备、最近操作 |
| 接口配置 | 管理后台 / ERP 服务地址、客户端入口、设备密钥与推送端点、已登记设备、推送日志、REST 接口清单 |
| 功能配置 | 公司信息、全局考勤规则（支持跨零点）、19 个模块的开关 |
| 账号与权限 | 账号开通 / 重置密码 / 停用 / 删除 / 改角色；角色 × 模块权限矩阵（保存后客户端刷新即生效） |
| 操作日志 | 全量审计记录，关键词搜索 + 分页 |
| 序列号管理 | 查看客户端机器码申请；按机器码生成永久 / 限期序列号；复制、吊销、恢复、重发与删除；记录验证次数、时间和来源 IP |
| 考勤设备 | 中控 ZKTeco PUSH、海康 ISAPI 推送 / 服务端拉取、钉钉开放平台同步；设备地址、账号、接入密钥和人员映射统一保存在服务端 |
| 生产管理 | 客户加工订单登记；按加工品名预设默认工艺并允许订单内增删；按客户、品名、色号、规格、数量、价格及加工要求建档；检索白坯库存开卡并锁定批次；生成 A4 生产流转卡；订单作废自动释放白坯 |

## 客户端激活流程

1. 客户端启动后依次检测服务端、数据库、版本和本机授权。
2. 未授权时自动显示本机机器码，客户把机器码发给管理员。
3. 管理员进入后台「授权管理 → 序列号管理」，填写机器码并选择永久或限期，生成后复制序列号。
4. 客户把序列号粘贴到客户端激活窗口。服务端在线校验后，客户端保存序列号并进入 ERP。
5. 重发序列号时同机旧号自动吊销；被吊销、过期或失效的客户端会直接回到激活窗口，可粘贴新号继续。

序列号由服务端私有密钥生成，客户端不包含生成密钥。序列号绑定机器码，并带到期日、签发日和随机盐；服务端同时校验数据库签发记录、状态和机器码，复制到其他电脑无法使用。

## 与 ERP 服务的关系

- **配置、权限、账号、日志**：本后台直接读写数据库，ERP 服务与客户端读取同一份数据，改完即时生效。
- **考勤硬件**：设备配置仅在服务端维护。中控使用 `/iclock/cdata`，海康和通用网关使用 `POST /api/attendance/device`；钉钉和海康拉取模式由服务端主动同步。
- **客户端**：只读取 `/api/attendance` 中已经归集好的考勤结果，不保存硬件地址、账号或密钥，也不直连考勤机。

## 常驻运行（Windows）

- **桌面版（推荐）**：把 `dist/智染云ERP-服务端.exe` 放到固定目录（如 `D:\ERP-Server\`），双击运行后驻留托盘；开机自启可把快捷方式放进启动目录：

```bat
:: 开机自动启动（放入 shell:startup 目录的快捷方式即可，也可用命令）
start "" "D:\ERP-Server\智染云ERP-服务端.exe"
```

- **控制台版 / 注册为服务**（适合无人值守服务器，用 `npm run build:console` 产出的 88 MB 版本）：

```bat
nssm install ZhiyanAdmin "D:\ERP-Server\智染云ERP-服务端-console.exe"
nssm set ZhiyanAdmin AppDirectory "D:\ERP-Server"
nssm start ZhiyanAdmin
```

局域网访问需放行端口：`netsh advfirewall firewall add rule name="ERP Admin 3100" dir=in action=allow protocol=TCP localport=3100`

## 安全提示

- 仅「厂长 / 管理员」角色可登录；同一 IP 连续 5 次密码错误锁定 1 分钟。
- `vendor` 与 `admin.html` 之外的目录不对外暴露，`config.json`（含数据库口令）无法通过 HTTP 读取。
- 会话保存在内存中（12 小时有效），重启服务后需重新登录。
- 建议只在内网使用；若要暴露到公网，请在前面加 Nginx 并启用 HTTPS。
