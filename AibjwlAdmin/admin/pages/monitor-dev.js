// 智染云 ERP · 管理后台功能模块：视频监控设备管理
// 由原 admin-app.js 单组件拆分而来（Vue mixin），由 admin-app.js 统一合并；成员名全局唯一。
window.ADMIN_MIXINS = window.ADMIN_MIXINS || {};
window.ADMIN_MIXINS['monitor-dev'] = {
  data() {
    return {
      cameraGroups: [], cameraDevices: [], cameraFilterGroup: null, cameraLoading: false,
      cameraKw: '', // 分组树搜索（过滤树节点，同组织架构）
      cameraDlg: { visible: false, saving: false, form: {}, connectResult: '', connectOk: false },
      cameraGroupDlg: { visible: false, name: '', saving: false },
    };
  },
  watch: {
    // 分组树搜索（同组织架构 empKw → filter）
    cameraKw(val) {
      if (this.$refs.cameraTree) this.$refs.cameraTree.filter(val);
    },
  },
  computed: {
    filteredCameraDevices() {
      if (this.cameraFilterGroup == null) return this.cameraDevices;
      return this.cameraDevices.filter(device => device.GroupId === this.cameraFilterGroup);
    },
    cameraParentOptions() {
      return this.cameraDevices.filter(device => device.DeviceType === 'recorder' && device.Id !== this.cameraDlg.form.Id);
    },
    // 组织架构式分组树：公司 → 分组（多级）→ 摄像头。
    // 分组只管摄像头：录像机不出现在树里（在右侧设备列表中管理），分组计数只统计摄像头；
    // 通道摄像头按 GroupId 归组（通道检索时继承录像机所在分组），不依赖录像机节点。
    cameraTree() {
      const groups = this.cameraGroups || [];
      const cameras = (this.cameraDevices || []).filter((d) => d.DeviceType === 'camera');
      const devicesOf = {}; // 分组挂靠的摄像头
      for (const g of groups) devicesOf[g.Id] = [];
      const orphans = [];
      for (const d of cameras) {
        if (d.GroupId && devicesOf[d.GroupId]) devicesOf[d.GroupId].push(d);
        else orphans.push(d);
      }
      const deviceNode = (d) => ({ id: 'd' + d.Id, label: d.Name, type: 'device', device: d });
      const groupNodes = {};
      for (const g of groups) {
        groupNodes[g.Id] = { id: 'g' + g.Id, label: g.Name, type: 'group', group: g, count: devicesOf[g.Id].length, children: devicesOf[g.Id].map(deviceNode) };
      }
      const rootChildren = [];
      for (const g of groups) {
        if (g.ParentId && groupNodes[g.ParentId]) groupNodes[g.ParentId].children.unshift(groupNodes[g.Id]);
        else rootChildren.push(groupNodes[g.Id]);
      }
      rootChildren.unshift(...orphans.map(deviceNode));
      return [{
        id: 'company', label: (this.sysForm.company || '智染云') + ' · 监控摄像头', type: 'company',
        count: cameras.length, children: rootChildren,
      }];
    },
    selectedGroupName() {
      if (this.cameraFilterGroup == null) return null;
      const g = (this.cameraGroups || []).find((item) => item.Id === this.cameraFilterGroup);
      return g ? g.Name : null;
    },
    // 分组管理对话框用：纯分组树（不含设备节点）
    groupManageTree() {
      const groups = this.cameraGroups || [];
      const nodes = {};
      for (const g of groups) {
        nodes[g.Id] = {
          id: 'mg' + g.Id, label: g.Name, type: 'group', group: g,
          count: (this.cameraDevices || []).filter((d) => d.GroupId === g.Id && d.DeviceType === 'camera').length, children: [],
        };
      }
      const roots = [];
      for (const g of groups) {
        if (g.ParentId && nodes[g.ParentId]) nodes[g.ParentId].children.push(nodes[g.Id]);
        else roots.push(nodes[g.Id]);
      }
      return roots;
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
          this.zlmTestResult = c.ok ? ('连接成功 · 构建于 ' + ((c.data && c.data.version) || '未知')) : ('连接失败：' + (c.message || '无法连接'));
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
        this.zlmTestResult = '构建于 ' + ((c.data && c.data.version) || '未知');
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
    // 通道检索：ZLM 逐通道试拉录像机 RTSP，在线通道自动登记为摄像头子设备
    async discoverChannels(row) {
      if (row.discovering) return;
      row.discovering = true;
      try {
        const j = await this.api('/api/admin/monitor-stream/discover/' + row.Id, { method: 'POST' });
        if (!j.ok) throw new Error(j.message || '通道检索失败');
        const d = j.data;
        const h265 = (d.channels || []).filter((c) => /H265/i.test(c.codec || ''));
        await this.loadMonitorDevices();
        let msg = '检索完成：探测 ' + d.probed + ' 个通道，在线 ' + (d.channels || []).length + ' 个，新增摄像头 ' + d.added + ' 台（已挂到「' + (row.Name) + '」分组）';
        if (h265.length) msg += '；⚠ 通道 ' + h265.map((c) => c.channel).join(',') + ' 为 H265 码流，WebRTC 无法播放，请改为 H264';
        (d.channels || []).length || d.added ? EP.ElMessage({ type: h265.length ? 'warning' : 'success', message: msg, duration: 6000 }) : EP.ElMessage.info('未发现在线通道，请确认录像机已连接摄像头且网络可达');
      } catch (e) {
        EP.ElMessage.error(e.message || '通道检索失败');
      }
      row.discovering = false;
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
      // ZLM RTSP 模式：切换设备协议/品牌只纠正旧插件端口，视频路径留空由服务端按品牌自动拼接
      const form = this.cameraDlg.form;
      if (form.Protocol === 'http' || form.Protocol === 'https') {
        form.Protocol = 'rtsp';
        form.Port = 554;
      }
      if (form.Port == null || form.Port === '' || form.Port === 80 || form.Port === 443) form.Port = 554;
      form.StreamPath = '';
      if (!form.Channel) form.Channel = '1';
      if (!form.StreamType) form.StreamType = 'main';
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
        if (!form.Port || form.Port === 80 || form.Port === 443) form.Port = 554;
        if (!String(form.Protocol || '').trim()) form.Protocol = 'rtsp';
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
            Brand: 'hikvision', Name: '', Location: '', Protocol: 'rtsp',
            Host: '', Port: 554, Channel: '1', StreamType: 'main',
            ChannelCount: type === 'recorder' ? 8 : 0, StreamPath: '',
            Username: '', Password: '', Enabled: true, HasPassword: false, Note: '',
          };
      this.cameraDlg.connectResult = '';
      this.cameraDlg.connectOk = false;
      this.cameraDlg.visible = true;
    },
    // 连接配置：点击已保存设备 → 回填表单
    selectSavedDevice(row) {
      this.openMonitorDevice(row.DeviceType, row);
    },
    // 连接配置：新建 → 清空表单（保留当前设备类型）
    newMonitorDevice() {
      this.openMonitorDevice(this.cameraDlg.form.DeviceType || 'recorder');
    },
    // 连接配置：连接 = 保存 + 测流，录像机连接成功后自动检索通道（不关闭面板）
    async connectMonitorDevice() {
      const form = this.cameraDlg.form;
      if (!String(form.Name || '').trim()) return EP.ElMessage.warning('请填写设备名称');
      if (!String(form.Host || '').trim()) return EP.ElMessage.warning('请填写设备 IP / 域名');
      // 8000/8443 是海康 SDK 服务端口（客户端连接配置习惯填法），ZLM 取流走 RTSP，自动纠正为 554
      if ([8000, 8443, 80, 443].includes(Number(form.Port))) {
        form.Port = 554;
        if (form.Protocol === 'http' || form.Protocol === 'https') form.Protocol = 'rtsp';
        EP.ElMessage.info('已自动把端口纠正为 RTSP 端口 554（8000/80/443 是插件登录端口）');
      }
      this.cameraDlg.saving = true;
      this.cameraDlg.connectResult = '正在保存并测试连接…';
      this.cameraDlg.connectOk = false;
      try {
        const j = await this.api(form.Id ? '/api/admin/monitor-devices/' + form.Id : '/api/admin/monitor-devices', {
          method: form.Id ? 'PUT' : 'POST',
          body: JSON.stringify(form),
        });
        if (!j.ok) throw new Error(j.message || '保存失败');
        form.Id = j.data.Id; // 回填 Id，避免再次点「连接」重复新增
        form.HasPassword = j.data.HasPassword;
        await this.loadMonitorDevices();
        const t = await this.api('/api/admin/monitor-stream/test/' + form.Id, { method: 'POST' });
        if (t.ok && t.data && t.data.online) {
          this.cameraDlg.connectOk = true;
          const warn = t.data.h265Warning ? '（⚠ ' + t.data.h265Warning + '）' : '';
          this.cameraDlg.connectResult = '连接成功 · ' + (t.data.codec || '码流在线') + warn;
        } else if (t.ok) {
          this.cameraDlg.connectResult = '设备已保存，但码流未出现：请检查设备网络、RTSP 账号密码与端口';
        } else {
          this.cameraDlg.connectResult = '连接失败：' + (t.message || '取流失败');
        }
        // 录像机：连接成功后自动检索通道并登记摄像头
        if (form.DeviceType === 'recorder' && this.cameraDlg.connectOk) {
          EP.ElMessage.info('正在自动检索录像机通道（每通道约 3 秒，请稍候）…');
          await this.discoverChannels({ Id: form.Id, Name: form.Name, discovering: false });
          await this.loadMonitorDevices();
        }
      } catch (e) { this.cameraDlg.connectResult = '连接失败：' + (e.message || '请求失败'); }
      this.cameraDlg.saving = false;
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
        // 录像机：保存后自动检索通道（在线通道自动登记为摄像头并挂到自动生成的分组）
        if (form.DeviceType === 'recorder') {
          EP.ElMessage.info('正在自动检索录像机通道（每通道约 3 秒，请稍候）…');
          await this.discoverChannels({ Id: j.data.Id, Name: j.data.Name, discovering: false });
        }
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
    /* ---------------- 组织架构式分组树 ---------------- */
    filterCameraNode(value, data) {
      if (!value) return true;
      return String(data.label || '').toLowerCase().includes(String(value).toLowerCase());
    },
    onCameraTreeClick(data) {
      if (data.type === 'company') {
        this.cameraFilterGroup = null; // 公司节点 = 全部设备
      } else if (data.type === 'group') {
        this.cameraFilterGroup = data.group.Id;
      } else if (data.type === 'device') {
        this.openMonitorDevice(data.device.DeviceType, data.device);
      }
    },
    // 在分组管理树中为某分组添加子分组
    async addSubGroup(group) {
      let value;
      try {
        const answer = await EP.ElMessageBox.prompt('在「' + group.Name + '」下添加子分组', '添加子分组', {
          inputPlaceholder: '子分组名称', confirmButtonText: '添加', cancelButtonText: '取消',
        });
        value = answer.value;
      } catch (e) { return; }
      const name = String(value || '').trim();
      if (!name) return EP.ElMessage.warning('分组名称不能为空');
      try {
        const j = await this.api('/api/admin/monitor-groups', { method: 'POST', body: JSON.stringify({ Name: name, ParentId: group.Id }) });
        if (!j.ok) throw new Error(j.message || '添加子分组失败');
        EP.ElMessage.success('子分组已添加');
        await this.loadMonitorDevices();
      } catch (e) { EP.ElMessage.error(e.message || '添加子分组失败'); }
    },
    // 在分组管理树中确认删除（子分组提升为顶级、设备保留为未分组）
    async confirmDeleteGroup(group) {
      try {
        await EP.ElMessageBox.confirm('删除分组「' + group.Name + '」？其下子分组将提升为顶级分组，挂靠设备变为未分组。', '删除分组', {
          type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
        });
      } catch (e) { return; }
      this.deleteMonitorGroup(group.Id);
    },
  },
};
