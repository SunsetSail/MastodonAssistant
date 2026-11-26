/**
 * Mastodon助手 · service worker
 *
 * 两个右键菜单项：
 *   用我的实例打开        —— 右键账号/嘟文链接
 *   用我的实例打开当前页  —— 右键资料页/嘟文页，只在网址像 Mastodon 页面时出现
 */
importScripts('core.js', 'i18n.js');

const Core = self.FediHomeCore;
const I18n = self.FediHomeI18n;
const DEFAULTS = { home: '', lang: '' };

/** 只有地址长这样才显示菜单，普通网页不会被塞进来 */
const PATTERNS = ['*://*/@*', '*://*/users/*'];

const MENU_DEFS = [
  { id: 'open-link', key: 'menuOpenLink', contexts: ['link'], targetUrlPatterns: PATTERNS },
  { id: 'open-page', key: 'menuOpenPage', contexts: ['page'], documentUrlPatterns: PATTERNS }
];

function currentLang(stored) {
  return I18n.normalizeLang(stored && stored.lang) || I18n.detectLang(chrome.i18n.getUILanguage());
}

async function buildMenus() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  const lang = currentLang(stored);

  await new Promise(function (resolve) {
    chrome.contextMenus.removeAll(resolve);
  });

  MENU_DEFS.forEach(function (def) {
    const item = { id: def.id, title: I18n.t(lang, def.key), contexts: def.contexts };
    if (def.targetUrlPatterns) item.targetUrlPatterns = def.targetUrlPatterns;
    if (def.documentUrlPatterns) item.documentUrlPatterns = def.documentUrlPatterns;

    chrome.contextMenus.create(item, function () {
      void chrome.runtime.lastError;
    });
  });
}

/**
 * 跨实例嘟文：问自己的实例“这个远端地址对应哪条本地嘟文”。
 * 用浏览器里已登录的会话（credentials: include），扩展不存任何令牌。
 *
 * 两条路：先问 API（快、结构化）；API 不通（未登录、版本差异、超时）时，
 * 直接抓一次自己实例的搜索页，从返回的 HTML 里找那条嘟文的本地链接。
 */
const RESOLVE_TIMEOUT_MS = 10000;

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function fetchWithTimeout(url, accept) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESOLVE_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      credentials: 'include',
      headers: accept ? { Accept: accept } : undefined,
      signal: controller.signal
    });
    return response.ok ? response : null;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveByApi(home, remoteUrl) {
  const endpoint = home + '/api/v2/search?q=' + encodeURIComponent(remoteUrl) + '&resolve=true&limit=5';
  const response = await fetchWithTimeout(endpoint, 'application/json');
  if (!response) return null;

  const data = await response.json().catch(() => null);
  const status = data && Array.isArray(data.statuses) ? data.statuses[0] : null;
  const acct = status && status.account && status.account.acct;
  if (!status || !status.id || !acct) return null;

  if (typeof status.url === 'string' && status.url.indexOf(home + '/') === 0) return status.url;
  return home + '/@' + acct + '/' + status.id;
}

async function resolveBySearchPage(home, remoteUrl, acct) {
  const response = await fetchWithTimeout(home + '/search?q=' + encodeURIComponent(remoteUrl) + '&resolve=true');
  if (!response) return null;

  const html = await response.text().catch(() => '');
  if (!html) return null;

  // 优先找这个账号的嘟文链接，再退而求其次找页面上第一条嘟文链接
  const own = html.match(new RegExp('href="(' + escapeRegExp(home) + '/@' + escapeRegExp(acct) + '/\\d+)"'));
  if (own) return own[1];

  const any = html.match(new RegExp('href="(' + escapeRegExp(home) + '/@[^"\\s]+/\\d{5,})"'));
  return any ? any[1] : null;
}

async function resolveStatus(home, remoteUrl) {
  const api = await resolveByApi(home, remoteUrl);
  if (api) return api;

  const page = Core.parsePage(remoteUrl, null);
  return resolveBySearchPage(home, remoteUrl, page.acct || '');
}

/** 把任意 Mastodon 地址变成“在我实例上打开”的最终地址，并跳过去 */
async function openInHome(href, tab) {
  if (!href) return null;

  const stored = await chrome.storage.sync.get(DEFAULTS);
  const home = stored.home;
  if (!home) {
    chrome.runtime.openOptionsPage();
    return null;
  }

  const target = Core.targetFor(home, href);
  if (!target) return null;

  let url = target.url || '';
  if (!url) {
    url = (await resolveStatus(home, target.resolve.href)) || Core.searchUrl(home, target.resolve) || '';
  }
  if (!url) return null;

  if (tab && typeof tab.id === 'number') chrome.tabs.update(tab.id, { url: url });
  else chrome.tabs.create({ url: url });

  return url;
}

chrome.contextMenus.onClicked.addListener(function (info, tab) {
  const href = info.menuItemId === 'open-link' ? info.linkUrl : info.pageUrl;
  openInHome(href, tab).catch(function () {});
});

/** 右下角图标点一下：对当前页做和右键菜单一样的事 */
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || message.type !== 'fedi-home:open-current') return undefined;

  const tab = sender.tab;
  const href = (tab && tab.url) || '';
  openInHome(href, tab)
    .then(function (url) {
      sendResponse({ url: url || null });
    })
    .catch(function () {
      sendResponse({ url: null });
    });

  return true; // 异步回包
});

chrome.runtime.onInstalled.addListener(function (details) {
  buildMenus();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/options.html?first-run=1') });
  }
});

chrome.runtime.onStartup.addListener(buildMenus);

/** 设置页切换语言后，菜单标题跟着换 */
chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'sync' && changes.lang) buildMenus();
});

chrome.action.onClicked.addListener(function () {
  chrome.runtime.openOptionsPage();
});
