import { readFile, readdir } from 'node:fs/promises';
import { staticBundleSizes } from './bundle-dependencies.mjs';
import { fileURLToPath } from 'node:url';
import { basename, join } from 'node:path';

const assetsDir = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const html = await readFile(fileURLToPath(new URL('../dist/index.html', import.meta.url)), 'utf8');
const match = html.match(/<script[^>]+src="\/?assets\/([^"]+\.js)"/);
if (!match) throw new Error('Could not resolve the JavaScript entry from dist/index.html');
const entry = match[1];
const modules = await staticBundleSizes(join(assetsDir, entry), readFile);
const size = modules.get(join(assetsDir, entry));
const budget = 700 * 1024;
if (size > budget) {
  throw new Error(`Entry bundle ${entry} is ${(size / 1024).toFixed(1)} KiB; budget is 700 KiB`);
}
console.log(`Entry bundle budget passed: ${(size / 1024).toFixed(1)} KiB / 700 KiB`);

// 单独检查所有静态依赖，防止把大模块拆到另一个文件后仍在启动时同步载入。
const total = [...modules.values()].reduce((sum, bytes) => sum + bytes, 0);
const limitKiB = 512;
if (total > limitKiB * 1024) {
  const details = [...modules].map(([file, bytes]) => `${file}  ${bytes} B`).join('\n');
  throw new Error(
    `入口静态依赖合计 ${(total / 1024).toFixed(1)} KiB，超过 ${limitKiB} KiB\n${details}`,
  );
}
console.log(
  `入口及静态依赖共 ${modules.size} 个模块，${(total / 1024).toFixed(1)} KiB / ${limitKiB} KiB`,
);

// 首屏编辑器由运行时分派，App 和会话恢复并行导入。只统计 index 会遗漏三者的依赖。
// 以打包文件名发现启动入口，改名时显式更新此清单，避免漏算。
const files = await readdir(assetsDir);
/** 从引用路径定位构建分块。 */
function resolveChunk(name) {
  const matches = files.filter((file) => file.startsWith(name + '-') && file.endsWith('.js'));
  if (matches.length !== 1) throw new Error('未能唯一确定桌面启动模块 ' + name);
  return join(assetsDir, matches[0]);
}
const boot = [join(assetsDir, entry), ...['mainEditor', 'App', 'editorSession'].map(resolveChunk)];
const startup = await staticBundleSizes(boot, readFile);
const startupKiB = [...startup.values()].reduce((sum, bytes) => sum + bytes, 0) / 1024;
const startupLimit = 1900;
if (startupKiB > startupLimit) {
  const details = [...startup]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([file, bytes]) => file + '  ' + bytes + ' B')
    .join('\n');
  throw new Error(
    '桌面启动模块及静态依赖共 ' +
      startupKiB.toFixed(1) +
      ' KiB，超过 ' +
      startupLimit +
      ' KiB\n' +
      details,
  );
}
console.log(
  '桌面启动模块及静态依赖共 ' +
    startup.size +
    ' 个模块，' +
    startupKiB.toFixed(1) +
    ' KiB / ' +
    startupLimit +
    ' KiB',
);

// 恢复 Markdown 会话时还会动态导入所见即所得编辑器。它的静态依赖同样计入首屏，
// 防止 KaTeX 与分栏渲染器合并，或仅供只读代码块使用的 Prism 再次被提前引入。
const rendered = await staticBundleSizes(
  [...boot, resolveChunk('MilkdownMarkdownEditor')],
  readFile,
);
const renderedKiB = [...rendered.values()].reduce((sum, bytes) => sum + bytes, 0) / 1024;
const renderedLimit = 3400;
const extra = [...rendered.keys()].filter((file) =>
  /^(?:markdown-vendor|prism-|MarkdownPreview-|milkdownReadOnlyCodeBlocks-)/.test(basename(file)),
);
if (extra.length) throw new Error('富文本启动意外引入预览专用模块\n' + extra.join('\n'));
if (renderedKiB > renderedLimit) {
  throw new Error(
    '富文本首屏脚本共 ' + renderedKiB.toFixed(1) + ' KiB，超过 ' + renderedLimit + ' KiB',
  );
}
console.log(
  '富文本启动模块及静态依赖共 ' +
    rendered.size +
    ' 个模块，' +
    renderedKiB.toFixed(1) +
    ' KiB / ' +
    renderedLimit +
    ' KiB',
);
