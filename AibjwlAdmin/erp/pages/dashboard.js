// 智染云 ERP · 业务页面模块：驾驶舱看板
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['dashboard'] = {
  data() {
    return {
      tanks: [],
      dyeTasks: [],
      dashboardOrderIndex: 0, dashboardOrderPaused: false,
    };
  },
  computed: {
    tankOptions() {
      const list = (this.tanks || []).map(t => t && (t.name || t.Name)).filter(Boolean);
      return list.length ? list : Array.from({ length: 8 }, (_, i) => '染缸-' + (i + 1));
    },
    dashboardMode() {
      if (!this.user) return 'manager';
      if (this.user.role === '老板') return 'boss';
      if (this.user.role === '操作员') return 'operator';
      return 'manager';
    },
    dashboardModeLabel() {
      return { boss: '老板视图', operator: '操作员工作台', manager: '生产总览' }[this.dashboardMode];
    },
    dashboardHeading() {
      return {
        boss: '全厂生产总览',
        operator: '我的工作台',
        manager: '生产运营总览'
      }[this.dashboardMode];
    },
    dashboardSubtitle() {
      return {
        boss: '汇总白胚、订单、染色与成品交付状态，聚焦当期生产进度和质量。',
        operator: '只展示当前岗位可执行的操作和分配给你的任务。',
        manager: '跟踪当前生产周期内的订单、染缸与成品质量。'
      }[this.dashboardMode];
    },
    dashboardGreeting() {
      const h = new Date().getHours();
      if (h < 11) return '早上好';
      if (h < 14) return '中午好';
      if (h < 18) return '下午好';
      return '晚上好';
    },
    dashboardOrderList() {
      return (this.productionOverview.orders || []).slice(0, 20);
    },
    dashboardOrderPosition() {
      return this.dashboardOrderList.length ? (this.dashboardOrderIndex % this.dashboardOrderList.length) + 1 : 0;
    },
    dashboardCurrentOrder() {
      const orders = this.dashboardOrderList;
      return orders.length ? orders[this.dashboardOrderIndex % orders.length] : null;
    },
    dashboardAlerts() {
      const alerts = [];
      this.productionOverview.orders.filter(o => o.Stalled).slice(0, 6).forEach(o => {
        alerts.push({
          key: 'stalled-' + o.Id,
          label: `${o.OrderNo} 工序停滞`,
          detail: `${o.Customer || '未填写客户'} · 当前 ${o.CurrentProcess || '待回传'}`,
          value: `${o.IdleHours}h`,
          page: 'prodTrack',
          trackId: o.Id,
          icon: ElementPlusIconsVue.Warning,
        });
      });
      const pendingStorage = this.fgBatches.filter(f => f.Status === '待入库').length;
      if (pendingStorage && this.can('fgIn')) alerts.push({ key:'pending-in', label:'待入成品库', detail:'生产与打卷状态已回传，等待入库确认', value:pendingStorage, page:'fgIn', icon:ElementPlusIconsVue.Box });
      return alerts;
    },
  },
  methods: {
    downloadDashboardReport() {
      const s = this.productionOverview.summary || {};
      const rows = [
        ['智染云 ERP 生产首页报表'],
        ['生成日期', this.todayStr()],
        ['今日白胚入库(批)', s.GreyInToday || 0],
        ['今日白胚入库(匹)', s.GreyInTodayPieces || 0],
        ['在制订单', s.InProgressOrders || 0],
        ['今日已打卷', s.RolledToday || 0],
        ['今日成品入库', s.FgInToday || 0],
        ['今日成品出库', s.FgOutToday || 0],
        [],
        ['客户', '订单号', '加工品名', '当前工序', '总匹数', '完成匹数', '最后刷卡', '是否停滞'],
        ...this.productionOverview.orders.map(o => [
          o.Customer, o.OrderNo, o.ProductName, o.CurrentProcess, o.Pieces, o.CompletedPieces,
          o.LastActivityAt || '', o.Stalled ? `停滞 ${o.IdleHours} 小时` : '正常',
        ]),
      ];
      const csv = rows.map(row => row.map(this.csvCell).join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `生产首页_${this.todayStr()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    async loadStats() {
      try {
        const r = await this.apiFetch('/api/grey-stats');
        const j = await r.json();
        if (j.ok) this.greyStats = j.data;
      } catch (e) {}
    },
    async loadDashboardData() {
      const tasks = [this.loadDyeTasks(), this.loadFgBatches()];
      if (this.can('production')) tasks.push(this.loadProductionOrders(), this.loadProductionOverview());
      if (this.can('greystock')) tasks.push(this.loadGrey());
      if (this.can('settlement')) tasks.push(this.loadSettleLines());
      if (this.can('dyes') || this.can('purchase')) tasks.push(this.loadStock('dye'));
      if (this.can('parts') || this.can('purchase')) tasks.push(this.loadStock('part'));
      if (this.canAny(['customers','prodOrders','greyIn'])) tasks.push(this.loadCustomers());
      await Promise.allSettled(tasks);
    },
    openDashboardAlert(alert) {
      if (alert && alert.trackId) this.openProductionTrack({ Id: alert.trackId });
      else if (alert && alert.page) this.page = alert.page;
    },
    async loadDyeTasks() {
      try {
        const r = await this.apiFetch('/api/dye-tasks');
        const j = await r.json();
        if (j.ok) this.dyeTasks = j.data || [];
      } catch (e) {}
    },
  },
};
