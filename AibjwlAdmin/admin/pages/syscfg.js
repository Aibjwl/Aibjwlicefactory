// 智染云 ERP · 管理后台功能模块：系统配置
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['syscfg'] = {
  methods: {
    async loadSysCfg() {
      try {
        const j = await this.api('/api/sysconfig');
        if (!j.ok) return;
        this.sysForm = { company: j.data.company || '', factory: j.data.factory || '', address: j.data.address || '', phone: j.data.phone || '' };
        if (j.data.zlm) {
          this.zlmForm = { enabled: !!j.data.zlm.enabled, apiUrl: j.data.zlm.apiUrl || '', secret: j.data.zlm.secret || '' };
        }
      } catch (e) {}
    },
    async saveSysCfg() {
      const f = this.sysForm;
      if (!String(f.company || '').trim() || !String(f.factory || '').trim()) return EP.ElMessage.warning('公司名称与厂区名称不能为空');
      this.sysSaving = true;
      try {
        const j = await this.api('/api/sysconfig', { method: 'PUT', body: JSON.stringify({ company: f.company, factory: f.factory, address: f.address, phone: f.phone }) });
        if (j.ok) EP.ElMessage.success('系统信息已保存，前端即时生效');
        else EP.ElMessage.error(j.message || '保存失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.sysSaving = false;
    },
    async saveZlmCfg() {
      const f = this.zlmForm;
      // 自动补协议头：允许直接填 IP:8080
      if (f.apiUrl && f.apiUrl.trim() && !/^https?:\/\//i.test(f.apiUrl.trim())) f.apiUrl = 'http://' + f.apiUrl.trim().replace(/\/+$/, '');
      if (f.enabled && !/^https?:\/\/.+/.test(String(f.apiUrl || ''))) {
        EP.ElMessage.warning('启用转发时需填写 ZLM API 地址，例如 http://192.168.50.20:8080');
        return;
      }
      this.zlmSaving = true;
      try {
        const j = await this.api('/api/sysconfig', { method: 'PUT', body: JSON.stringify({ zlm: { enabled: !!f.enabled, apiUrl: f.apiUrl, secret: f.secret } }) });
        if (j.ok) {
          EP.ElMessage.success('视频流配置已保存，监控页刷新后生效');
          await this.loadSysCfg(); // 重新加载回显，确认保存内容
        } else {
          EP.ElMessage.error(j.message || '保存失败（需要管理员/厂长账号）');
        }
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.zlmSaving = false;
    },
  },
};
