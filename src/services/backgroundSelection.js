import { readFile } from '@tauri-apps/plugin-fs';
import { open } from './fileDialog';
import useConfigStore from '@store/useConfigStore';
import {
  deleteBackgroundImage,
  saveBackgroundImage,
  validateBackgroundImage,
} from '@utils/backgroundImage';

export const IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

/** 在桌面文件选择器中选图并校验。预览只持有图片数据，确定启用时才保存。 */
export async function chooseBackground(label) {
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: label, extensions: Object.keys(IMAGE_TYPES) }],
  });
  if (!path) return null;
  const name = path.split(/[\\/]/).pop();
  const type = IMAGE_TYPES[name.split('.').pop().toLowerCase()];
  const blob = new Blob([await readFile(path)], { type });
  await validateBackgroundImage(blob);
  return { blob, name };
}

/** 图片保存成功后一次性写入偏好，替换失败只清理这次创建的资源。 */
export async function installBackground({ blob, name }, preferences = {}) {
  const id = await saveBackgroundImage(blob);
  const config = useConfigStore.getState();
  try {
    config.loadConfig(
      {
        ...preferences,
        backgroundImage: id,
        backgroundImageName: name,
        backgroundEnabled: true,
        defaultBackgroundEnabled: false,
      },
      { updatedAt: Date.now() },
    );
  } catch (failure) {
    await deleteBackgroundImage(id);
    throw failure;
  }
  await deleteBackgroundImage(config.backgroundImage).catch(() => {});
}
