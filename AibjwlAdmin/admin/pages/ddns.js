// 智染云 ERP · 管理后台功能模块：DDNS 动态域名
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['ddns'] = {
  data() {
    return {
      ddnsStatus: { installed: false, configured: false, running: false, version: 'v6.18.0' },
      ddnsForm: {
        enabled: true, provider: 'alidns', savedProvider: 'alidns', providers: [],
        ipv4Enabled: true, ipv6Enabled: false, ipv6GetType: 'url', ipv6NetInterface: '', ipv6Interfaces: [], ipv6Url: '', domains: '',
        id: '', secret: '', extParam: '', ttl: '', hasId: false, hasSecret: false,
      },
      ddnsLoading: false,
      ddnsSaving: false,
    };
  },
  computed: {
    ddnsProviderMeta() {
      return (this.ddnsForm.providers || []).find(item => item.value === this.ddnsForm.provider)
        || { idLabel: '服务商 ID / AccessKey', secretLabel: '服务商密钥 / Token' };
    },
  },
  methods: {
    async loadDdnsStatus() {
      try {
        const j = await this.api('/api/admin/ddns/status');
        if (j.ok) this.ddnsStatus = j.data || this.ddnsStatus;
        else EP.ElMessage.error(j.message || 'DDNS 状态读取失败');
        return j;
      } catch (e) {
        EP.ElMessage.error(e.message || 'DDNS 状态读取失败');
        return null;
      }
    },
    async loadDdnsConfig() {
      try {
        const [statusResult, configResult] = await Promise.all([
          this.api('/api/admin/ddns/status'),
          this.api('/api/admin/ddns/config'),
        ]);
        if (statusResult.ok) this.ddnsStatus = statusResult.data || this.ddnsStatus;
        if (configResult.ok) {
          const data = configResult.data || {};
          this.ddnsForm = Object.assign({}, this.ddnsForm, data, {
            id: '', secret: '', savedProvider: data.provider || 'alidns',
          });
        }
      } catch (e) { EP.ElMessage.error(e.message || 'DDNS 配置读取失败'); }
    },
    ddnsProviderChanged(provider) {
      if (provider !== this.ddnsForm.savedProvider) {
        this.ddnsForm.id = '';
        this.ddnsForm.secret = '';
        this.ddnsForm.hasId = false;
        this.ddnsForm.hasSecret = false;
      } else {
        this.ddnsForm.hasId = !!this.ddnsStatus.configured;
        this.ddnsForm.hasSecret = !!this.ddnsStatus.configured;
      }
    },
    async saveDdnsConfig() {
      const f = this.ddnsForm;
      if (!f.ipv4Enabled && !f.ipv6Enabled) return EP.ElMessage.warning('请至少启用 IPv4 或 IPv6');
      if (!String(f.domains || '').trim()) return EP.ElMessage.warning('请填写至少一个域名');
      if ((f.provider === 'alidns' || f.provider === 'tencentcloud' || f.provider === 'huaweicloud' || f.provider === 'baiducloud') && !String(f.id || '').trim() && !f.hasId) {
        return EP.ElMessage.warning('请填写服务商 ID / AccessKey');
      }
      if (f.provider !== 'callback' && !String(f.secret || '').trim() && !f.hasSecret) {
        return EP.ElMessage.warning('请填写服务商密钥 / Token');
      }
      this.ddnsSaving = true;
      try {
        const j = await this.api('/api/admin/ddns/config', {
          method: 'POST',
          body: JSON.stringify({
            enabled: f.enabled,
            provider: f.provider,
            ipv4Enabled: f.ipv4Enabled,
            ipv6Enabled: f.ipv6Enabled,
            ipv6GetType: f.ipv6GetType,
            ipv6NetInterface: f.ipv6NetInterface,
            ipv6Url: f.ipv6Url,
            domains: f.domains,
            id: f.id,
            secret: f.secret,
            extParam: f.extParam,
            ttl: f.ttl,
          }),
        });
        if (!j.ok) throw new Error(j.message || 'DDNS 配置保存失败');
        this.ddnsStatus = j.data || this.ddnsStatus;
        await this.loadDdnsConfig();
        EP.ElMessage.success(j.data && j.data.running ? 'DDNS 配置已保存并生效' : 'DDNS 配置已保存');
      } catch (e) {
        EP.ElMessage.error(e.message || 'DDNS 配置保存失败');
        await this.loadDdnsStatus();
      }
      this.ddnsSaving = false;
    },
    async startDdns() {
      this.ddnsLoading = true;
      try {
        const j = await this.api('/api/admin/ddns/start', { method: 'POST' });
        if (j.ok) {
          this.ddnsStatus = j.data;
          EP.ElMessage.success('DDNS 服务已启动');
        } else EP.ElMessage.error(j.message || 'DDNS 服务启动失败');
      } catch (e) { EP.ElMessage.error(e.message || 'DDNS 服务启动失败'); }
      this.ddnsLoading = false;
    },
    async stopDdns() {
      this.ddnsLoading = true;
      try {
        const j = await this.api('/api/admin/ddns/stop', { method: 'POST' });
        if (j.ok) {
          this.ddnsStatus = j.data;
          EP.ElMessage.success('DDNS 服务已停止');
        } else EP.ElMessage.error(j.message || 'DDNS 服务停止失败');
      } catch (e) { EP.ElMessage.error(e.message || 'DDNS 服务停止失败'); }
      this.ddnsLoading = false;
    },
  },
};
