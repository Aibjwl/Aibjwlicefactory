// 智染云 ERP · 管理后台功能模块：考勤硬件接入
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['att-dev'] = {
  data() {
    return {
      attDevList: [], attDevLogs: [], attDevLoading: false,
      attTestingId: null, attSyncingId: null,
      attServerBase: location.origin,
      attServerUrls: [location.origin],
      attDevDlg: { visible: false, saving: false, form: {} },
    };
  },
  methods: {
    attProviderLabel(provider) {
      return { zkteco: '中控 ZKTeco', hikvision: '海康威视', dingtalk: '钉钉考勤' }[provider] || provider || '—';
    },
    attProviderTag(provider) {
      return { zkteco: 'primary', hikvision: 'danger', dingtalk: 'success' }[provider] || 'info';
    },
    attModeLabel(row) {
      if (row.Provider === 'dingtalk') return '钉钉同步';
      if (row.Mode === 'pull') return '服务端拉取';
      return '设备推送';
    },
    attEndpoint(form) {
      const path = form.Provider === 'zkteco' ? '/iclock/cdata' : '/api/attendance/device';
      return String(this.attServerBase || location.origin).replace(/\/+$/, '') + path;
    },
    async loadAttendanceDevices() {
      this.attDevLoading = true;
      try {
        const [devices, logs] = await Promise.all([
          this.api('/api/admin/attendance-devices'),
          this.api('/api/devices/logs'),
        ]);
        if (devices.ok) {
          this.attDevList = devices.data || [];
          const urls = devices.serverUrls || [];
          this.attServerUrls = urls.length ? urls : [location.origin];
          this.attServerBase = this.attServerUrls.find(u => /^http:\/\/192\.168\.50\.\d+:/.test(u)) ||
            this.attServerUrls.find(u => !/127\.0\.0\.1|localhost|192\.168\.(?:47|80)\.1:/i.test(u)) ||
            this.attServerUrls[0];
        }
        if (logs.ok) this.attDevLogs = logs.data || [];
      } catch (e) { EP.ElMessage.error('读取考勤设备配置失败'); }
      this.attDevLoading = false;
    },
    openAttDevice(row) {
      this.attDevDlg.form = row
        ? Object.assign({}, row, { Password: '', AppSecret: '' })
        : {
            Id: null, Name: '', Provider: 'zkteco', Mode: 'push', DeviceSn: '', Location: '',
            Host: '', Port: 80, Username: '', Password: '', AppKey: '', AppSecret: '', CorpId: '',
            AgentId: '', IngestKey: '', Note: '', Enabled: true, HasPassword: false, HasAppSecret: false,
          };
      this.attDevDlg.visible = true;
    },
    attProviderChanged(provider) {
      if (provider === 'dingtalk') this.attDevDlg.form.Mode = 'cloud';
      else if (provider === 'zkteco') this.attDevDlg.form.Mode = 'push';
      else if (provider === 'hikvision' && !['push', 'pull'].includes(this.attDevDlg.form.Mode)) this.attDevDlg.form.Mode = 'push';
      if (!this.attDevDlg.form.Port) this.attDevDlg.form.Port = 80;
    },
    async saveAttDevice() {
      const f = this.attDevDlg.form;
      if (!String(f.Name || '').trim()) return EP.ElMessage.warning('请填写设备名称');
      if (f.Provider === 'zkteco' && !String(f.DeviceSn || '').trim()) return EP.ElMessage.warning('请填写中控设备序列号');
      if (f.Provider === 'hikvision' && f.Mode === 'push' && !String(f.DeviceSn || '').trim()) return EP.ElMessage.warning('请填写海康设备序列号');
      if (f.Provider === 'hikvision' && f.Mode === 'pull' && !String(f.Host || '').trim()) return EP.ElMessage.warning('请填写海康设备 IP');
      if (f.Provider === 'dingtalk' && (!String(f.AppKey || '').trim() || (!f.HasAppSecret && !String(f.AppSecret || '').trim())))
        return EP.ElMessage.warning('请填写钉钉 AppKey 和 AppSecret');
      this.attDevDlg.saving = true;
      try {
        const j = await this.api(f.Id ? '/api/admin/attendance-devices/' + f.Id : '/api/admin/attendance-devices', {
          method: f.Id ? 'PUT' : 'POST',
          body: JSON.stringify(f),
        });
        if (j.ok) {
          EP.ElMessage.success(f.Id ? '考勤设备配置已更新' : '考勤设备已新增');
          this.attDevDlg.visible = false;
          await this.loadAttendanceDevices();
        } else EP.ElMessage.error(j.message || '保存失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.attDevDlg.saving = false;
    },
    async rotateAttKey() {
      const id = this.attDevDlg.form.Id;
      if (!id) return;
      try {
        const j = await this.api('/api/admin/attendance-devices/' + id + '/rotate-key', { method: 'POST' });
        if (j.ok) {
          this.attDevDlg.form.IngestKey = j.data.IngestKey;
          EP.ElMessage.success('接入密钥已重置，请同步更新设备配置');
          this.loadAttendanceDevices();
        } else EP.ElMessage.error(j.message || '重置失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async testAttDevice(row) {
      this.attTestingId = row.Id;
      try {
        const j = await this.api('/api/admin/attendance-devices/' + row.Id + '/test', { method: 'POST' });
        if (j.ok) EP.ElMessage.success(j.message || '检测成功');
        else EP.ElMessage.error(j.message || '检测失败');
        this.loadAttendanceDevices();
      } catch (e) { EP.ElMessage.error('检测失败，请查看设备状态'); }
      this.attTestingId = null;
    },
    async syncAttDevice(row) {
      const isDing = row.Provider === 'dingtalk';
      let value;
      try {
        const answer = await EP.ElMessageBox.prompt(
          isDing ? '同步最近几天的钉钉打卡记录？最多 7 天。' : '拉取最近几小时的海康考勤事件？最多 168 小时。',
          isDing ? '同步钉钉考勤' : '同步海康考勤',
          { confirmButtonText: '开始同步', cancelButtonText: '取消', inputValue: isDing ? '1' : '24' }
        );
        value = answer.value;
      } catch (e) { return; }
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount < 1) return EP.ElMessage.warning('请输入有效范围');
      this.attSyncingId = row.Id;
      try {
        const j = await this.api('/api/admin/attendance-devices/' + row.Id + '/sync', {
          method: 'POST',
          body: JSON.stringify(isDing ? { days: amount } : { hours: amount }),
        });
        if (j.ok) EP.ElMessage.success(j.message || '同步完成');
        else EP.ElMessage.error(j.message || '同步失败');
        this.loadAttendanceDevices();
      } catch (e) { EP.ElMessage.error('同步失败，请检查设备配置或查看服务端日志'); }
      this.attSyncingId = null;
    },
    async delAttDevice(id) {
      try {
        const j = await this.api('/api/admin/attendance-devices/' + id, { method: 'DELETE' });
        if (j.ok) this.loadAttendanceDevices(); else EP.ElMessage.error(j.message || '删除失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
  },
};
