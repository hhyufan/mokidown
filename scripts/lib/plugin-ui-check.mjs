import { parse } from '@babel/parser';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { createUiValues } from '../../shared/plugin-ui-values.mjs';
import { inspectUi, UI_MARK, UI_DIRECTIVE } from '../../shared/plugin-ui-policy.mjs';

/** 为每条局部指令生成与源码位置及组件名绑定的稳定标记，保证在不同机器上打包摘要一致。 */
function markDefinition(node, ui, token) {
  const field = UI_MARK + ':' + JSON.stringify(token);
  if (ui.tag) return [ui.tag.name.end, ' ' + UI_MARK + '={' + JSON.stringify(token) + '}'];
  if (ui.obj?.type === 'ObjectExpression') return [ui.obj.start + 1, field + ','];
  if (node.type === 'CallExpression' && node.arguments.length === 1)
    return [node.arguments[0].end, ',{' + field + '}'];
  throw new Error(
    node.loc.start.line +
      ':' +
      (node.loc.start.column + 1) +
      ': 局部例外需要对象字面量属性，请将参数写成 { ...props }',
  );
}

/** 读取项目模块显式导出的绑定，保留原节点以便在声明所在文件中继续解析别名。 */
function moduleExports(file) {
  if (file.exports) return file.exports;
  const fields = new Map();
  file.exports = fields;
  for (const item of file.tree.body) {
    if (item.source && ['ExportAllDeclaration', 'ExportNamedDeclaration'].includes(item.type)) {
      const dependency = file.dependencies.get(item.source.value);
      if (!dependency) continue;
      const source = moduleExports(dependency);
      if (item.type === 'ExportAllDeclaration') {
        for (const [name, value] of source)
          if (name !== 'default' && !fields.has(name)) fields.set(name, value);
      } else {
        for (const spec of item.specifiers)
          fields.set(spec.exported.name, source.get(spec.local.name));
      }
      continue;
    }
    if (item.type === 'ExportDefaultDeclaration') fields.set('default', item.declaration);
    if (item.type !== 'ExportNamedDeclaration' || item.source) continue;
    for (const decl of item.declaration?.declarations ?? []) {
      if (decl.id.type === 'Identifier') fields.set(decl.id.name, decl.id);
    }
    for (const spec of item.specifiers) fields.set(spec.exported.name, spec.local);
  }
  return fields;
}

/** 使用 esbuild 实际解析的依赖关系串联本地模块，避免自行猜测 .js 到 .ts 的映射与项目路径别名。 */
function moduleValues(files, inputs) {
  const imports = new Map();
  for (const [path, input] of Object.entries(inputs)) {
    const file = files.get(resolve(path));
    if (!file) continue;
    file.dependencies = new Map(
      input.imports.map((item) => [item.original, files.get(resolve(item.path))]),
    );
  }
  for (const file of files.values()) {
    for (const item of file.tree.body) {
      if (item.type !== 'ImportDeclaration') continue;
      const dependency = file.dependencies.get(item.source.value);
      if (!dependency) continue;
      const fields = moduleExports(dependency);
      for (const spec of item.specifiers) {
        if (spec.type === 'ImportNamespaceSpecifier') {
          imports.set(spec, {
            type: 'ObjectExpression',
            properties: [...fields].map(([name, value]) => ({
              type: 'Property',
              key: { name },
              value,
            })),
          });
        } else imports.set(spec, fields.get(spec.imported?.name ?? 'default'));
      }
    }
  }
  return createUiValues(
    [...files.values()].map((file) => file.tree),
    imports,
  );
}

/** 保留转换前的 TSX 语法树，在依赖图完整后校验所有项目源文件，打包结果另由安装校验复查。 */
export function pluginUiCheck(project, sdk, tokens) {
  return {
    name: 'mokidown-sdk-ui',
    /** 注册源码加载钩子，开发服务每次重建都重新读取当前工程的 SDK 声明。 */
    setup(build) {
      const files = new Map();
      build.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async ({ path }) => {
        const filename = relative(project, path).replaceAll('\\', '/');
        if (
          path === sdk.runtime ||
          path === sdk.jsx ||
          filename.split('/').includes('node_modules') ||
          filename.startsWith('../')
        )
          return;
        const source = await readFile(path, 'utf8');
        const loader = extname(path).slice(1).replace(/^[cm]/, '');
        try {
          const file = parse(source, {
            sourceType: 'unambiguous',
            attachComment: false,
            plugins: [
              'estree',
              ...(loader.startsWith('ts') ? ['decorators-legacy', 'typescript'] : []),
              ...(loader.endsWith('x') ? ['jsx'] : []),
            ],
          });
          files.set(path, {
            filename,
            source,
            tree: file.program,
            comments: file.comments,
            dependencies: new Map(),
          });
          // 只有带局部指令的文件需要提前插入构建标记，所有定义仍参加最终校验。
          if (!source.includes(UI_DIRECTIVE)) return { contents: source, loader };
          const edits = [];
          inspectUi(file.program, source, file.comments, sdk.schema, (node, ui, label) => {
            const id = createHash('sha256')
              .update(filename + ':' + node.start)
              .digest('hex')
              .slice(0, 16);
            const token = label + ':' + id;
            edits.push(markDefinition(node, ui, token));
            tokens.add(token);
          });
          let contents = source;
          for (const [start, text] of edits.sort((a, b) => b[0] - a[0]))
            contents = contents.slice(0, start) + text + contents.slice(start);
          return { contents, loader };
        } catch (error) {
          return { errors: [{ text: filename + ':' + error.message }] };
        }
      });
      build.onEnd(({ errors, metafile }) => {
        if (errors.length) return;
        const values = moduleValues(files, metafile.inputs);
        for (const file of files.values()) {
          try {
            inspectUi(file.tree, file.source, file.comments, sdk.schema, undefined, values);
          } catch (error) {
            return { errors: [{ text: file.filename + ':' + error.message }] };
          }
        }
      });
    },
  };
}
