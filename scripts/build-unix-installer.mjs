import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const appOnly = process.argv.includes('--app-only');
const mac = process.platform === 'darwin';
process.env.NODE_OPTIONS ??= '--max-old-space-size=6144';
const version = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
const appTarget = path.resolve(root, process.env.CARGO_TARGET_DIR || 'src-tauri/target');
const installerTarget = path.join(root, 'src-tauri/target/react-installer');
const output = path.join(root, 'src-tauri/target/release/react');
const arch = { x64: 'x64', arm64: 'arm64' }[process.arch];
if (!arch) throw new Error(`Unsupported installer host architecture: ${process.arch}`);

/** 执行平台打包命令并传播失败。 */
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`);
}
/** 用当前 Node 运行打包脚本。 */
const node = (script, args = [], env) => run(process.execPath, [script, ...args], env);

// These explicit bundler arguments reach the Tauri CLI through the wrapper.
node(
  'scripts/tauri.mjs',
  ['build', ...(mac ? ['--bundles', 'app'] : ['--no-bundle']), '--config',
    JSON.stringify({ bundle: { createUpdaterArtifacts: false } })],
  { ...process.env, CARGO_TARGET_DIR: appTarget },
);
const appPath = path.join(appTarget, 'release', mac ? 'bundle/macos/mokidown.app' : 'mokidown');
if (appOnly) {
  console.log(`MokiDown: ${appPath}`);
} else {
  const staging = mkdtempSync(path.join(tmpdir(), 'mokidown-payload-'));
  try {
    let payload = appPath;
    if (mac) {
      payload = path.join(staging, 'mokidown.zip');
      run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, payload]);
    }
    node('node_modules/vite/bin/vite.js', ['build', '--config', 'installer/vite.config.mjs']);
    node('scripts/react-installer.mjs', mac ? ['build', '--bundles', 'dmg'] : ['build', '--no-bundle'], {
      ...process.env, MOKI_INSTALLER_PAYLOAD: payload,
    });

    mkdirSync(output, { recursive: true });
    if (mac) {
      const bundles = path.join(installerTarget, 'release/bundle/dmg');
      const tauriArch = arch === 'arm64' ? 'aarch64' : 'x64';
      const suffix = `_${version}_${tauriArch}.dmg`;
      const file = readdirSync(bundles).find((name) => name.endsWith(suffix));
      if (!file) throw new Error(`Tauri did not produce a Setup DMG ending in ${suffix}`);
      const destination = path.join(output, `MokiDown-Setup_${version}_macos-${arch}.dmg`);
      copyFileSync(path.join(bundles, file), destination);
      console.log(`React installer: ${destination}`);
    } else {
      const destination = path.join(output, `MokiDown-Setup_${version}_linux-${arch}.tar.gz`);
      run('tar', ['-czf', destination, '-C', path.join(installerTarget, 'release'), 'mokidown-installer']);
      console.log(`React installer: ${destination}`);
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
