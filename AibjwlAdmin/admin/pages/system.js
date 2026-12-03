// 智染云 ERP · 管理后台功能模块：运行概览
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['system'] = {
  computed: {
    uptimeText() {
      const s = this.ov.service.uptimeSec || 0;
      const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
      return (d ? d + ' 天 ' : '') + (h ? h + ' 小时 ' : '') + m + ' 分钟';
    },
    uptimeShort() {
      const s = this.ov.service.uptimeSec || 0;
      const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
      if (d) return d + ' 天 ' + h + ' 时';
      if (h) return h + ' 时 ' + m + ' 分';
      return m + ' 分';
    },
    sysMemPct() {
      const t = this.ov.sys.totalMemGB, f = this.ov.sys.freeMemGB;
      if (!t || f == null) return 0;
      return Math.max(0, Math.min(100, Math.round((t - f) / t * 100)));
    },
    sysUsedGB() {
      const t = this.ov.sys.totalMemGB, f = this.ov.sys.freeMemGB;
      if (!t || f == null) return '—';
      return +(t - f).toFixed(1);
    },
    ringStyle() {
      const pct = this.sysMemPct;
      const color = pct > 85 ? '#ef4444' : pct > 70 ? '#f59e0b' : '#2563eb';
      return { '--pct': pct, '--ring-color': color };
    },
  },
  methods: {
    async loadOverview() {
      try {
        const j = await this.api('/api/admin/overview');
        if (j.ok) this.ov = { service: j.data.service || {}, sys: j.data.sys || {}, db: j.data.db || {} };
      } catch (e) {}
    },
    startAutoRefresh() {
      this.stopAutoRefresh();
      this.autoTimer = setInterval(() => { this.loadOverview(); }, 30000);
    },
    stopAutoRefresh() {
      if (this.autoTimer) { clearInterval(this.autoTimer); this.autoTimer = null; }
    },
    async refreshAll() {
      this.refreshing = true;
      if (this.page === 'camera') await this.loadMonitorDevices();
      else if (this.page === 'syscfg') await this.loadSysCfg();
      else if (this.page === 'ddns') await this.loadDdnsConfig();
      else if (this.page === 'license') await this.loadLicenses();
      else if (this.page === 'terminal') await this.loadTerminalDevices();
      else if (this.page === 'attdev') await this.loadAttendanceDevices();
      else await this.loadOverview();
      this.refreshing = false;
      EP.ElMessage.success('已刷新');
    },
  },
};
