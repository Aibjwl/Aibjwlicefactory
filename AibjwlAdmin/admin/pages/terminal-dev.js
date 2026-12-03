// 智染云 ERP · 管理后台功能模块：生产终端设备登记
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['terminal-dev'] = {
  methods: {
    terminalTagType(status) {
      return { '已批准': 'success', '待审批': 'warning', '已拒绝': 'danger' }[status] || 'info';
    },
    async loadTerminalDevices() {
      this.termDevLoading = true;
      try {
        const j = await this.api('/api/admin/terminal-devices');
        if (j.ok) this.termDevList = j.data || [];
        else EP.ElMessage.error(j.message || '读取终端申请失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.termDevLoading = false;
    },
    openTerminalApprove(row) {
      this.termDlg.id = row.Id;
      this.termDlg.deviceCode = row.DeviceCode;
      this.termDlg.stationName = row.StationName || '';
      this.termDlg.deviceKey = row.Status === '已批准' ? (row.DeviceKey || '') : '';
      this.termDlg.visible = true;
    },
    async approveTerminal() {
      this.termDlg.saving = true;
      try {
        const j = await this.api('/api/admin/terminal-devices/' + this.termDlg.id + '/approve', {
          method: 'POST',
          body: JSON.stringify({ deviceKey: this.termDlg.deviceKey }),
        });
        if (j.ok) {
          EP.ElMessage.success('终端已批准，设备密钥已下发');
          this.termDlg.visible = false;
          this.loadTerminalDevices();
        } else EP.ElMessage.error(j.message || '批准失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.termDlg.saving = false;
    },
    async rejectTerminal(row) {
      try {
        const j = await this.api('/api/admin/terminal-devices/' + row.Id + '/reject', { method: 'POST' });
        if (j.ok) {
          EP.ElMessage.success('终端申请已拒绝');
          this.loadTerminalDevices();
        } else EP.ElMessage.error(j.message || '拒绝失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async rotateTerminalKey(row) {
      try {
        const j = await this.api('/api/admin/terminal-devices/' + row.Id + '/rotate-key', { method: 'POST' });
        if (j.ok) {
          EP.ElMessage.success('设备密钥已重置，请等待终端重新获取或手动填入');
          this.loadTerminalDevices();
        } else EP.ElMessage.error(j.message || '重置失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async deleteTerminal(id) {
      try {
        const j = await this.api('/api/admin/terminal-devices/' + id, { method: 'DELETE' });
        if (j.ok) this.loadTerminalDevices(); else EP.ElMessage.error(j.message || '删除失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
  },
};
