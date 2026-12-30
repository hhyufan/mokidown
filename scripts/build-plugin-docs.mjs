import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { collectApiReference } from './plugin-api-reference.mjs';
import { SDK_VERSION, PLUGIN_CAPABILITIES } from '../shared/plugin-api.mjs';
import { SDK_VERSION as clientVersion, ui } from '../plugins/sdk/index.mjs';

if (clientVersion !== SDK_VERSION) throw new Error('宿主与 SDK 版本不一致');
const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'docs/plugin-development');
const out = resolve(root, 'public/docs/plugins');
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
function renderMember({ path, label, signature, doc }) {
  return `<details class="api-member" data-member="${escape(path)}">
<summary><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg><code>${escape(label)}</code></summary>
<div class="api-description"><code>${escape(signature)}</code><p>${escape(doc)}</p></div>
</details>`;
}
// 每张卡片内的同一命名空间共用一段说明。sdk 直属成员没有父级说明。
function renderMethods(members) {
  const namespaces = Map.groupBy(members, (member) => member.namespace);
  return Array.from(namespaces, ([name, rows]) => {
    const note = name
      ? `<p class="api-namespace"><code>sdk.${escape(name)}</code> ${escape(rows[0].namespaceDoc)}</p>`
      : '';
    return `<div class="api-methods">${note}${rows.map(renderMember).join('')}</div>`;
  }).join('');
}
let html = await readFile(resolve(source, 'index.template.html'), 'utf8');
const navigation = [
  [
    '开始构建',
    [
      ['overview', '概览'],
      ['quickstart', '快速开始'],
      ['structure', '项目结构'],
      ['manifest', '清单与配置'],
    ],
  ],
  [
    '开发参考',
    [
      ['api', 'API 能力'],
      ['editor', '文档与选区'],
      ['ui', '编辑器注入'],
      ['components', '自定义视图'],
      ['styles', 'Markdown 样式'],
    ],
  ],
  [
    '交付与维护',
    [
      ['lifecycle', '生命周期'],
      ['distribution', '打包与分发'],
      ['troubleshooting', '排查问题'],
    ],
  ],
];
html = html.replace(
  '__NAVIGATION__',
  navigation
    .map(
      ([label, links]) =>
        `<div class="nav-group">${escape(label)}</div>${links.map(([id, title]) => `<a href="#${id}">${escape(title)}</a>`).join('')}`,
    )
    .join(''),
);
html = html.replace('__API_REFERENCE__', () =>
  Object.entries(PLUGIN_CAPABILITIES)
    .map(
      ([id, entry]) => `<article class="api-card" data-capability="${escape(id)}">
<div class="api-card-header"><h3>${escape(entry.title)}</h3><span class="permission">${escape(entry.permission || '无需额外权限')}</span></div>
<p>${escape(entry.description)}</p>
${renderMethods(reference.get(id))}</article>`,
    )
    .join(''),
);
// 文档直接复用 SDK 目录和经 TypeScript 校验的示例，避免手写副本过期。
const example = await readFile(resolve(root, 'plugins/sdk/examples/summary.ts'), 'utf8');
html = html.replace(
  '__UI_COMPONENTS__',
  ui.components.map((name) => `<code>${escape(name)}</code>`).join(''),
);
html = html.replace('__SUMMARY_EXAMPLE__', () => escape(example.trim()));
html = html.replaceAll('__SDK_VERSION__', SDK_VERSION);

// 开发模式直接读取 public。CI 在构建之前核对仓库里的成品，防止构建时自动生成掩盖遗漏。
// Windows 签出时可能转换换行符，文本比较忽略 CRLF 差异。图片和字体逐字节对比。
const check = process.argv.includes('--check');
const stale = [];
if (!check) await mkdir(out, { recursive: true });
async function publish(name, content) {
  const target = resolve(out, name);
  const current = await readFile(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const normalized = (value) => String(value).replaceAll('\r\n', '\n');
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

await publish('index.html', html);
for (const file of ['plugin-docs.css', 'plugin-docs.js']) {
  await publish(file, await readFile(resolve(source, file), 'utf8'));
}
await publish('sdk.d.ts', await readFile(resolve(root, 'plugins/sdk/index.d.ts'), 'utf8'));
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
