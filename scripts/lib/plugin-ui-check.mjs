import { parse } from '@babel/parser';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, relative } from 'node:path';
import { inspectUi, UI_MARK } from '../../shared/plugin-ui-policy.mjs';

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

/** 在 esbuild 转换 TSX、删除注释或消除死代码前验证每个项目源文件。依赖的打包结果由安装包校验复查。 */
export function pluginUiCheck(project, sdk, tokens) {
  return {
    name: 'mokidown-sdk-ui',
    /** 注册源码加载钩子，开发服务每次重建都重新读取当前工程的 SDK 声明。 */
    setup(build) {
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
              ...(loader.startsWith('ts') ? ['typescript'] : []),
              ...(loader.endsWith('x') ? ['jsx'] : []),
            ],
          });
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
    },
  };
}
