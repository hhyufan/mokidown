import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { initializeMsvc, ensureCargoOnPath } from './windows-msvc.mjs';

const args = process.argv.slice(2);
const androidBuild = args[0] === 'android' && ['build', 'dev', 'run', 'android-studio-script'].includes(args[1]);

// Keep the unqualified desktop build pointed at the React installer. Builds
// with explicit Tauri bundler flags can also be used by the installer scripts.
const standaloneBuild = args.length === 2 && ['--app', '--no-bundle'].includes(args[1]);
if (args[0] === 'build' && (args.length === 1 || standaloneBuild)) {
  const { spawnSync } = await import('node:child_process');
  const [entry, ...options] = standaloneBuild
    ? ['./build-react-installer.mjs', '--app-only']
    : [process.platform === 'win32' ? './build-release.mjs' : './build-react-installer.mjs'];
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(entry, import.meta.url)), ...options], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

try {
  if (androidBuild && process.platform === 'win32') {
    const { CFLAGS, CXXFLAGS } = process.env;
    initializeMsvc(['build', ...args.filter((arg) => ['--help', '-h'].includes(arg))]);
    // MSVC builds host proc macros while Clang builds the Android libraries.
    // Keep vcvars' C/C++ switches scoped to the host compiler.
    const host = { x64: 'x86_64', arm64: 'aarch64', ia32: 'i686' }[process.arch];
    if (host) {
      for (const [name, original] of [['CFLAGS', CFLAGS], ['CXXFLAGS', CXXFLAGS]]) {
        if (process.env[name] === original) continue;
        const hostFlags = `${name}_${host}_pc_windows_msvc`;
        process.env[hostFlags] = [process.env[hostFlags], process.env[name]].filter(Boolean).join(' ');
        if (original === undefined) delete process.env[name];
        else process.env[name] = original;
      }
    }
  } else {
    initializeMsvc(args);
  }
  ensureCargoOnPath();
  if (!process.env.CARGO_TARGET_DIR) {
    process.env.CARGO_TARGET_DIR = fileURLToPath(new URL('../src-tauri/target', import.meta.url));
  }
  // Load the native CLI after initializing its inherited compiler environment.
  const require = createRequire(import.meta.url);
  // Use the mobile CLI with the Windows JNI copy fallback. Keep project
  // generation on the SDK 36 template and the desktop bundler on its lock.
  const cli = require(args[0] === 'android' && args[1] !== 'init'
    ? '@tauri-apps/cli-android'
    : '@tauri-apps/cli');
  await cli.run(args, 'npm run tauri');
} catch (error) {
  console.error(`[mokidown] ${error.message}`);
  process.exitCode = 1;
}
