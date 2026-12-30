import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureAndroid, missingAndroidPackages } from './android-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const input = process.argv.slice(2);
const explicit = ['init', 'dev', 'build', 'run'].includes(input[0]);
const command = explicit ? input.shift() : 'build';
const release = input.includes('--release');
const args = explicit ? input : input.filter((arg) => arg !== '--release');
const defaults = explicit ? [] : [...(release ? [] : ['--debug']), '--apk'];
const generated = path.join(root, 'src-tauri', 'gen', 'android');
const source = path.join(root, 'src-tauri', 'android');

/** 将 Android 构建参数传给 Tauri。 */
function tauri(...options) {
  const result = spawnSync(process.execPath, ['scripts/tauri.mjs', 'android', ...options], {
    cwd: root, stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

/** 同步项目维护的原生源文件。 */
function applySources(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const file = path.join(from, entry.name);
    const destination = path.join(to, entry.name);
    if (entry.isDirectory()) applySources(file, destination);
    else applyFile(file, destination);
  }
}

/** 将指定文件应用到生成的工程。 */
function applyFile(from, to) {
  if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) return;
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
}

if (args.includes('--help') || args.includes('-h')) {
  tauri(command, ...args);
} else {
  const environment = configureAndroid(root);
  process.env.MOKI_ANDROID_NODE = process.execPath;
  const missing = missingAndroidPackages(environment);
  if (missing.length) {
    console.error(`[mokidown] Missing Android SDK packages: ${missing.join(', ')}`);
    console.error('[mokidown] Set ANDROID_HOME and run npm run platform:setup -- android.');
    process.exit(1);
  }
  if (command === 'init' || !existsSync(path.join(generated, 'gradle', 'wrapper', 'gradle-wrapper.jar'))) {
    tauri('init', '--ci', '--skip-targets-install', ...(command === 'init' ? args : []));
  }
  applySources(source, generated);
  applyFile(
    path.join(root, 'src-tauri/icons/128x128.png'),
    path.join(generated, 'app/src/main/res/mipmap-nodpi/moki_launcher.png'),
  );
  if (command !== 'init') {
    const hasTarget = args.some((arg) => arg === '-t' || arg.startsWith('--target'));
    const defaultTarget = command === 'build' && !hasTarget ? ['--target', 'aarch64', 'x86_64'] : [];
    tauri(command, ...defaults, ...defaultTarget, ...args);
  }
}
