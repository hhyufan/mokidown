import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';

if (process.platform !== 'win32')
  throw new Error('本机启动采样需要 Windows、WebView2 和 PowerShell 7。');
await access('dist/index.html');
await mkdir('.cache', { recursive: true });
const profile = await mkdtemp(resolve('.cache/startup-test-'));
const target = resolve(process.env.CARGO_TARGET_DIR || 'src-tauri/target');
const port = 15496;
const origin = 'http://127.0.0.1:' + port;
const config = { identifier: 'com.mokidown.startuptest', build: { devUrl: origin } };
// 使用调试宿主的独立数据目录。服务只提供已经构建的前端，不接入开发服务器的热更新。
const server = await preview({
  configFile: false,
  preview: { port, host: '127.0.0.1', strictPort: true, open: false },
});
try {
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
      'extra-filename=-startuptest',
    ],
    {
      env: { ...process.env, TAURI_CONFIG: JSON.stringify(config), CARGO_TARGET_DIR: target },
      stdio: 'inherit',
      windowsHide: true,
    },
  );

  const rows = [];
  for (let i = 0; i < 3; i++) {
    const { stdout } = await promisify(execFile)(
      'pwsh.exe',
      ['-NoProfile', '-NonInteractive', '-File', 'tests/desktop/startup.ps1'],
      {
        windowsHide: true,
        env: {
          ...process.env,
          MOKIDOWN_DEV_CACHE_DIR: await mkdtemp(resolve(profile, 'run-')),
          MOKIDOWN_BENCH_BINARY: resolve(target, 'debug/deps/mokidown-startuptest.exe'),
        },
      },
    );
    const sample = JSON.parse(
      stdout
        .trim()
        .split(/\r?\n/)
        .find((line) => line.startsWith('{')),
    );
    rows.push(sample);
    console.log(sample);
  }
  /** 计算多次启动耗时的中位值。 */
  const median = (key) => rows.map((row) => row[key]).sort((a, b) => a - b)[1];
  const summary = {
    visibleMs: median('visibleMs'),
    privateMiB: median('privateMiB'),
    processes: median('processes'),
  };
  console.log('三次独立启动的中位数', summary);
  const output = resolve('.cache/quality-report/desktop-startup');
  await mkdir(output, { recursive: true });
  await writeFile(
    resolve(output, 'metrics.json'),
    JSON.stringify({ rows, median: summary }, null, 2) + '\n',
  );
} finally {
  await server.close();
}
