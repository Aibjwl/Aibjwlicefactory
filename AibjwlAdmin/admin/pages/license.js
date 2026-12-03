// 智染云 ERP · 管理后台功能模块：客户端授权（机器码 / 序列号）
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['license'] = {
  data() {
    return {
      licReq: [],
      licList: [],
      licLoading: false,
    };
  },
  methods: {
    licTagType(row) {
      if (row.Status !== '启用') return 'info';
      return (row.ExpiresAt && new Date(row.ExpiresAt) < new Date()) ? 'danger' : 'success';
    },
    async loadLicenses() {
      this.licLoading = true;
      try {
        const j = await this.api('/api/admin/licenses');
        if (j.ok) { this.licReq = j.data.requests || []; this.licList = j.data.licenses || []; }
      } catch (e) {}
      this.licLoading = false;
    },
    openGen(machineCode, note) {
      this.genDlg.machineCode = machineCode || '';
      this.genDlg.note = note || '';
      this.genDlg.forever = true;
      this.genDlg.days = 365;
      this.genDlg.visible = true;
    },
    async doGenerate() {
      const mc = String(this.genDlg.machineCode || '').trim();
      if (!mc) return EP.ElMessage.warning('请填写机器码');
      const clean = mc.toUpperCase().replace(/[^0-9A-F]/g, '');
      if (clean.length !== 16) return EP.ElMessage.warning('机器码格式不正确：应为 16 位十六进制（如 XXXX-XXXX-XXXX-XXXX）');
      this.genDlg.saving = true;
      try {
        const j = await this.api('/api/admin/licenses', { method: 'POST', body: JSON.stringify({
          machineCode: clean, days: this.genDlg.forever ? 0 : this.genDlg.days, note: this.genDlg.note,
        }) });
        if (j.ok) {
          this.genDlg.result = j.data.serial;
          this.genDlg.resultExp = j.data.expiresAt || '';
          this.genDlg.visible = false;
          this.genDlg.resultVisible = true;
          this.loadLicenses();
        } else EP.ElMessage.error(j.message || '生成失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.genDlg.saving = false;
    },
    async setLicStatus(row, status) {
      try {
        const j = await this.api('/api/admin/licenses/' + row.Id + '/status', { method: 'PUT', body: JSON.stringify({ status }) });
        if (j.ok) { row.Status = status; EP.ElMessage.success(status === '启用' ? '已恢复' : '已吊销，该客户端下次验证将被拒绝'); }
        else EP.ElMessage.error(j.message || '操作失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async delLic(id) {
      try {
        const j = await this.api('/api/admin/licenses/' + id, { method: 'DELETE' });
        if (j.ok) this.loadLicenses(); else EP.ElMessage.error(j.message || '删除失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async delReq(mc) {
      try {
        const j = await this.api('/api/admin/license-reqs/' + encodeURIComponent(mc), { method: 'DELETE' });
        if (j.ok) this.loadLicenses(); else EP.ElMessage.error(j.message || '删除失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
  },
};
