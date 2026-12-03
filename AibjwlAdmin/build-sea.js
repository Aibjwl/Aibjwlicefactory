/**
 * 构建单文件服务端 exe（Node SEA）
 * -----------------------------------------------------------------
 * 说明：pkg 在离线环境需要编译 Node 源码（缺 NASM/MSVC），改用 Node 自带的
 * Single Executable Application：esbuild 打成单文件 CJS → 生成 SEA blob →
 * 注入到同版本 node.exe 副本，得到无依赖的独立可执行文件。
 *
 * 用法：node build-sea.js
 * 产物：dist/智染云ERP-服务端.exe
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const OUT_EXE = path.join(DIST, '智染云ERP-服务端.exe');
const BUNDLE = path.join(DIST, 'server.bundle.cjs');
const BLOB = path.join(DIST, 'sea-prep.blob');
const SEA_CFG = path.join(DIST, 'sea-config.json');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function log(m) { console.log('[build] ' + m); }

fs.mkdirSync(DIST, { recursive: true });

/* 1. 打包服务端代码 */
log('打包 server.js …');
execFileSync(
  process.execPath,
  [
    path.join(ROOT, 'node_modules', 'esbuild', 'bin', 'esbuild'),
    path.join(ROOT, 'server.js'),
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node22',
    '--outfile=' + BUNDLE,
    '--log-level=warning',
  ],
  { stdio: 'inherit', cwd: ROOT }
);
log('bundle 大小 ' + (fs.statSync(BUNDLE).size / 1048576).toFixed(2) + ' MB');

/* 2. 静态资源清单（SEA 内无法 readdir） */
const vendorDir = path.join(ROOT, 'vendor');
const vendorFiles = fs.readdirSync(vendorDir).filter((f) => fs.statSync(path.join(vendorDir, f)).isFile());
fs.writeFileSync(path.join(DIST, 'vendor-manifest.json'), JSON.stringify(vendorFiles, null, 0), 'utf8');
const pluginRoot = path.join(ROOT, 'hik-plugin');
const pluginFiles = [];
function walkPlugin(dir, prefix) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walkPlugin(path.join(dir, entry.name), rel);
    else pluginFiles.push(rel);
  }
}
if (fs.existsSync(pluginRoot)) walkPlugin(pluginRoot, '');
fs.writeFileSync(path.join(DIST, 'hik-plugin-manifest.json'), JSON.stringify(pluginFiles, null, 0), 'utf8');
// 页面拆分出的子资源目录（erp/、admin/、monitor/、assets/，含子目录递归）
function walkDir(root, prefix, out) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) walkDir(path.join(root, entry.name), rel, out);
    else out.push(rel);
  }
}
const subDirs = ['erp', 'admin', 'monitor', 'assets'];
const subAssets = {}; // dir -> 文件相对列表
for (const dir of subDirs) {
  const dirPath = path.join(ROOT, dir);
  const list = [];
  if (fs.existsSync(dirPath)) walkDir(dirPath, '', list);
  subAssets[dir] = list;
  fs.writeFileSync(path.join(DIST, dir + '-manifest.json'), JSON.stringify(list, null, 0), 'utf8');
}

const assets = {
  'admin.html': path.join(ROOT, 'admin.html'),
  'erp.html': path.join(ROOT, 'erp.html'),
  'monitor.html': path.join(ROOT, 'monitor.html'),
  'vendor-manifest.json': path.join(DIST, 'vendor-manifest.json'),
  'hik-plugin-manifest.json': path.join(DIST, 'hik-plugin-manifest.json'),
};
for (const dir of subDirs) assets[dir + '-manifest.json'] = path.join(DIST, dir + '-manifest.json');
for (const f of vendorFiles) assets['vendor/' + f] = path.join(vendorDir, f);
for (const f of pluginFiles) assets['hik-plugin/' + f] = path.join(pluginRoot, f);
for (const dir of subDirs) for (const f of subAssets[dir]) assets[dir + '/' + f] = path.join(ROOT, dir, f);

/* 3. 生成 SEA 配置与 blob */
log('生成 SEA 配置（' + Object.keys(assets).length + ' 个内嵌资源）…');
fs.writeFileSync(
  SEA_CFG,
  JSON.stringify(
    { main: BUNDLE, output: BLOB, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, assets },
    null,
    2
  ),
  'utf8'
);
execFileSync(process.execPath, ['--experimental-sea-config', SEA_CFG], { stdio: 'inherit', cwd: ROOT });

/* 4. 复制 node.exe 并注入 blob */
log('复制运行底座 node.exe …');
fs.rmSync(OUT_EXE, { force: true });
fs.copyFileSync(process.execPath, OUT_EXE);

log('注入 SEA 载荷 …');
require('postject')
  .inject(OUT_EXE, 'NODE_SEA_BLOB', fs.readFileSync(BLOB), { sentinelFuse: FUSE })
  .then(() => {
    const mb = (fs.statSync(OUT_EXE).size / 1048576).toFixed(1);
    log('完成：' + OUT_EXE + '  (' + mb + ' MB)');
    fs.rmSync(BLOB, { force: true });
    fs.rmSync(SEA_CFG, { force: true });
  })
  .catch((e) => {
    console.error('[build] 注入失败：', e);
    process.exit(1);
  });
