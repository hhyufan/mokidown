/** @file 所有编辑器文件选择入口在这里按平台分派，延迟加载 Windows 选择器。 */
import * as native from '@tauri-apps/plugin-dialog';
import { isWindowsTauri } from '@utils/platform';
import useConfigStore from '@store/useConfigStore';

let pending = Promise.resolve();

/** 每次打开时获取最新设置，切换偏好无需重载窗口。 */
function usesAppDialog() {
  return isWindowsTauri() && useConfigStore.getState().useMokiFileDialog !== false;
}

/** 串行显示选择器，避免多次请求或批量保存时覆盖上一份选择。 */
function pick(mode, options) {
  const result = pending.then(async () => {
    const { showPicker } = await import('@components/filePicker/showPicker');
    return showPicker(mode, options);
  });
  pending = result.catch(() => {});
  return result;
}

/** 单选返回路径，多选返回路径数组，取消时返回 null。 */
export function open(options = {}) {
  return usesAppDialog() ? pick(options.directory ? 'directory' : 'open', options) : native.open(options);
}

/** 只返回经确认的保存位置，由原调用方执行写入。 */
export function save(options = {}) {
  return usesAppDialog() ? pick('save', options) : native.save(options);
}
