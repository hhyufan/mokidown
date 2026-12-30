import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

const script = readFileSync(new URL('../public/splash/splash.js', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));

/** 在受控环境中执行启动页脚本并暴露时序控制。 */
function splash({ stored, systemDark = false, decodeFailure = false } = {}) {
  let domReady;
  let finishDecode;
  const calls = [];
  const frames = [];
  const timers = new Map();
  const image = {
    /** 推迟图片解码完成，以覆盖成功和失败两种启动路径。 */
    decode: () =>
      new Promise((resolve, reject) => {
        finishDecode = decodeFailure ? () => reject(new Error('missing asset')) : resolve;
      }),
  };
  const dataset = {};
  const context = {
    localStorage: {
      /** 按存储键返回用例预设的持久化值。 */
      getItem: (key) => (key === 'mokidown-theme' ? stored : null),
    },
    /** 模拟系统明暗主题偏好。 */
    matchMedia: () => ({ matches: systemDark }),
    document: {
      documentElement: { dataset },
      readyState: 'loading',
      /** 接受被测组件的事件订阅并模拟事件源。 */
      addEventListener: (_event, callback) => {
        domReady = callback;
      },
      /** 返回启动页脚本所需的目标元素。 */
      querySelector: (selector) =>
        selector === '.card__image'
          ? image
          : {
              classList: {
                /** 接受启动页的样式更新，测试仅观察原生窗口收到的调用。 */
                add() {},
              },
            },
    },
    window: {
      __TAURI_INTERNALS__: {
        /** 处理该用例的宿主命令，以测试数据替代真实桌面服务。 */
        invoke: async (...args) => {
          calls.push(args);
        },
      },
    },
    /** 接管启动页下一帧的执行时机。 */
    requestAnimationFrame: (callback) => {
      frames.push(callback);
    },
    /** 提供可控的启动超时调度。 */
    setTimeout: (callback, delay) => {
      const id = {};
      timers.set(id, { callback, delay });
      return id;
    },
    /** 模拟撤销已失效的启动计时器。 */
    clearTimeout: (id) => timers.delete(id),
    console,
  };
  vm.runInNewContext(script, context);
  return {
    image,
    dataset,
    calls,
    frames,
    timers,
    /** 手动触发启动页文档就绪。 */
    start: () => domReady(),
    /** 完成挂起的图片解码以验证首屏揭示时机。 */
    decode: () => finishDecode(),
  };
}

test('theme is chosen before DOM readiness; reveal waits for decoded image and layout', async () => {
  const page = splash({ stored: JSON.stringify({ state: { theme: 'dark' } }) });
  assert.equal(page.dataset.theme, 'dark');
  const prepared = page.start();
  assert.equal(page.image.src, './hello-dark.png');
  assert.equal(page.calls.length, 0);
  page.decode();
  await setImmediate();
  assert.equal(page.calls.length, 0);
  page.frames.shift()();
  page.frames.shift()();
  await prepared;
  assert.equal(page.calls.length, 1);
  assert.equal(page.calls[0][0], 'splash_ready');
  assert.equal(page.calls[0][1].dark, true);
  assert.equal(page.timers.size, 0);
});

test('hidden WebView with paused frames still reveals using the bounded fallback', async () => {
  const page = splash({ stored: 'invalid', systemDark: false });
  assert.equal(page.dataset.theme, 'light');
  const prepared = page.start();
  page.decode();
  await setImmediate();
  const [{ callback, delay }] = page.timers.values();
  assert.equal(delay, 80);
  callback();
  await prepared;
  assert.equal(page.image.src, './hello-light.png');
  assert.equal(page.calls[0][0], 'splash_ready');
  assert.equal(page.calls[0][1].dark, false);
});

test('missing image does not trap the editor behind the splash', async () => {
  const page = splash({ decodeFailure: true, systemDark: true });
  const prepared = page.start();
  page.decode();
  await setImmediate();
  page.frames.shift()();
  page.frames.shift()();
  await prepared;
  assert.equal(page.image.hidden, true);
  assert.equal(page.calls[0][0], 'splash_ready');
});

test('native windows start hidden and splash assets load under the production CSP', () => {
  const main = config.app.windows.find((window) => window.label === 'main');
  const card = config.app.windows.find((window) => window.label === 'splash');
  assert.equal(main.visible, false);
  assert.equal(card.create, false);
  assert.equal(card.visible, false);
  assert.equal(card.focus, false);
  assert.equal(card.skipTaskbar, true);
  assert.equal(card.width, 640);
  assert.equal(card.height, 400);
  const html = readFileSync(new URL('../public/splash/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="\.\/splash.js"><\/script>/);
  assert.doesNotMatch(html, /<script[^>]*>\s*[^<\s]/);
  assert.doesNotMatch(script, /import\s*\(/);
  for (const asset of ['hello-dark.png', 'hello-light.png', 'splash.css']) {
    assert.ok(readFileSync(new URL(`../public/splash/${asset}`, import.meta.url)).length > 0);
  }
});

test('splash uses original lossless pixels with sufficient resolution for 200% scaling', () => {
  for (const asset of ['hello-dark.png', 'hello-light.png']) {
    const source = readFileSync(new URL(`../src/assets/characters/${asset}`, import.meta.url));
    const deployed = readFileSync(new URL(`../public/splash/${asset}`, import.meta.url));
    assert.deepEqual(deployed, source);
    assert.ok(deployed.readUInt32BE(16) >= 1280);
    assert.ok(deployed.readUInt32BE(20) >= 800);
  }
});
