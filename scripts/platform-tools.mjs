import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  androidRustTargets, androidSdkManager, configureAndroid, missingAndroidPackages,
} from './android-env.mjs';
import { ensureCargoOnPath, findCompleteToolchain, discoverVisualStudio } from './windows-msvc.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const [mode, target = 'desktop'] = process.argv.slice(2);
const windows = process.platform === 'win32';
const linux = process.platform === 'linux';
const mac = process.platform === 'darwin';
const linuxPackages = [
  'build-essential', 'pkg-config', 'libwebkit2gtk-4.1-dev',
  'libayatana-appindicator3-dev', 'libxdo-dev', 'librsvg2-dev', 'libssl-dev',
];

if (!['doctor', 'setup'].includes(mode) || !['desktop', 'android'].includes(target)) {
  console.error('Usage: npm run platform:doctor|platform:setup -- desktop|android');
  process.exit(1);
}

/** 收集平台工具的命令输出。 */
function output(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** 运行环境准备命令。 */
function run(command, args, env = process.env, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`);
}

/** 汇总依赖检查结果。 */
function report(name, value) {
  console.log(`${value ? '[ok]' : '[missing]'} ${name}${value === true || !value ? '' : `  ${value}`}`);
  if (!value) process.exitCode = 1;
}

/** 安装构建所需的 SDK。 */
function installSdk(manager, sdk, packages) {
  if (!windows) {
    run(manager, [`--sdk_root=${sdk}`, ...packages]);
    return;
  }
  // cmd only receives verified local paths and fixed package names.
  if (/["%!^&|<>\r\n]/.test(manager + sdk))
    throw new Error('The Android SDK path contains characters unsupported by sdkmanager.bat.');
  run(process.env.ComSpec || 'cmd.exe', [
    '/d', '/s', '/v:off', '/c', `""${manager}" "--sdk_root=${sdk}" ${packages.map((item) => `"${item}"`).join(' ')}"`,
  ], process.env, { windowsVerbatimArguments: true });
}

try {
  const android = target === 'android' ? configureAndroid(root) : null;
  ensureCargoOnPath();
  if (mode === 'setup') {
    if (android) {
      const missing = missingAndroidPackages(android);
      if (missing.length) {
        const manager = androidSdkManager(android.sdk);
        if (!manager) throw new Error('Install Android SDK Command-line Tools and set ANDROID_HOME.');
        installSdk(manager, android.sdk, missing);
      }
      const installed = output('rustup', ['target', 'list', '--installed'])?.split(/\s+/) ?? [];
      const rustTargets = androidRustTargets.filter((item) => !installed.includes(item));
      if (rustTargets.length) run('rustup', ['target', 'add', ...rustTargets]);
      run(process.execPath, ['scripts/android.mjs', 'init']);
    } else if (linux) {
      if (!existsSync('/usr/bin/apt-get'))
        throw new Error('Install the equivalent WebKitGTK 4.1 and build packages for your distribution.');
      run('sudo', ['apt-get', 'update']);
      run('sudo', ['apt-get', 'install', '-y', ...linuxPackages]);
    } else if (mac && !output('xcode-select', ['-p'])) {
      run('xcode-select', ['--install']);
    }
  }

  console.log(`MokiDown ${target} toolchain on ${process.platform}/${process.arch}`);
  report('Node.js >= 22.12', Number(process.versions.node.split('.')[0]) > 22
    || (Number(process.versions.node.split('.')[0]) === 22 && Number(process.versions.node.split('.')[1]) >= 12)
    ? process.version : null);
  report('Cargo', output('cargo', ['--version']));
  report('Rust', output('rustc', ['--version']));
  report('Tauri CLI (npm ci --legacy-peer-deps)', existsSync(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url)));
  if (windows) report('MSVC + Windows SDK', findCompleteToolchain(discoverVisualStudio())?.compiler);
  if (android) {
    report('Android Tauri CLI', existsSync(new URL('../node_modules/@tauri-apps/cli-android/tauri.js', import.meta.url)));
    report('Android SDK', android.sdk);
    report('NDK', existsSync(`${android.ndk}/source.properties`) ? android.ndk : null);
    report('JDK', output('javac', ['-version']));
    const missing = missingAndroidPackages(android);
    report('Android SDK packages', missing.length === 0);
    if (missing.length) console.log(`  Install: ${missing.join(', ')}`);
    const installed = output('rustup', ['target', 'list', '--installed'])?.split(/\s+/) ?? [];
    for (const rustTarget of androidRustTargets) report(rustTarget, installed.includes(rustTarget));
  } else if (linux) {
    for (const library of ['webkit2gtk-4.1', 'gtk+-3.0', 'librsvg-2.0']) {
      report(library, output('pkg-config', ['--modversion', library]));
    }
    report('Desktop session', process.env.WAYLAND_DISPLAY || process.env.DISPLAY || 'headless');
  } else if (mac) {
    report('Xcode command-line tools', output('xcode-select', ['-p']));
    report('macOS SDK', output('xcrun', ['--sdk', 'macosx', '--show-sdk-version']));
  }
} catch (error) {
  console.error(`[mokidown] ${error.message}`);
  process.exitCode = 1;
}
