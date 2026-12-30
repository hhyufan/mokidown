import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

/** 按版本从高到低比较工具目录。 */
const versionsDescending = (a, b) => b.localeCompare(a, 'en', { numeric: true });
/** 列出可检查的工具子目录。 */
const directories = (directory) => {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(versionsDescending);
  } catch {
    return [];
  }
};

// vswhere's isComplete describes the installer, not the actual C++ toolchain files.
/** 检查各安装目录中目标架构所需的编译器、链接器、头文件和运行库。优先使用兼容的 v143 工具集，找不到完整工具链时返回 null。 */
export function findCompleteToolchain(installations, arch = 'x64') {
  const candidates = [];
  for (const installation of installations) {
    const vcvars = path.join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');
    if (!existsSync(vcvars)) continue;
    const tools = path.join(installation, 'VC', 'Tools', 'MSVC');
    for (const version of directories(tools)) {
      const root = path.join(tools, version);
      const compiler = path.join(root, 'bin', 'Hostx64', arch, 'cl.exe');
      const linker = path.join(root, 'bin', 'Hostx64', arch, 'link.exe');
      if (
        [
          compiler,
          linker,
          path.join(root, 'include', 'vcruntime.h'),
          path.join(root, 'lib', arch, 'libcmt.lib'),
        ].every(existsSync)
      ) {
        candidates.push({ installation, vcvars, root, version, compiler, linker, arch });
      }
    }
  }
  // VS 2026 的 MSVC 14.51 编译 aws-lc/ring 会失败；跨安装优先选 VS 2022 的 v143 (14.4x)。
  return (
    candidates.find((candidate) => candidate.version.startsWith('14.4')) || candidates[0] || null
  );
}

/** 解析开发者命令行输出的环境变量，保留变量值中的等号。 */
export function parseDeveloperEnvironment(output) {
  const env = {};
  for (const line of output.split(/\r?\n/)) {
    const separator = line.indexOf('=');
    if (separator <= 0) continue;
    env[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return env;
}

/** 收集并去重 Visual Studio 候选目录，具体工具链的完整性由 findCompleteToolchain 检查。 */
export function discoverVisualStudio(env = process.env) {
  const programRoots = [...new Set([env['ProgramFiles(x86)'], env.ProgramFiles].filter(Boolean))];
  const installations = [];
  for (const programRoot of programRoots) {
    const vswhere = path.join(programRoot, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    if (!existsSync(vswhere)) continue;
    const result = spawnSync(vswhere, ['-all', '-products', '*', '-format', 'json', '-utf8'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    if (result.status === 0) {
      try {
        installations.push(
          ...JSON.parse(result.stdout.replace(/^\uFEFF/, ''))
            .sort((a, b) => versionsDescending(a.installationVersion, b.installationVersion))
            .map((instance) => instance.installationPath)
            .filter(Boolean),
        );
      } catch {
        /* Fall back to the standard installation directories. */
      }
    }
    break;
  }
  for (const programRoot of programRoots) {
    const root = path.join(programRoot, 'Microsoft Visual Studio');
    for (const version of directories(root)) {
      for (const edition of ['BuildTools', 'Community', 'Professional', 'Enterprise']) {
        installations.push(path.join(root, version, edition));
      }
    }
  }
  return [...new Set(installations)];
}

/** 为 Windows 上的开发和构建命令准备目标架构的 MSVC 环境，其他平台和帮助命令直接返回。 */
export function initializeMsvc(args, env = process.env) {
  if (
    process.platform !== 'win32' ||
    !['build', 'dev'].includes(args[0]) ||
    args.includes('--help') ||
    args.includes('-h')
  )
    return;
  const targetIndex = args.indexOf('--target');
  const target =
    targetIndex >= 0
      ? args[targetIndex + 1]
      : args.find((arg) => arg.startsWith('--target='))?.slice('--target='.length);
  if (target && !target.endsWith('-windows-msvc')) return;
  const rustArch =
    target?.split('-')[0] || { x64: 'x86_64', arm64: 'aarch64', ia32: 'i686' }[process.arch];
  const arch = { x86_64: 'x64', aarch64: 'arm64', i686: 'x86' }[rustArch];
  if (!arch) return;
  const toolchain = findCompleteToolchain(discoverVisualStudio(env), arch);
  if (!toolchain) {
    throw new Error(
      '没有找到完整的 MSVC C++ 工具链。请在 Visual Studio Installer 中安装“使用 C++ 的桌面开发”和 Windows SDK。',
    );
  }
  // Only this discovered local batch path enters cmd; Tauri/user arguments never do.
  if (/["%!^&|<>\r\n]/.test(toolchain.vcvars))
    throw new Error('Visual Studio 安装路径包含无法安全调用的字符。');
  const architecture = arch === 'x64' ? 'amd64' : `amd64_${arch}`;
  const result = spawnSync(
    env.ComSpec || 'cmd.exe',
    [
      '/d',
      '/s',
      '/v:off',
      '/c',
      `chcp 65001 >nul && call "${toolchain.vcvars}" ${architecture} -vcvars_ver=${toolchain.version} >nul && set`,
    ],
    { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 30_000, env },
  );
  if (result.error || result.status !== 0) {
    throw new Error(
      `MSVC 开发环境初始化失败：${result.error?.message || result.stderr.trim() || result.status}`,
    );
  }
  const developerEnv = parseDeveloperEnvironment(result.stdout);
  if (!developerEnv.INCLUDE || !developerEnv.LIB)
    throw new Error('MSVC 开发环境未提供 INCLUDE/LIB。');
  Object.assign(env, developerEnv);
  // cl 运行时要靠同目录的 c1.dll，显式把 MSVC bin 放到 PATH 最前。
  const msvcBin = path.join(toolchain.root, 'bin', 'Hostx64', arch);
  env.PATH = [msvcBin, env.PATH].filter(Boolean).join(';');
  // 中文代码页下 MSVC 会把 UTF-8 源码/头文件里的字符报成 C4819，配合 -WX 直接失败。
  env.CL = [env.CL, '/utf-8'].filter(Boolean).join(' ');
  // cc-rs 读 CFLAGS/CXXFLAGS；CL 只对直接调 cl 的场景可靠，两个都设上。
  env.CFLAGS = [env.CFLAGS, '/utf-8'].filter(Boolean).join(' ');
  env.CXXFLAGS = [env.CXXFLAGS, '/utf-8'].filter(Boolean).join(' ');
  const cargoTarget = `${rustArch}_pc_windows_msvc`;
  // 本机 MSVC 14.4x 在 cc-rs 下加载 c1.dll 会报 D8050；有 LLVM 就优先用 clang-cl。
  const llvmBin = 'C:\\Program Files\\LLVM\\bin';
  const clangCl = path.join(llvmBin, 'clang-cl.exe');
  const llvmLib = path.join(llvmBin, 'llvm-lib.exe');
  if (existsSync(clangCl) && existsSync(llvmLib)) {
    env[`CC_${cargoTarget}`] = clangCl;
    env[`CXX_${cargoTarget}`] = clangCl;
    env[`AR_${cargoTarget}`] = llvmLib;
    console.log(`[mokidown] clang-cl + MSVC ${toolchain.version} (${arch}): ${llvmBin}`);
  } else {
    env[`CC_${cargoTarget}`] = toolchain.compiler;
    env[`CXX_${cargoTarget}`] = toolchain.compiler;
    console.log(`[mokidown] MSVC ${toolchain.version} (${arch}): ${toolchain.installation}`);
  }
  env[`CARGO_TARGET_${cargoTarget.toUpperCase()}_LINKER`] = toolchain.linker;
}

/** 有些开发机只装了 rustup toolchain 而没有把 cargo 放进 PATH；启动 CLI 前补一次探测。 */
export function ensureCargoOnPath() {
  if (process.platform !== 'win32') return;
  const pathValue = process.env.PATH || '';
  if (pathValue.split(';').some((dir) => dir && existsSync(path.join(dir, 'cargo.exe')))) return;
  const candidates = [
    process.env.RUSTUP_HOME &&
      path.join(process.env.RUSTUP_HOME, 'toolchains', 'stable-x86_64-pc-windows-msvc', 'bin'),
    path.join(homedir(), '.rustup', 'toolchains', 'stable-x86_64-pc-windows-msvc', 'bin'),
    'C:\\Env\\rustup\\toolchains\\stable-x86_64-pc-windows-msvc\\bin',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'cargo.exe'))) {
      process.env.PATH = `${dir};${pathValue}`;
      return;
    }
  }
}
