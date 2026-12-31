/** 遍历 Babel ESTree 源码和 Acorn 安装包的公共节点结构，跳过位置、类型声明和注释等元数据。 */
export function walk(node, parents, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parents);
  parents.push(node);
  for (const [name, child] of Object.entries(node)) {
    if (
      !child ||
      typeof child !== 'object' ||
      ['loc', 'comments', 'tokens', 'typeAnnotation'].includes(name)
    )
      continue;
    if (Array.isArray(child)) {
      for (const item of child) walk(item, parents, visit);
    } else walk(child, parents, visit);
  }
  parents.pop();
}

const maxStringLength = 1024 * 1024;
const functions = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const scopes = new Set([
  'Program',
  'BlockStatement',
  'CatchClause',
  'ForStatement',
  'ForOfStatement',
  'ForInStatement',
  'SwitchStatement',
]);
const wrappers = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'ChainExpression',
]);

/** 登记解构与参数中的局部名称，防止把内层同名形参解析成外层的常量。 */
function bind(scope, pattern, init) {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier':
      scope.names.set(pattern.name, init);
      break;
    case 'AssignmentPattern':
      bind(scope, pattern.left);
      break;
    case 'RestElement':
      bind(scope, pattern.argument);
      break;
    case 'ArrayPattern':
      for (const item of pattern.elements) bind(scope, item);
      break;
    case 'ObjectPattern':
      for (const item of pattern.properties) {
        if (item.type === 'RestElement') bind(scope, item.argument);
        else
          bind(
            scope,
            item.value,
            init && {
              type: 'MemberExpression',
              object: init,
              property: item.key,
              computed: item.computed,
            },
          );
      }
  }
}

/** 建立词法作用域索引。先收集整个文件的声明，再解析引用，以支持函数引用后置常量。 */
function indexBindings(trees, imports) {
  const locations = new WeakMap();
  const writes = [];
  for (const tree of trees)
    walk(tree, [], (node, parents) => {
      const parent = parents.at(-1);
      let scope = locations.get(parent);
      if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration')
        bind(scope, node.id);
      if (scopes.has(node.type) || functions.has(node.type)) {
        scope = {
          parent: scope,
          names: new Map(),
          hoist: functions.has(node.type) || node.type === 'Program',
        };
        if (node.type === 'FunctionExpression') bind(scope, node.id);
        for (const param of node.params ?? []) bind(scope, param);
        if (node.type === 'CatchClause') bind(scope, node.param);
      }
      locations.set(node, scope);
      if (node.type === 'ImportDeclaration') {
        for (const spec of node.specifiers) bind(scope, spec.local, imports.get(spec));
      }
      if (node.type === 'VariableDeclarator') {
        // esbuild 会将顶层 const 降为 var，安装时也要能追踪这类单次赋值。
        if (parent.kind === 'var') while (!scope.hoist) scope = scope.parent;
        bind(scope, node.id, node.init);
      }
      if (node.type === 'AssignmentExpression') writes.push(node.left);
      if (node.type === 'UpdateExpression') writes.push(node.argument);
    });
  /** 引用只匹配最近的同名声明。后续被重新赋值的变量交由运行时检查。 */
  function owner(id) {
    let scope = locations.get(id);
    while (scope && !scope.names.has(id.name)) scope = scope.parent;
    return scope?.names;
  }
  for (const target of writes) {
    if (target.type === 'Identifier') owner(target)?.set(target.name, undefined);
  }
  return owner;
}

/** 只解析静态引用和字面量，绝不在编辑器或构建进程执行插件代码。缓存同时截断循环引用。 */
export function createUiValues(trees, imports = new Map()) {
  const owner = indexBindings(trees, imports);
  const resolved = new WeakMap();
  const objects = new WeakMap();
  const strings = new WeakMap();

  /** 穿过类型断言、别名与静态成员访问，保留调用表达式等无法确定的节点。 */
  function resolve(node) {
    if (!node) return;
    if (resolved.has(node)) return resolved.get(node);
    resolved.set(node, undefined);
    let value = node;
    if (wrappers.has(node.type)) value = resolve(node.expression);
    if (node.type === 'Identifier' || node.type === 'JSXIdentifier')
      value = resolve(owner(node)?.get(node.name));
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      const target = node.callee.object;
      if (
        target.name === 'Object' &&
        !owner(target) &&
        ['freeze', 'seal'].includes(key(node.callee))
      )
        value = resolve(node.arguments[0]);
    }
    if (node.type === 'MemberExpression') {
      const field = entries(node.object).get(key(node));
      if (field) value = resolve(field);
    }
    resolved.set(node, value);
    return value;
  }

  /** 限制静态拼接的长度，避免多层重复引用在检查安装包时放大字符串。 */
  function literal(input) {
    const node = resolve(input);
    if (!node) return;
    if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
    if (strings.has(node)) return strings.get(node);
    strings.set(node, undefined);
    let value;
    if (node.type === 'TemplateLiteral') {
      value = node.quasis[0].value.cooked;
      if (value == null) return;
      for (const [i, expr] of node.expressions.entries()) {
        const part = literal(expr);
        if (part == null || value.length + part.length > maxStringLength) return;
        value += part + node.quasis[i + 1].value.cooked;
      }
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const left = literal(node.left),
        right = literal(node.right);
      if (left != null && right != null && left.length + right.length <= maxStringLength)
        value = left + right;
    }
    strings.set(node, value);
    return value;
  }

  /** 将计算属性、字符串键和普通成员名统一还原为声明中的字段名。 */
  function key(node) {
    const field = node.key ?? node.property;
    return (!node.computed && field?.name) || literal(field);
  }

  /** 按源码顺序合并嵌套展开项，保留同名字段最后一次赋值的表达式。 */
  function entries(input) {
    const node = resolve(input);
    if (!node) return new Map();
    if (objects.has(node)) return objects.get(node);
    const fields = new Map();
    objects.set(node, fields);
    // 不预测运行时选中的分支，任一分支可能展开的属性都需要符合 SDK。
    if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') {
      const branches =
        node.type === 'ConditionalExpression'
          ? [node.consequent, node.alternate]
          : node.operator === '&&'
            ? [node.right]
            : [node.left, node.right];
      for (const branch of branches) {
        for (const [name, item] of entries(branch)) fields.set(name, item);
      }
    }
    if (node.type !== 'ObjectExpression') return fields;
    for (const prop of node.properties) {
      if (prop.type === 'SpreadElement') {
        for (const [name, item] of entries(prop.argument)) fields.set(name, item);
      } else {
        const name = key(prop);
        if (name) fields.set(name, prop.value);
      }
    }
    return fields;
  }
  return { key, literal, entries, resolve };
}
