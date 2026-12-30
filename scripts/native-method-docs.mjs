import { fileURLToPath } from 'node:url';
import treeSitter from '@vscode/tree-sitter-wasm';
import { hasSummary } from './method-docs.mjs';

await treeSitter.Parser.init();
const rust = new treeSitter.Parser();
rust.setLanguage(
  await treeSitter.Language.load(
    fileURLToPath(import.meta.resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm')),
  ),
);

/** 逐项检查 Rust 函数、嵌套实现和 trait 签名。外部库的符号声明由库维护。 */
export function rustMethods(text) {
  const tree = rust.parse(text);
  try {
    if (tree.rootNode.hasError) throw new Error('Rust 解析失败，请检查语法或更新解析器');
    const entries = [];
    for (const node of tree.rootNode.descendantsOfType([
      'function_item',
      'function_signature_item',
    ])) {
      if (node.parent.parent?.type === 'foreign_mod_item') continue;
      let start = node.startIndex;
      let line = node.startPosition.row + 1;
      const comments = [];
      let boundary = start;
      for (let prev = node.previousNamedSibling; prev; prev = prev.previousNamedSibling) {
        if (prev.type !== 'attribute_item' && !prev.childForFieldName('doc')) break;
        // 行注释的语法节点可能包含换行，计算空行时从去除行尾后的实际位置开始。
        const end = prev.startIndex + prev.text.trimEnd().length;
        if (/\n\s*\n/.test(text.slice(end, boundary))) break;
        boundary = prev.startIndex;
        if (prev.type === 'attribute_item') {
          start = prev.startIndex;
          line = prev.startPosition.row + 1;
        } else if (prev.childForFieldName('outer') && prev.childForFieldName('doc')) {
          comments.unshift(prev.childForFieldName('doc').text);
        } else break;
      }
      entries.push({
        name: node.childForFieldName('name').text,
        start,
        line,
        documented: hasSummary(comments.join('\n')),
      });
    }
    return entries;
  } finally {
    tree.delete();
  }
}

/** 按项目的独占行格式检查 Kotlin 函数和 PowerShell 命令，保留行号并忽略字符串和注释中的示例。 */
export function bridgeMethods(file, text) {
  const ps = file.endsWith('.ps1');
  const methods = [];
  const strings = ps
    ? /<#[\s\S]*?#>|#[^\n]*|@"[\s\S]*?\n"@|@'[\s\S]*?\n'@|"[^"\n]*"|'[^'\n]*'/g
    : /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"/g;
  const code = text.replace(strings, (token) => token.replace(/[^\n]/g, ' '));
  const pattern = ps
    ? /^[ \t]*function[ \t]+([\w-]+)/gim
    : /^[ \t]*(?:\w+[ \t]+)*fun\s+(?:<[^>]+>\s*)?(?:[\w?.<>]+\.)?(\w+|`[^`]+`)\s*\(/gm;
  for (const match of code.matchAll(pattern)) {
    const prefix = text.slice(0, match.index);
    const before = ps
      ? prefix
      : prefix.replace(/(?:[ \t]*@[\w.]+(?:\([^\n]*\))?[ \t]*\r?\n)+$/, '');
    const open = ps ? '<#' : '/**';
    const close = ps ? '#>' : '*/';
    const doc = before.slice(before.lastIndexOf(open));
    const start = before.length + match[0].length - match[0].trimStart().length;
    const documented =
      doc.startsWith(open) &&
      doc.indexOf(close) === doc.trimEnd().length - 2 &&
      !/\n\s*\n$/.test(doc) &&
      hasSummary(doc.slice(open.length, doc.indexOf(close)));
    methods.push({
      name: match[1],
      start,
      line: text.slice(0, start).split('\n').length,
      documented,
    });
  }
  return methods;
}
