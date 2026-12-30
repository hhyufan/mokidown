import { deepStrictEqual, equal, match } from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'vite';

if (process.platform !== 'win32') throw new Error('此测试需要 Windows、WebView2 和 PowerShell 7。');

// 仅向本机提供测试页面和一个本地网页，使用独立应用标识、浏览器缓存和二进制文件。
const [{ output }] = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    target: 'esnext',
    lib: { entry: 'tests/desktop/reload-page.js', name: 'PreviewTest', formats: ['iife'] },
  },
});
const script = output.find((entry) => entry.type === 'chunk' && entry.isEntry).code;
const reader = Promise.withResolvers();
const result = Promise.withResolvers();
let child;
let baseline;
let next = 0;
const checkpoints = [
  ['initial', 0, 0],
  ['visible', 1, 1],
  ['reloaded', 0, 0],
  ['reopened', 1, 1],
  ['closed', 0, 0],
];

// 记录新主窗口本身已有的子控件，避免把系统控件算成预览。隐藏的残留也算失败。
/** 核对刷新前后存活的桌面窗口数量。 */
function verifyWindowCount(name) {
  const [expected, count, visible] = checkpoints[next];
  equal(name, expected);
  const output = execFileSync(
    'pwsh.exe',
    ['-NoProfile', '-NonInteractive', '-File', 'tests/desktop/count-preview-windows.ps1'],
    {
      env: { ...process.env, MOKIDOWN_PREVIEW_TEST_PID: String(child.pid) },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    },
  ).trim();
  match(output, /^\d+,\d+$/);
  const counts = output.split(',').map(Number);
  baseline ??= counts;
  const delta = counts.map((value, i) => value - baseline[i]);
  console.log(name, '新增总数和可见数', delta);
  deepStrictEqual(delta, [count, visible], name);
  if (++next === checkpoints.length) result.resolve();
}

const server = createServer(async (request, response) => {
  const path = request.url.split('?')[0];
  response.setHeader('Cache-Control', 'no-store');
  if (path === '/' || path === '/index.html') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    return response.end(
      '<!doctype html><title>WebView2 test</title><script defer src="/test.js"></script>',
    );
  }
  if (path === '/test.js') {
    response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    return response.end(script);
  }
  if (path === '/sample') {
    response.setHeader('Content-Type', 'text/html');
    return response.end('<h1>Preview</h1>');
  }
  if (
    !path.startsWith('/step/') ||
    request.method !== 'POST' ||
    request.headers.origin !== origin
  ) {
    return response.writeHead(404).end();
  }
  try {
    const name = path.slice(6);
    if (name === 'reader') reader.resolve();
    else if (name === 'await-reader') await reader.promise;
    else if (name === 'error') {
      let detail = '';
      for await (const chunk of request) detail += chunk.toString();
      throw new Error(detail);
    } else verifyWindowCount(name);
    response.end('ok');
  } catch (error) {
    response.writeHead(500).end();
    result.reject(error);
  }
});

await new Promise((ready, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', ready);
});
const origin = 'http://127.0.0.1:' + server.address().port;
let timeout;
try {
  const config = { identifier: 'com.mokidown.previewtest', build: { devUrl: origin } };
  const target = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target');
  execFileSync(
    process.execPath,
    [
      'scripts/rust.mjs',
      'rustc',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--locked',
      '--bin',
      'mokidown',
      '--',
      '-C',
      'extra-filename=-previewtest',
    ],
    {
      env: { ...process.env, TAURI_CONFIG: JSON.stringify(config), CARGO_TARGET_DIR: target },
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  mkdirSync('.cache', { recursive: true });
  const profile = mkdtempSync(resolve('.cache/preview-test-'));
  child = spawn(resolve(target, 'debug/deps/mokidown-previewtest.exe'), [], {
    env: { ...process.env, MOKIDOWN_DEV_CACHE_DIR: profile },
    stdio: 'inherit',
    windowsHide: true,
  });
  child.once('error', result.reject);
  child.once('exit', (code) => result.reject(new Error('窗口提前退出 ' + code)));
  timeout = setTimeout(
    () => result.reject(new Error('等待桌面窗口超时，下一步为 ' + checkpoints[next][0])),
    90000,
  );
  await result.promise;
} finally {
  clearTimeout(timeout);
  if (child?.exitCode === null) child.kill();
  server.close();
  server.closeAllConnections();
}
