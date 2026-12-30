/**
 * Rust 后端检查入口。
 *
 * 直接调用 `cargo` 会因为缺少 MSVC 开发环境（`vcvars`）而在链接 proc-macro 构建
 * 脚本时失败（`LNK1104: 无法打开文件 msvcrt.lib`）。这里复用 `scripts/tauri.mjs`
 * 同一套 `initializeMsvc`，保证手工检查与正式构建使用完全相同的编译器环境。
 *
 * 用法：
 *   node scripts/rust.mjs
 *     等价于 cargo check --lib
 *   node scripts/rust.mjs run --example hotkey_probe_check
 *     真机验证全局热键占用探测
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ensureCargoOnPath, initializeMsvc } from './windows-msvc.mjs';

try {
  // initializeMsvc 只认 build/dev 子命令，这里借 build 完成环境注入。
  initializeMsvc(['build']);
  ensureCargoOnPath();
  if (!process.env.CARGO_TARGET_DIR) {
    process.env.CARGO_TARGET_DIR = fileURLToPath(new URL('../src-tauri/target', import.meta.url));
  }

  const args = process.argv.slice(2);
  const cargoArgs = args.length > 0
    ? args
    : ['check', '--manifest-path', 'src-tauri/Cargo.toml', '--lib'];

  if (cargoArgs[0] === 'test' && process.platform === 'win32') {
    // Windows 上受控环境可能禁止测试进程写入系统临时目录。
    // 仅测试进程使用工程内的独立缓存，避免影响开发模式和正式构建。
    const temporary = fileURLToPath(new URL('../.cache/rust-tests/', import.meta.url));
    mkdirSync(temporary, { recursive: true });
    process.env.TMP = temporary;
    process.env.TEMP = temporary;
    // 主应用的库测试调用 TaskDialogIndirect，需要手动指定 Common-Controls v6。
    // 安装器是二进制目标，tauri-build 已嵌入同名清单，重复添加会触发 CVT1100。
    if (cargoArgs.includes('--lib')) {
      const manifest = fileURLToPath(new URL('../src-tauri/comctl32.manifest', import.meta.url));
      // /MANIFESTINPUT 必须配 /MANIFEST:EMBED，否则 link.exe 报 LNK1220。
      const flags = [
        '-C', 'link-arg=/MANIFEST:EMBED',
        '-C', `link-arg=/MANIFESTINPUT:${manifest}`,
      ].join(' ');
      process.env.RUSTFLAGS = process.env.RUSTFLAGS ? `${process.env.RUSTFLAGS} ${flags}` : flags;
    }
  }

  const result = spawnSync('cargo', cargoArgs, { stdio: 'inherit', env: process.env, shell: false });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(`[mokidown] ${error.message}`);
  process.exitCode = 1;
}
