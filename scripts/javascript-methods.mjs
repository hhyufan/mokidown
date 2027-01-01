import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const id = 'virtual:mokidown-javascript-methods';
const builtins = new Set([
  'String',
  'Array',
  'Number',
  'Boolean',
  'BigInt',
  'Symbol',
  'Object',
  'Function',
  'RegExp',
  'Date',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Promise',
  'ArrayBuffer',
  'DataView',
  'Math',
  'JSON',
  'Reflect',
]);

/** 只在构建端解析项目随附的标准库。每种接收类型取一个代表签名，避免打包编译器和 DOM 同名成员。 */
function indexMethods(watch) {
  const require = createRequire(import.meta.url);
  const ts = require('typescript');
  const dir = dirname(require.resolve('typescript'));
  const methods = Object.create(null);
  const files = readdirSync(dir).filter((file) => /^lib\.es\d+(\..+)?\.d\.ts$/.test(file));
  for (const file of files.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const path = join(dir, file);
    watch(path);
    const source = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
    for (const decl of source.statements) {
      if (!ts.isInterfaceDeclaration(decl)) continue;
      const receiver = decl.name.text.replace(/Constructor$/, '');
      if (!builtins.has(receiver)) continue;
      const isStatic = receiver !== decl.name.text || ['Math', 'JSON'].includes(receiver);
      for (const member of decl.members) {
        if (!ts.isMethodSignature(member) || !ts.isIdentifier(member.name)) continue;
        const group = (methods[member.name.text] ??= []);
        if (group.some((entry) => entry.receiver === receiver && entry.isStatic === isStatic))
          continue;
        const comment = member.jsDoc?.[0]?.comment;
        const docs = (ts.getTextOfJSDocComment(comment) || '').replace(/\s+/g, ' ').trim();
        const signature =
          receiver + '.' + member.getText(source).replace(/\s+/g, ' ').replace(/;$/, '');
        group.push({ receiver, isStatic, signature, docs });
      }
    }
  }
  return methods;
}

/** 延迟生成独立的标准库参考模块，仅在脚本语言服务无法推断成员时加载。 */
export function javascriptMethods() {
  return {
    name: 'mokidown-javascript-methods',
    /** 解析标准库索引的虚拟模块。 */
    resolveId(source) {
      return source === id ? '\0' + id : null;
    },
    /** 输出可按方法名检索的纯数据，不在 WebView 中解析声明文件。 */
    load(source) {
      if (source !== '\0' + id) return null;
      return 'export default ' + JSON.stringify(indexMethods((file) => this.addWatchFile(file)));
    },
  };
}
