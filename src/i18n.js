/**
 * Mastodon助手 · 文案
 *
 * 只有中英两种。默认跟随浏览器语言：zh* → 中文，其余 → 英文。
 * 设置页可以手动切换，切换后菜单、图标提示也会跟着变。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.FediHomeI18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MESSAGES = {
    zh: {
      name: 'Mastodon助手',
      tagline: '在别人的实例上浏览，用你自己的实例打开和关注。',
      languageLabel: '语言',
      instanceLabel: '我的实例',
      detect: '检测',
      checking: '正在检测 {home} …',
      detected: '✓ 是 Mastodon 实例：{title}',
      detectFailed: '✗ 读不到 /api/v1/instance，可能不是 Mastodon、被墙或不允许跨域；仍可保存后试。',
      needInstance: '先填实例地址，例如 mastodon.social',
      invalidInstance: '这个地址看起来不对，试试 mastodon.social 这种格式',
      intercept: '在别人的资料页点“关注”时，直接跳到我实例上这个人的资料页',
      save: '保存',
      saved: '已保存：{home}',
      previewAccount: '资料页',
      previewStatus: '嘟文',
      previewStatusNote: '（你实例上的本地 id）',
      previewFollow: '别人资料页上点“关注”',
      usage:
        '用法：在别人的资料页或嘟文页上右键 →「用我的实例打开（当前页）」；也可以点右下角的房子图标。嘟文 id 每个实例单独分配，所以嘟文会先在你实例里查一次本地副本。',
      menuOpenLink: '用我的实例打开',
      menuOpenPage: '用我的实例打开当前页',
      iconTitle: '用我的实例打开（可拖动）'
    },
    en: {
      name: 'Mastodon Assistant',
      tagline: 'Browse other instances, open and follow on your own.',
      languageLabel: 'Language',
      instanceLabel: 'My instance',
      detect: 'Check',
      checking: 'Checking {home} …',
      detected: '✓ Mastodon instance: {title}',
      detectFailed: "✗ Couldn't read /api/v1/instance — maybe it isn't Mastodon, or it's blocked. You can still save and try.",
      needInstance: 'Enter your instance first, e.g. mastodon.social',
      invalidInstance: 'That does not look right — try something like mastodon.social',
      intercept: 'Clicking "Follow" on another instance jumps to that profile on my instance',
      save: 'Save',
      saved: 'Saved: {home}',
      previewAccount: 'Profile',
      previewStatus: 'Post',
      previewStatusNote: '(the local id on your instance)',
      previewFollow: 'Clicking "Follow" on their profile',
      usage:
        'Right-click a profile or post on another instance → "Open this page on my instance", or click the house button in the bottom-right corner. Post ids differ per instance, so posts are looked up on your instance first.',
      menuOpenLink: 'Open on my instance',
      menuOpenPage: 'Open this page on my instance',
      iconTitle: 'Open on my instance (drag to move)'
    }
  };

  function normalizeLang(value) {
    if (value === 'zh' || value === 'en') return value;
    return null;
  }

  /** zh、zh-CN、zh-TW 都算中文，其余一律英文 */
  function detectLang(browserLanguage) {
    const value = String(browserLanguage || '').toLowerCase();
    return value.indexOf('zh') === 0 ? 'zh' : 'en';
  }

  function t(lang, key, vars) {
    const table = MESSAGES[normalizeLang(lang) || 'en'] || MESSAGES.en;
    let text = table[key];
    if (text === undefined) text = MESSAGES.en[key] !== undefined ? MESSAGES.en[key] : key;
    if (!vars) return text;
    return String(text).replace(/\{(\w+)\}/g, function (match, name) {
      return vars[name] === undefined ? match : String(vars[name]);
    });
  }

  return { MESSAGES, normalizeLang, detectLang, t };
});
