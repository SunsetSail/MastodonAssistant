/**
 * Fedi Home · 端到端验证
 *
 * 真实 Chrome（headless=new + CDP Extensions.loadUnpacked）+ 两个假实例：
 *   http://remote.test  别人的实例
 *   http://home.test    我的实例（记录 /api/v2/search 请求）
 *
 * 运行：node test/e2e.mjs
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8899;
const DEBUG_PORT = 9333;
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const results = [];
const hits = [];

/* ---------------------------------------------------------------- 假实例 */

const head = (title, extra = '') =>
  `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>${title}</title>${extra}</head>`;

const profilePage = (who, host) => `${head(
  `${who} (@${who}@${host})`,
  `<link rel="alternate" type="application/activity+json" href="http://${host}/users/${who}">`
)}
<body>
  <div id="mastodon">
    <div class="account__header">
      <h1>${who}</h1>
      <button class="button" id="follow" type="button">关注</button>
      <button class="button" id="more" type="button">更多</button>
    </div>
  </div>
  <script id="initial-state" type="application/json">{}</script>
</body></html>`;

const statusPage = () => `${head('alice: 一条嘟文')}
<body>
  <div id="mastodon">
    <div class="status__content">一条测试嘟文</div>
    <div class="detailed-status">细节</div>
  </div>
  <script id="initial-state" type="application/json">{}</script>
</body></html>`;

const server = http.createServer((req, res) => {
  const host = String(req.headers.host || '').split(':')[0];
  const url = new URL(req.url, `http://${req.headers.host}`);
  hits.push({ host, path: url.pathname, search: url.search });

  const html = (body) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  const json = (data, type = 'application/json') => {
    res.writeHead(200, { 'content-type': type });
    res.end(JSON.stringify(data));
  };

  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (host === 'home.test') {
    if (url.pathname === '/api/v1/instance') {
      return json({ uri: 'http://home.test', title: 'Home Test', version: '4.3.0' });
    }
    if (url.pathname === '/api/v2/search') {
      const query = url.searchParams.get('q') || '';
      // 只有带 api200 的地址让 API 成功，其余一律 401，用来验证“API 不通时抓搜索页”
      if (query.indexOf('api200') !== -1) {
        return json({
          accounts: [],
          statuses: [{ id: '9007199254740993', account: { acct: 'alice@remote.test' } }],
          hashtags: []
        });
      }
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"error":"unauthorized"}');
      return;
    }
    if (url.pathname === '/search') {
      const query = url.searchParams.get('q') || '';
      if (query.indexOf('113245678901234567') !== -1) {
        return html(`${head('搜索结果')}
<body>
  <div class="search-results">
    <a class="status__relative-time" href="http://home.test/@alice@remote.test/9007199254740993">2 分钟前</a>
  </div>
</body></html>`);
      }
      return html(`${head('搜索结果')}<body><p>没有结果</p></body></html>`);
    }
    // 自己的实例上也放一个“关注”按钮，用来验证不会被接管
    return html(`${head('我的实例')}
<body>
  <button id="follow" type="button" onclick="location.href='/local-follow'">关注</button>
</body></html>`);
  }

  if (host === 'remote.test') {
    if (url.pathname === '/users/alice') {
      return json({ id: 'http://remote.test/users/alice', type: 'Person' }, 'application/activity+json');
    }
    if (url.pathname === '/@alice') return html(profilePage('alice', 'remote.test'));
    if (url.pathname.startsWith('/@alice/')) return html(statusPage());
    return html(profilePage('bob', 'remote.test'));
  }

  res.writeHead(404);
  res.end('no such host');
});

/* ---------------------------------------------------------------- CDP */

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    };
  }

  ready() {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('CDP 连接失败'));
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  close() {
    try {
      this.ws.close();
    } catch (e) {
      /* 忽略 */
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, fn, timeout = 15000) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error('超时等待：' + label);
    await sleep(120);
  }
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) {
    const detail = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
    throw new Error('脚本异常：' + (detail || result.exceptionDetails.text));
  }
  return result.result.value;
}

async function openPage(cdp, url) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Target.activateTarget', { targetId });
  await cdp.send('Page.navigate', { url }, sessionId);
  await waitFor('页面加载 ' + url, async () => (await evaluate(cdp, sessionId, 'document.readyState')) === 'complete');
  return { targetId, sessionId };
}

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  —  ' + detail : ''}`);
}

/* ---------------------------------------------------------------- 主流程 */

let chrome = null;
let profileDir = null;
let cdp = null;

try {
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

  profileDir = await mkdtemp(path.join(tmpdir(), 'fedi-home-'));
  // Chrome 137+ 已不支持 --load-extension，改用 CDP 的 Extensions.loadUnpacked
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profileDir}`,
      '--enable-unsafe-extension-debugging',
      '--no-proxy-server',
      `--host-resolver-rules=MAP home.test 127.0.0.1:${PORT}, MAP remote.test 127.0.0.1:${PORT}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1280,900',
      'about:blank'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  chrome.stderr.on('data', () => {});

  const version = await waitFor('Chrome DevTools 端口', async () => {
    try {
      return await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
    } catch (e) {
      return null;
    }
  });

  cdp = new CDP(version.webSocketDebuggerUrl);
  await cdp.ready();

  const loaded = await cdp.send('Extensions.loadUnpacked', { path: ROOT });
  const extensionId = loaded.id;

  const optionsTab = await waitFor('扩展设置页（首次安装自动打开）', async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    return (
      targetInfos.find(
        (t) => t.type === 'page' && t.url.startsWith(`chrome-extension://${extensionId}/src/options.html`)
      ) || null
    );
  });
  check('首次安装自动打开设置页', optionsTab.url.includes('first-run=1'), optionsTab.url);

  const optionsReady = await evaluate(
    cdp,
    (await cdp.send('Target.attachToTarget', { targetId: optionsTab.targetId, flatten: true })).sessionId,
    `!!document.getElementById('home') && !!document.getElementById('save') && !!document.getElementById('preview')`
  );
  check('设置页元素齐全', optionsReady === true);

  const { sessionId: optionsSession } = await cdp.send('Target.attachToTarget', {
    targetId: optionsTab.targetId,
    flatten: true
  });

  // --- 0. 语言：默认跟随浏览器，可切中/英
  const browserLang = await evaluate(cdp, optionsSession, `navigator.language`);
  const expectedLang = /^zh/i.test(String(browserLang)) ? 'zh' : 'en';
  const otherLang = expectedLang === 'zh' ? 'en' : 'zh';

  const defaultLang = await evaluate(cdp, optionsSession, `document.getElementById('language').value`);
  check('默认语言跟随浏览器（' + browserLang + ' → ' + expectedLang + '）', defaultLang === expectedLang, String(defaultLang));

  const labelOf = () =>
    evaluate(cdp, optionsSession, `document.querySelector('[data-i18n="instanceLabel"]').textContent`);
  const labelFor = (lang) => (lang === 'zh' ? '我的实例' : 'My instance');
  const switchTo = (lang) =>
    evaluate(
      cdp,
      optionsSession,
      `(() => {
        const select = document.getElementById('language');
        select.value = ${JSON.stringify(lang)};
        select.dispatchEvent(new Event('change'));
        return true;
      })()`
    );

  check('设置页默认文案和浏览器语言一致', (await labelOf()) === labelFor(expectedLang), await labelOf());

  await switchTo(otherLang);
  await sleep(400);
  check('切换语言后文案立刻变（' + otherLang + '）', (await labelOf()) === labelFor(otherLang), await labelOf());

  const storedLang = await evaluate(
    cdp,
    optionsSession,
    `chrome.storage.sync.get({ lang: '' }).then((value) => value.lang)`
  );
  check('语言选择写入存储', storedLang === otherLang, String(storedLang));

  await switchTo(expectedLang);
  await sleep(300);

  await evaluate(
    cdp,
    optionsSession,
    `chrome.storage.sync.set({ home: 'http://home.test', interceptFollow: true })`
  );

  /** service worker 的上下文（可能被回收，按需重连） */
  async function worker() {
    return waitFor('扩展 service worker', async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const sw = targetInfos.find(
        (t) => t.type === 'service_worker' && t.url.includes(`${extensionId}/src/background.js`)
      );
      if (!sw) return null;
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
      return sessionId;
    });
  }

  async function inWorker(expression) {
    const sessionId = await worker();
    return evaluate(cdp, sessionId, expression);
  }

  // --- 1. 菜单
  const menuProbe = (id) =>
    inWorker(
      `new Promise(function (resolve) {
        chrome.contextMenus.update(${JSON.stringify(id)}, {}, function () {
          resolve(chrome.runtime.lastError ? false : true);
        });
      })`
    );

  check('链接菜单已创建', (await menuProbe('open-link')) === true);
  check('页面菜单已创建', (await menuProbe('open-page')) === true);

  const patternError = await inWorker(`
    new Promise(function (resolve) {
      var id = 'probe-' + Date.now();
      chrome.contextMenus.create(
        { id: id, title: 'probe', contexts: ['page'], documentUrlPatterns: ['*://*/@*', '*://*/users/*'] },
        function () {
          var error = chrome.runtime.lastError ? chrome.runtime.lastError.message : '';
          chrome.contextMenus.remove(id, function () { void chrome.runtime.lastError; resolve(error); });
        }
      );
    })
  `);
  check('documentUrlPatterns 被浏览器接受', patternError === '', String(patternError));

  // --- 2. 地址换算
  const accountTarget = await inWorker(
    `JSON.stringify(self.FediHomeCore.targetFor('http://home.test', 'http://remote.test/@alice'))`
  );
  check(
    '资料页换算到自己实例',
    accountTarget === JSON.stringify({ url: 'http://home.test/@alice@remote.test' }),
    accountTarget
  );

  const statusTarget = await inWorker(
    `JSON.stringify(self.FediHomeCore.targetFor('http://home.test', 'http://remote.test/@alice/113245678901234567'))`
  );
  check('嘟文页标记为需要解析本地 id', statusTarget.indexOf('"resolve"') !== -1, statusTarget);

  const resolved = await inWorker(`self.resolveStatus('http://home.test', 'http://remote.test/@alice/113245678901234567')`);
  check(
    'API 不通时从自己实例的搜索页解析出本地副本',
    resolved === 'http://home.test/@alice@remote.test/9007199254740993',
    String(resolved)
  );

  const viaApi = await inWorker(`self.resolveStatus('http://home.test', 'http://remote.test/@alice/api20000000000000000')`);
  check(
    'API 可用时直接走 API',
    viaApi === 'http://home.test/@alice@remote.test/9007199254740993',
    String(viaApi)
  );

  const notFound = await inWorker(`self.resolveStatus('http://home.test', 'http://remote.test/@alice/555000111222333444')`);
  check('两条路都解析不到时返回空（由调用方退到搜索页）', notFound === null, String(notFound));

  // --- 3. 资料页点“关注” -> 跳到自己实例的资料页
  const profile = await openPage(cdp, 'http://remote.test/@alice');
  await sleep(800);
  await evaluate(
    cdp,
    profile.sessionId,
    `document.getElementById('follow').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))`
  );
  await sleep(900);
  check(
    '点“关注”跳到自己实例的资料页',
    (await evaluate(cdp, profile.sessionId, 'location.href')) === 'http://home.test/@alice@remote.test',
    await evaluate(cdp, profile.sessionId, 'location.href')
  );

  // --- 4. “更多”不受影响
  const profile2 = await openPage(cdp, 'http://remote.test/@alice');
  await sleep(800);
  await evaluate(
    cdp,
    profile2.sessionId,
    `document.getElementById('more').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))`
  );
  await sleep(500);
  check('“更多”按钮不受影响', (await evaluate(cdp, profile2.sessionId, 'location.href')) === 'http://remote.test/@alice');

  // --- 5. 自己实例上不接管
  const own = await openPage(cdp, 'http://home.test/@alice@remote.test');
  await sleep(800);
  await evaluate(
    cdp,
    own.sessionId,
    `document.getElementById('follow').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))`
  );
  await sleep(800);
  check(
    '自己实例的“关注”保持原样',
    (await evaluate(cdp, own.sessionId, 'location.href')) === 'http://home.test/local-follow',
    await evaluate(cdp, own.sessionId, 'location.href')
  );

  // --- 6. 右下角图标：显示、拖动、点击
  const iconPage = await openPage(cdp, 'http://remote.test/@alice');
  await sleep(900);
  const iconState = await evaluate(
    cdp,
    iconPage.sessionId,
    `(() => {
      const host = document.getElementById('fedi-home-icon');
      const button = host && host.shadowRoot && host.shadowRoot.querySelector('button');
      return {
        found: !!host,
        display: host ? host.style.display : '',
        right: host ? host.style.right : '',
        bottom: host ? host.style.bottom : '',
        hasButton: !!button
      };
    })()`
  );
  check(
    '资料页显示右下角图标',
    iconState.found && iconState.display === 'block' && iconState.hasButton,
    JSON.stringify(iconState)
  );

  const dragScript = (fromRight, fromBottom, dx, dy) => `(() => {
    const button = document.getElementById('fedi-home-icon').shadowRoot.querySelector('button');
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const make = (type, px, py) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: px, clientY: py });
    button.dispatchEvent(make('pointerdown', x, y));
    button.dispatchEvent(make('pointermove', x + ${dx}, y + ${dy}));
    button.dispatchEvent(make('pointerup', x + ${dx}, y + ${dy}));
    return true;
  })()`;

  await evaluate(cdp, iconPage.sessionId, dragScript(0, 0, -120, -90));
  await sleep(400);
  const dragged = await evaluate(
    cdp,
    iconPage.sessionId,
    `(() => {
      const host = document.getElementById('fedi-home-icon');
      return { right: host.style.right, bottom: host.style.bottom, href: location.href };
    })()`
  );
  check(
    '拖动图标会移动位置且不触发跳转',
    parseInt(dragged.right, 10) > 100 && dragged.href === 'http://remote.test/@alice',
    JSON.stringify(dragged)
  );

  const storedPos = JSON.parse(
    await inWorker(
      `new Promise(function (resolve) {
        chrome.storage.local.get({ iconPos: null }, function (value) { resolve(JSON.stringify(value.iconPos)); });
      })`
    )
  );
  check(
    '图标位置写入本地存储',
    storedPos &&
      storedPos.right === parseInt(dragged.right, 10) &&
      storedPos.bottom === parseInt(dragged.bottom, 10),
    JSON.stringify(storedPos)
  );

  await cdp.send('Page.reload', {}, iconPage.sessionId);
  await waitFor('拖动后重新加载', async () => {
    try {
      return (await evaluate(cdp, iconPage.sessionId, 'document.readyState')) === 'complete';
    } catch (e) {
      return null;
    }
  });
  await sleep(900);
  const afterReload = await evaluate(
    cdp,
    iconPage.sessionId,
    `(() => {
      const host = document.getElementById('fedi-home-icon');
      return { right: host.style.right, bottom: host.style.bottom };
    })()`
  );
  check(
    '重新加载后位置保持',
    afterReload.right === dragged.right && afterReload.bottom === dragged.bottom,
    JSON.stringify(afterReload)
  );

  await evaluate(cdp, iconPage.sessionId, dragScript(0, 0, 0, 0));
  await sleep(1000);
  check(
    '点图标 = 右键“用我的实例打开当前页”',
    (await evaluate(cdp, iconPage.sessionId, 'location.href')) === 'http://home.test/@alice@remote.test',
    await evaluate(cdp, iconPage.sessionId, 'location.href')
  );

  // 嘟文页点图标：一样要解析成本地副本
  const iconStatus = await openPage(cdp, 'http://remote.test/@alice/113245678901234567');
  await sleep(900);
  await evaluate(cdp, iconStatus.sessionId, dragScript(0, 0, 0, 0));
  await sleep(1200);
  check(
    '嘟文页点图标解析成本地副本',
    (await evaluate(cdp, iconStatus.sessionId, 'location.href')) ===
      'http://home.test/@alice@remote.test/9007199254740993',
    await evaluate(cdp, iconStatus.sessionId, 'location.href')
  );

  // 非资料/嘟文页不显示
  const plain = await openPage(cdp, 'http://remote.test/explore');
  await sleep(800);
  const plainIcon = await evaluate(
    cdp,
    plain.sessionId,
    `(() => {
      const host = document.getElementById('fedi-home-icon');
      return host ? host.style.display : '(无)';
    })()`
  );
  check('非资料/嘟文页不显示图标', plainIcon !== 'block', String(plainIcon));

  check('解析确实调用了自己实例的 /api/v2/search', hits.some((h) => h.path === '/api/v2/search'));
} catch (error) {
  console.error('E2E 运行失败：', error && error.message ? error.message : error);
  process.exitCode = 1;
} finally {
  if (cdp) cdp.close();
  if (chrome) chrome.kill();
  server.close();
  if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
if (failed.length) process.exitCode = 1;
