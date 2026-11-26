'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Core = require('../src/core.js');

const HOME = 'https://home.example';

test('normalizeInstance：补协议、去掉路径，拒绝乱填', () => {
  assert.equal(Core.normalizeInstance('mastodon.social'), 'https://mastodon.social');
  assert.equal(Core.normalizeInstance('  https://Mastodon.Social/@alice  '), 'https://mastodon.social');
  assert.equal(Core.normalizeInstance('http://localhost:8801'), 'http://localhost:8801');
  assert.equal(Core.normalizeInstance(''), null);
  assert.equal(Core.normalizeInstance('不是地址'), null);
});

test('parsePage：资料页与嘟文页', () => {
  const account = Core.parsePage('https://mastodon.social/@alice', null);
  assert.equal(account.kind, 'account');
  assert.equal(account.acct, 'alice@mastodon.social');

  const remote = Core.parsePage('https://mastodon.social/@alice@fosstodon.org', null);
  assert.equal(remote.acct, 'alice@fosstodon.org');

  const status = Core.parsePage('https://mastodon.social/@alice/113245678901234567', null);
  assert.equal(status.kind, 'status');
  assert.equal(status.acct, 'alice@mastodon.social');

  const legacy = Core.parsePage('https://mastodon.social/users/alice/statuses/123456', null);
  assert.equal(legacy.kind, 'status');
  assert.equal(legacy.statusId, '123456');
});

test('parsePage：其它页面一律 other', () => {
  for (const href of [
    'https://mastodon.social/explore',
    'https://mastodon.social/tags/mastodon',
    'https://mastodon.social/@alice/about',
    'https://mastodon.social/',
    'not a url'
  ]) {
    assert.equal(Core.parsePage(href, null).kind, 'other', href);
  }
});

test('targetFor：资料页直接换地址', () => {
  assert.equal(
    Core.targetFor(HOME, 'https://mastodon.social/@alice').url,
    'https://home.example/@alice@mastodon.social'
  );
  assert.equal(
    Core.targetFor(HOME, 'https://mastodon.social/@alice@fosstodon.org').url,
    'https://home.example/@alice@fosstodon.org'
  );
});

test('targetFor：跨实例嘟文要去解析本地副本（id 每个实例不同）', () => {
  const target = Core.targetFor(HOME, 'https://mastodon.social/@alice/117681274439027193');
  assert.equal(target.url, undefined);
  assert.equal(target.resolve.kind, 'status');
  assert.equal(target.resolve.acct, 'alice@mastodon.social');
});

test('targetFor：作者本来就在我实例上时 id 一致，可以直接拼', () => {
  assert.equal(
    Core.targetFor(HOME, 'https://mastodon.social/@alice@home.example/123456').url,
    'https://home.example/@alice/123456'
  );
});

test('targetFor：不认识的地方返回 null', () => {
  assert.equal(Core.targetFor(HOME, 'https://mastodon.social/explore'), null);
  assert.equal(Core.targetFor(HOME, 'https://example.com/post/1'), null);
});

test('targetFor：已经在我实例上时原样返回', () => {
  assert.equal(
    Core.targetFor(HOME, 'https://home.example/@alice@mastodon.social').url,
    'https://home.example/@alice@mastodon.social'
  );
});

test('searchUrl：兜底把我实例当搜索框', () => {
  const page = Core.parsePage('https://mastodon.social/@alice/123456#frag', HOME);
  assert.equal(
    Core.searchUrl(HOME, page),
    'https://home.example/search?q=' + encodeURIComponent('https://mastodon.social/@alice/123456') + '&resolve=true'
  );
});

test('looksLikeFollow：只认“关注”，不碰“已关注/Following”', () => {
  const el = (text, aria) => ({ textContent: text, getAttribute: () => aria || null });
  assert.equal(Core.looksLikeFollow(el('关注')), true);
  assert.equal(Core.looksLikeFollow(el(' Follow ')), true);
  assert.equal(Core.looksLikeFollow(el('已关注')), false);
  assert.equal(Core.looksLikeFollow(el('取消关注')), false);
  assert.equal(Core.looksLikeFollow(el('Following')), false);
  assert.equal(Core.looksLikeFollow(el('', 'Follow')), true);
});

/* ---------------- 多语言 ---------------- */

const I18n = require('../src/i18n.js');

test('detectLang：中文环境用中文，其它一律英文', () => {
  assert.equal(I18n.detectLang('zh'), 'zh');
  assert.equal(I18n.detectLang('zh-CN'), 'zh');
  assert.equal(I18n.detectLang('zh-TW'), 'zh');
  assert.equal(I18n.detectLang('en-US'), 'en');
  assert.equal(I18n.detectLang('ja-JP'), 'en');
  assert.equal(I18n.detectLang(''), 'en');
  assert.equal(I18n.detectLang(undefined), 'en');
});

test('normalizeLang：只认 zh / en', () => {
  assert.equal(I18n.normalizeLang('zh'), 'zh');
  assert.equal(I18n.normalizeLang('en'), 'en');
  assert.equal(I18n.normalizeLang('fr'), null);
  assert.equal(I18n.normalizeLang(''), null);
});

test('t：插值、未知 key 回退', () => {
  assert.equal(I18n.t('zh', 'saved', { home: 'https://a.b' }), '已保存：https://a.b');
  assert.equal(I18n.t('en', 'saved', { home: 'https://a.b' }), 'Saved: https://a.b');
  assert.equal(I18n.t('fr', 'save'), 'Save');
  assert.equal(I18n.t('zh', 'nope'), 'nope');
});

test('中英文案 key 完全一致，不会漏翻', () => {
  assert.deepEqual(Object.keys(I18n.MESSAGES.zh).sort(), Object.keys(I18n.MESSAGES.en).sort());
});