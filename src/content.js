/**
 * Fedi Home · 内容脚本
 *
 * 1. 右下角一个可拖动的图标：点它 = 右键「用我的实例打开当前页」
 * 2. 在别人的资料页点“关注”时，改成打开自己实例上这个人
 */
(function () {
  'use strict';

  if (window.__fediHomeLoaded) return;
  window.__fediHomeLoaded = true;

  const Core = window.FediHomeCore;
  const I18n = window.FediHomeI18n;
  if (!Core || !I18n) return;

  const DEFAULTS = { home: '', lang: '', interceptFollow: true };
  const settings = Object.assign({}, DEFAULTS);

  /* ------------------------------------------------------------ 关注按钮接管 */

  document.addEventListener(
    'click',
    function (event) {
      if (!settings.home || !settings.interceptFollow) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

      const page = Core.parsePage(location.href, settings.home);
      if (page.kind !== 'account') return;

      const button = event.target && event.target.closest ? event.target.closest('button, a[role="button"]') : null;
      if (!button || !Core.looksLikeFollow(button)) return;

      event.preventDefault();
      event.stopPropagation();
      location.assign(Core.accountUrl(settings.home, page));
    },
    true
  );

  /* ------------------------------------------------------------ 右下角图标 */

  const ICON_ID = 'fedi-home-icon';
  const SIZE = 40;
  const DEFAULT_GAP = 18;
  const MOVE_THRESHOLD = 5;

  let host = null;
  let iconButton = null;
  let right = DEFAULT_GAP;
  let bottom = DEFAULT_GAP;
  let drag = null;

  function uiLang() {
    return I18n.normalizeLang(settings.lang) || I18n.detectLang(navigator.language);
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  function applyPosition() {
    if (!host) return;
    host.style.right = right + 'px';
    host.style.bottom = bottom + 'px';
  }

  function savePosition() {
    try {
      chrome.storage.local.set({ iconPos: { right: right, bottom: bottom } });
    } catch (e) {
      /* 无扩展上下文时忽略 */
    }
  }

  function refreshVisibility() {
    if (!host) return;
    const page = Core.parsePage(location.href, settings.home || null);
    const show = Boolean(settings.home) && (page.kind === 'account' || page.kind === 'status');
    host.style.display = show ? 'block' : 'none';
  }

  function activate() {
    if (!settings.home) return;

    iconButton.style.opacity = '0.45';
    try {
      chrome.runtime.sendMessage({ type: 'fedi-home:open-current' }, function () {
        void chrome.runtime.lastError;
      });
    } catch (e) {
      /* 扩展被重载后 runtime 会失效 */
    }
    // 如果没跳走（解析失败或没登录），把图标恢复
    setTimeout(function () {
      if (iconButton) iconButton.style.opacity = '';
    }, 1500);
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    drag = {
      startX: event.clientX,
      startY: event.clientY,
      right: right,
      bottom: bottom,
      moved: false,
      pointerId: event.pointerId
    };
    try {
      iconButton.setPointerCapture(event.pointerId);
    } catch (e) {
      /* 合成事件里没有活跃指针 */
    }
    iconButton.style.cursor = 'grabbing';
    event.preventDefault();
  }

  function onPointerMove(event) {
    if (!drag) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < MOVE_THRESHOLD) return;

    drag.moved = true;
    right = clamp(drag.right - dx, 4, window.innerWidth - SIZE - 4);
    bottom = clamp(drag.bottom - dy, 4, window.innerHeight - SIZE - 4);
    applyPosition();
  }

  function onPointerUp(event) {
    if (!drag) return;

    const moved = drag.moved;
    drag = null;
    iconButton.style.cursor = 'grab';
    try {
      iconButton.releasePointerCapture(event.pointerId);
    } catch (e) {
      /* 忽略 */
    }

    if (moved) savePosition();
    else activate();
  }

  function onPointerCancel() {
    drag = null;
    if (iconButton) iconButton.style.cursor = 'grab';
  }

  function createHouseIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', '#fff');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    const roof = document.createElementNS(NS, 'path');
    roof.setAttribute('d', 'M3 10.8 12 3.5l9 7.3');

    const body = document.createElementNS(NS, 'path');
    body.setAttribute('d', 'M5.5 9.6V20.5h13V9.6');

    svg.append(roof, body);
    return svg;
  }

  function buildIcon() {
    if (host && host.isConnected) return;

    host = document.createElement('div');
    host.id = ICON_ID;
    Object.assign(host.style, {
      position: 'fixed',
      right: right + 'px',
      bottom: bottom + 'px',
      width: SIZE + 'px',
      height: SIZE + 'px',
      zIndex: '2147483000',
      display: 'none',
      touchAction: 'none',
      userSelect: 'none'
    });

    const shadow = host.attachShadow({ mode: 'open' });
    iconButton = document.createElement('button');
    iconButton.type = 'button';
    Object.assign(iconButton.style, {
      width: SIZE + 'px',
      height: SIZE + 'px',
      margin: '0',
      padding: '0',
      border: '1px solid rgba(255,255,255,0.28)',
      borderRadius: '50%',
      background: '#6364ff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
      cursor: 'grab',
      boxSizing: 'border-box'
    });
    iconButton.title = I18n.t(uiLang(), 'iconTitle');
    iconButton.append(createHouseIcon());

    iconButton.addEventListener('pointerdown', onPointerDown);
    iconButton.addEventListener('pointermove', onPointerMove);
    iconButton.addEventListener('pointerup', onPointerUp);
    iconButton.addEventListener('pointercancel', onPointerCancel);

    shadow.append(iconButton);
    document.documentElement.appendChild(host);
  }

  function restorePosition() {
    try {
      chrome.storage.local.get({ iconPos: null }).then(function (saved) {
        const pos = saved && saved.iconPos;
        if (pos && typeof pos.right === 'number' && typeof pos.bottom === 'number') {
          right = pos.right;
          bottom = pos.bottom;
        }
        buildIcon();
        applyPosition();
        refreshVisibility();
      }).catch(function () {
        buildIcon();
        refreshVisibility();
      });
    } catch (e) {
      /* 无扩展上下文时忽略 */
    }
  }

  window.addEventListener('resize', function () {
    if (!host) return;
    right = clamp(right, 4, window.innerWidth - SIZE - 4);
    bottom = clamp(bottom, 4, window.innerHeight - SIZE - 4);
    applyPosition();
  });

  /* ------------------------------------------------------------ 设置加载 */

  function load() {
    try {
      chrome.storage.sync
        .get(DEFAULTS)
        .then(function (stored) {
          Object.assign(settings, DEFAULTS, stored || {});
          refreshVisibility();
          if (iconButton) iconButton.title = I18n.t(uiLang(), 'iconTitle');
        })
        .catch(function () {});
    } catch (e) {
      /* 扩展被重载后 runtime 会失效，忽略 */
    }
  }

  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === 'sync') load();
    });
  } catch (e) {
    /* 无扩展上下文时忽略 */
  }

  // Mastodon 是单页应用，pushState 不会触发事件，靠轮询更新图标可见性
  let lastHref = location.href;
  setInterval(function () {
    if (location.href === lastHref) return;
    lastHref = location.href;
    refreshVisibility();
  }, 1000);

  window.addEventListener('popstate', refreshVisibility);

  load();
  restorePosition();
})();
