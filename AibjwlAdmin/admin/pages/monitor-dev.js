// 智染云 ERP · 管理后台功能模块：视频监控设备管理
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['monitor-dev'] = {
  data() {
    return {
      cameraGroups: [], cameraDevices: [], cameraFilterGroup: null, cameraLoading: false,
      cameraDlg: { visible: false, saving: false, form: {} },
      cameraGroupDlg: { visible: false, name: '', saving: false },
    };
  },
  computed: {
    filteredCameraDevices() {
      if (this.cameraFilterGroup == null) return this.cameraDevices;
      return this.cameraDevices.filter(device => device.GroupId === this.cameraFilterGroup);
    },
    cameraParentOptions() {
      return this.cameraDevices.filter(device => device.DeviceType === 'recorder' && device.Id !== this.cameraDlg.form.Id);
    },
  },
  methods: {
    // 进入监控管理页：先用已保存配置检测 ZLM 连接；未配置/连不上时展开配置表单
    async loadZlmStatus() {
      this.zlmChecking = true;
      this.zlmTestResult = '';
      try {
        const j = await this.api('/api/sysconfig');
        if (j.ok && j.data.zlm && j.data.zlm.apiUrl) {
          this.zlmForm = { apiUrl: j.data.zlm.apiUrl, secret: j.data.zlm.secret || '' };
          const c = await this.api('/api/admin/monitor-stream/check', { method: 'POST', body: JSON.stringify({ apiUrl: this.zlmForm.apiUrl, secret: this.zlmForm.secret }) });
          this.zlmConnected = !!c.ok;
          this.zlmTestOk = !!c.ok;
          this.zlmTestResult = c.ok ? ('ZLM ' + ((c.data && c.data.version) || '')) : ('连接失败：' + (c.message || '无法连接'));
          this.zlmShowForm = !c.ok; // 连不上时自动展开配置表单
        } else {
          this.zlmConnected = false;
          this.zlmTestOk = false;
          this.zlmForm = { apiUrl: '', secret: '' };
          this.zlmShowForm = true; // 未配置 → 打开配置
        }
      } catch (e) {
        this.zlmConnected = false;
        this.zlmShowForm = true;
      }
      this.zlmChecking = false;
    },
    // 保存 ZLM 配置：先测试连接（用表单值），通过才落库
    async saveZlmCfg() {
      const f = this.zlmForm;
      // 自动补协议头：允许直接填 IP:8080
      if (f.apiUrl && f.apiUrl.trim() && !/^https?:\/\//i.test(f.apiUrl.trim())) f.apiUrl = 'http://' + f.apiUrl.trim().replace(/\/+$/, '');
      if (!/^https?:\/\/.+/.test(String(f.apiUrl || ''))) return EP.ElMessage.warning('请填写 ZLM API 地址（如 http://192.168.50.20:8080）');
      this.zlmSaving = true;
      this.zlmTestResult = '';
      try {
        const c = await this.api('/api/admin/monitor-stream/check', { method: 'POST', body: JSON.stringify({ apiUrl: f.apiUrl, secret: f.secret }) });
        if (!c.ok) {
          this.zlmTestOk = false;
          this.zlmTestResult = '连接失败：' + (c.message || '无法连接');
          EP.ElMessage.error('连接测试未通过，配置未保存。' + (c.message || ''));
          this.zlmSaving = false;
          return;
        }
        this.zlmTestOk = true;
        this.zlmTestResult = 'ZLM ' + ((c.data && c.data.version) || '');
        const j = await this.api('/api/sysconfig', { method: 'PUT', body: JSON.stringify({ zlm: { apiUrl: f.apiUrl, secret: f.secret } }) });
        if (j.ok) {
          this.zlmConnected = true;
          EP.ElMessage.success('已保存并连接 ZLM，监控页与添加的摄像头即可自动走 ZLM 拉流预览');
          await this.loadZlmStatus();
        } else {
          EP.ElMessage.error(j.message || '保存失败（需要管理员/厂长账号）');
        }
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
      this.zlmSaving = false;
    },
    // 测试拉流：验证设备 RTSP 可达（需已连接 ZLM）
    async testStreamPull(row) {
      if (row.streamTesting) return;
      row.streamTesting = true;
      row.streamResult = '';
      row.streamTestFail = false;
      try {
        const j = await this.api('/api/admin/monitor-stream/test/' + row.Id, { method: 'POST' });
        if (j.ok && j.data.online) {
          if (j.data.h265Warning) {
            row.streamResult = j.data.h265Warning;
            row.streamTestFail = true;
            EP.ElMessage.warning(j.data.h265Warning);
          } else {
            row.streamResult = '拉流成功 · ' + (j.data.codec || '码流在线');
            EP.ElMessage.success('设备拉流成功（' + (j.data.codec || '在线') + '）');
          }
        } else if (j.ok) {
          row.streamResult = '代理已注册但码流未出现，请检查设备网络与账号';
          row.streamTestFail = true;
          EP.ElMessage.warning(row.streamResult);
        } else {
          row.streamResult = j.message || '拉流失败';
          row.streamTestFail = true;
          EP.ElMessage.error(j.message || '拉流失败');
        }
      } catch (e) {
        row.streamResult = e.message || '请求失败';
        row.streamTestFail = true;
        EP.ElMessage.error(row.streamResult);
      }
      row.streamTesting = false;
    },
    monitorTypeLabel(type) {
      return type === 'recorder' ? '录像机' : 'IP 摄像头';
    },
    monitorTypeTag(type) {
      return type === 'recorder' ? 'warning' : 'primary';
    },
    monitorBrandLabel(brand) {
      return { hikvision: '海康威视', dahua: '大华', tplink: 'TP-Link', uniview: '宇视', huawei: '华为', generic: '通用' }[brand] || '通用';
    },
    monitorChannelText(row) {
      if (row.DeviceType === 'recorder') return row.ChannelCount ? row.ChannelCount + ' 路' : '—';
      if (this.isHikvisionPlugin(row)) return (row.Channel || '1') + ' / ' + (row.StreamType === 'sub' ? '子码流' : '主码流');
      return row.Channel || '—';
    },
    isHikvisionPlugin(form) {
      return !!form && form.Brand === 'hikvision' && (form.Protocol === 'http' || form.Protocol === 'https');
    },
    cameraAddress(form) {
      if (!form || !form.Host) return '';
      const port = form.Port ? ':' + form.Port : '';
      let path = String(form.StreamPath || '').trim();
      if (path && !path.startsWith('/')) path = '/' + path;
      return (form.Protocol || 'rtsp') + '://' + form.Host + port + path;
    },
    monitorBrandChanged() {
      const form = this.cameraDlg.form;
      if (form.Brand === 'hikvision') {
        if (!['http', 'https'].includes(form.Protocol)) {
          form.Protocol = 'http';
          form.Port = 80;
        }
        if (!form.Channel) form.Channel = '1';
        if (!form.StreamType) form.StreamType = 'main';
        return;
      }
      if (form.Protocol === 'http' || form.Protocol === 'https') {
        form.Protocol = 'rtsp';
        form.Port = 554;
      }
      if (form.DeviceType !== 'camera') return;
      if (form.Port == null || form.Port === '') form.Port = 554;
      if (!String(form.StreamPath || '').trim()) this.applyMonitorTemplate();
    },
    monitorProtocolChanged(protocol) {
      const form = this.cameraDlg.form;
      if (protocol === 'http') form.Port = 80;
      else if (protocol === 'https') form.Port = 443;
      else form.Port = 554;
    },
    monitorTypeChanged(type) {
      const form = this.cameraDlg.form;
      if (type === 'recorder') {
        if (!form.ChannelCount) form.ChannelCount = 8;
      } else {
        if (!form.Channel) form.Channel = '1';
        if (!form.Port) form.Port = 80;
        if (!String(form.Protocol || '').trim()) form.Protocol = 'http';
      }
    },
    applyMonitorTemplate() {
      const form = this.cameraDlg.form;
      const channel = Number(form.Channel) || 1;
      const templates = {
        hikvision: '/Streaming/Channels/' + channel + '01',
        dahua: '/cam/realmonitor?channel=' + channel + '&subtype=0',
        tplink: '/stream' + (channel > 1 ? channel : 1),
        uniview: '/media/video' + channel,
        huawei: '/LiveMedia/ch' + channel + '/Media1',
      };
      form.Protocol = 'rtsp';
      if (!form.Port) form.Port = 554;
      form.StreamPath = templates[form.Brand] || '';
    },
    async loadMonitorDevices() {
      this.cameraLoading = true;
      try {
        const [groups, devices] = await Promise.all([
          this.api('/api/admin/monitor-groups'),
          this.api('/api/admin/monitor-devices'),
        ]);
        if (groups.ok) this.cameraGroups = groups.data || [];
        if (devices.ok) this.cameraDevices = devices.data || [];
        else EP.ElMessage.error(devices.message || '读取监控设备失败');
      } catch (e) { EP.ElMessage.error('无法读取监控设备信息'); }
      this.cameraLoading = false;
    },
    openMonitorDevice(type, row) {
      this.cameraDlg.form = row
        ? Object.assign({}, row, { Password: '' })
        : {
            Id: null, GroupId: this.cameraFilterGroup, ParentId: null, DeviceType: type || 'camera',
            Brand: 'hikvision', Name: '', Location: '', Protocol: 'http',
            Host: '', Port: 80, Channel: '1', StreamType: 'main',
            ChannelCount: type === 'recorder' ? 8 : 0, StreamPath: '',
            Username: '', Password: '', Enabled: true, HasPassword: false, Note: '',
          };
      this.cameraDlg.visible = true;
    },
    async saveMonitorDevice() {
      const form = this.cameraDlg.form;
      if (!String(form.Name || '').trim()) return EP.ElMessage.warning('请填写设备名称');
      if (!String(form.Host || '').trim()) return EP.ElMessage.warning('请填写设备 IP / 域名');
      this.cameraDlg.saving = true;
      try {
        const j = await this.api(form.Id ? '/api/admin/monitor-devices/' + form.Id : '/api/admin/monitor-devices', {
          method: form.Id ? 'PUT' : 'POST',
          body: JSON.stringify(form),
        });
        if (!j.ok) throw new Error(j.message || '保存失败');
        EP.ElMessage.success(form.Id ? '设备信息已更新' : '设备信息已添加');
        this.cameraDlg.visible = false;
        await this.loadMonitorDevices();
      } catch (e) { EP.ElMessage.error(e.message || '保存失败'); }
      this.cameraDlg.saving = false;
    },
    async deleteMonitorDevice(id) {
      try {
        const j = await this.api('/api/admin/monitor-devices/' + id, { method: 'DELETE' });
        if (j.ok) {
          EP.ElMessage.success('设备信息已删除');
          await this.loadMonitorDevices();
        } else EP.ElMessage.error(j.message || '删除失败');
      } catch (e) { EP.ElMessage.error('无法连接服务器'); }
    },
    async addMonitorGroup() {
      const name = String(this.cameraGroupDlg.name || '').trim();
      if (!name) return EP.ElMessage.warning('请输入分组名称');
      this.cameraGroupDlg.saving = true;
      try {
        const j = await this.api('/api/admin/monitor-groups', { method: 'POST', body: JSON.stringify({ Name: name }) });
        if (!j.ok) throw new Error(j.message || '添加分组失败');
        this.cameraGroupDlg.name = '';
        EP.ElMessage.success('分组已添加');
        await this.loadMonitorDevices();
      } catch (e) { EP.ElMessage.error(e.message || '添加分组失败'); }
      this.cameraGroupDlg.saving = false;
    },
    async renameMonitorGroup(row) {
      let value;
      try {
        const answer = await EP.ElMessageBox.prompt('输入新的分组名称', '重命名分组', {
          inputValue: row.Name, confirmButtonText: '保存', cancelButtonText: '取消',
        });
        value = answer.value;
      } catch (e) { return; }
      const name = String(value || '').trim();
      if (!name) return EP.ElMessage.warning('分组名称不能为空');
      try {
        const j = await this.api('/api/admin/monitor-groups/' + row.Id, {
          method: 'PUT', body: JSON.stringify({ Name: name }),
        });
        if (!j.ok) throw new Error(j.message || '重命名失败');
        EP.ElMessage.success('分组已重命名');
        await this.loadMonitorDevices();
      } catch (e) { EP.ElMessage.error(e.message || '重命名失败'); }
    },
    async deleteMonitorGroup(id) {
      try {
        const j = await this.api('/api/admin/monitor-groups/' + id, { method: 'DELETE' });
        if (!j.ok) throw new Error(j.message || '删除分组失败');
        if (this.cameraFilterGroup === id) this.cameraFilterGroup = null;
        EP.ElMessage.success('分组已删除，原有设备保留为未分组');
        await this.loadMonitorDevices();
      } catch (e) { EP.ElMessage.error(e.message || '删除分组失败'); }
    },
  },
};
