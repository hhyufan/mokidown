import ts from 'typescript';

/** 只认可标签之前的中文职责描述，排除文件头、任务标记和仅有参数的文档。 */
export function hasSummary(body) {
  const summary = body
    .replace(/^\s*\*\s?/gm, '')
    .split(/^\s*@/m)[0]
    .trim();
  return (
    (summary.match(/\p{Script=Han}/gu)?.length ?? 0) >= 4 &&
    !/^(?:TODO|FIXME|TBD|待补|待写|待定|占位|暂无|这里填写|(?:方法说明|函数说明|测试方法|这是一个方法)[。.]?$)/i.test(
      summary,
    )
  );
}

/** 从声明向前找到紧邻的 JSDoc，避免把上一个表达式的尾注当成新方法的说明。 */
function documented(text, node) {
  const start = node.getStart();
  const leading = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
  const inline = ts.isReturnStatement(node.parent)
    ? ts.getTrailingCommentRanges(text, node.getFullStart())
    : undefined;
  const comment = leading.at(-1) ?? inline?.at(-1);
  if (!comment || !text.startsWith('/**', comment.pos)) return false;
  if (!/^[ \t]*(?:\r?\n[ \t]*)?$/.test(text.slice(comment.end, start))) return false;
  return hasSummary(text.slice(comment.pos + 3, comment.end - 2));
}

/** 剥离类型断言、括号及只包装函数的 React 调用，注释统一放在绑定名称处。 */
function unwrap(value) {
  while (value) {
    if (
      ts.isParenthesizedExpression(value) ||
      ts.isAsExpression(value) ||
      ts.isSatisfiesExpression(value) ||
      ts.isTypeAssertionExpression(value) ||
      ts.isNonNullExpression(value)
    )
      value = value.expression;
    else if (
      ts.isCallExpression(value) &&
      /^(?:React\.)?(?:memo|forwardRef|useCallback)$/.test(value.expression.getText())
    )
      value = value.arguments[0];
    else break;
  }
  return value;
}

/** 逐个收集有名称的函数和成员。匿名回调由调用点解释，赋给属性或变量后按独立方法检查。 */
export function scriptMethods(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) {
    const diagnostic = tree.parseDiagnostics[0];
    const line = tree.getLineAndCharacterOfPosition(diagnostic.start).line + 1;
    throw new Error(
      `${file}:${line} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
    );
  }
  const entries = [];
  const seen = new Set();

  /** 一个函数可能同时有绑定名和内部名称，只在声明处报告一次。 */
  function record(node, fn, name) {
    if (seen.has(fn)) return;
    seen.add(fn);
    const start = node.getStart();
    const line = tree.getLineAndCharacterOfPosition(start).line + 1;
    entries.push({ name, start, line, documented: documented(text, node) });
  }

  /** 对命名声明与函数值分别定位。遍历函数体使局部方法也受约束。 */
  function visit(node) {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isGetAccessor(node) ||
      ts.isSetAccessor(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isConstructorDeclaration(node)
    ) {
      record(
        node,
        node,
        node.name?.getText() ?? (ts.isConstructorDeclaration(node) ? 'constructor' : 'default'),
      );
    } else if (
      ts.isVariableDeclaration(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isExportAssignment(node) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isExpressionStatement(node.parent))
    ) {
      const fn = unwrap(node.initializer ?? node.right ?? node.expression);
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        let anchor = node;
        if (
          ts.isVariableDeclaration(node) &&
          node.parent.declarations[0] === node &&
          ts.isVariableStatement(node.parent.parent)
        )
          anchor = node.parent.parent;
        if (ts.isBinaryExpression(node)) anchor = node.parent;
        record(anchor, fn, (node.name ?? node.left)?.getText() ?? 'default');
      }
    } else if (ts.isFunctionExpression(node) && node.name) {
      record(node, node, node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return entries;
}
