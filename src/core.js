/**
 * Fedi Home · 纯逻辑
 *
 * 只做三件事：规范化实例地址、解析 Mastodon 页面、算出去自己实例该打开哪里。
 * 不碰 DOM、不联网，方便直接用 node 跑测试。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.FediHomeCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NAME = /^[A-Za-z0-9_.-]+$/;

  /** 用户可能只填 mastodon.social，统一补成 https://mastodon.social 这种 origin */
  function normalizeInstance(value) {
    if (typeof value !== 'string') return null;
    let raw = value.trim();
    if (!raw) return null;
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;

    let url;
    try {
      url = new URL(raw);
    } catch (e) {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;

    const host = url.hostname;
    const looksLikeHost = host === 'localhost' || host.indexOf('.') !== -1 || host.indexOf(':') !== -1;
    return looksLikeHost ? url.origin : null;
  }

  function hostOf(origin) {
    try {
      return new URL(origin).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  /** 嘟文 id：Mastodon 是纯数字雪花号，GoToSocial / Akkoma 是较长的字母数字串 */
  function isStatusId(value) {
    if (/^\d{5,}$/.test(value)) return true;
    return /^[A-Za-z0-9]{15,}$/.test(value) && /\d/.test(value);
  }

  /**
   * 解析一个 Mastodon 地址。R = 当前站点，H = 我的实例，D = 账号真正所在的站点。
   *   R/@alice            -> account，账号是 alice@R
   *   R/@alice@D          -> account，账号是 alice@D
   *   R/@alice/123        -> status，作者 alice@R
   *   R/@alice@D/123      -> status，作者 alice@D
   *   R/users/alice       -> account
   */
  function parsePage(href, homeOrigin) {
    const out = { kind: 'other', href: String(href || '') };

    let url;
    try {
      url = new URL(out.href);
    } catch (e) {
      return out;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return out;

    out.origin = url.origin;
    out.host = url.hostname.toLowerCase();

    if (homeOrigin && url.origin === homeOrigin) {
      out.kind = 'home';
      return out;
    }

    const seg = url.pathname.split('/').filter(Boolean);
    let username = null;
    let domain = null;
    let statusId = null;

    if (seg[0] && seg[0].charAt(0) === '@') {
      const acct = seg[0].slice(1);
      const at = acct.indexOf('@');
      username = at === -1 ? acct : acct.slice(0, at);
      domain = at === -1 ? null : acct.slice(at + 1).toLowerCase();
      if (seg.length > 1) {
        if (!isStatusId(seg[1])) return out;
        statusId = seg[1];
      }
    } else if (seg[0] === 'users' && seg[1] && NAME.test(seg[1])) {
      username = seg[1];
      if (seg[2] === 'statuses' && isStatusId(seg[3] || '')) statusId = seg[3];
      else if (seg.length > 2) return out;
    } else {
      return out;
    }

    if (!username || !NAME.test(username)) return out;
    if (domain !== null && !NAME.test(domain)) return out;

    out.kind = statusId ? 'status' : 'account';
    out.username = username;
    out.domain = domain;
    out.statusId = statusId;
    out.accountHost = domain || out.host;
    out.acct = username + '@' + out.accountHost;
    return out;
  }

  /** 资料页在自己实例上的地址 */
  function accountUrl(homeOrigin, page) {
    return homeOrigin + '/@' + page.acct;
  }

  /**
   * 嘟文在自己实例上的地址。
   * 嘟文 id 是每个实例各自分配的：同一条嘟文在作者实例是 117681274439027193，
   * 在我实例上是另一个号。只有作者本来就住在我实例上时，id 才一致、才能直接拼。
   */
  function statusUrl(homeOrigin, page) {
    if (page.accountHost !== hostOf(homeOrigin)) return null;
    return homeOrigin + '/@' + page.username + '/' + page.statusId;
  }

  /**
   * 该打开哪里：
   *   { url }       直接可跳
   *   { resolve }   跨实例嘟文，需要先向我实例查本地副本
   *   null          不是账号页/嘟文页
   */
  function targetFor(homeOrigin, href) {
    const page = parsePage(href, homeOrigin);
    if (page.kind === 'home') return { url: page.href };
    if (page.kind === 'account') return { url: accountUrl(homeOrigin, page) };
    if (page.kind === 'status') {
      const direct = statusUrl(homeOrigin, page);
      return direct ? { url: direct } : { resolve: page };
    }
    return null;
  }

  /** 解析不出来时的兜底：把我实例的搜索框当入口 */
  function searchUrl(homeOrigin, page) {
    if (!homeOrigin || !page || !page.href) return null;
    return homeOrigin + '/search?q=' + encodeURIComponent(page.href.split('#')[0]) + '&resolve=true';
  }

  /** 原站“关注”按钮的文案，精确匹配，避免误伤“已关注 / Following” */
  const FOLLOW_LABELS = new Set([
    'follow',
    'follow back',
    '关注',
    '關注',
    '追蹤',
    'フォロー',
    '팔로우',
    'seguir',
    'suivre',
    'folgen',
    'volgen',
    'følg',
    'följ',
    'seuraa',
    'sledovat',
    'obserwuj',
    'takip et',
    'ikuti',
    'abone ol',
    'abonnieren'
  ]);

  function looksLikeFollow(el) {
    if (!el) return false;
    const text = String(el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (FOLLOW_LABELS.has(text)) return true;
    const aria = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'))) || '';
    return FOLLOW_LABELS.has(String(aria).replace(/\s+/g, ' ').trim().toLowerCase());
  }

  return { normalizeInstance, parsePage, accountUrl, statusUrl, targetFor, searchUrl, looksLikeFollow };
});
