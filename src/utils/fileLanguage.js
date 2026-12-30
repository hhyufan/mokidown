/** @file 按文件扩展名选择 Monaco 语言模式。 */

import extensionMap from '@/configs/file-extensions.json';
import useLspStore from '@store/useLspStore';
import usePluginContributions from '@store/usePluginContributions';

/**
 * 以文件名最后一段后缀的小写形式查找语言，依次查询已安装的语言服务、插件贡献和内置映射。
 * 映射应指向编辑器已注册的语言标识，以便加载对应分词器。
 * @param {string|null|undefined} fileName 文件名。没有点号的名称会整体参与匹配。
 * @returns {string} Monaco 语言标识，空名称或无匹配时使用 plaintext。
 */
export function getFileLanguage(fileName) {
  if (!fileName) return 'plaintext';
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const contributed = useLspStore.getState().installed.find((plugin) => plugin.manifest.extensions?.[ext]);
  if (contributed) return contributed.manifest.extensions[ext];
  const pluginLanguage = (usePluginContributions.getState().languages || []).find((lang) =>
    lang.extensions?.includes(ext),
  );
  if (pluginLanguage) return pluginLanguage.id;
  return extensionMap[ext] || 'plaintext';
}
