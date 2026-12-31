import { NAMED_COLORS } from '../src/utils/color.js';
import { publishPages } from './plugin-docs-pages.mjs';
import { blockGuides } from '../docs/plugin-development/block-guides.js';
import { publishGallery } from './plugin-docs-components.mjs';
import { build } from 'esbuild';
import { compile } from 'sass-embedded';
import { createHash } from 'node:crypto';
import { PLUGIN_API_VERSION } from '../shared/plugin-package.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { collectApiReference } from './plugin-api-reference.mjs';
import { SDK_VERSION, PLUGIN_CAPABILITIES } from '../shared/plugin-api.mjs';
import { SDK_VERSION as clientVersion, ui } from '../plugins/sdk/index.mjs';

if (Object.keys(ui.palette).sort().join() !== Object.keys(NAMED_COLORS).sort().join()) {
  throw new Error('请将宿主新增的颜色名同步到 SDK，色值仅由宿主保存');
}
if (clientVersion !== SDK_VERSION) throw new Error('宿主与 SDK 版本不一致');
const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'docs/plugin-development');
const out = resolve(root, 'public/docs/plugins');
/** 转义写入文档页面的特殊字符。 */
const escape = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
// 按发布的类型声明生成可检索的简写和完整签名，说明中的示例也只作为文字插入。
const reference = collectApiReference(
  await readFile(resolve(root, 'plugins/sdk/index.d.ts'), 'utf8'),
);
const overloads = new Map();
/** 渲染单个接口成员的签名与说明。 */
function renderMember({ path, label, signature, doc }) {
  const count = (overloads.get(path) ?? 0) + 1;
  overloads.set(path, count);
  const anchor = 'api-' + escape(path) + (count === 1 ? '' : '-' + count);
  return `<details class="api-member" data-member="${escape(path)}" id="${anchor}">
<summary><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg><code>${escape(label)}</code></summary>
<div class="api-description"><div class="api-signature"><code>${escape(signature)}</code></div><p>${escape(doc)}</p></div>
</details>`;
}
// 每张卡片内的同一命名空间共用一段说明。sdk 直属成员没有父级说明。
/** 按分组输出方法参考。 */
function renderMethods(members) {
  const namespaces = Map.groupBy(members, (member) => member.namespace);
  return Array.from(namespaces, ([name, rows]) => {
    const note = name
      ? `<p class="api-namespace"><code>sdk.${escape(name)}</code> ${escape(rows[0].namespaceDoc)}</p>`
      : '';
    return `<div class="api-methods">${note}${rows.map(renderMember).join('')}</div>`;
  }).join('');
}
// 每一项可发现能力都必须有使用章节，新增接口时缺页直接让文档构建失败。
const tutorials = {
  'ui.filePresentation': 'presentation',
  'editor.documents': 'editor',
  'editor.inlineCompletion': 'inline-completion',
  'editor.selection': 'editor',
  'editor.edit': 'editor',
  'editor.diff': 'integrations',
  'markdown.syntax': 'syntax',
  'languages.register': 'drawing',
  'ui.customEditors': 'file-view',
  'clipboard.write': 'integrations',
  'workspace.files': 'resources',
  'workspace.moves': 'resources',
  'workspace.write': 'resources',
  'storage.manage': 'resources',
  'network.request': 'resources',
  'commands.register': 'commands',
  'ui.slots': 'locations',
  'ui.status': 'integrations',
  'ui.files': 'presentation',
  'ui.notifications': 'commands',
  'styles.markdown': 'styles',
  'host.theme': 'drawing',
  'configuration.read': 'resources',
};
for (const id of Object.keys(PLUGIN_CAPABILITIES)) {
  if (!Object.hasOwn(tutorials, id)) throw new Error('缺少能力教程 ' + id);
}
const apiReference = Object.entries(PLUGIN_CAPABILITIES)
  .map(
    ([
      id,
      entry,
    ]) => `<article class="api-card" data-capability="${escape(id)}" id="cap-${escape(id)}">
<div class="api-card-header"><h3>${escape(entry.title)}</h3><span class="permission">${escape(entry.permission || '无需额外权限')}</span></div>
<p>${escape(entry.description)} <a href="./${tutorials[id]}.html">查看用法与示例</a></p>
${renderMethods(reference.get(id))}</article>`,
  )
  .join('');
// 文档直接复用 SDK 目录和经 TypeScript 校验的示例，避免手写副本过期。
const blocks = blockGuides
  .map(
    ([title, description, block]) =>
      `<h3 id="block-${block.type}">${escape(title)} · ${block.type}</h3><p>${escape(description)}</p>
    <pre data-file="PluginUiBlock" data-lang="json">${escape(JSON.stringify(block, null, 2))}</pre>`,
  )
  .join('');
const example = await readFile(resolve(root, 'plugins/sdk/examples/summary.tsx'), 'utf8');
// 开发模式直接读取 public。CI 在构建之前核对仓库里的成品，防止构建时自动生成掩盖遗漏。
// Windows 签出时可能转换换行符，文本比较忽略 CRLF 差异。图片和字体逐字节对比。
const check = process.argv.includes('--check');
const stale = [];
const versions = new Map();
/** 统一生成内容的文本格式。 */
const normalized = (value) => String(value).replaceAll('\r\n', '\n');
if (!check) await mkdir(out, { recursive: true });
/** 将文档写入发布目录。 */
async function publish(name, content) {
  if (/\.(js|css)$/.test(name))
    versions.set(name, createHash('sha256').update(normalized(content)).digest('hex').slice(0, 12));
  const target = resolve(out, name);
  const current = await readFile(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (
    current &&
    (Buffer.isBuffer(content)
      ? current.equals(content)
      : normalized(current) === normalized(content))
  )
    return;
  if (check) stale.push(name);
  else await writeFile(target, content);
}

const pkg = JSON.parse(await readFile(resolve(root, 'plugins/sdk/package.json'), 'utf8'));
if (pkg.version !== SDK_VERSION) throw new Error('SDK 包版本与客户端不一致');
const bundle = await build({
  stdin: {
    contents: "export * from './index.mjs'; export * from './jsx-runtime.mjs';",
    resolveDir: resolve(root, 'plugins/sdk'),
  },
  absWorkingDir: root,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  bundle: true,
  metafile: true,
  write: false,
});
await publish('sdk.mjs', bundle.outputFiles[0].text);
const catalog = {
  name: pkg.name,
  version: SDK_VERSION,
  apiVersion: PLUGIN_API_VERSION,
  module: './sdk.mjs',
  types: './sdk.d.ts',
  jsxTypes: './jsx-runtime.d.ts',
  exports: Object.values(bundle.metafile.outputs)[0].exports,
  components: ui.components,
  capabilities: Object.entries(PLUGIN_CAPABILITIES).map(([id, details]) => ({
    id,
    ...details,
    methods: reference.get(id).map(({ path, signature, doc }) => ({ path, signature, doc })),
  })),
};
await publish('sdk.json', JSON.stringify(catalog, null, 2) + '\n');
// 索引需要先遍历全部章节。等搜索脚本、样式和组件全部生成后，再写入引用它们的页面。
const pages = new Map();
await publishPages({
  root,
  source,
  /** 按构建模式核对或写入产物。 */
  publish: (name, data) => (name.endsWith('.html') ? pages.set(name, data) : publish(name, data)),
  escape,
  rendered: {
    API_REFERENCE: apiReference,
    BLOCK_GUIDES: blocks,
    SUMMARY_EXAMPLE: escape(example.trim()),
  },
});

// 将编译器和真实 SDK 打入隔离 Worker，站点和编辑器无需远程脚本。
const runner = (
  await build({
    entryPoints: [resolve(source, 'example-worker.js')],
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    bundle: true,
    minify: true,
    write: false,
  })
).outputFiles[0].text.replace(/^[ \t]+$/gm, '');
await publish('example-worker.js', runner);
await publishGallery({
  root,
  source,
  publish,
  runner: './example-worker.js?v=' + versions.get('example-worker.js'),
});
const sharedStyles = compile(resolve(source, 'shared.scss')).css;
await publish(
  'plugin-docs.css',
  sharedStyles + '\n' + (await readFile(resolve(source, 'plugin-docs.css'), 'utf8')),
);
// 桌面 WebView 和官网都会缓存静态文件，模板改版时不能复用旧的布局样式。
for (const [name, html] of pages) {
  const versioned = html.replace(/(?:href|src)="\.\/([\w-]+\.(?:css|js))"/g, (attr, file) => {
    if (!versions.has(file)) throw new Error('缺少文档资源 ' + file);
    return attr.slice(0, -1) + '?v=' + versions.get(file) + '"';
  });
  await publish(name, versioned);
}
await publish('sdk.d.ts', await readFile(resolve(root, 'plugins/sdk/index.d.ts'), 'utf8'));
await publish(
  'jsx-runtime.d.ts',
  (await readFile(resolve(root, 'plugins/sdk/jsx-runtime.d.ts'), 'utf8')).replace(
    "from '@mokidown/sdk'",
    "from './sdk.js'",
  ),
);
await publish('brand.webp', await readFile(resolve(source, 'brand.webp')));
for (const font of [
  'Poppins-Regular.woff2',
  'Poppins-SemiBold.woff2',
  'SourceHanSansSC-Regular.woff2',
  'JetBrainsMono-VariableFont_wght.woff2',
]) {
  await publish(font, await readFile(resolve(root, 'src/assets/font', font)));
}
if (stale.length) {
  throw new Error(`插件文档缺失或过期（${stale.join('、')}），请执行 npm run plugin:docs`);
}
console.log(`SDK ${SDK_VERSION} 插件文档已${check ? '核对' : '生成'}，共 ${reference.size} 组能力`);
