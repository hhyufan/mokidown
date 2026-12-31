import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { format } from 'prettier';
import { scriptSource } from '../create-plugin.mjs';

/** 从实际模板读取教程里的文件。JSX 与 CLI 共用同一条去类型和导入路径转换流程。 */
export async function projectSources() {
  const root = resolve(import.meta.dirname, '../../plugins');
  const entries = {
    ENTRY: '_nest/src/index.ts',
    CONTROLLER: '_nest/src/controllers/summary.ts',
    DI_VIEW: '_nest/src/views/summary.tsx',
    STATS: '_nest/src/services/stats.service.ts',
    JS_ENTRY: '_template/src/index.ts',
    JS_VIEW: '_template/src/views/summary.tsx',
    JS_PREVIEW: '_template/src/features/preview.tsx',
    JS_STATUS: '_template/src/features/status.ts',
    JS_STATS: '_template/src/services/stats.ts',
  };
  const sources = {};
  for (const [key, path] of Object.entries(entries))
    sources[key] = await scriptSource(resolve(root, path), key.startsWith('JS_'));
  for (const [key, folder] of [
    ['MANIFEST', '_nest'],
    ['JS_MANIFEST', '_template'],
  ]) {
    const data = JSON.parse(await readFile(resolve(root, folder, 'manifest.json'), 'utf8'));
    data.id = 'local.studio';
    if (key === 'JS_MANIFEST') data.entry = 'src/index.js';
    sources[key] = JSON.stringify(data, null, 2);
  }
  return sources;
}

/** 把独立示例的服务移入 providers，命令、订阅、视图移入 features，保持原有顺序。 */
async function moduleEntry(source, filename) {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  const entry = file.statements.find(ts.isExportAssignment)?.expression;
  if (!entry || !ts.isCallExpression(entry) || entry.expression.getText(file) !== 'plugin')
    throw new Error('独立示例缺少 plugin 默认导出：' + filename);
  const services = new Set();
  for (const node of file.statements) {
    if (!ts.isVariableStatement(node)) continue;
    for (const item of node.declarationList.declarations) {
      if (
        item.initializer &&
        ts.isCallExpression(item.initializer) &&
        item.initializer.expression.getText(file) === 'service'
      )
        services.add(item.name.getText(file));
    }
  }
  const args = entry.arguments.map((arg) => arg.getText(file));
  const features = args.filter((arg) => !services.has(arg));
  const providers = args.filter((arg) => services.has(arg));
  const header = source
    .slice(0, entry.parent.getStart(file))
    .replace(/\bplugin\b/, 'Module, nestPlugin');
  const module =
    header +
    '@Module({' +
    (providers.length ? 'providers:[' + providers.join(',') + '],' : '') +
    'features:[' +
    features.join(',') +
    ']})\nclass AppModule {}\nexport default nestPlugin(AppModule)';
  return format(module, { parser: 'typescript', singleQuote: true, printWidth: 90 });
}

/** 为独立入口建立两份可复制代码。短片段沿用上下文，只切换文件后缀和类型语法。 */
export async function expandSources(document) {
  for (const pre of document.querySelectorAll('pre[data-file^="src/"]')) {
    if (pre.closest('[data-arch]')) continue;
    const path = pre.dataset.file;
    if (!/\.(tsx?|mjs)$/.test(path)) continue;
    const js = pre.cloneNode(true);
    const source = pre.textContent.trim();
    const jsx = path.endsWith('tsx');
    const entry = /export default plugin\(/.test(source);
    pre.dataset.arch = 'di';
    pre.dataset.file = path.replace(/\.mjs$/, '.ts');
    js.dataset.arch = 'js';
    js.dataset.file = path.replace(/\.(mjs|ts)/, '.js');
    js.dataset.lang = jsx ? 'jsx' : 'javascript';
    if (entry) {
      pre.textContent = await moduleEntry(source, pre.dataset.file);
      js.textContent = ts.transpileModule(source, {
        fileName: pre.dataset.file,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.Preserve,
        },
      }).outputText;
      js.textContent = await format(js.textContent, {
        parser: 'babel',
        singleQuote: true,
        printWidth: 90,
      });
    }
    pre.after(js);
  }
}
