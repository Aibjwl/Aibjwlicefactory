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
    const params = new URLSearchParams(location.search);
    return {
      token: localStorage.getItem('erp_token') || '',
      desktop: params.get('desktop') === '1',
      zlmEnabled: false, // ZLM(WebRTC 免插件)模式，由 /api/monitor/stream-mode 探测
      cameras: [],
      cameraCredentials: {},
      loading: false,
      keyword: '',
      split: 1,
      activeSlot: 0,
      slots: Array.from({ length: 9 }, emptySlot),
      mode: 'live',
      playerReady: false,
      frameLoaded: false,
      videoStarted: false,
      starting: false,
      pendingStart: false,
      pendingItems: null,
      pendingReplay: false,
      playerKey: 0,
      playerStatus: '',
      playerError: false,
      connectTimer: null,
      pageMessage: '',
      playback: {
        date: todayString(),
        start: '00:00',
        end: '23:59',
        speed: 1,
      },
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
      const groups = new Map();
      for (const camera of list) {
        const name = camera.GroupName || '未分组';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(camera);
      }
      return [...groups.entries()].map(([name, items]) => ({ name, items }));
    },
    playerSrc() {
      // 带版本号：避免客户端沿用旧缓存的播放器页面/脚本（旧资源曾设置 max-age=1d）
      return !this.zlmEnabled && this.desktop ? '/hik-plugin/custom/player.html?slot=0&_v=' + this.playerKey : '';
    },
  },
  async mounted() {
    await this.detectZlm();
    await this.loadCameras();
    window.addEventListener('message', this.onPlayerMessage);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  },
  beforeUnmount() {
    window.removeEventListener('message', this.onPlayerMessage);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    clearTimeout(this.connectTimer);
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
      } catch (error) { this.zlmEnabled = false; }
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
      this.pageMessage = '';
      try {
        const endpoint = this.zlmEnabled ? '/api/monitor/stream-devices' : '/api/monitor/devices';
        const response = await fetch(endpoint, {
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
      this.stopPlayback();
      this.playerReady = false;
      this.frameLoaded = false;
      this.cameraCredentials = {};
      this.pendingReplay = false;
      for (const slot of this.slots) { slot.playing = false; slot.error = ''; }
      this.playerKey += 1;
      this.loadCameras();
    },
    selectCamera(camera) {
      if (!camera) return;
      const index = this.activeSlot;
      const slot = this.slots[index];
      if (!slot || slot.cameraId === camera.Id) return;
      if (slot.playing) {
        try { this.playerCommand('stopWindow', { wndIndex: index }); } catch (error) {}
        slot.playing = false;
        this.videoStarted = this.playingCount > 0;
      }
      if (slot.zlmPc || slot.zlmPlaying || slot.zlmConnecting) this.zlmStopSlot(index, true);
      slot.cameraId = camera.Id;
      slot.channel = 1;
      slot.error = '';
    },
    clearSlot(index) {
      const slot = this.slots[index];
      if (!slot || !slot.cameraId) return;
      if (slot.playing) {
        try { this.playerCommand('stopWindow', { wndIndex: index }); } catch (error) {}
      }
      if (slot.zlmPc || slot.zlmPlaying || slot.zlmConnecting) this.zlmStopSlot(index, true);
      Object.assign(slot, emptySlot());
      this.videoStarted = this.playingCount > 0;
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
      return channel + (slot.playing ? ' · 预览中' : ' · 待预览');
    },
    setSplit(split) {
      if (split === this.split) return;
      if (this.mode === 'playback' && split !== 1) {
        this.pageMessage = '录像回放仅支持单画面，请先切回「实时预览」。';
        return;
      }
      const wasPlaying = this.videoStarted;
      const wasZlmPlaying = this.zlmEnabled && this.zlmPlayingCount > 0;
      this.stopPlayback();
      this.split = split;
      if (this.activeSlot >= this.slotCount) this.activeSlot = 0;
      this.pendingReplay = wasPlaying;
      this.playerStatus = '正在切换 ' + split + ' 分屏…';
      if (wasZlmPlaying) {
        // ZLM 模式：切换分屏后自动重连各窗口（设备分配保留在 slots 上）
        this.$nextTick(() => this.zlmStartAll());
      }
      if (this.playerReady) {
        try { this.playerCommand('layout', { split }); } catch (error) {}
      }
    },
    setMode(mode) {
      if (mode === this.mode) return;
      this.stopPlayback();
      this.mode = mode;
      if (mode === 'playback' && this.split !== 1) {
        this.split = 1;
        this.activeSlot = 0;
        if (this.playerReady) {
          try { this.playerCommand('layout', { split: 1 }); } catch (error) {}
        }
      }
    },
    channelText(camera) {
      if (camera.DeviceType === 'recorder') return `录像机 · ${camera.ChannelCount || 1} 通道`;
      return `${camera.Channel || 1} 通道 · ${camera.StreamType === 'sub' ? '子码流' : '主码流'}`;
    },
    deviceSummary(camera) {
      if (this.zlmEnabled) {
        const brands = { hikvision: '海康', dahua: '大华', uniview: '宇视', huawei: '华为', tplink: 'TP-LINK' };
        const brand = brands[camera.Brand] || '网络' + (camera.DeviceType === 'recorder' ? '录像机' : '摄像头');
        return brand + ' · RTSP 转发 · ' + (camera.StreamType === 'sub' ? '子码流' : '主码流');
      }
      const brand = camera.DeviceType === 'recorder' ? '海康录像机' : '海康 IP 摄像头';
      return `${brand} · ${camera.Host}${camera.Port ? ':' + camera.Port : ''} · ${camera.StreamType === 'sub' ? '子码流' : '主码流'}`;
    },
    async loadCameraCredentials(camera) {
      if (this.cameraCredentials[camera.Id]) return this.cameraCredentials[camera.Id];
      const response = await fetch(`/api/monitor/devices/${camera.Id}/config`, {
        headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
        cache: 'no-store',
      });
      const json = await response.json().catch(() => null);
      if (!json || !json.ok) throw new Error((json && json.message) || '读取设备登录信息失败');
      this.cameraCredentials[camera.Id] = json.data;
      return json.data;
    },
    async configFor(camera, channel) {
      if (!camera) throw new Error('请先选择监控设备');
      const credentials = await this.loadCameraCredentials(camera);
      return {
        ip: credentials.Host,
        webPort: Number(credentials.Port) || (credentials.Protocol === 'https' ? 443 : 80),
        username: credentials.Username || '',
        password: credentials.Password || '',
        channel: Number(channel) || Number(credentials.Channel) || 1,
        streamType: credentials.StreamType === 'sub' ? 2 : 1,
        protocol: credentials.Protocol === 'https' ? 2 : 1,
      };
    },
    async cameraConfig() {
      const slot = this.slots[this.activeSlot];
      return this.configFor(this.selectedCamera, slot ? slot.channel : 1);
    },
    playerCommand(type, payload) {
      const frame = this.$refs.playerFrame;
      if (!frame || !frame.contentWindow) throw new Error('视频播放器尚未加载');
      frame.contentWindow.postMessage(Object.assign({ source: 'erp-hik-websdk', type }, payload || {}), '*');
    },
    onFrameLoad() {
      this.frameLoaded = true;
      this.playerStatus = '视频组件正在初始化…';
    },
    onPlayerMessage(event) {
      const frame = this.$refs.playerFrame;
      if (!frame || event.source !== frame.contentWindow) return;
      const data = event.data || {};
      if (data.source !== 'hik-websdk') return;
      if (data.type === 'ready') {
        this.playerReady = true;
        this.playerStatus = '视频组件已就绪';
        this.playerError = false;
        // iframe 刷新后插件回到单画面，需重新应用当前分屏（命令在播放器内串行排队）
        if (this.split !== 1) {
          try { this.playerCommand('layout', { split: this.split }); } catch (error) {}
        }
        if (this.pendingItems && this.pendingItems.length) {
          const items = this.pendingItems;
          this.pendingItems = null;
          this.pendingStart = false;
          this.playerCommand('playAll', { items });
        } else if (this.pendingStart) {
          this.pendingStart = false;
          this.startPlaybackNow();
        }
      } else if (data.type === 'layout-done') {
        this.playerStatus = '已切换为 ' + (data.split === 1 ? '单画面' : data.split + ' 分屏');
        if (this.pendingReplay) {
          this.pendingReplay = false;
          const self = this;
          setTimeout(function () { self.startAll(); }, 150);
        }
      } else if (data.type === 'playing') {
        clearTimeout(this.connectTimer);
        this.videoStarted = true;
        this.starting = false;
        this.playerError = false;
        const idx = Number(data.wndIndex);
        if (!isNaN(idx) && this.slots[idx]) {
          this.slots[idx].playing = true;
          this.slots[idx].error = '';
        }
        if (data.mode === 'playback') {
          this.playerStatus = '录像回放中';
          if (Number(this.playback.speed) > 1) setTimeout(() => this.changeSpeed(), 0);
        } else {
          this.playerStatus = this.split > 1
            ? '实时预览中 · ' + this.playingCount + '/' + this.slotCount + ' 窗口'
            : '实时预览中';
        }
      } else if (data.type === 'stopped') {
        const idx = Number(data.windowIndex);
        if (data.all || data.windowIndex === undefined || data.windowIndex === null || isNaN(idx)) {
          for (const slot of this.slots) slot.playing = false;
          this.videoStarted = false;
        } else if (this.slots[idx]) {
          this.slots[idx].playing = false;
          this.videoStarted = this.playingCount > 0;
        }
        this.starting = false;
        this.playerStatus = '播放已停止';
      } else if (data.type === 'all-done') {
        clearTimeout(this.connectTimer);
        this.starting = false;
        this.playerStatus = this.playingCount
          ? '实时预览中 · ' + this.playingCount + '/' + this.slotCount + ' 窗口'
          : '所有窗口均连接失败，请检查设备配置';
      } else if (data.type === 'speed') {
        this.playback.speed = Number(data.speed) || this.playback.speed;
      } else if (data.type === 'error') {
        const idx = Number(data.wndIndex);
        if (!isNaN(idx) && this.slots[idx]) this.slots[idx].error = data.message || '播放失败';
        if (!data.wndIndex && data.wndIndex !== 0) {
          clearTimeout(this.connectTimer);
          this.pendingStart = false;
          this.starting = false;
          this.videoStarted = false;
        }
        this.playerError = true;
        this.playerStatus = data.message || '视频播放失败';
      }
    },
    playbackTimes() {
      if (!this.playback.date || !this.playback.start || !this.playback.end) throw new Error('请选择完整的录像日期和时间范围');
      const toSeconds = (value) => {
        const parts = String(value).split(':').map(Number);
        return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60;
      };
      if (toSeconds(this.playback.end) <= toSeconds(this.playback.start)) throw new Error('结束时间必须晚于开始时间');
      return {
        startTime: `${this.playback.date} ${this.playback.start}:00`,
        endTime: `${this.playback.date} ${this.playback.end}:00`,
      };
    },
    async startPlayback() {
      if (this.starting) return;
      if (this.zlmEnabled) return this.zlmStartAll(); // WebRTC 模式：单画面与多分屏统一处理
      if (this.mode === 'live' && this.split > 1) return this.startAll();
      this.pageMessage = '';
      if (!this.desktop) {
        this.pageMessage = '当前不是桌面客户端，请使用智染云 ERP 客户端打开视频监控。';
        return;
      }
      if (!this.selectedCamera) {
        this.pageMessage = '请先从左侧选择监控设备。';
        return;
      }
      this.starting = true;
      this.playerError = false;
      this.playerStatus = '正在连接设备…';
      clearTimeout(this.connectTimer);
      this.connectTimer = setTimeout(() => {
        if (this.starting || this.pendingStart) {
          this.starting = false;
          this.pendingStart = false;
          this.playerError = true;
          this.playerStatus = '连接视频组件超时，请点击右上角刷新后重试';
        }
      }, 15000);
      if (!this.playerReady) {
        this.pendingStart = true;
        if (!this.frameLoaded) this.playerKey += 1;
        return;
      }
      this.startPlaybackNow();
    },
    async startPlaybackNow() {
      try {
        const config = await this.cameraConfig();
        if (this.mode === 'playback') {
          const times = this.playbackTimes();
          this.playerCommand('play', {
            mode: 'playback',
            config,
            wndIndex: 0,
            startTime: times.startTime,
            endTime: times.endTime,
            streamType: config.streamType,
          });
        } else {
          this.playerCommand('play', { mode: 'live', config, wndIndex: 0 });
        }
      } catch (error) {
        this.starting = false;
        this.pendingStart = false;
        this.playerError = true;
        this.playerStatus = error.message;
      }
    },
    async startAll() {
      if (this.starting) return;
      if (this.zlmEnabled) return this.zlmStartAll();
      this.pageMessage = '';
      if (!this.desktop) {
        this.pageMessage = '当前不是桌面客户端，请使用智染云 ERP 客户端打开视频监控。';
        return;
      }
      const items = [];
      for (let i = 0; i < this.slotCount; i++) {
        const slot = this.slots[i];
        if (!slot.cameraId) continue;
        const camera = this.cameras.find((item) => item.Id === slot.cameraId);
        if (!camera) continue;
        try {
          items.push({ wndIndex: i, config: await this.configFor(camera, slot.channel) });
          slot.error = '';
          slot.playing = false;
        } catch (error) {
          slot.error = error.message || '读取设备配置失败';
        }
      }
      if (!items.length) {
        this.pageMessage = '请先为窗口分配监控设备：点击下方窗口卡片，再点左侧设备列表。';
        return;
      }
      this.starting = true;
      this.playerError = false;
      this.playerStatus = '正在连接 ' + items.length + ' 路设备…';
      clearTimeout(this.connectTimer);
      this.connectTimer = setTimeout(() => {
        if (this.starting || this.pendingStart) {
          this.starting = false;
          this.pendingStart = false;
          this.playerError = true;
          this.playerStatus = '连接视频组件超时，请点击右上角刷新后重试';
        }
      }, Math.max(15000, items.length * 8000));
      if (!this.playerReady) {
        this.pendingStart = true;
        this.pendingItems = items;
        if (!this.frameLoaded) this.playerKey += 1;
        return;
      }
      this.playerCommand('playAll', { items });
    },
    stopPlayback() {
      clearTimeout(this.connectTimer);
      this.pendingStart = false;
      this.pendingItems = null;
      this.pendingReplay = false;
      this.starting = false;
      if (this.zlmEnabled) { this.zlmStopAll(); return; }
      try { this.playerCommand('stopAll'); } catch (error) {}
      for (const slot of this.slots) slot.playing = false;
      this.videoStarted = false;
      this.playerError = false;
      if (this.playerStatus) this.playerStatus = '播放已停止';
    },
    changeSpeed() {
      if (!this.videoStarted || this.mode !== 'playback') return;
      try { this.playerCommand('speed', { speed: this.playback.speed }); } catch (error) {}
    },
    onVisibilityChange() {
      if (document.hidden) this.stopPlayback();
    },
    onBeforeUnload() {
      if (this.zlmEnabled) { this.zlmStopAll(); return; }
      try { this.playerCommand('stopAll'); } catch (error) {}
    },
  },
}).use(ElementPlus).mount('#app');
