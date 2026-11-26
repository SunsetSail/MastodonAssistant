/**
 * Mastodon助手 · 设置页
 */
(function () {
  'use strict';

  const Core = window.FediHomeCore;
  const I18n = window.FediHomeI18n;
  const $ = (id) => document.getElementById(id);

  const homeInput = $('home');
  const languageSelect = $('language');
  const interceptFollow = $('interceptFollow');
  const preview = $('preview');
  const result = $('result');
  const toast = $('toast');

  const DEFAULTS = { home: '', lang: '', interceptFollow: true };

  let lang = 'zh';
  let timer = null;

  function t(key, vars) {
    return I18n.t(lang, key, vars);
  }

  function showToast(text, isError) {
    toast.textContent = text;
    toast.classList.toggle('error', Boolean(isError));
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      toast.hidden = true;
    }, 3000);
  }

  function row(from, to) {
    const wrap = document.createElement('div');
    wrap.className = 'preview-row';

    const a = document.createElement('span');
    a.className = 'from';
    a.textContent = from;

    const b = document.createElement('span');
    b.className = 'to';
    b.textContent = to;

    wrap.append(a, b);
    return wrap;
  }

  function renderPreview() {
    const home = Core.normalizeInstance(homeInput.value);
    const base = home || 'https://your-instance';
    const host = home ? new URL(base).hostname : '';
    // 示例永远用一个和你实例不同的站点，否则看不出“换地址”的效果
    const remote = host === 'mastodon.social' ? 'fosstodon.org' : 'mastodon.social';
    const account = 'https://' + remote + '/@alice';

    preview.textContent = '';
    preview.append(
      row(t('previewAccount') + '  ' + account, base + '/@alice@' + remote),
      row(t('previewStatus') + '  ' + account + '/113245678901234567', base + '/@alice@' + remote + ' ' + t('previewStatusNote')),
      row(t('previewFollow'), base + '/@alice@' + remote)
    );
  }

  function applyLang(next) {
    lang = I18n.normalizeLang(next) || I18n.detectLang(navigator.language);

    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('name');
    languageSelect.value = lang;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });

    result.hidden = true;
    renderPreview();
  }

  function detect() {
    const home = Core.normalizeInstance(homeInput.value);
    result.hidden = false;
    result.style.color = '';

    if (!home) {
      result.textContent = t('needInstance');
      return;
    }

    result.textContent = t('checking', { home: home });

    fetch(home + '/api/v1/instance', { headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then((data) => {
        const title = (data.title || home) + (data.version ? ' · v' + data.version : '');
        result.textContent = t('detected', { title: title });
        result.style.color = '#3fb950';
      })
      .catch(() => {
        result.textContent = t('detectFailed');
        result.style.color = '#d29922';
      });
  }

  function save() {
    const home = Core.normalizeInstance(homeInput.value);
    if (!home) {
      showToast(t('invalidInstance'), true);
      homeInput.focus();
      return;
    }

    chrome.storage.sync
      .set({ home: home, lang: lang, interceptFollow: interceptFollow.checked })
      .then(() => {
        homeInput.value = home;
        renderPreview();
        showToast(t('saved', { home: home }));
      });
  }

  homeInput.addEventListener('input', renderPreview);
  homeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') save();
  });
  $('detect').addEventListener('click', detect);
  $('save').addEventListener('click', save);

  languageSelect.addEventListener('change', () => {
    applyLang(languageSelect.value);
    chrome.storage.sync.set({ lang: lang });
  });

  chrome.storage.sync.get(DEFAULTS).then((saved) => {
    homeInput.value = saved.home || '';
    interceptFollow.checked = saved.interceptFollow !== false;
    applyLang(saved.lang || I18n.detectLang(navigator.language));

    // 第一次打开就把检测到的语言存下来，菜单和图标提示才和设置页一致
    if (!saved.lang) chrome.storage.sync.set({ lang: lang });
  });
})();
