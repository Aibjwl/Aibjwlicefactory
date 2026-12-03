// 智染云 ERP · 业务页面模块：视频监控
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['monitor'] = {
  data() {
    return {
      monitorFrameUrl: '',
      monitorFrameLoading: false,
      monitorFrameError: '',
      monitorPluginMissing: false,
      monitorPluginInstalling: false,
    };
  },
  methods: {
    async ensureMonitorFrame() {
      if (this.monitorFrameUrl || this.monitorFrameLoading) return;
      // ZLM 视频流转发模式：网页免插件预览，桌面/浏览器均可直接打开
      try {
        const res = await ZY.http.request('/api/monitor/stream-mode', {}, this.token ? { Authorization: 'Bearer ' + this.token } : {});
        if (res.status !== 401) {
          const j = await ZY.http.json(res);
          if (j && j.ok && j.data && j.data.enabled) {
            this.monitorFrameUrl = '/monitor.html?_t=' + Date.now();
            return;
          }
        }
      } catch (error) { /* 探测失败按未启用处理，走插件模式 */ }
      if (!window.winAPI || !window.winAPI.getHikWebSdkBase) {
        this.monitorFrameError = '视频监控需要桌面客户端（或由管理员启用「视频流转发」后网页直接访问）。';
        return;
      }
      this.monitorFrameLoading = true;
      this.monitorFrameError = '';
      try {
        const plugin = await window.winAPI.getHikPluginStatus();
        if (!plugin || !plugin.ok || !plugin.installed) {
          this.monitorPluginMissing = true;
          throw new Error('尚未安装海康 Web 插件，请点击下方按钮安装。');
        }
        this.monitorFrameUrl = '/monitor.html?desktop=1&_t=' + Date.now();
      } catch (error) {
        this.monitorFrameError = error.message || '海康视频组件启动失败';
      } finally {
        this.monitorFrameLoading = false;
      }
    },
    async installMonitorPlugin() {
      if (this.monitorPluginInstalling || !window.winAPI || !window.winAPI.installHikPlugin) return;
      this.monitorPluginInstalling = true;
      this.monitorFrameError = '';
      try {
        const result = await window.winAPI.installHikPlugin();
        if (!result || !result.ok) throw new Error(result && result.message || '海康插件安装失败');
        this.monitorPluginMissing = false;
        await this.ensureMonitorFrame();
      } catch (error) {
        this.monitorPluginMissing = true;
        this.monitorFrameError = error.message || '海康插件安装失败';
      } finally {
        this.monitorPluginInstalling = false;
      }
    },
  },
};
