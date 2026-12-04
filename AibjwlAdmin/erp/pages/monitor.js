// 智染云 ERP · 业务页面模块：视频监控
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
// 注：原海康 WebSDK 插件检测/安装接入已移除，预览统一走 ZLM(WebRTC)，
//     在管理后台「系统信息配置 → 视频流转发」启用后网页直接可用。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['monitor'] = {
  data() {
    return {
      monitorFrameUrl: '',
      monitorFrameLoading: false,
      monitorFrameError: '',
      monitorPluginMissing: false,  // 保留给既有 UI 绑定（插件接入已移除，恒为 false）
      monitorPluginInstalling: false,
    };
  },
  methods: {
    async ensureMonitorFrame() {
      if (this.monitorFrameUrl || this.monitorFrameLoading) return;
      // ZLM 视频流转发模式：网页免插件预览，桌面/浏览器均可直接打开
      try {
        const res = await ZY.http.request('/api/monitor/stream-mode', {}, this.token ? { Authorization: 'Bearer ' + this.token } : {});
        if (res.status === 403) {
          this.monitorFrameError = '当前账号无「视频监控」页面权限，请用管理员/厂长账号登录，或在管理后台为该角色开放监控页面。';
          return;
        }
        if (res.status !== 401) {
          const j = await ZY.http.json(res);
          if (j && j.ok && j.data && j.data.enabled) {
            this.monitorFrameUrl = '/monitor.html?_t=' + Date.now();
            return;
          }
        }
      } catch (error) { /* 探测失败按未启用处理 */ }
      this.monitorFrameError = '视频流转发未就绪：请在管理后台 → 摄像头信息 → 视频流转发（ZLMediaKit）中配置 ZLM 并保存连接。';
    },
    installMonitorPlugin() {
      // 海康插件接入已移除，按钮保留仅作提示
      EP.ElMessage.info('海康插件接入已移除，请在管理后台启用「视频流转发（ZLMediaKit）」后网页直接预览');
    },
  },
};
