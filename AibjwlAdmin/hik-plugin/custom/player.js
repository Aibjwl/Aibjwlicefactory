(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var slotIndex = Number(params.get('slot')) || 0;
  var pluginReady = false;
  var loggedDevices = {};      // ip_port -> true，多设备同时登录
  var activeWindows = {};      // wndIndex -> 'live' | 'playback'
  var currentMode = '';        // 回放速度控制用（回放强制单窗口）
  var currentSpeed = 1;
  var currentSplit = 1;
  var statusNode = document.getElementById('status');

  function post(type, payload) {
    window.parent.postMessage(Object.assign({
      source: 'hik-websdk',
      slotIndex: slotIndex,
      type: type,
    }, payload || {}), '*');
  }

  function setStatus(message, isError) {
    statusNode.textContent = message || '';
    statusNode.className = 'status' + (message ? '' : ' hidden') + (isError ? ' error' : '');
  }

  function errorText(error, fallback) {
    if (!error) return fallback;
    if (typeof error === 'string') return error;
    var code = error.errorCode || error.code || '';
    var message = error.errorMsg || error.message || fallback;
    return code ? message + '（错误码 ' + code + '）' : message;
  }

  // 海康 SDK 的 getWndPostion 会按 aIframe 的顺序，从 parent 开始逐层向上
  // 找对应 iframe 元素并累加偏移。因此必须由内到外排列，且只列真实存在的层级。
  function ancestorIframeIds() {
    var ids = [];
    var w = window;
    try {
      while (w !== w.parent) {
        var parentWin = w.parent;
        if (!parentWin.$ || !parentWin.$.fn || !parentWin.$.fn.jquery) break;
        var frame = w.frameElement;
        if (frame && frame.id) ids.push(frame.id);
        w = parentWin;
      }
    } catch (e) { /* 跨域时停止收集 */ }
    return ids;
  }

  // ---- 窗口定位修正（150% 缩放 + 两层 iframe 时必现跑位）----
  // SDK 的 aIframe 循环每累加一层偏移都再乘一次 devicePixelRatio，两层 iframe、
  // DPR=1.5 时第一层偏移被放大 2.25 倍。这里在上一层文档放一个零尺寸锚点，
  // 其 offset 预先等于两层 iframe 偏移之和，让 SDK 只做一轮、只乘一次缩放。
  var WND_ANCHOR_ID = 'hikWndAnchor';
  var anchorLogged = false;

  function selfFrameId() {
    try { return (window.frameElement && window.frameElement.id) || 'hikPlayerFrame'; }
    catch (e) { return 'hikPlayerFrame'; }
  }

  function frameOffset(win, id) {
    try {
      if (!win || !win.$ || !win.document || !id || !win.document.getElementById(id)) return null;
      var off = win.$('#' + id).offset();
      return off && typeof off.left === 'number' && typeof off.top === 'number' ? off : null;
    } catch (e) { return null; }
  }

  function currentFrameOffsets() {
    var parentWin = window.parent;
    var topWin = parentWin && parentWin.parent;
    var inner = frameOffset(parentWin, selfFrameId());
    if (!inner) return null;
    var outer = (topWin && topWin !== parentWin) ? frameOffset(topWin, 'monitorFrame') : null;
    return {
      left: inner.left + (outer ? outer.left : 0),
      top: inner.top + (outer ? outer.top : 0),
    };
  }

  function syncWndAnchor() {
    var pos = currentFrameOffsets();
    if (!pos) return false;
    try {
      var doc = window.parent.document;
      var el = doc.getElementById(WND_ANCHOR_ID);
      if (!el) {
        el = doc.createElement('div');
        el.id = WND_ANCHOR_ID;
        el.setAttribute('aria-hidden', 'true');
        doc.body.appendChild(el);
      }
      el.style.cssText = 'position:absolute;left:' + pos.left + 'px;top:' + pos.top
        + 'px;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;z-index:-1;';
      if (!anchorLogged) {
        anchorLogged = true;
        console.log('[hik] 窗口定位锚点 left=' + pos.left + ' top=' + pos.top
          + ' dpr=' + window.devicePixelRatio);
      }
      return true;
    } catch (e) { return false; }
  }

  window.addEventListener('resize', syncWndAnchor);
  try {
    window.parent.addEventListener('scroll', syncWndAnchor, true);
    if (window.parent.parent !== window.parent) {
      window.parent.parent.addEventListener('scroll', syncWndAnchor, true);
    }
  } catch (e) {}

  // 底层错误码只作补充，绝不阻塞错误上报：插件服务偶发不响应 getLastError。
  function fetchLastError() {
    return Promise.race([
      Promise.resolve()
        .then(function () { return WebVideoCtrl.I_GetLastError(); })
        .catch(function () { return null; }),
      new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 1200); }),
    ]);
  }

  // 海康本地插件服务偶发「请求发出但永不回包」（例如 I_Login / I_Stop）。
  // 这些 Promise 一旦挂起会拖死命令队列，页面只能等上层 15 秒泛泛超时。
  // 统一加超时，超时后 reject 明确原因；soft=true 时超时改为 resolve（用于清理动作）。
  function withTimeout(promise, ms, message, soft) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (soft) resolve();
        else reject(new Error(message));
      }, ms);
      Promise.resolve(promise).then(function (value) {
        if (done) return;
        done = true; clearTimeout(timer); resolve(value);
      }, function (error) {
        if (done) return;
        done = true; clearTimeout(timer); reject(error);
      });
    });
  }

  function stopWindow(index) {
    return new Promise(function (resolve) {
      var idx = Number(index) || 0;
      delete activeWindows[idx];
      try {
        Promise.resolve(WebVideoCtrl.I_Stop({ iWndIndex: idx }))
          .then(function () { resolve(); }, function () { resolve(); });
      } catch (e) { resolve(); }
    });
  }

  function stopAll() {
    return withTimeout(new Promise(function (resolve) {
      activeWindows = {};
      currentMode = '';
      try {
        // I_Stop 对实时预览和录像回放都有效；I_StopAllPlay 只保证清掉实时流，
        // 两者都调用才能确保切换布局/全停后 s（窗口状态数组）被清空，
        // 否则再次 I_StartRealPlay 会撞上 3001「窗口已在播放」。
        var stops = [];
        for (var i = 0; i < 9; i++) {
          try {
            stops.push(Promise.resolve(WebVideoCtrl.I_Stop({ iWndIndex: i }))
              .catch(function () {}));
          } catch (e) {}
        }
        try {
          stops.push(Promise.resolve(WebVideoCtrl.I_StopAllPlay()).catch(function () {}));
        } catch (e) {}
        Promise.all(stops).then(function () { resolve(); }, function () { resolve(); });
      } catch (e) { resolve(); }
    }), 3000, '停止播放超时', true);
  }

  function connectPlugin() {
    setStatus('正在启动海康 Web 插件…');
    // 本地插件服务不可用时，SDK 的 I_InsertOBJECTPlugin 可能既不 resolve 也不 reject，
    // 页面会一直卡到上层的 15 秒「连接视频组件超时」。这里主动兜底报出真实原因。
    var initTimer = setTimeout(function () {
      if (pluginReady) return;
      var message = '海康插件服务未响应（34200），请启动 HCWebSDK 插件服务后刷新页面';
      setStatus(message, true);
      post('error', { message: message });
    }, 10000);
    WebVideoCtrl.I_InitPlugin({
      bWndFull: false,   // 禁止插件窗口全屏：避免整屏透明浮层盖住界面、看穿到桌面
      iWndowType: 1,
      bDebugMode: false,
      szBasePath: '/hik-plugin/codebase/',
      aIframe: syncWndAnchor() ? [WND_ANCHOR_ID] : ancestorIframeIds(),
      cbInitPluginComplete: function () {
        WebVideoCtrl.I_InsertOBJECTPlugin('player').then(function () {
          clearTimeout(initTimer);
          pluginReady = true;
          setStatus('视频插件已就绪');
          post('ready');
        }).catch(function (error) {
          clearTimeout(initTimer);
          var message = '海康 Web 插件初始化失败：' + errorText(error, '请确认已安装 HCWebSDKPluginsUserSetup.exe');
          setStatus(message, true);
          post('error', { message: message });
        });
      },
      cbEvent: function (eventType, windowIndex) {
        if (eventType === 3002 || eventType === 3003) {
          var idx = Number(windowIndex);
          if (!isNaN(idx)) delete activeWindows[idx];
          currentMode = '';
          post('stopped', { reason: eventType, windowIndex: windowIndex });
        }
      },
      cbPluginErrorHandler: function (windowIndex, errorCode) {
        var message = '视频插件错误：' + (errorCode || '未知错误');
        setStatus(message, true);
        post('error', { message: message, wndIndex: windowIndex });
      },
    });
  }

  // 多窗口同时预览：每个设备只登录一次并缓存，绝不因换窗口就 Logout 掉别的窗口。
  function login(config) {
    var identify = config.ip + '_' + config.webPort;
    if (loggedDevices[identify]) return Promise.resolve(identify);
    return withTimeout(new Promise(function (resolve, reject) {
      WebVideoCtrl.I_Login(
        config.ip,
        Number(config.protocol) || 1,
        String(config.webPort),
        config.username || '',
        config.password || '',
        {
          timeout: 5000,
          success: function () {
            loggedDevices[identify] = true;
            resolve(identify);
          },
          error: function (error) {
            if (error && Number(error.errorCode) === 2001) {
              loggedDevices[identify] = true;
              resolve(identify);
              return;
            }
            reject(new Error('设备登录失败：' + errorText(error, '账号、密码或设备网络异常')));
          },
        }
      );
    }), 8000, '设备登录超时：海康插件服务无响应，请启动 HCWebSDK 插件服务（34200）');
  }

  function reportStartError(message) {
    fetchLastError().then(function (lastError) {
      if (lastError != null && Number(lastError) !== 0) {
        console.error(message + '（底层错误码 ' + lastError + '）');
      }
    });
    console.error(message);
  }

  function startLive(identify, config, wndIndex) {
    return withTimeout(new Promise(function (resolve, reject) {
      WebVideoCtrl.I_StartRealPlay(identify, {
        iWndIndex: wndIndex,
        iStreamType: Number(config.streamType) || 1,
        iChannelID: Number(config.channel) || 1,
        iPort: 554,
        bZeroChannel: false,
        success: function () {
          activeWindows[wndIndex] = 'live';
          setStatus('');
          post('playing', { mode: 'live', wndIndex: wndIndex });
          resolve();
        },
        error: function (error) {
          var message = '开始预览失败：' + errorText(error, '请检查设备 RTSP 服务');
          reportStartError(message);
          reject(new Error(message));
        },
      });
    }), 12000, '开始预览超时：设备未响应，请检查海康本地插件服务与设备 RTSP');
  }

  function startPlayback(identify, config, command) {
    return withTimeout(new Promise(function (resolve, reject) {
      WebVideoCtrl.I_StartPlayback(identify, {
        iWndIndex: 0, // 录像回放强制单画面
        iStreamType: Number(command.streamType || config.streamType) || 1,
        iChannelID: Number(config.channel) || 1,
        iPort: 554,
        szStartTime: command.startTime,
        szEndTime: command.endTime,
        success: function () {
          currentMode = 'playback';
          currentSpeed = 1;
          activeWindows[0] = 'playback';
          setStatus('');
          post('playing', { mode: 'playback', wndIndex: 0, speed: currentSpeed });
          resolve();
        },
        error: function (error) {
          var message = '开始回放失败：' + errorText(error, '请检查录像计划和设备 RTSP 服务');
          reportStartError(message);
          reject(new Error(message));
        },
      });
    }), 12000, '开始回放超时：设备未响应');
  }

  // 分屏布局：1 -> 1x1，2 -> 左右两格，4 -> 2x2，9 -> 3x3。
  // 切换前调用方必须先 stopAll，否则 SDK 的窗口状态数组会残留导致 3001。
  function setLayout(split) {
    var n = Number(split) || 1;
    return withTimeout(new Promise(function (resolve, reject) {
      var p;
      if (n === 2) p = WebVideoCtrl.I_ArrangeWindow('1*2');
      else if (n === 4) p = WebVideoCtrl.I_ChangeWndNum(2);
      else if (n === 9) p = WebVideoCtrl.I_ChangeWndNum(3);
      else p = WebVideoCtrl.I_ChangeWndNum(1);
      Promise.resolve(p).then(function () {
        currentSplit = n;
        post('layout-done', { split: n });
        resolve();
      }, function (error) {
        reject(new Error('切换分屏失败：' + errorText(error, '插件窗口重排失败')));
      });
    }), 4000, '切换分屏超时：插件窗口无响应');
  }

  function callbackPromise(method) {
    return new Promise(function (resolve, reject) {
      method({
        success: resolve,
        error: function (error) { reject(new Error(errorText(error, '回放控制失败'))); },
      });
    });
  }

  async function setSpeed(target) {
    target = Number(target);
    if ([1, 2, 4, 8].indexOf(target) < 0) target = 1;
    if (currentMode !== 'playback') {
      currentSpeed = target;
      post('speed', { speed: target });
      return;
    }
    while (currentSpeed < target) {
      await callbackPromise(WebVideoCtrl.I_PlayFast.bind(WebVideoCtrl));
      currentSpeed *= 2;
    }
    while (currentSpeed > target) {
      await callbackPromise(WebVideoCtrl.I_PlaySlow.bind(WebVideoCtrl));
      currentSpeed /= 2;
    }
    post('speed', { speed: currentSpeed });
  }

  // 逐路串行开启：任一路失败只上报该窗口，不影响其它窗口继续连接。
  async function playAll(items) {
    await stopAll();
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var idx = Number(item.wndIndex) || 0;
      try {
        var identify = await login(item.config || {});
        await startLive(identify, item.config || {}, idx);
      } catch (error) {
        post('error', { message: error.message || '预览失败', wndIndex: idx, slot: idx });
      }
    }
    post('all-done');
  }

  async function handleCommand(message) {
    if (!message || message.source !== 'erp-hik-websdk') return;
    if (!pluginReady) throw new Error('视频插件尚未就绪，请稍后重试');
    var wndIndex = Number(message.wndIndex) || 0;

    if (message.type === 'layout') { await setLayout(message.split); return; }
    if (message.type === 'playAll') { await playAll(message.items || []); return; }
    if (message.type === 'stopAll') { await stopAll(); post('stopped', { all: true }); return; }
    if (message.type === 'stopWindow') {
      await stopWindow(wndIndex);
      post('stopped', { windowIndex: wndIndex });
      return;
    }
    if (message.type === 'speed') { await setSpeed(message.speed); return; }

    var config = message.config || {};
    var identify = await login(config);
    if (message.type === 'play') {
      await stopAll();
      if (message.mode === 'playback') {
        await startPlayback(identify, config, message);
      } else {
        await startLive(identify, config, wndIndex);
      }
    } else if (message.type === 'stop') {
      await stopAll();
      post('stopped', { all: true });
    }
  }

  // 所有命令串行排队：layout 必须先于 playAll 完成，否则窗口索引会错乱。
  var commandQueue = Promise.resolve();
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    commandQueue = commandQueue
      .then(function () { return handleCommand(data); })
      .catch(function (error) {
        var message = error.message || '视频操作失败';
        setStatus(message, true);
        post('error', { message: message });
      });
  });

  window.addEventListener('error', function (event) {
    post('error', { message: event.message || '海康视频插件异常' });
  });

  window.addEventListener('beforeunload', function () {
    try { WebVideoCtrl.I_StopAllPlay(); } catch (error) {}
    for (var key in loggedDevices) {
      try { WebVideoCtrl.I_Logout(key); } catch (error) {}
    }
    try { WebVideoCtrl.I_DestroyPlugin(); } catch (error) {}
  });

  if (window.WebVideoCtrl) {
    connectPlugin();
  } else {
    setStatus('海康 Web 插件 SDK 加载失败', true);
    post('error', { message: '海康 Web 插件 SDK 加载失败' });
  }
})();
