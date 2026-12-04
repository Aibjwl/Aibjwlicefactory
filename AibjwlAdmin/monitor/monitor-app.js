// 智染云 ERP · 视频监控端应用（Vue 3 单页）
// 预览统一走 ZLM(WebRTC 免插件)：探测 /api/monitor/stream-mode 启用后播放。
// 原海康 WebSDK 插件接入逻辑已移除（UI 元素保留，未启用 ZLM 时页面给出配置提示）。
const { createApp } = Vue;
const { ElMessage } = ElementPlus;
const iconNames = [
  'Refresh', 'Loading', 'VideoCamera',
];
const icons = {};
for (const name of iconNames) icons[name] = ElementPlusIconsVue[name];

function todayString() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function emptySlot() {
  return { cameraId: null, channel: 1, playing: false, error: '', zlmPlaying: false, zlmConnecting: false, zlmPc: null };
}

createApp({
  components: icons,
  data() {
    return {
      token: localStorage.getItem('erp_token') || '',
      zlmEnabled: false, // ZLM(WebRTC 免插件)模式，由 /api/monitor/stream-mode 探测
      cameras: [],
      loading: false,
      keyword: '',
      split: 1,
      activeSlot: 0,
      slots: Array.from({ length: 9 }, emptySlot),
      mode: 'live',
      // 以下字段仅保留给既有 UI 元素绑定（海康插件模式已移除）
      videoStarted: false,
      starting: false,
      playerStatus: '',
      playerError: false,
      playback: {
        date: todayString(),
        start: '00:00',
        end: '23:59',
        speed: 1,
      },
      pageMessage: '',
    };
  },
  computed: {
    slotCount() {
      return ({ 1: 1, 2: 2, 4: 4, 9: 9 })[this.split] || 1;
    },
    playingCount() {
      return this.slots.slice(0, this.slotCount).filter((slot) => slot.playing).length;
    },
    zlmPlayingCount() {
      return this.slots.slice(0, this.slotCount).filter((slot) => slot.zlmPlaying).length;
    },
    selectedId() {
      const slot = this.slots[this.activeSlot];
      return slot ? slot.cameraId : null;
    },
    selectedCamera() {
      const slot = this.slots[this.activeSlot];
      return slot ? (this.cameras.find((camera) => camera.Id === slot.cameraId) || null) : null;
    },
    filteredGroups() {
      const kw = this.keyword.toLowerCase();
      const list = kw
        ? this.cameras.filter((camera) => [camera.Name, camera.Location, camera.GroupName].join(' ').toLowerCase().includes(kw))
        : this.cameras;
      // 组内排序：录像机在前，其通道摄像头紧随其后（缩进展示父子层级）
      const ordered = [];
      for (const c of list) {
        if (!c.ParentId || !list.some((p) => p.Id === c.ParentId)) ordered.push(c);
      }
      for (const c of ordered.slice()) {
        for (const k of list) if (k.ParentId === c.Id) ordered.splice(ordered.indexOf(c) + 1, 0, k);
      }
      for (const c of list) if (!ordered.includes(c)) ordered.push(c); // 兜底：父设备不在列表的子设备
      const groups = new Map();
      for (const camera of ordered) {
        const name = camera.GroupName || '未分组';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(camera);
      }
      return [...groups.entries()].map(([name, items]) => ({ name, items }));
    },
  },
  async mounted() {
    await this.detectZlm();
    await this.loadCameras();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  },
  beforeUnmount() {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
  },
  methods: {
    /* ---------------- ZLM(WebRTC) 模式 ---------------- */
    async detectZlm() {
      try {
        const response = await fetch('/api/monitor/stream-mode', {
          headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
          cache: 'no-store',
        });
        const json = await response.json().catch(() => null);
        this.zlmEnabled = !!(json && json.ok && json.data && json.data.enabled);
        if (!this.zlmEnabled) {
          this.pageMessage = '视频预览需要启用「视频流转发」：请在管理后台 → 系统信息配置 → 视频流转发（ZLMediaKit）中配置并保存。';
        }
      } catch (error) {
        this.zlmEnabled = false;
        this.pageMessage = '无法确认视频流转发状态，请确认服务端已启动。';
      }
    },
    setZlmEl(index, el) {
      this._zlmEls = this._zlmEls || {};
      this._zlmEls[index] = el;
    },
    async zlmFetch(url, opts) {
      const response = await fetch(url, Object.assign({
        headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
        cache: 'no-store',
      }, opts || {}));
      const json = await response.json().catch(() => null);
      if (response.status === 401) throw new Error('登录已过期，请返回 ERP 重新登录');
      if (!json || !json.ok) throw new Error((json && json.message) || '请求失败');
      return json;
    },
    async zlmStartSlot(index) {
      const slot = this.slots[index];
      const camera = this.cameras.find((item) => item.Id === slot.cameraId);
      if (!camera) return;
      this.zlmStopSlot(index, false);
      slot.error = '';
      slot.zlmConnecting = true;
      const videoEl = this._zlmEls && this._zlmEls[index];
      if (!videoEl) { slot.zlmConnecting = false; slot.error = '窗口尚未就绪'; return; }
      try {
        const json = await this.zlmFetch('/api/monitor/stream/' + slot.cameraId + (slot.channel > 1 ? '?channel=' + slot.channel : ''));
        slot.zlmPc = await ZY.rtc.play(json.data.Signaling, videoEl, (state) => {
          if ((state === 'failed' || state === 'disconnected') && slot.zlmPlaying) {
            slot.error = '连接中断，请重新预览';
            slot.zlmPlaying = false;
          }
        });
        slot.zlmPlaying = true;
      } catch (error) {
        slot.error = error.message || '播放失败';
        ElMessage.error(slot.error); // 弹出提示，避免错误只显示在视频格子小字里被忽略
        ZY.rtc.stop(videoEl);
      } finally {
        slot.zlmConnecting = false;
      }
    },
    zlmStopSlot(index, notify) {
      const slot = this.slots[index];
      if (!slot) return;
      if (slot.zlmPc) { try { slot.zlmPc.close(); } catch (error) {} slot.zlmPc = null; }
      if (this._zlmEls && this._zlmEls[index]) ZY.rtc.stop(this._zlmEls[index]);
      if (slot.cameraId && notify !== false && slot.zlmPlaying) {
        // 通知服务端停止拉流（尽力而为，失败不影响界面）
        this.zlmFetch('/api/monitor/stream/' + slot.cameraId + (slot.channel > 1 ? '?channel=' + slot.channel : ''), { method: 'DELETE' }).catch(() => {});
      }
      slot.zlmPlaying = false;
      slot.zlmConnecting = false;
    },
    async zlmStartAll() {
      if (!this.slots[this.activeSlot].cameraId && this.split === 1) {
        this.pageMessage = '请先从左侧选择监控设备。';
        return;
      }
      this.pageMessage = '';
      this.starting = true;
      for (let i = 0; i < this.slotCount; i++) {
        if (this.slots[i].cameraId) await this.zlmStartSlot(i); // 串行连接，避免并发拉流风暴
      }
      this.starting = false;
    },
    zlmStopAll() {
      for (let i = 0; i < this.slots.length; i++) this.zlmStopSlot(i, i < this.slotCount);
      this.starting = false;
    },
    async loadCameras() {
      this.loading = true;
      this.pageMessage = this.zlmEnabled ? '' : this.pageMessage;
      if (!this.zlmEnabled) { this.cameras = []; this.loading = false; return; }
      try {
        const response = await fetch('/api/monitor/stream-devices', {
          headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
          cache: 'no-store',
        });
        const json = await response.json().catch(() => null);
        if (response.status === 401) throw new Error('登录已过期，请返回 ERP 重新登录');
        if (!json || !json.ok) throw new Error((json && json.message) || '读取监控设备失败');
        this.cameras = json.data || [];
        const valid = new Set(this.cameras.map((camera) => camera.Id));
        for (const slot of this.slots) {
          if (slot.cameraId && !valid.has(slot.cameraId)) Object.assign(slot, emptySlot());
        }
        if (!this.slots[0].cameraId && this.cameras.length) {
          this.slots[0].cameraId = this.cameras[0].Id;
        }
      } catch (error) {
        this.pageMessage = error.message || '读取监控设备失败';
      } finally {
        this.loading = false;
      }
    },
    refreshAll() {
      this.zlmStopAll();
      for (const slot of this.slots) { slot.playing = false; slot.error = ''; }
      this.loadCameras();
    },
    selectCamera(camera) {
      if (!camera) return;
      const index = this.activeSlot;
      const slot = this.slots[index];
      if (!slot || slot.cameraId === camera.Id) return;
      if (slot.zlmPc || slot.zlmPlaying || slot.zlmConnecting) this.zlmStopSlot(index, true);
      slot.cameraId = camera.Id;
      slot.channel = 1;
      slot.error = '';
    },
    clearSlot(index) {
      const slot = this.slots[index];
      if (!slot || !slot.cameraId) return;
      if (slot.zlmPc || slot.zlmPlaying || slot.zlmConnecting) this.zlmStopSlot(index, true);
      Object.assign(slot, emptySlot());
    },
    slotName(slot) {
      const camera = this.cameras.find((item) => item.Id === slot.cameraId);
      return camera ? camera.Name : '未分配设备';
    },
    slotSub(slot) {
      const camera = this.cameras.find((item) => item.Id === slot.cameraId);
      if (!camera) return '选中后点左侧设备';
      if (slot.error) return slot.error;
      const channel = camera.DeviceType === 'recorder'
        ? '通道 ' + slot.channel
        : this.channelText(camera);
      return channel + (slot.zlmPlaying ? ' · 预览中' : ' · 待预览');
    },
    setSplit(split) {
      if (split === this.split) return;
      if (this.mode === 'playback' && split !== 1) {
        this.pageMessage = '录像回放暂未开放（ZLM 转发模式），请使用「实时预览」。';
        return;
      }
      const wasZlmPlaying = this.zlmEnabled && this.zlmPlayingCount > 0;
      this.stopPlayback();
      this.split = split;
      if (this.activeSlot >= this.slotCount) this.activeSlot = 0;
      if (wasZlmPlaying) {
        // ZLM 模式：切换分屏后自动重连各窗口（设备分配保留在 slots 上）
        this.$nextTick(() => this.zlmStartAll());
      }
    },
    setMode(mode) {
      if (mode === this.mode) return;
      if (mode === 'playback') {
        this.pageMessage = '录像回放暂未开放（ZLM 转发模式），请使用「实时预览」。';
        return;
      }
      this.stopPlayback();
      this.mode = mode;
    },
    channelText(camera) {
      if (camera.DeviceType === 'recorder') return `录像机 · ${camera.ChannelCount || 1} 通道`;
      return `${camera.Channel || 1} 通道 · ${camera.StreamType === 'sub' ? '子码流' : '主码流'}`;
    },
    deviceSummary(camera) {
      const brands = { hikvision: '海康', dahua: '大华', uniview: '宇视', huawei: '华为', tplink: 'TP-LINK' };
      const brand = brands[camera.Brand] || '网络' + (camera.DeviceType === 'recorder' ? '录像机' : '摄像头');
      return brand + ' · RTSP 转发 · ' + (camera.StreamType === 'sub' ? '子码流' : '主码流');
    },
    async startPlayback() {
      if (this.starting) return;
      if (this.mode === 'playback') {
        this.pageMessage = '录像回放暂未开放（ZLM 转发模式），请使用「实时预览」。';
        return;
      }
      if (!this.zlmEnabled) {
        this.pageMessage = '视频预览需要启用「视频流转发」：请在管理后台 → 系统信息配置 → 视频流转发（ZLMediaKit）中配置并保存。';
        return;
      }
      this.zlmStartAll();
    },
    stopPlayback() {
      this.starting = false;
      if (this.zlmEnabled) { this.zlmStopAll(); return; }
      for (const slot of this.slots) slot.playing = false;
      this.videoStarted = false;
    },
    changeSpeed() {
      this.pageMessage = '录像回放暂未开放（ZLM 转发模式）。';
    },
    onVisibilityChange() {
      if (document.hidden) this.stopPlayback();
    },
    onBeforeUnload() {
      if (this.zlmEnabled) this.zlmStopAll();
    },
  },
}).use(ElementPlus).mount('#app');
