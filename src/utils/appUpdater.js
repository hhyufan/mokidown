/**
 * @file 应用更新：读更新源、校验签名、下载安装、重启。
 *
 * 更新源是 tauri.conf.json 里 plugins.updater.endpoints 指向的 latest.json，
 * 由发布流程随自定义安装包一起发布到 GitHub Release。
 *
 * 当前发布清单提供 Windows React 安装器更新包。
 */
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { isWindowsTauri } from './platform';

export const canCheckUpdates = isWindowsTauri;

/** 查询是否存在新版本，超时为 15 秒。下载和安装须等用户确认后单独发起。 */
export const checkForUpdate = () => check({ timeout: 15000 });

/**
 * 下载安装已确认的更新。下载期间累计上报字节数，未知总大小时 total 为 0。
 * 收到下载完成事件后通知界面进入安装阶段，应用重启由调用方安排。
 */
export async function installUpdate(update, onStage = () => {}) {
  let downloaded = 0;
  let total = 0;
  await update.downloadAndInstall((event) => {
    if (event.event === 'Started') {
      total = event.data?.contentLength ?? 0;
      onStage('downloading', { downloaded, total });
    } else if (event.event === 'Progress') {
      downloaded += event.data?.chunkLength ?? 0;
      onStage('downloading', { downloaded, total });
    } else if (event.event === 'Finished') {
      onStage('installing');
    }
  });
}

/** 重启应用以应用已安装的更新。 */
export const relaunchApp = relaunch;
