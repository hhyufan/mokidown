import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { readFileSync } from 'node:fs';
import { materialIconIndex } from './material-icon-index.mjs';

const theme = JSON.parse(
  readFileSync('node_modules/material-icon-theme/dist/material-icons.json', 'utf8'),
);

/** 运行图标索引生成逻辑并收集结果。 */
function render(command) {
  const plugin = materialIconIndex();
  plugin.configResolved({ root: process.cwd(), command, base: '/app/' });
  const id = plugin.resolveId('virtual:mokidown-material-icons');
  return plugin.load.call(
    {
      /** 记录构建插件依赖的监视路径。 */
      addWatchFile() {},
    },
    id,
  );
}

test('开发环境索引覆盖主题内每种图标且不为单个 SVG 导入模块', async () => {
  const source = render('serve');
  assert.doesNotMatch(source, /\bimport\s+\w+\s+from/);
  const module = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  );
  assert.deepEqual(module.fileNames, theme.fileNames);
  assert.deepEqual(module.fileExtensions, theme.fileExtensions);
  const urls = Object.fromEntries(
    Object.entries(theme.iconDefinitions).map(([icon, { iconPath }]) => [
      icon,
      '/app/node_modules/material-icon-theme/icons/' + basename(iconPath),
    ]),
  );
  assert.deepEqual(module.iconUrls, urls);
  const collapsed = new Map();
  const expanded = new Map();
  for (const [closed, open, names] of module.folders) {
    for (const name of names) {
      if (closed) collapsed.set(name, closed);
      if (open) expanded.set(name, open);
    }
  }
  assert.deepEqual(Object.fromEntries(collapsed), theme.folderNames);
  assert.deepEqual(Object.fromEntries(expanded), theme.folderNamesExpanded);
});

test('生产环境由 Vite 管理独立文件，保留克隆图标的真实路径', () => {
  const source = render('build');
  const urls = Array.from(source.matchAll(/from "([^"]+)";/g), (match) => match[1]);
  assert.deepEqual(
    urls,
    Object.values(theme.iconDefinitions).map(
      ({ iconPath }) =>
        '/node_modules/material-icon-theme/icons/' + basename(iconPath) + '?url&no-inline',
    ),
  );
});
