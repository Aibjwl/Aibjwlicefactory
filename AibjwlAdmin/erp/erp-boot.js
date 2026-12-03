/* 首屏前应用皮肤：优先使用客户端本地保存的主题，避免启动画面闪默认色 */
try {
  const urlSkin = new URLSearchParams(location.search).get('skin');
  const nativeSkin = window.winAPI && window.winAPI.initialTheme;
  const savedSkin = urlSkin || nativeSkin || localStorage.getItem('erp_skin') || 'dark';
  const skin = ['dark', 'light', 'orange'].includes(savedSkin) ? savedSkin : 'dark';
  localStorage.setItem('erp_skin', skin);
  document.body.classList.add(skin === 'light' ? 'skin-light' : skin === 'orange' ? 'skin-orange' : 'skin-dark');
} catch (e) {}
