import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
if (process.platform === 'darwin' || process.platform === 'linux') {
  await import('./build-unix-installer.mjs');
  process.exit(0);
}
const appOnly = args.includes('--app-only');
let localOutput = process.env.MOKI_WINDOWS_OUTPUT_DIR?.trim();
if (localOutput && !path.isAbsolute(localOutput)) {
  throw new Error('MOKI_WINDOWS_OUTPUT_DIR must be an absolute Windows directory.');
}
if (args.includes('--reuse-app')) {
  throw new Error(
    'Reusing an old application can embed stale updater settings. Build the current app instead.',
  );
}
/** 执行构建步骤并检查退出状态。 */
function run(script, args = [], options = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${script} failed (${result.status})`);
}
run('scripts/sync-version.mjs');
const appConfig = JSON.parse(await readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const version = appConfig.version;
const updaterArtifacts = Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY);
const certificateThumbprint = process.env.MOKI_WINDOWS_CERT_THUMBPRINT?.trim();
if (certificateThumbprint && !/^[a-f\d]{40}$/i.test(certificateThumbprint)) {
  throw new Error('MOKI_WINDOWS_CERT_THUMBPRINT must be a Windows certificate SHA-1 thumbprint.');
}
const bundle = { createUpdaterArtifacts: updaterArtifacts };
if (certificateThumbprint)
  bundle.windows = {
    certificateThumbprint,
    digestAlgorithm: 'sha256',
    timestampUrl: 'http://timestamp.digicert.com',
    tsp: true,
  };
const targetDirectory = path.resolve(root, process.env.CARGO_TARGET_DIR || 'src-tauri/target');
const appOutput = path.join(targetDirectory, 'release');
const appExecutable = path.join(appOutput, 'mokidown.exe');
const releaseOutput = path.join(root, 'src-tauri/target/release/react');
const mediumIntegrity = 0x2000;

/** 调用 Windows 可执行文件处理工具。 */
function runExecutableTool(file, options, captureOutput = false) {
  const commandArgs = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(root, 'scripts/windows-executable.ps1'),
    '-ExecutablePath',
    file,
    ...options,
  ];
  const commandOptions = {
    stdio: captureOutput ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
    windowsHide: true,
  };
  let result = spawnSync('pwsh.exe', commandArgs, commandOptions);
  if (result.error?.code === 'ENOENT') {
    result = spawnSync('powershell.exe', commandArgs, commandOptions);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not validate Windows executable: ${file}`);
  return result.stdout;
}

/** 读取安装包完整性信息。 */
function readIntegrity(file) {
  const value = runExecutableTool(file, ['-ReadIntegrity'], true).trim();
  if (!/^\d+$/.test(value)) throw new Error(`Could not determine Windows integrity: ${file}`);
  return Number(value);
}

/** 校验生成的可执行文件。 */
function checkExecutable(file, { verifyOnly = false, requireStandardIntegrity = false } = {}) {
  runExecutableTool(file, [
    ...(certificateThumbprint ? ['-Thumbprint', certificateThumbprint] : []),
    ...(verifyOnly ? ['-VerifyOnly'] : []),
    ...(requireStandardIntegrity ? ['-RequireStandardIntegrity'] : []),
  ]);
}

/** 确认产物目录满足打包要求。 */
async function checkOutputDirectory(directory) {
  const probe = path.join(directory, `.mokidown-output-${randomUUID()}.tmp`);
  try {
    await mkdir(directory, { recursive: true });
    const handle = await open(probe, 'wx');
    try {
      if (readIntegrity(probe) < mediumIntegrity) {
        throw new Error('New files receive a Low integrity label.');
      }
    } finally {
      await handle.close();
      await rm(probe, { force: true });
    }
  } catch (error) {
    throw new Error(
      `Cannot write a runnable executable to ${directory}. Run the build from a regular PowerShell window and set MOKI_WINDOWS_OUTPUT_DIR to a normal user directory. ${error.message}`,
      { cause: error },
    );
  }
}

if (!localOutput) {
  const defaultDirectories = appOnly ? [appOutput] : [appOutput, releaseOutput];
  for (const directory of defaultDirectories) {
    await mkdir(directory, { recursive: true });
    if (readIntegrity(directory) < mediumIntegrity) {
      if (/^(true|1)$/i.test(process.env.CI ?? '')) {
        throw new Error(`CI output directory inherits a Low integrity label: ${directory}`);
      }
      localOutput = path.join(homedir(), 'Downloads', 'MokiDown-build');
      console.log(`Windows launchable output: ${localOutput} (workspace output has Low integrity)`);
      break;
    }
  }
}
if (localOutput) await checkOutputDirectory(localOutput);

/** 输出可分发的安装程序。 */
async function writeExecutable(source, destination, options) {
  await mkdir(path.dirname(destination), { recursive: true });
  const staging = path.join(path.dirname(destination), `MokiDown-staging-${randomUUID()}.exe`);
  // Create a new file so it receives the destination directory's integrity label.
  const handle = await open(staging, 'wx');
  try {
    try {
      await handle.writeFile(await readFile(source));
    } finally {
      await handle.close();
    }
    checkExecutable(staging, { ...options, requireStandardIntegrity: true });
    await rename(staging, destination);
  } finally {
    await rm(staging, { force: true });
  }
}

run(
  'scripts/tauri.mjs',
  [
    'build',
    ...(appOnly ? ['--no-bundle'] : ['--bundles', args.includes('--with-msi') ? 'nsis,msi' : 'nsis']),
    '--config',
    JSON.stringify({ bundle }),
  ],
  { env: { ...process.env, CARGO_TARGET_DIR: targetDirectory } },
);
const standaloneOutput = localOutput ? path.join(localOutput, 'mokidown.exe') : appExecutable;
// Tauri signs the copy placed in NSIS, then restores the raw executable.
checkExecutable(appExecutable, {
  requireStandardIntegrity: !path.relative(appExecutable, standaloneOutput),
});
if (path.relative(appExecutable, standaloneOutput)) {
  await writeExecutable(appExecutable, standaloneOutput, { verifyOnly: true });
}
if (!certificateThumbprint) {
  console.warn(
    'No Windows code-signing certificate configured. SmartScreen may warn about these local builds.',
  );
}
if (appOnly) {
  console.log(`MokiDown executable: ${standaloneOutput}`);
  process.exit(0);
}
const payload = path.join(appOutput, `bundle/nsis/mokidown_${version}_x64-setup.exe`);
checkExecutable(payload, { verifyOnly: true });
run('node_modules/vite/bin/vite.js', ['build', '--config', 'installer/vite.config.mjs']);
run(path.join(root, 'scripts/react-installer.mjs'), ['build', '--no-bundle'], {
  env: { ...process.env, MOKI_INSTALLER_PAYLOAD: payload },
});
// The branded React installer is the only release artifact. The NSIS bundle
// above is merely the payload embedded into it, so it stays where the bundler
// writes it.
const output = localOutput || releaseOutput;
const destination = path.join(output, `MokiDown_${version}_x64-setup.exe`);
// Rebuilding changes the signed bytes. Never leave an older signature/manifest
// next to the replacement executable, including when the copy fails.
if (!path.relative(output, releaseOutput)) {
  await rm(`${destination}.sig`, { force: true });
  await rm(path.join(output, 'latest.json'), { force: true });
}
const builtInstaller = path.join(
  root,
  'src-tauri/target/react-installer/release/mokidown-installer.exe',
);
await writeExecutable(builtInstaller, destination);
if (localOutput) console.log(`MokiDown executable: ${standaloneOutput}`);
console.log(`React installer: ${destination}`);
