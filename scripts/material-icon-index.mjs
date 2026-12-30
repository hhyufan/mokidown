import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const moduleName = 'virtual:mokidown-material-icons';
const resolvedId = '\0' + moduleName;

/** 目录同义名共享一组开合图标。使用上游明确指定的展开图标，兼容 .clone.svg 等特殊命名。 */
function groupFolders(theme) {
  const groups = new Map();
  const names = new Set([
    ...Object.keys(theme.folderNames),
    ...Object.keys(theme.folderNamesExpanded),
  ]);
  for (const name of names) {
    const closed = theme.folderNames[name] ?? null;
    const open = theme.folderNamesExpanded[name] ?? null;
    const key = JSON.stringify([closed, open]);
    if (!groups.has(key)) groups.set(key, [closed, open, []]);
    groups.get(key)[2].push(name);
  }
  return [...groups.values()];
}

/**
 * 在 Vite 加载配置时注册图标索引。开发环境直接指向磁盘上的 SVG，避免每个图标
 * 都触发一次模块请求。构建时仍交由 Vite 生成带内容哈希的 URL，不内联整套 SVG。
 * 同一份索引同时用于文件、目录和 Vitest，映射来源始终是安装的主题版本。
 */
export function materialIconIndex() {
  let config;
  return {
    name: 'mokidown-material-icon-index',
    /** 保存构建器解析后的配置。 */
    configResolved(resolved) {
      config = resolved;
    },
    /** 识别图标索引虚拟模块。 */
    resolveId(id) {
      return id === moduleName ? resolvedId : null;
    },
    /** 生成文件图标的模块索引。 */
    load(id) {
      if (id !== resolvedId) return null;
      const manifest = resolve(
        config.root,
        'node_modules/material-icon-theme/dist/material-icons.json',
      );
      this.addWatchFile(manifest);
      const theme = JSON.parse(readFileSync(manifest, 'utf8'));
      const imports = [];
      const urls = [];
      for (const [icon, { iconPath }] of Object.entries(theme.iconDefinitions)) {
        const path = 'node_modules/material-icon-theme/icons/' + basename(iconPath);
        let value;
        if (config.command === 'build') {
          value = 'icon' + imports.length;
          imports.push(
            'import ' + value + ' from ' + JSON.stringify('/' + path + '?url&no-inline') + ';',
          );
        } else {
          value = JSON.stringify(config.base + path);
        }
        urls.push(JSON.stringify(icon) + ':' + value);
      }
      return [
        ...imports,
        'export const iconUrls = {' + urls.join(',') + '};',
        'export const fileNames = ' + JSON.stringify(theme.fileNames) + ';',
        'export const fileExtensions = ' + JSON.stringify(theme.fileExtensions) + ';',
        'export const folders = ' + JSON.stringify(groupFolders(theme)) + ';',
      ].join('\n');
    },
  };
}
