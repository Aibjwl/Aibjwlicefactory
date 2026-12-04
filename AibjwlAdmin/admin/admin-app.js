/**
 * 智染云 ERP · 管理后台应用组装根
 * 各功能块拆分在 admin/pages/*.js（Vue mixin，挂到 window.ADMIN_MIXINS），
 * 本文件只负责把它们合并成一个 Vue 应用并挂载。
 */
const { createApp } = Vue;
const EP = ElementPlus;

const app = createApp({
  mixins: [
    window.ADMIN_MIXINS['system'],
    window.ADMIN_MIXINS['syscfg'],
    window.ADMIN_MIXINS['ddns'],
    window.ADMIN_MIXINS['license'],
    window.ADMIN_MIXINS['terminal-dev'],
    window.ADMIN_MIXINS['att-dev'],
    window.ADMIN_MIXINS['monitor-dev'],
  ],
  data() {
    return {
      isDesktop: !!window.winAPI,
      ready: false,
      token: localStorage.getItem('erp_admin_token') || '',
      user: null,
      icons: {
        User: ElementPlusIconsVue.User,
        Lock: ElementPlusIconsVue.Lock,
      },
      loginForm: { username: '', password: '' },
      loginLoading: false,
      loginErr: '',
      refreshing: false,
      page: 'home',
      ov: { service: {}, sys: {}, db: {} },
      sysForm: { company: '', factory: '', address: '', phone: '' },
      sysSaving: false,
      zlmForm: { apiUrl: '', secret: '' },
      zlmSaving: false,
      zlmTestResult: '',
      zlmTestOk: false,
      zlmConnected: false,
      zlmChecking: false,
      zlmShowForm: false,
      autoTimer: null,
      genDlg: { visible: false, saving: false, machineCode: '', forever: true, days: 365, note: '', result: '', resultExp: '', resultVisible: false },
      termDevList: [], termDevLoading: false,
      termDlg: { visible: false, saving: false, id: null, deviceCode: '', stationName: '', deviceKey: '' },
    };
  },
  computed: {
    origin() { return location.origin; },
    crumbTitle() { return { home: '服务器信息', camera: '摄像头信息', syscfg: '系统信息', ddns: 'DDNS 配置', license: '序列号管理', terminal: '流程卡终端', attdev: '考勤设备' }[this.page] || '服务器信息'; },
    crumbSub() { return { home: '服务运行状态 · 数据库连接 · 服务器参数', camera: '监控分组 · 录像机 · IP 摄像头 · 仅维护设备信息', syscfg: '厂名 / 公司信息 · 前端单据展示用', ddns: '动态域名 · 公网 IP 自动解析 · ddns-go', license: '机器码授权 · 客户端激活 · 吊销与续期', terminal: '刷卡机一键申请 · 后台审批 · 单机设备密钥', attdev: '中控 / 海康 / 钉钉集中配置 · 客户端只读取考勤结果' }[this.page] || ''; },
  },
  watch: {
    // 切页时按需加载
    page(p) {
      if (p === 'camera') { this.loadMonitorDevices(); this.loadZlmStatus(); }
      if (p === 'syscfg' && !this.sysForm.company) this.loadSysCfg();
      if (p === 'ddns') this.loadDdnsConfig();
      if (p === 'license') this.loadLicenses();
      if (p === 'terminal') this.loadTerminalDevices();
      if (p === 'attdev') this.loadAttendanceDevices();
    },
    // 桌面版：登录页小窗，进入主界面恢复原窗口尺寸（与原版一致）
    ready(v) { if (window.winAPI) window.winAPI.resize(v ? 1360 : 900, v ? 860 : 620); },
  },
  mounted() {
    if (window.winAPI) {
      document.body.classList.add('desktop');
      window.winAPI.resize(900, 620);
    }
    this.checkSession();
  },
  methods: {
    async api(path, opt = {}) {
      const headers = Object.assign({ 'Content-Type': 'application/json' }, opt.headers || {});
      if (this.token) headers.Authorization = 'Bearer ' + this.token;
      const r = await fetch(path, Object.assign({}, opt, { headers }));
      const j = await r.json().catch(() => ({ ok: false, message: '响应解析失败' }));
      if (r.status === 401) { this.logout(); throw new Error('登录已失效，请重新登录'); }
      return j;
    },
    copy(text) {
      navigator.clipboard.writeText(text).then(() => EP.ElMessage.success('已复制：' + text))
        .catch(() => EP.ElMessage.warning('复制失败，请手动选择'));
    },
    async doLogin() {
      this.loginErr = '';
      if (!this.loginForm.username || !this.loginForm.password) { this.loginErr = '请输入账号和密码'; return; }
      this.loginLoading = true;
      try {
        const j = await this.api('/api/login', { method: 'POST', body: JSON.stringify(this.loginForm) });
        if (!j.ok) { this.loginErr = j.message || '登录失败'; this.loginLoading = false; return; }
        if (!['厂长', '管理员'].includes(j.user.role)) { this.loginErr = '仅「厂长 / 管理员」可进入管理后台'; this.loginLoading = false; return; }
        this.token = j.token;
        this.user = j.user;
        localStorage.setItem('erp_admin_token', j.token);
        this.ready = true;
        await this.loadOverview();
        this.startAutoRefresh();
      } catch (e) { this.loginErr = e.message || '无法连接服务器'; }
      this.loginLoading = false;
    },
    logout() {
      if (this.token) this.api('/api/logout', { method: 'POST' }).catch(() => {});
      localStorage.removeItem('erp_admin_token');
      this.token = ''; this.user = null; this.ready = false;
      this.stopAutoRefresh();
    },
    async checkSession() {
      if (!this.token) return;
      try {
        const j = await this.api('/api/me');
        if (j.ok && ['厂长', '管理员'].includes(j.user.role)) { this.user = j.user; this.ready = true; await this.loadOverview(); this.startAutoRefresh(); }
        else this.logout();
      } catch (e) { this.token = ''; localStorage.removeItem('erp_admin_token'); }
    },
    fmtTime(v) { return v ? String(v).replace('T', ' ').slice(0, 19) : '—'; },
    fmtDate(v) { return v ? new Date(v).toLocaleDateString('zh-CN') : '—'; },
    winMin() { if (window.winAPI) window.winAPI.minimize(); },
    winMax() { if (window.winAPI) window.winAPI.maximize(); },
    winClose() { if (window.winAPI) window.winAPI.close(); },
    userMenu(cmd) {
      if (cmd === 'logout') return this.logout();
      if (cmd === 'refresh') return this.refreshAll();
      if (cmd === 'browser') return window.open(location.origin + '/admin.html', '_blank');
    },
  },
});

for (const [k, c] of Object.entries(ElementPlusIconsVue)) app.component(k, c);
app.use(EP, { locale: ElementPlusLocaleZhCn });
app.mount('#app');
