import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// memo 和 forwardRef 不改变公开组件的职责，注释应跟着组件本身。
/** 还原 React 包装内部的原始组件。 */
function unwrapComponent(node) {
  while (node && ts.isCallExpression(node)) {
    const fn = node.expression.getText();
    if (!/^(?:React\.)?(?:memo|forwardRef)$/.test(fn)) break;
    node = node.arguments[0];
  }
  return node;
}

/** 检查相邻注释是否含有中文说明。 */
function hasChineseComment(tree, statement) {
  const { text } = tree;
  const comments = ts.getLeadingCommentRanges(text, statement.getFullStart()) ?? [];
  let start = statement.getStart();
  for (const { pos, end } of comments.reverse()) {
    if (/\n\s*\n/.test(text.slice(end, start))) break;
    if (/\p{Script=Han}/u.test(text.slice(pos, end))) return true;
    start = pos;
  }
  return false;
}

// create 接收状态工厂。只看工厂返回对象的第一层，跳过 persist 的配置和 set 的内部回调。
/** 跟踪状态工厂直接暴露的操作。 */
function inspectStoreActions(tree, inspect) {
  const factories = new Map();
  const creators = new Set();
  const wrappers = new Set();
  for (const node of tree.statements) {
    if (ts.isVariableStatement(node)) {
      for (const item of node.declarationList.declarations)
        if (item.initializer) factories.set(item.name.getText(), item.initializer);
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      factories.set(node.name.text, node);
    } else if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      for (const item of bindings.elements) {
        const source = (item.propertyName ?? item.name).text;
        if (node.moduleSpecifier.text === 'zustand' && source === 'create')
          creators.add(item.name.text);
        if (node.moduleSpecifier.text === 'zustand/middleware' && source === 'persist')
          wrappers.add(item.name.text);
      }
    }
  }
  if (!creators.size) return;

  const seen = new Set();
  /** 收集返回对象顶层的方法与函数字段。 */
  function inspectObject(body) {
    while (body && ts.isParenthesizedExpression(body)) body = body.expression;
    if (!body || !ts.isObjectLiteralExpression(body) || seen.has(body)) return;
    seen.add(body);
    for (const prop of body.properties) {
      if (
        ts.isMethodDeclaration(prop) ||
        (prop.initializer && ts.isFunctionLike(prop.initializer))
      ) {
        inspect(prop, prop.name.getText());
      }
    }
  }

  /** 查找状态工厂和持久化包装调用。 */
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      creators.has(node.expression.text)
    ) {
      let initializer = node.arguments[0];
      if (
        initializer &&
        ts.isCallExpression(initializer) &&
        wrappers.has(initializer.expression.getText())
      )
        initializer = initializer.arguments[0];
      if (initializer && ts.isIdentifier(initializer))
        initializer = factories.get(initializer.text);
      const body = initializer?.body;
      if (body && ts.isBlock(body)) {
        for (const statement of body.statements)
          if (ts.isReturnStatement(statement)) inspectObject(statement.expression);
      } else inspectObject(body);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

/** 按声明位置检查公开函数、类和组件。二次导出、别名与默认导出共用原声明的注释。类成员逐项核对。 */
export function auditApiDocs(file, text) {
  if (file.endsWith('.rs')) return auditRustDocs(text);
  if (file.endsWith('.d.ts')) return auditSdkDocs(file, text);
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
  const names = new Set();
  for (const node of tree.statements) {
    if (ts.isExportAssignment(node)) {
      const wrapped = unwrapComponent(node.expression);
      if (wrapped && ts.isIdentifier(wrapped)) names.add(wrapped.text);
    }
    if (
      ts.isExportDeclaration(node) &&
      !node.moduleSpecifier &&
      node.exportClause &&
      ts.isNamedExports(node.exportClause)
    ) {
      for (const item of node.exportClause.elements)
        names.add((item.propertyName ?? item.name).text);
    }
  }

  const missing = [];
  let count = 0;
  /** 记录缺少说明的公开声明及行号。 */
  function inspect(node, name) {
    count++;
    if (hasChineseComment(tree, node)) return;
    const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
    missing.push({ line: line + 1, name });
  }
  for (const node of tree.statements) {
    const direct = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    /** 解析导出值并逐项核对类成员。 */
    function check(name, value) {
      if (!value || !(direct || names.has(name) || ts.isExportAssignment(node))) return;
      if (!(ts.isFunctionLike(value) || ts.isClassLike(value))) return;
      const label = name || 'default';
      inspect(node, label);
      if (!ts.isClassLike(value)) return;
      for (const member of value.members) {
        if (member.name && ts.isPrivateIdentifier(member.name)) continue;
        if (
          ts.isFunctionLike(member) ||
          (ts.isPropertyDeclaration(member) &&
            member.initializer &&
            ts.isFunctionLike(member.initializer))
        ) {
          inspect(member, label + '.' + (member.name?.getText() ?? 'constructor'));
        }
      }
    }

    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations)
        check(decl.name.getText(), unwrapComponent(decl.initializer));
    } else if (ts.isExportAssignment(node)) {
      check('default', unwrapComponent(node.expression));
    } else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
      check(node.name?.text, node);
    }
  }
  inspectStoreActions(tree, inspect);
  return { count, missing };
}

// Tauri 的命令可以是私有函数，仍通过 IPC 对前端公开。按 rustfmt 展开的属性写法
// 收集连续的文档注释和属性。普通实现注释、模块文档及空行前的说明不属于此命令。
/** 跨越属性核对 Rust 公开项与私有命令。 */
function auditRustDocs(text) {
  let count = 0;
  const missing = [];
  const lines = text.split(/\r?\n/);
  // serde 的长属性可能跨行。仅允许从 #[ 开始到末尾 ] 的内容夹在声明和文档之间。
  let inAttribute = false;
  const metadata = lines.map((line) => {
    if (/^\s*#\[/.test(line)) inAttribute = true;
    if (!inAttribute) return /^\s*\/\/\/(?!\/)/.test(line);
    if (/\]\s*$/.test(line)) inAttribute = false;
    return true;
  });
  const command = /^\s*#\[\s*(?:tauri::)?command\b/;
  const exported =
    /^\s*pub(?:\([^)]*\))?\s+(?:(?:async|const|unsafe)\s+)*(?:fn|type|struct|enum|trait)\s+(\w+)/;
  for (const [index, line] of lines.entries()) {
    const declaration = line.match(exported);
    if (!declaration && !command.test(line)) continue;
    let start = index;
    while (start && metadata[start - 1]) start--;
    // 一条 pub 命令只计一次。命令属性前后都允许声明文档。
    if (declaration && lines.slice(start, index).some((row) => command.test(row))) continue;
    let end = declaration ? index : index + 1;
    if (!declaration) {
      while (end < lines.length && metadata[end]) end++;
    }
    count++;
    const documented = lines
      .slice(start, end)
      .some((item) => /^\s*\/\/\/(?!\/).*\p{Script=Han}/u.test(item));
    if (!documented) {
      const name = declaration?.[1] ?? lines[end]?.match(/\bfn\s+(\w+)/)?.[1] ?? 'tauri::command';
      missing.push({ line: index + 1, name });
    }
  }
  return { count, missing };
}

/** SDK 的嵌套对象也会出现在编辑器补全中。逐个检查方法和重载，不能借用父接口的说明。 */
function auditSdkDocs(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const missing = [];
  let count = 0;
  /** 记录未写中文说明的 SDK 声明。 */
  function check(node, name) {
    count++;
    if (hasChineseComment(tree, node)) return;
    const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
    missing.push({ line: line + 1, name });
  }
  /** 递归核对嵌套签名和构造方法。 */
  function visit(node) {
    if (ts.isMethodSignature(node) || ts.isMethodDeclaration(node))
      check(node, node.name.getText());
    else if (ts.isConstructorDeclaration(node)) check(node, 'constructor');
    ts.forEachChild(node, visit);
  }
  for (const node of tree.statements) {
    if (!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) check(node, decl.name.getText());
    } else if (node.name) check(node, node.name.getText());
    ts.forEachChild(node, visit);
  }
  return { count, missing };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let count = 0;
  let errors = 0;
  const files = ['src', 'installer/src', 'notes-viewer/src', 'shared', 'scripts']
    .flatMap((dir) =>
      readdirSync(dir, { recursive: true }).map((file) => dir + '/' + file.replaceAll('\\', '/')),
    )
    .filter((name) => /\.[cm]?jsx?$/.test(name) && !/\.(test|spec)\./.test(name))
    .sort();
  // 只核对 SDK 发布入口和运行时，示例工程可以有各自的依赖和生成文件。
  for (const file of [
    ...files,
    ...['src-tauri/src', 'installer/src-tauri/src'].flatMap((dir) =>
      readdirSync(dir, { recursive: true })
        .filter((name) => name.endsWith('.rs'))
        .map((name) => dir + '/' + name.replaceAll('\\', '/')),
    ),
    ...JSON.parse(readFileSync('plugins/sdk/package.json', 'utf8'))
      .files.filter((file) => /\.(mjs|d\.ts)$/.test(file))
      .map((file) => 'plugins/sdk/' + file),
  ]) {
    const report = auditApiDocs(file, readFileSync(file, 'utf8'));
    count += report.count;
    errors += report.missing.length;
    for (const { line, name } of report.missing)
      console.error(file + ':' + line, name, '缺少相邻中文注释');
  }
  console.log('共检查 ' + count + ' 项公开声明，缺少中文注释 ' + errors + ' 项。');
  if (errors) process.exitCode = 1;
}
