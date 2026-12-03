/**
 * 智染云 ERP · 业务端应用组装根
 * 各业务域的功能模块拆分在 erp/pages/*.js（Vue mixin，挂到 window.ERP_MIXINS），
 * 本文件只负责把它们合并成一个 Vue 应用并挂载。
 * 页面加载顺序：erp.css → 页面模块(pages/*.js) → 本文件。
 */
const app = createApp({
  mixins: [
    window.ERP_MIXINS['dashboard'],
    window.ERP_MIXINS['production'],
    window.ERP_MIXINS['grey'],
    window.ERP_MIXINS['fg'],
    window.ERP_MIXINS['invprint'],
    window.ERP_MIXINS['sales'],
    window.ERP_MIXINS['hr'],
    window.ERP_MIXINS['attendance'],
    window.ERP_MIXINS['dorm'],
    window.ERP_MIXINS['salary'],
    window.ERP_MIXINS['stock'],
    window.ERP_MIXINS['monitor'],
  ],
  data() {
    return {
      page: 'dashboard',
      openPages: ['dashboard'],
      Search: ElementPlusIconsVue.Search,
      UserIcon: ElementPlusIconsVue.User,
      LockIcon: ElementPlusIconsVue.Lock,
      user: null,
      ROLE_PAGES: {
        '厂长': '*',
        '管理员': '*',
        '车间主任': ['dashboard', 'production', 'greystock', 'fgstock', 'dyes', 'monitor'],
        '业务员': ['dashboard', 'production', 'fgstock', 'customers', 'settlement'],
        '操作员': ['dashboard', 'production', 'greystock', 'fgstock'],
        '老板': ['dashboard', 'production', 'greystock', 'fgstock', 'parts', 'dyes', 'customers', 'purchase', 'settlement', 'monitor'],
      },
      token: localStorage.getItem('erp_token') || '',
      syscfg: { company: '', factory: '', workStart: '08:30', workEnd: '17:30', modules: {}, deviceKey: '' },
      loginForm: { username:'', password:'' },
      loginLoading: false,
      locked: false, lockPwd: '', lockError: '', lockLoading: false, lockClock: '', lockDate: '', _lockTimer: null,
      notices: [], logs: [],
      readNotices: [],
      lastMsgId: 0,
      changeDlg: { show: false, saving: false, old: '', n1: '', n2: '' },
      boot: {
        show: true, fade: false, progress: 0, fail: false,
        steps: [
          { name: 'net', text: '正在连接网络…', state: 'wait' },
          { name: 'db',  text: '正在连接数据库…', state: 'wait' },
          { name: 'upd', text: '正在检查更新…',   state: 'wait' },
        ],
      },
      skin: localStorage.getItem('erp_skin') || 'dark',
      globalRefreshPending: false,
      globalRefreshLoading: false,
      globalSearchKw: '',
      globalSearchVisible: false,
      nowDate: '',
      titles: { dashboard:'主页', monitor:'视频监控', prodTrack:'订单追踪', prodOrders:'登记订单', prodCardQuery:'订单白胚查询', prodWork:'工序登记', customers:'客户管理', greystock:'白胚仓库', greyIn:'白胚入库', greyOut:'白胚出库', greyQuery:'白胚综合查询', fgstock:'成品综合查询', fgCode:'成品细码单', fgIn:'成品入库单', parts:'配件仓库', partsCode:'配件编码', partsIn:'配件入库单', partsOut:'配件出库单', partsQuery:'配件出库查询', dyes:'染料仓库', dyesCode:'染料编码', dyesIn:'染料入库', dyesOut:'染料出库', purchase:'染化料采购', settlement:'加工费结算', hr:'员工管理' },
    };
  },
  computed: {
    pageTitle() { return this.titles[this.page] || '智染云 ERP'; },
    globalSearchResults() {
      const kw = String(this.globalSearchKw || '').trim().toLowerCase();
      if (!kw) return [];
      const out = [];
      const add = (kind, title, detail, page, term = '') => out.push({ key:`${kind}-${page}-${title}`, kind, title, detail, page, term });
      Object.entries(this.titles)
        .filter(([page, title]) => page !== 'dashboard' && this.can(page) && String(title).toLowerCase().includes(kw))
        .slice(0, 4)
        .forEach(([page, title]) => add('功能', title, '打开对应功能页面', page));
      if (this.can('production')) {
        this.prodOrders.filter(o => [o.OrderNo,o.Customer,o.ProductName,o.OurColorNo,o.CustomerColorNo].join(',').toLowerCase().includes(kw))
          .slice(0, 5).forEach(o => add('订单', o.OrderNo || '未编号订单', `${o.Customer || '未填写客户'} · ${o.ProductName || '未填写品名'}`, 'prodOrders', o.OrderNo || ''));
      }
      if (this.can('greystock')) {
        this.greyList.filter(g => [g.BatchNo,g.Customer,g.FabricName,g.Location].join(',').toLowerCase().includes(kw))
          .slice(0, 5).forEach(g => add('白胚', g.BatchNo || '未编号白胚', `${g.Customer || '未填写客户'} · ${g.FabricName || '未填写布种'}`, 'greyQuery', g.BatchNo || ''));
      }
      if (this.can('fgstock')) {
        this.fgBatches.filter(f => [f.BatchNo,f.TankNo,f.Customer,f.FabricName].join(',').toLowerCase().includes(kw))
          .slice(0, 5).forEach(f => add('成品', f.BatchNo || '未编号成品', `${f.Customer || '未填写客户'} · ${f.FabricName || '未填写布种'}`, 'fgstock', f.BatchNo || ''));
      }
      if (this.can('customers')) {
        this.customers.filter(c => [c.Name,c.Contact,c.Phone].join(',').toLowerCase().includes(kw))
          .slice(0, 4).forEach(c => add('客户', c.Name || '未命名客户', `${c.Contact || '未填写联系人'} · ${c.Phone || '未填写电话'}`, 'customers', c.Name || ''));
      }
      if (this.can('dyes')) {
        this.dyesStock.filter(d => [d.Code,d.Name,d.Spec].join(',').toLowerCase().includes(kw))
          .slice(0, 4).forEach(d => add('染化料', d.Name || d.Code, `${d.Code || ''} · ${d.Spec || '未填写规格'}`, 'dyesCode', d.Code || ''));
      }
      if (this.can('parts')) {
        this.partsStock.filter(p => [p.Code,p.Name,p.Spec].join(',').toLowerCase().includes(kw))
          .slice(0, 4).forEach(p => add('配件', p.Name || p.Code, `${p.Code || ''} · ${p.Spec || '未填写规格'}`, 'partsCode', p.Code || ''));
      }
      return out.slice(0, 12);
    },
    unreadNotices() { return this.notices.filter(n => !this.readNotices.includes(n.id)).length; },
    unreadMsgs() { return this.logs.filter(m => m.Id > this.lastMsgId).length; },
    rolePages() {
      if (!this.user) return [];
      const rp = (this.syscfg && this.syscfg.rolePages) || {};
      const v = rp[this.user.role] !== undefined ? rp[this.user.role] : this.ROLE_PAGES[this.user.role];
      return v === '*' ? null : (v || ['dashboard']);
    },
    canSeePricing() {
      return !!this.user && ['厂长', '管理员', '老板', '业务员'].includes(this.user.role);
    },
    isViewer() { return !!this.user && this.user.role === '老板'; },
    warehouses() {
      const w = this.syscfg && Array.isArray(this.syscfg.warehouses) ? this.syscfg.warehouses : [];
      return w.length ? w : [{ Name: '白胚仓库', Capacity: 100 }];
    },
    defaultWarehouse() {
      return this.warehouses.length ? this.warehouses[0].Name : '';
    },
    host() { return location.host; },
    operatorMyTasks() {
      if (!this.user || this.user.role !== '操作员') return [];
      const tasks = [];
      if (this.can('prodWork')) {
        this.dyeTasks
          .filter(t => t.Operator === this.user.name && t.Stage !== '已完成')
          .slice(0, 6)
          .forEach(t => tasks.push({
            key: 'dye-' + t.Id,
            kind: '染色',
            title: `${t.BatchNo || '未编号'} · ${t.FabricName || '未填写布种'}`,
            detail: `${t.TankNo || '待分配缸号'} · ${t.Stage || '待处理'}`,
            page: 'prodWork'
          }));
      }
      if (this.can('prodOrders')) {
        this.productionOverview.orders
          .slice(0, 6)
          .forEach(o => tasks.push({
            key: 'order-' + o.Id,
            kind: '订单',
            title: `${o.OrderNo || '未生成缸号'} · ${o.ProductName || o.Customer || '订单'}`,
            detail: `${o.Customer || '未填写客户'} · 当前 ${o.CurrentProcess || '待回传'}`,
            page: 'prodTrack',
            trackId: o.Id
          }));
      }
      return tasks.slice(0, 8);
    },
  },
  watch: {
    // 登录页贴合登录卡；登录成功后直接最大化，退出时恢复登录卡尺寸
    user(u) {
      if (!window.winAPI) return;
      if (!u) return this.fitLogin();
      if (window.winAPI.ensureMaximized) window.winAPI.ensureMaximized();
      else window.winAPI.maximize();
    },
    empKw(v) { this.$refs.orgTree && this.$refs.orgTree.filter(v); },
    page(p) {
      if (this.user && !this.can(p)) {
        ElementPlus.ElMessage.warning('当前角色「' + this.user.role + '」无权访问该模块');
        this.page = 'dashboard';
        return;
      }
      if (this.user && !this.openPages.includes(p)) this.openPages.push(p);
      if (p === 'hr') { this.loadDepartments(); if (!this.employees.length) this.loadEmployees(); }
      if (p === 'monitor') this.ensureMonitorFrame();
      if (p === 'prodOrders') { this.ensureProdOrderDraft(); this.loadProductionProcessPresets(); this.loadProductionOrders(); }
      if (p === 'prodCardQuery') { this.prodCardQueryPage = 1; this.loadProductionCardQuery(); }
      if (p === 'prodWork') this.loadProductionWork();
      if (p === 'prodTrack' && this.track.orderId) this.loadProductionTrack(this.track.orderId);
      if (p === 'greyIn') {
        this.loadGrey(); this.custOptions = this.customers.slice(); this.loadDrivers();
        this.loadGreyFabricOptions();
        this.loadGreyInBatchNos();
        if (!this.greyInForm.Warehouse) this.greyInForm.Warehouse = this.defaultWarehouse;
        if (!this.greyInForm.Details.length) this.greyInForm.Details.push(newGreyInDetail());
      }
      if (p === 'greystock' || p === 'greyQuery') this.loadDrivers();
      if (p === 'greyOut') {
        this.greyKw = ''; this.greyOutKw = ''; this.greyOutWh = '';
        this.loadGrey(); this.loadDyeTasks();
      }
      if (p === 'greyQuery') this.loadGrey();
      if (['fgstock', 'fgCode', 'fgIn'].includes(p)) this.loadFgBatches();
      if (p === 'settlement') this.loadSettleLines();
      if (p === 'partsCode') this.loadStock('part');
      if (['partsIn', 'partsOut', 'partsQuery'].includes(p)) { this.loadStock('part'); this.loadPartMoves(); }
      if (p === 'dyesCode') this.loadStock('dye');
      if (['dyesIn', 'dyesOut'].includes(p)) { this.loadStock('dye'); this.loadDyeMoves(); }
      if (p === 'dashboard') this.loadDashboardData();
    },
  },
  mounted() {
    this.applySkin();
    if (window.winAPI) {
      document.body.classList.add('desktop');
      document.documentElement.style.background = 'transparent';
    }
    this.tickClock();
    this._clockTimer = setInterval(this.tickClock, 1000);
    this._dashboardTimer = setInterval(() => {
      if (!this.user) return;
      if (this.page === 'dashboard') this.loadProductionOverview();
      if (this.page === 'prodTrack' && this.track.orderId) this.loadProductionTrack(this.track.orderId);
    }, 60000);
    this._dashboardOrderTimer = setInterval(() => {
      if (this.dashboardOrderPaused || !this.user || this.page !== 'dashboard') return;
      const count = this.dashboardOrderList.length;
      if (count > 1) this.dashboardOrderIndex = (this.dashboardOrderIndex + 1) % count;
    }, 4500);
    this.tryRestoreSession();
    // 桌面客户端在连接检测页已完成同样的三步自检，带 noboot=1 跳过避免重复；浏览器直接访问仍自检
    if (/[?&]noboot=1/.test(location.search)) { this.boot.show = false; }
    else { this.runBootChecks(); }
    this.fitLogin();
  },
  beforeUnmount() {
    clearInterval(this._clockTimer);
    clearInterval(this._lockTimer);
    clearInterval(this._dashboardTimer);
    clearInterval(this._dashboardOrderTimer);
  },
  methods: {
    async refreshGlobal() {
      if (this.globalRefreshPending) return;
      this.globalRefreshPending = true;
      const loadingTimer = setTimeout(() => {
        if (this.globalRefreshPending) this.globalRefreshLoading = true;
      }, 3000);
      try {
        // 原地刷新，不重载页面，避免登录状态恢复期间闪出登录窗口。
        const tasks = [this.loadSysCfg(), this.loadLogs(), this.loadDyeTasks(), this.loadFgBatches()];
        if (this.can('greystock')) tasks.push(this.loadGrey());
        if (this.canAny(['customers','prodOrders','greyIn'])) tasks.push(this.loadCustomers());
        if (this.can('hr')) tasks.push(this.loadDepartments(), this.loadEmployees());
        if (this.can('settlement')) tasks.push(this.loadSettleLines());
        if (this.canAny(['dyes','purchase'])) tasks.push(this.loadStock('dye'));
        if (this.canAny(['parts','purchase'])) tasks.push(this.loadStock('part'));
        if (this.can('production')) tasks.push(this.loadProductionOrders(), this.loadProductionOverview());
        const p = this.page;
        if (['partsIn', 'partsOut', 'partsQuery'].includes(p)) tasks.push(this.loadPartMoves());
        if (['dyesIn', 'dyesOut'].includes(p)) tasks.push(this.loadDyeMoves());
        if (p === 'hr') tasks.push(this.loadDormAll(), this.loadContracts(), this.loadHandovers(), this.loadAttendance(), this.loadLeaves(), this.loadHrRoles(), this.loadDrivers());
        if (p === 'prodTrack' && this.track.orderId) tasks.push(this.loadProductionTrack(this.track.orderId));
        const results = await Promise.allSettled(tasks);
        if (this.globalRefreshLoading) await this.sleep(250);
        const failed = results.filter(x => x.status === 'rejected').length;
        if (failed) ElementPlus.ElMessage.warning('刷新完成，部分数据暂时未获取');
        else ElementPlus.ElMessage.success('全局数据已刷新');
      } finally {
        clearTimeout(loadingTimer);
        this.globalRefreshPending = false;
        this.globalRefreshLoading = false;
      }
    },
    applySkin() {
      document.body.classList.toggle('skin-light', this.skin === 'light');
      document.body.classList.toggle('skin-dark', this.skin === 'dark');
      document.body.classList.toggle('skin-orange', this.skin === 'orange');
    },
    setSkin(s) {
      const next = ['dark', 'light', 'orange'].includes(s) ? s : 'dark';
      const changed = this.skin !== next;
      this.skin = next;
      localStorage.setItem('erp_skin', next);
      if (window.winAPI && window.winAPI.setTheme) window.winAPI.setTheme(next);
      this.applySkin();
      if (this.user) this.saveUserPreference('skin', next);
      if (!changed) return;
      const labels = { dark:'夜 · 深色界面', light:'日 · 冰蓝云白', orange:'日 · 活力橙白' };
      ElementPlus.ElMessage.success('已切换：' + labels[next]);
    },
    openGlobalSearchResult(item) {
      if (!item || !this.can(item.page)) return;
      if (item.page === 'customers') this.custKw = item.term || '';
      if (item.page === 'prodOrders') this.prodOrderKw = item.term || '';
      if (item.page === 'greyQuery') this.greyKw = item.term || '';
      if (item.page === 'fgstock') this.fgKw = item.term || '';
      if (item.page === 'dyesCode') this.dyesKw = item.term || '';
      if (item.page === 'partsCode') this.partsKw = item.term || '';
      this.page = item.page;
      this.globalSearchKw = '';
      this.globalSearchVisible = false;
    },
    openFirstGlobalSearch() {
      if (this.globalSearchResults.length) this.openGlobalSearchResult(this.globalSearchResults[0]);
    },
    sleep(ms) { return new Promise(r => setTimeout(r, ms)); },
    setStep(name, state, text) {
      const s = this.boot.steps.find(x => x.name === name);
      if (s) { s.state = state; if (text) s.text = text; }
    },
    resetBoot() {
      this.boot.fail = false; this.boot.progress = 0;
      this.boot.steps = [
        { name: 'net', text: '正在连接网络…', state: 'wait' },
        { name: 'db',  text: '正在连接数据库…', state: 'wait' },
        { name: 'upd', text: '正在检查更新…',   state: 'wait' },
      ];
    },
    async runBootChecks() {
      this.resetBoot();
      // ① 网络检测（后端服务可达性）
      this.setStep('net', 'run');
      let health = null;
      try {
        const t0 = Date.now();
        const r = await fetch('/api/health?_t=' + Date.now(), { cache: 'no-store' });
        health = await r.json();
        await this.sleep(Math.max(0, 500 - (Date.now() - t0)));
        this.setStep('net', 'ok', '网络连接正常');
      } catch (e) {
        this.setStep('net', 'fail', '网络连接失败，后端服务不可达');
        this.boot.fail = true; this.boot.progress = 100; return;
      }
      this.boot.progress = 45;
      // ② 数据库检测（/api/health 内含 SELECT 1）
      this.setStep('db', 'run');
      await this.sleep(300);
      if (health && health.db) {
        this.setStep('db', 'ok', '数据库连接正常');
      } else {
        this.setStep('db', 'fail', '数据库连接失败：' + ((health && health.message) || '未知错误').slice(0, 40));
        this.boot.fail = true; this.boot.progress = 100; return;
      }
      this.boot.progress = 80;
      // ③ 检查更新（预留接口，暂为样式）
      this.setStep('upd', 'run');
      await this.sleep(1200);
      this.setStep('upd', 'ok', '已是最新版本 v0.1.0');
      this.boot.progress = 100;
      await this.sleep(450);
      this.closeBoot();
    },
    closeBoot() {
      this.boot.fade = true;
      setTimeout(() => { this.boot.show = false; }, 500);
    },
    stepColor(stage) {
      if (stage.includes('回修')) return '#ef4444';
      if (stage.includes('待') || stage.includes('完成')) return '#22c55e';
      return '#0abab5';
    },
    winMin() { window.winAPI && window.winAPI.minimize(); },
    fitLogin() {
      if (!window.winAPI || this.user) return;
      this.$nextTick(() => {
        const card = document.querySelector('.login-card');
        if (card && card.offsetHeight > 100)
          window.winAPI.resize(Math.ceil(card.offsetWidth), Math.ceil(card.offsetHeight));
      });
    },
    winMax() { window.winAPI && window.winAPI.maximize(); },
    winClose() { window.winAPI && window.winAPI.close(); },
    async apiFetch(url, opts = {}) {
      opts.headers = Object.assign(
        { 'Content-Type': 'application/json' },
        this.token ? { 'Authorization': 'Bearer ' + this.token } : {},
        opts.headers || {}
      );
      const r = await fetch(url, opts);
      if (r.status === 401) {
        this.user = null; this.token = '';
        localStorage.removeItem('erp_token');
        throw new Error('未登录');
      }
      return r;
    },
    async saveUserPreference(key, value) {
      try {
        const r = await this.apiFetch('/api/preferences/' + encodeURIComponent(key), {
          method: 'PUT',
          body: JSON.stringify({ value }),
        });
        const j = await r.json();
        return !!j.ok;
      } catch (e) {
        return false;
      }
    },
    async deleteUserPreference(key) {
      try {
        const r = await this.apiFetch('/api/preferences/' + encodeURIComponent(key), { method: 'DELETE' });
        const j = await r.json();
        return !!j.ok;
      } catch (e) {
        return false;
      }
    },
    legacyPreference(name) {
      try {
        const raw = localStorage.getItem(name);
        return raw == null ? null : JSON.parse(raw);
      } catch (e) {
        return null;
      }
    },
    async loadUserPreferences() {
      try {
        const r = await this.apiFetch('/api/preferences');
        const j = await r.json();
        if (!j.ok) return;
        const prefs = j.prefs || {};
        const has = (key) => Object.prototype.hasOwnProperty.call(prefs, key);

        if (has('skin') && ['light', 'dark', 'orange'].includes(prefs.skin)) {
          this.skin = prefs.skin;
          localStorage.setItem('erp_skin', prefs.skin);
          if (window.winAPI && window.winAPI.setTheme) window.winAPI.setTheme(prefs.skin);
          this.applySkin();
        } else {
          const legacySkin = localStorage.getItem('erp_skin');
          if (['light', 'dark', 'orange'].includes(legacySkin)) await this.saveUserPreference('skin', legacySkin);
        }

        if (has('read_notices')) {
          this.readNotices = Array.isArray(prefs.read_notices) ? prefs.read_notices.map(String) : [];
          localStorage.removeItem('erp_read_notices');
        } else {
          const legacy = this.legacyPreference('erp_read_notices');
          if (Array.isArray(legacy)) {
            this.readNotices = legacy.map(String);
            if (await this.saveUserPreference('read_notices', this.readNotices)) localStorage.removeItem('erp_read_notices');
          }
        }

        if (has('last_msg')) {
          this.lastMsgId = Number(prefs.last_msg || 0);
          localStorage.removeItem('erp_last_msg');
        } else {
          const legacy = Number(localStorage.getItem('erp_last_msg') || 0);
          if (legacy > 0) {
            this.lastMsgId = legacy;
            if (await this.saveUserPreference('last_msg', legacy)) localStorage.removeItem('erp_last_msg');
          }
        }

        if (has('flowcard_print')) {
          this.applyFlowTemplate(prefs.flowcard_print);
          if (!prefs.flowcard_print || prefs.flowcard_print.layoutVersion !== 3) {
            await this.saveUserPreference('flowcard_print', this.flowCard.cfg);
          }
          localStorage.removeItem('erp_flowcard_print');
        } else {
          const legacy = this.legacyPreference('erp_flowcard_print');
          if (legacy) {
            this.applyFlowTemplate(legacy);
            if (await this.saveUserPreference('flowcard_print', this.flowCard.cfg)) localStorage.removeItem('erp_flowcard_print');
          }
        }

        if (has('fgcode_print')) {
          this.applyFgTemplate(prefs.fgcode_print);
          if (!prefs.fgcode_print || prefs.fgcode_print.layoutVersion !== 11 ||
            !['half', 'custom'].includes(prefs.fgcode_print.orientation)) {
            await this.saveUserPreference('fgcode_print', this.fgPrint.cfg);
          }
          localStorage.removeItem('erp_fgcode_print');
        } else {
          const legacy = this.legacyPreference('erp_fgcode_print');
          if (legacy) {
            this.applyFgTemplate(legacy);
            if (await this.saveUserPreference('fgcode_print', this.fgPrint.cfg)) localStorage.removeItem('erp_fgcode_print');
          }
        }

        if (has('inventory_bill_print')) {
          this.applyInvTemplate(prefs.inventory_bill_print);
          if (!prefs.inventory_bill_print || prefs.inventory_bill_print.layoutVersion !== 1 ||
            !['half', 'custom'].includes(prefs.inventory_bill_print.orientation)) {
            await this.saveUserPreference('inventory_bill_print', this.invPrint.cfg);
          }
          localStorage.removeItem('erp_inventory_bill_print');
        } else {
          const legacy = this.legacyPreference('erp_inventory_bill_print');
          if (legacy) {
            this.applyInvTemplate(legacy);
            if (await this.saveUserPreference('inventory_bill_print', this.invPrint.cfg)) localStorage.removeItem('erp_inventory_bill_print');
          }
        }
      } catch (e) {}
    },
    async tryRestoreSession() {
      if (!this.token) return;
      try {
        const r = await this.apiFetch('/api/me');
        const j = await r.json();
        if (j.ok) { this.user = j.user; this.afterLogin(); }
        else { this.user = null; }
      } catch (e) { /* token 失效，停留在登录页 */ }
    },
    async doLogin() {
      if (!this.loginForm.username || !this.loginForm.password)
        return ElementPlus.ElMessage.warning('请输入用户名和密码');
      this.loginLoading = true;
      try {
        const r = await fetch('/api/login', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(this.loginForm) });
        const j = await r.json();
        if (j.ok) {
          this.token = j.token;
          localStorage.setItem('erp_token', j.token);
          this.user = j.user;
          ElementPlus.ElMessage.success('欢迎回来，' + j.user.name);
          this.afterLogin();
        } else ElementPlus.ElMessage.error(j.message || '登录失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.loginLoading = false;
    },
    forgotPassword() {
      ElementPlus.ElMessageBox.alert(
        '请联系本厂管理员（厂长 / 管理员）为您重置密码：<br><br>' +
        '1. 管理员登录后进入「系统设置 → 账号管理」；<br>' +
        '2. 找到您的账号，点击「重置密码」即可设置新密码；<br>' +
        '3. 重置后使用新密码重新登录。',
        '忘记密码',
        { dangerouslyUseHTMLString: true, confirmButtonText: '我知道了', type: 'info' }
      ).catch(() => {});
    },
    doLogout(skipConfirm) {
      const doIt = async () => {
        try { await this.apiFetch('/api/logout', { method:'POST' }); } catch (e) {}
        this.user = null; this.token = '';
        localStorage.removeItem('erp_token');
        this.loginForm.password = '';
        this.locked = false;
        clearInterval(this._lockTimer);
      };
      if (skipConfirm) return doIt();
      ElementPlus.ElMessageBox.confirm('确定退出登录吗？', '提示', { type:'warning' })
        .then(doIt).catch(() => {});
    },
    async afterLogin() {
      this.openPages = ['dashboard'];
      this.loadUserPreferences();
      await this.loadSysCfg();
      this.loadLogs();
      if (this.can('hr')) { this.loadDepartments(); this.loadEmployees(); }
      // 驾驶舱为默认首页：登录后加载主链路数据。
      await this.loadDashboardData();
    },
    closeOpenPage(p) {
      if (p === 'dashboard') return;
      const index = this.openPages.indexOf(p);
      if (index < 0) return;
      this.openPages.splice(index, 1);
      if (this.page === p) {
        this.page = this.openPages[Math.min(index, this.openPages.length - 1)] || 'dashboard';
      }
    },
    buildNotices() {
      const list = [];
      const bs = this.greyList || [];
      bs.filter(b => b.Status === '已出库').slice(0, 3).forEach(b =>
        list.push({ id: 'out-' + b.Id, type: '出库', kind: 'op', text: `批次 ${b.BatchNo} 已出库上机染色`, time: b.CreatedAt, go: 'greystock' }));
      const welcome = this.syscfg && this.syscfg.welcomeNotice;
      if (welcome) {
        const expires = welcome.expiresAt ? new Date(welcome.expiresAt).toLocaleString('zh-CN', { hour12: false }) : '';
        list.push({ id: 'welcome', type: '欢迎', kind: 'sys', text: welcome.text || '欢迎使用本系统', time: expires ? '有效期至 ' + expires : '' });
      } else if (this.greyOffline) {
        list.push({ id: 'sys-db', type: '系统', kind: 'sys', text: '数据库连接异常', time: '' });
      }
      this.notices = list;
    },
    async loadLogs() {
      try {
        const r = await this.apiFetch('/api/logs');
        const j = await r.json();
        if (j.ok) this.logs = j.data || [];
      } catch (e) {}
    },
    openNoticePanel() { this.buildNotices(); },
    async openMsgPanel() {
      await this.loadLogs();
      this.markMsgsRead();
    },
    readAllNotices() {
      this.readNotices = this.notices.map(n => n.id);
      this.saveUserPreference('read_notices', this.readNotices);
    },
    clickNotice(n) {
      this.readNotices = [...new Set([...this.readNotices, n.id])];
      this.saveUserPreference('read_notices', this.readNotices);
      if (n.go) this.page = n.go;
    },
    markMsgsRead() {
      const maxId = this.logs.reduce((m, x) => Math.max(m, x.Id || 0), 0);
      this.lastMsgId = maxId;
      this.saveUserPreference('last_msg', maxId);
    },
    onTreeClick(data) {
      if (data.type === 'dept') this.selectedDept = data.label;
      else if (data.type === 'company') this.selectedDept = '';
    },
    filterNode(value, data) {
      if (!value) return true;
      const kw = String(value).trim().toLowerCase();
      if (!kw) return true;
      if (data.type === 'person')
        return this.pyMatch(data.emp.Name, kw) || this.pyMatch(data.emp.Position || '', kw) || (data.emp.Dept || '').toLowerCase().includes(kw);
      if (data.type === 'dept')
        return this.pyMatch(data.label, kw) ||
          (data.children || []).some(c => this.pyMatch(c.emp.Name, kw) || this.pyMatch(c.emp.Position || '', kw));
      return true;
    },
    isExpired(end) {
      if (!end) return false;
      return new Date(end) < new Date(new Date().toISOString().slice(0, 10));
    },
    daysFrom(dateStr) {
      if (!dateStr) return null;
      const d = Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
      return d >= 0 ? d : null;
    },
    daysToExpire(end) {
      if (!end) return null;
      return Math.ceil((new Date(end).getTime() - Date.now()) / 86400000);
    },
    localDate(d) { const x = d || new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); },
    async loadSysCfg() {
      try {
        const r = await this.apiFetch('/api/sysconfig');
        const j = await r.json();
        if (j.ok) {
          this.syscfg = j.data;
        }
      } catch (e) {}
    },
    can(p) {
      if (['prodOrders', 'prodCardQuery', 'prodWork', 'prodTrack'].includes(p)) p = 'production';
      if (['greyIn', 'greyOut', 'greyQuery'].includes(p)) p = 'greystock'; // 白胚三子页，权限随父模块
      if (['fgCode', 'fgIn'].includes(p)) p = 'fgstock'; // 成品子页，权限随父模块
      if (['partsCode', 'partsIn', 'partsOut', 'partsQuery'].includes(p)) p = 'parts'; // 配件四子页，权限随父模块
      if (['dyesCode', 'dyesIn', 'dyesOut'].includes(p)) p = 'dyes'; // 染料三子页，权限随父模块
      if (this.syscfg.modules[p] === false) return false;
      // 优先使用服务端管理后台配置的角色权限，未配置时回退内置默认
      const rp = (this.syscfg && this.syscfg.rolePages) || {};
      const role = this.user && this.user.role;
      const v = rp[role] !== undefined ? rp[role] : this.ROLE_PAGES[role];
      if (v === '*') return true;
      return (v || ['dashboard']).includes(p);
    },
    canAny(arr) { return arr.some(p => this.can(p)); },
    userMenu(cmd) {
      if (cmd === 'lock') this.lockScreen();
      else if (cmd === 'pwd') { this.changeDlg = { show: true, saving: false, old: '', n1: '', n2: '' }; }
      else if (cmd === 'logout') this.doLogout();
    },
    lockScreen() {
      this.lockPwd = ''; this.lockError = '';
      this.tickLock();
      this.locked = true;
      clearInterval(this._lockTimer);
      this._lockTimer = setInterval(this.tickLock, 1000);
      this.focusLock();
    },
    focusLock(selectAll) {
      this.$nextTick(() => {
        const i = this.$refs.lockInput;
        if (!i) return;
        if (i.focus) i.focus();
        if (selectAll && i.$el) { const inp = i.$el.querySelector('input'); if (inp) inp.select(); }
      });
    },
    tickLock() {
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      this.lockClock = p(d.getHours()) + ':' + p(d.getMinutes());
      const wk = '日一二三四五六'[d.getDay()];
      this.lockDate = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${wk}`;
    },
    async unlock() {
      if (!this.lockPwd) { this.lockError = '请输入密码'; this.focusLock(); return; }
      this.lockLoading = true;
      try {
        // 用原生 fetch：密码输错的 401 不应触发全局「跳登录」逻辑
        const r = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: (this.user && this.user.username) || 'admin', password: this.lockPwd }),
        });
        const j = await r.json();
        if (j.ok) {
          this.locked = false;
          clearInterval(this._lockTimer);
          ElementPlus.ElMessage.success('欢迎回来，' + this.user.name);
        } else {
          this.lockError = '密码错误';
          this.focusLock(true);
        }
      } catch (e) { this.lockError = '无法连接服务器，请重试'; }
      this.lockLoading = false;
    },
    async submitChangePwd() {
      const d = this.changeDlg;
      if (!d.old || !d.n1 || !d.n2) return ElementPlus.ElMessage.warning('请填写完整');
      if (d.n1 !== d.n2) return ElementPlus.ElMessage.warning('两次输入的新密码不一致');
      if (d.n1.length < 6) return ElementPlus.ElMessage.warning('新密码至少 6 位');
      d.saving = true;
      try {
        const r = await this.apiFetch('/api/change-password', { method: 'POST', body: JSON.stringify({ oldPassword: d.old, newPassword: d.n1 }) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success('密码修改成功');
          d.show = false;
        } else ElementPlus.ElMessage.error(j.message || '修改失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      d.saving = false;
    },
    printerPaperInfo(p) {
      let width = Number(p && p.paperWidthMm);
      let height = Number(p && p.paperHeightMm);
      let name = String(p && p.paperName || '').trim();
      if (!(width > 0) || !(height > 0)) {
        const match = name.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
        if (match) {
          width = Number(match[1]);
          height = Number(match[2]);
        }
      }
      if (!(width > 0) || !(height > 0)) {
        const upper = name.toUpperCase();
        const known = {
          A3: [297, 420], A4: [210, 297], A5: [148, 210],
          LETTER: [215.9, 279.4], LEGAL: [215.9, 355.6], TABLOID: [279.4, 431.8],
        };
        const hit = Object.keys(known).find((key) => upper.includes(key));
        if (hit) [width, height] = known[hit];
      }
      if (!(width > 0) || !(height > 0)) return null;
      const isA4 = (Math.abs(width - 210) < 1 && Math.abs(height - 297) < 1) ||
        (Math.abs(width - 297) < 1 && Math.abs(height - 210) < 1) || /A4/i.test(name);
      if (isA4) return { widthMm:210, heightMm:297, paperName:'A4' };
      const isDesignPaper = (Math.abs(width - 241) < 1 && Math.abs(height - 140) < 1) ||
        (Math.abs(width - 140) < 1 && Math.abs(height - 241) < 1);
      if (isDesignPaper) return { widthMm:241, heightMm:140, paperName:'241 × 140 mm' };
      if (!name || /^\d+$/.test(name)) {
        if (Math.abs(width - 210) < 1 && Math.abs(height - 297) < 1) name = 'A4';
        else if (Math.abs(width - 148) < 1 && Math.abs(height - 210) < 1) name = 'A5';
        else if (Math.abs(width - 297) < 1 && Math.abs(height - 420) < 1) name = 'A3';
        else name = `${width} × ${height} mm`;
      }
      return { widthMm:width, heightMm:height, paperName:name };
    },
    onPrinterChange(name) {
      const printer = (this.fgPrint.printers || []).find((p) => p.name === name);
      const info = this.printerPaperInfo(printer);
      this.fgPrint.detectedPaper = info || {
        widthMm:210, heightMm:297, paperName:'A4（未检测到，回退）', fallback:true,
      };
      this.$nextTick(() => this.fitFgPrintScale());
    },
    async loadPrinters() {
      if (!window.winAPI || !window.winAPI.listPrinters) {
        this.fgPrint.printers = [];
        this.fgPrint.printerName = '';
        this.onPrinterChange('');
        return;
      }
      this.fgPrint.printerLoading = true;
      try {
        const result = await window.winAPI.listPrinters();
        const list = result && result.ok && Array.isArray(result.printers) ? result.printers : [];
        this.fgPrint.printers = list.map((p) => {
          const info = this.printerPaperInfo(p);
          const status = p.status && p.status !== 'Normal' ? `（${p.status}）` : '';
          const paper = info ? ` · ${info.paperName} ${info.widthMm}×${info.heightMm}mm` : ' · 纸型未知';
          return { ...p, label:p.name + status + paper, info };
        });
        const existing = this.fgPrint.printers.find((p) => p.name === this.fgPrint.printerName);
        const selected = existing || this.fgPrint.printers.find((p) => p.isDefault) || this.fgPrint.printers[0];
        this.fgPrint.printerName = selected ? selected.name : '';
        this.onPrinterChange(this.fgPrint.printerName);
      } catch (e) {
        ElementPlus.ElMessage.error('打印机检测失败：' + (e.message || e));
        this.onPrinterChange('');
      } finally {
        this.fgPrint.printerLoading = false;
      }
    },
    todayStr() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },
    tickClock() {
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      this.nowDate = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    },
  },
});
app.use(ElementPlus, { locale: ElementPlusLocaleZhCn });
for (const [name, comp] of Object.entries(ElementPlusIconsVue)) { app.component(name, comp); app.component(name.toLowerCase(), comp); }
app.mount('#app');

