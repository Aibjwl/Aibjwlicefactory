const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { spawn } = require('child_process');

const DDNS_VERSION = 'v6.18.0';
const DEFAULT_IPV4_URL = 'https://ddns.oray.com/checkip, https://ip.3322.net, https://4.ipw.cn, https://myip.ipip.net';
const DEFAULT_IPV6_URL = 'https://speed.neu6.edu.cn/getIP.php, https://v6.ident.me, https://6.ipw.cn';
const PROVIDERS = [
  { value: 'alidns', label: '阿里云', idLabel: 'AccessKey ID', secretLabel: 'AccessKey Secret' },
  { value: 'tencentcloud', label: '腾讯云', idLabel: 'SecretId', secretLabel: 'SecretKey' },
  { value: 'dnspod', label: 'DNSPod', idLabel: '无需填写', secretLabel: 'DNSPod Token' },
  { value: 'cloudflare', label: 'Cloudflare', idLabel: '无需填写', secretLabel: 'API Token' },
  { value: 'huaweicloud', label: '华为云', idLabel: 'AccessKey ID', secretLabel: 'Secret Access Key' },
  { value: 'baiducloud', label: '百度云', idLabel: 'AccessKey', secretLabel: 'Secret Key' },
  { value: 'callback', label: '自定义回调', idLabel: '回调 URL', secretLabel: 'RequestBody（可选）' },
];
const PROVIDER_VALUES = new Set(PROVIDERS.map(item => item.value));

module.exports = function registerDdns(app, options) {
  const { appDir, resourcesPath, adminAuth } = options;
  const dataDir = path.join(appDir, 'ddns-go');
  const configPath = path.join(dataDir, '.ddns_go_config.yaml');
  const logPath = path.join(appDir, 'logs', 'ddns-go.log');

  let child = null;
  let logStream = null;
  let startedAt = '';
  let lastError = '';

  function binaryCandidates() {
    return [
      process.env.DDNS_GO_BIN,
      path.join(appDir, 'bin', 'ddns-go.exe'),
      resourcesPath && path.join(resourcesPath, 'ddns-go', 'ddns-go.exe'),
      resourcesPath && path.join(resourcesPath, 'app.asar.unpacked', 'bin', 'ddns-go.exe'),
    ].filter(Boolean);
  }

  function findBinary() {
    return binaryCandidates().find(file => fs.existsSync(file)) || '';
  }

  function installed() {
    return !!findBinary();
  }

  function readConfig() {
    try {
      return yaml.load(fs.readFileSync(configPath, 'utf8')) || {};
    } catch (e) {
      return {};
    }
  }

  function configured() {
    const conf = readConfig();
    return conf.erp_enabled !== false && Array.isArray(conf.dnsconf) && conf.dnsconf.some(item => {
      const ipv4 = item && item.ipv4 || {};
      const ipv6 = item && item.ipv6 || {};
      return ipv4.enable || ipv6.enable;
    });
  }

  function logTail(limit = 30) {
    try {
      return fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean).slice(-limit).join('\n');
    } catch (e) {
      return '';
    }
  }

  function status() {
    return {
      installed: installed(),
      configured: configured(),
      running: !!(child && child.exitCode == null),
      version: DDNS_VERSION,
      startedAt,
      configPath,
      logPath,
      lastError: lastError || (!installed() ? '未找到 ddns-go 程序文件' : ''),
      logTail: logTail(),
    };
  }

  async function start() {
    if (child && child.exitCode == null) return status();
    if (!installed()) throw new Error('未找到内置 ddns-go 程序文件');
    if (!configured()) throw new Error('请先保存 DDNS 配置');

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    logStream = fs.createWriteStream(logPath, { flags: 'a' });
    await new Promise((resolve, reject) => {
      logStream.once('open', resolve);
      logStream.once('error', reject);
    });
    logStream.write(`\n===== ${new Date().toLocaleString('zh-CN', { hour12: false })} 启动 ddns-go ${DDNS_VERSION} =====\n`);

    lastError = '';
    startedAt = new Date().toLocaleString('zh-CN', { hour12: false });
    child = spawn(findBinary(), ['-noweb', '-c', configPath], {
      cwd: dataDir,
      windowsHide: true,
      stdio: ['ignore', logStream, logStream],
    });

    child.on('error', error => {
      lastError = error.message;
      try { logStream && logStream.end(); } catch (e) {}
      logStream = null;
    });
    child.on('exit', code => {
      if (code !== 0 && !lastError) lastError = `ddns-go 已退出，退出码 ${code}`;
      try { logStream && logStream.end(); } catch (e) {}
      logStream = null;
      child = null;
    });

    await new Promise(resolve => setTimeout(resolve, 600));
    if (!child || child.exitCode != null) {
      throw new Error(lastError || 'ddns-go 启动失败，请查看运行日志');
    }
    return status();
  }

  async function stop() {
    if (!child || child.exitCode != null) return status();
    const proc = child;
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 3000);
      proc.once('exit', () => { clearTimeout(timer); resolve(); });
      proc.kill();
    });
    return status();
  }

  function publicConfig() {
    const conf = readConfig();
    const item = Array.isArray(conf.dnsconf) ? (conf.dnsconf[0] || {}) : {};
    const dns = item.dns || {};
    const ipv4 = item.ipv4 || {};
    const ipv6 = item.ipv6 || {};
    const provider = PROVIDERS.find(p => p.value === dns.name) || PROVIDERS[0];
    const domains = [...new Set([...(ipv4.domains || []), ...(ipv6.domains || [])])]
      .map(domain => String(domain || '').trim()).filter(Boolean);
    return {
      enabled: conf.erp_enabled !== false && !!(ipv4.enable || ipv6.enable),
      provider: provider.value,
      providerLabel: provider.label,
      idLabel: provider.idLabel,
      secretLabel: provider.secretLabel,
      ipv4Enabled: !!ipv4.enable,
      ipv6Enabled: !!ipv6.enable,
      ipv6GetType: String(ipv6.gettype || 'url'),
      ipv6NetInterface: String(ipv6.netinterface || ''),
      ipv6Url: String(ipv6.url || DEFAULT_IPV6_URL),
      ipv6Interfaces: ipv6Interfaces(),
      domains: domains.join('\n'),
      ttl: String(item.ttl || ''),
      extParam: String(dns.extparam || ''),
      hasId: !!String(dns.id || '').trim(),
      hasSecret: !!String(dns.secret || '').trim(),
      providers: PROVIDERS,
    };
  }

  function cleanText(value, max) {
    return String(value == null ? '' : value).trim().slice(0, max);
  }

  function ipv6Interfaces() {
    return Object.entries(os.networkInterfaces()).map(([name, items]) => {
      const addresses = (items || [])
        .filter(item => !item.internal && (item.family === 'IPv6' || item.family === 6))
        .map(item => item.address);
      return addresses.length ? { name, addresses } : null;
    }).filter(Boolean);
  }

  app.get('/api/admin/ddns/status', adminAuth, (req, res) => {
    try { res.json({ ok: true, data: status() }); }
    catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.get('/api/admin/ddns/config', adminAuth, (req, res) => {
    try { res.json({ ok: true, data: publicConfig() }); }
    catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/ddns/config', adminAuth, async (req, res) => {
    try {
      const input = req.body || {};
      const provider = cleanText(input.provider, 30);
      if (!PROVIDER_VALUES.has(provider)) return res.status(400).json({ ok: false, message: '请选择有效的域名服务商' });
      const ipv4Enabled = input.ipv4Enabled !== false;
      const ipv6Enabled = input.ipv6Enabled === true;
      const ipv6GetType = ['url', 'netInterface', 'cmd'].includes(input.ipv6GetType) ? input.ipv6GetType : 'url';
      const ipv6NetInterface = cleanText(input.ipv6NetInterface, 100);
      const ipv6Url = cleanText(input.ipv6Url, 2000) || DEFAULT_IPV6_URL;
      if (!ipv4Enabled && !ipv6Enabled) return res.status(400).json({ ok: false, message: '请至少启用 IPv4 或 IPv6' });
      if (ipv6Enabled && ipv6GetType === 'url' && !/^https?:\/\//i.test(ipv6Url))
        return res.status(400).json({ ok: false, message: 'IPv6 获取接口必须是 http:// 或 https:// 地址' });
      if (ipv6Enabled && ipv6GetType === 'netInterface' && !ipv6Interfaces().some(item => item.name === ipv6NetInterface))
        return res.status(400).json({ ok: false, message: '请选择有效的 IPv6 网卡' });
      const domains = String(input.domains || '').split(/\r?\n/)
        .map(value => value.trim()).filter(Boolean).slice(0, 20);
      if (!domains.length) return res.status(400).json({ ok: false, message: '请填写至少一个域名' });
      if (domains.some(domain => /\s/.test(domain))) return res.status(400).json({ ok: false, message: '每个域名需单独一行' });

      const current = readConfig();
      const currentItem = Array.isArray(current.dnsconf) ? (current.dnsconf[0] || {}) : {};
      const currentDns = currentItem.dns || {};
      const sameProvider = provider === currentDns.name;
      const id = cleanText(input.id, 1000) || (sameProvider ? String(currentDns.id || '') : '');
      const secret = cleanText(input.secret, 2000) || (sameProvider ? String(currentDns.secret || '') : '');
      if (provider === 'callback' && !/^https?:\/\//i.test(id)) {
        return res.status(400).json({ ok: false, message: '请填写以 http:// 或 https:// 开头的回调 URL' });
      }
      if (provider !== 'callback' && provider !== 'dnspod' && provider !== 'cloudflare' && !id) {
        return res.status(400).json({ ok: false, message: '请填写服务商 ID / AccessKey' });
      }
      if (provider !== 'callback' && !secret) {
        return res.status(400).json({ ok: false, message: '请填写服务商密钥 / Token' });
      }

      const providerMeta = PROVIDERS.find(item => item.value === provider);
      const next = {
        erp_enabled: input.enabled !== false,
        dnsconf: [{
          name: providerMeta.label,
          ipv4: {
            enable: ipv4Enabled,
            gettype: 'url',
            url: DEFAULT_IPV4_URL,
            netinterface: '',
            cmd: '',
            domains: ipv4Enabled ? domains : [],
          },
          ipv6: {
            enable: ipv6Enabled,
            gettype: ipv6GetType,
            url: ipv6Url,
            netinterface: ipv6NetInterface,
            cmd: '',
            ipv6reg: '',
            domains: ipv6Enabled ? domains : [],
          },
          dns: {
            name: provider,
            id,
            secret,
            extparam: cleanText(input.extParam, 500),
          },
          ttl: cleanText(input.ttl, 20),
          httpinterface: '',
        }],
        notallowwanaccess: true,
        lang: 'zh',
      };

      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(configPath, yaml.dump(next, { noRefs: true, lineWidth: 120 }), { mode: 0o600 });
      await stop();
      if (input.enabled !== false) await start();
      res.json({ ok: true, data: status(), message: 'DDNS 配置已保存' });
    } catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/ddns/start', adminAuth, async (req, res) => {
    try { res.json({ ok: true, data: await start() }); }
    catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  app.post('/api/admin/ddns/stop', adminAuth, async (req, res) => {
    try { res.json({ ok: true, data: await stop() }); }
    catch (e) { res.status(500).json({ ok: false, message: e.message }); }
  });

  return { start, stop, status };
};
