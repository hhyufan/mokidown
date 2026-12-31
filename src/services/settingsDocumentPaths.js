import { explorerPathKey } from '@utils/pathUtils';

const managedPaths = new Map();

/** 生成登记和基准比较共用的设置文件键。仅 Windows 盘符和共享路径忽略大小写，读写仍用原路径。 */
export function settingsDocumentPathKey(path) {
  return explorerPathKey(String(path || ''));
}

const filenames = {
  'image-host.jsonc': 'imageHost',
  'language-plugins.jsonc': 'languagePlugins',
  'service-plugin-sources.jsonc': 'servicePlugins',
  'local-settings.jsonc': 'localSettings',
};

/** 从文件路径识别设置文档类型。 */
const kindFromPath = (path) => {
  const normalized = String(path || '')
    .replaceAll('\\', '/')
    .toLowerCase();
  if (!/(^|\/)editor-settings\//.test(normalized)) return undefined;
  return filenames[normalized.split('/').pop()];
};

/** 登记设置文档真实路径与种类的对应关系。 */
export const registerSettingsDocumentPath = (path, kind) =>
  managedPaths.set(settingsDocumentPathKey(path), kind);
/** 只有宿主实际打开的本机设置路径可以改变自动发送文档片段的行为。 */
export const isLocalSettingsFile = path => managedPaths.get(settingsDocumentPathKey(path)) === 'localSettings';
/** 优先按登记路径识别设置文档，未登记时按 editor-settings 目录和文件名推断。普通文件返回 undefined。 */
export const settingsDocumentKind = (path) =>
  managedPaths.get(settingsDocumentPathKey(path)) || kindFromPath(path);
