import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';
export const androidNdk = '29.0.13846066';
export const androidSdkPackages = [
  'platform-tools',
  'platforms;android-36',
  'build-tools;36.0.0',
  'build-tools;35.0.0',
  `ndk;${androidNdk}`,
];
export const androidRustTargets = ['aarch64-linux-android', 'x86_64-linux-android'];

/** 按环境变量、项目缓存和系统安装位置寻找 Android 工具链，更新传入的构建环境并返回 SDK、NDK 与 Java 的路径。 */
export function configureAndroid(root, env = process.env) {
  const cache = path.join(root, '.cache', 'platform-tooling');
  const localSdk = path.join(cache, 'android-sdk');
  const systemSdk =
    process.platform === 'darwin'
      ? path.join(homedir(), 'Library', 'Android', 'sdk')
      : windows && env.LOCALAPPDATA
        ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk')
        : path.join(homedir(), 'Android', 'Sdk');
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || [localSdk, systemSdk].find(existsSync);
  const ndk = env.NDK_HOME || env.ANDROID_NDK_HOME || (sdk && path.join(sdk, 'ndk', androidNdk));
  const java =
    env.JAVA_HOME ||
    [
      ...(windows
        ? [
            path.join('C:', '/', 'Env', 'jdk', 'jdk-17'),
            path.join(env.ProgramFiles || 'C:/Program Files', 'Android', 'Android Studio', 'jbr'),
          ]
        : []),
      ...(process.platform === 'darwin'
        ? ['/Applications/Android Studio.app/Contents/jbr/Contents/Home']
        : []),
      ...(process.platform === 'linux' ? ['/opt/android-studio/jbr'] : []),
    ].find((candidate) => existsSync(path.join(candidate, 'bin', windows ? 'javac.exe' : 'javac')));

  if (sdk) {
    env.ANDROID_HOME = sdk;
    env.ANDROID_SDK_ROOT = sdk;
  }
  if (ndk) env.NDK_HOME = ndk;
  if (java) env.JAVA_HOME = java;

  const pathDirs = [];
  const localCargo = path.join(cache, 'cargo');
  const localRustup = path.join(localCargo, 'bin', windows ? 'rustup.exe' : 'rustup');
  if (!env.RUSTUP_HOME && existsSync(localRustup)) {
    env.RUSTUP_HOME = path.join(cache, 'rustup');
    env.CARGO_HOME ||= localCargo;
    pathDirs.push(path.dirname(localRustup));
  }
  if (java) pathDirs.push(path.join(java, 'bin'));
  if (sdk) pathDirs.push(path.join(sdk, 'platform-tools'));
  env.PATH = [...pathDirs, env.PATH].filter(Boolean).join(path.delimiter);
  return { sdk, ndk, java };
}

/** 优先查找 latest 下的 sdkmanager，再查找已安装的其他版本。未找到时返回 undefined。 */
export function androidSdkManager(sdk) {
  if (!sdk) return undefined;
  const tools = path.join(sdk, 'cmdline-tools');
  if (!existsSync(tools)) return undefined;
  return ['latest', ...readdirSync(tools)]
    .map((version) => path.join(tools, version, 'bin', windows ? 'sdkmanager.bat' : 'sdkmanager'))
    .find(existsSync);
}

/** 检查平台工具、目标平台、构建工具和 NDK 的关键文件，按安装顺序返回缺少的包名。 */
export function missingAndroidPackages({ sdk, ndk }) {
  if (!sdk || !ndk) return androidSdkPackages;
  const probes = [
    path.join(sdk, 'platform-tools', windows ? 'adb.exe' : 'adb'),
    path.join(sdk, 'platforms', 'android-36', 'android.jar'),
    path.join(sdk, 'build-tools', '36.0.0', windows ? 'aapt2.exe' : 'aapt2'),
    path.join(sdk, 'build-tools', '35.0.0', windows ? 'aapt2.exe' : 'aapt2'),
    path.join(ndk, 'source.properties'),
  ];
  return androidSdkPackages.filter((_, index) => !existsSync(probes[index]));
}
