import { parse } from 'acorn';
import hostSchema from '../plugins/sdk/ui-schema.json' with { type: 'json' };

export const UI_DIRECTIVE = '@mokidown-allow-custom-ui';
export const UI_MARK = '__mokidownUi';
const grants = new WeakMap();
// 热重载会反复轮询同一份包。保留最近一份已校验脚本，避免每次都在主线程解析。
let lastVerified;

/** 缺省开启检查，禁止把字符串、空值或数字误当作关闭开关。 */
export function strictSdkUI(manifest) {
  if (Object.hasOwn(manifest, 'strictSdkUI') && typeof manifest.strictSdkUI !== 'boolean')
    throw new Error('manifest.json: strictSdkUI 必须是布尔值 true 或 false');
  return manifest.strictSdkUI !== false;
}

/** 统一编译期、安装期及消息边界的报错和解决方法。 */
export function uiError(reason) {
  return (
    'SDK_UI_UNDEFINED: ' +
    reason +
    '。请使用当前 SDK 的界面定义，或在该定义上一行写 // ' +
    UI_DIRECTIVE +
    '，也可在 manifest.json 顶层设置 "strictSdkUI": false'
  );
}

/** 按声明检查宿主节点。子节点独立判断，父组件的例外不会扩大到整棵树。 */
function violation(schema, type, component, fields, props) {
  if (!Object.hasOwn(schema.blocks, type)) return '未知界面块 ' + type;
  if (type === 'component') {
    if (component != null && !schema.components.includes(component)) return '未知组件 ' + component;
    const prop = props.find(
      (name) => name !== UI_MARK && name !== 'children' && !schema.props.includes(name),
    );
    if (prop) return (component ?? '组件') + ' 未声明属性 ' + prop;
  }
  const extra = fields.find(
    (name) => name !== UI_MARK && !schema.blocks[type].fields.includes(name),
  );
  if (extra) return type + ' 未声明字段 ' + extra;
}

/** 只识别注册给隔离视图的自定义样式，不查找普通文本、示例代码或 SDK 的 Markdown 样式表。 */
function styledHtml(html) {
  return (
    typeof html === 'string' &&
    /<(?:style\b|link\b[^>]*\bstylesheet\b|[a-z][^>]*\s(?:style|class)\s*=)/i.test(html)
  );
}

/** 提取语法树中确定的字符串，动态表达式留到宿主收到实际模型时验证。 */
function literal(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length)
    return node.quasis[0].value.cooked;
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = literal(node.left),
      right = literal(node.right);
    if (left != null && right != null) return left + right;
  }
}

/** 获取对象属性或成员名，兼容引号、方括号及静态模板字面量。 */
function key(node) {
  const field = node.key ?? node.property;
  return (!node.computed && field?.name) || literal(field);
}

/** 展开能静态确定的对象展开项，不执行插件表达式。 */
function entries(node) {
  const map = new Map();
  for (const prop of node?.properties ?? []) {
    if (prop.type === 'SpreadElement') {
      for (const [name, item] of entries(prop.argument)) map.set(name, item);
    } else if (key(prop)) map.set(key(prop), prop.value);
  }
  return map;
}

/** 只沿直接的表达式、赋值或返回语句回溯注释位置，不跨越父组件、兄弟声明或函数体。 */
function annotated(node, parents, source, comments) {
  let target = node;
  for (let i = parents.length - 1; i >= 0; i--) {
    const parent = parents[i];
    if (
      parent.init === target ||
      (parent.type === 'CallExpression' &&
        parent.arguments[0] === target &&
        parent.callee.type === 'MemberExpression' &&
        key(parent.callee) === 'register') ||
      (parent.type === 'AwaitExpression' && parent.argument === target) ||
      parent.expression === target ||
      parent.type === 'ReturnStatement' ||
      (parent.type === 'BlockStatement' &&
        parent.body.length === 1 &&
        target.type === 'ReturnStatement') ||
      (parent.type === 'FunctionDeclaration' && parent.body === target) ||
      (parent.type === 'VariableDeclaration' && parent.declarations.length === 1) ||
      parent.type === 'ExportNamedDeclaration' ||
      parent.type === 'ExportDefaultDeclaration' ||
      (parent.type === 'ArrowFunctionExpression' && parent.body === target)
    )
      target = parent;
    else break;
  }
  return [node, target].some((candidate) => {
    const start = candidate.loc.start.line;
    const comment = comments.get(start - 1);
    if (!comment || comment.end > candidate.start) return false;
    const prefix = source.slice(source.lastIndexOf('\n', comment.start - 1) + 1, comment.start);
    if (!/^\s*\{?\s*$/.test(prefix)) return false;
    const gap = source.slice(comment.end, candidate.start);
    return /^\s*\}?\s*$/.test(gap);
  });
}

/** 识别界面块数组和视图 render 的直接返回值，避免把业务对象的 type 误判为 UI。 */
function isViewPosition(parents, schema) {
  for (let i = parents.length - 1; i >= 0; i--) {
    const p = parents[i];
    if (
      p.type === 'CallExpression' &&
      p.callee.type === 'MemberExpression' &&
      key(p.callee) === 'push' &&
      p.callee.object.name === 'blocks'
    )
      return true;
    if (
      p.type === 'VariableDeclarator' &&
      p.id?.name === 'blocks' &&
      parents[i + 1]?.type === 'ArrayExpression'
    )
      return true;
    if (p.type === 'Property') {
      const name = key(p);
      if (name === 'blocks' || name === 'render' || name === 'trailing') return true;
      const type = literal(entries(parents[i - 1]).get('type'));
      return Object.hasOwn(schema.blocks, type) && schema.blocks[type].children.includes(name);
    }
    if (
      ![
        'ArrayExpression',
        'ReturnStatement',
        'BlockStatement',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ConditionalExpression',
        'TSAsExpression',
        'TSSatisfiesExpression',
      ].includes(p.type)
    )
      break;
  }
  return false;
}

/** 识别原生 TSX 标签、SDK 工厂、声明式模型与自带样式的 HTML 注册。只收集当前定义的属性。 */
function describe(node, parents, schema) {
  if (node.type === 'JSXElement') {
    const tag = node.openingElement;
    const name = tag.name.name;
    if (typeof name !== 'string' || !/^[a-z]/.test(name)) return;
    const props = tag.attributes.flatMap((attr) =>
      attr.type === 'JSXSpreadAttribute' ? [...entries(attr.argument).keys()] : [attr.name.name],
    );
    return { name: name[0].toUpperCase() + name.slice(1), props, tag };
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    key(node.callee) === 'component'
  ) {
    const name = literal(node.arguments[0]);
    const obj = node.arguments[1];
    if (name == null && !obj) return;
    return { name, obj, props: [...entries(obj).keys()] };
  }
  if (node.type !== 'ObjectExpression') return;
  const fields = entries(node);
  if (fields.has('html') && (fields.has('extensions') || literal(fields.get('kind')) === 'html')) {
    return { html: true, styled: styledHtml(literal(fields.get('html'))), obj: node };
  }
  const type = literal(fields.get('type'));
  if (type == null) return;
  const component = literal(fields.get('component'));
  if (
    type !== 'component' &&
    !isViewPosition(parents, schema) &&
    !(
      Object.hasOwn(schema.blocks, type) &&
      [...fields.keys()].some((field) => /^(?:style|class|className|css|styles)$/.test(field))
    )
  )
    return;
  return {
    type,
    name: component,
    fields: [...fields.keys()],
    props: [...entries(fields.get('props')).keys()],
    obj: node,
  };
}

/** 遍历 Babel ESTree 源码和 Acorn 安装包的公共节点结构，跳过位置、类型声明和注释等元数据。 */
function walk(node, parents, visit) {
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

/** 编译时回调写入局部例外，安装时只从脚本实际语法和相邻注释恢复例外，忽略清单自报的检测结果。 */
export function inspectUi(tree, source, comments, schema, allow) {
  const lines = new Map();
  const markers = new Set();
  for (const comment of comments) {
    if (comment.value.trim().replace(/^[!*]\s*/, '') !== UI_DIRECTIVE) continue;
    lines.set(comment.loc.end.line, comment);
    markers.add(comment.end);
  }
  const allowed = new Map();
  walk(tree, [], (node, parents) => {
    if (node.type === 'Property' && key(node) === UI_MARK) {
      const token = literal(node.value);
      if (allow || !token || !markers.has(node.start))
        throw new Error('SDK_UI_UNDEFINED: ' + UI_MARK + ' 是构建器保留字段');
      allowed.set(token, token.split(':')[0]);
    }
    const ui = describe(node, parents, schema);
    if (!ui) return;
    const reason = ui.html
      ? ui.styled && 'HTML 视图含自定义样式'
      : violation(schema, ui.type ?? 'component', ui.name, ui.fields ?? [], ui.props);
    const label = ui.html ? 'html' : (ui.name ?? ui.type ?? 'component');
    if (lines.size && annotated(node, parents, source, lines)) {
      allow?.(node, ui, label);
      return;
    }
    if (!reason) return;
    // 压缩器会移除普通注释，构建器将指令保留在对应对象的专属标记前。
    const token = literal(entries(ui.obj).get(UI_MARK));
    if (!allow && token?.startsWith(label + ':')) return;
    const { line, column } = node.loc.start;
    throw new Error(line + ':' + (column + 1) + ': ' + uiError(reason));
  });
  return allowed;
}

/** 解析压缩后的实际脚本。构建器通过同一解析器找回标记位置，避免替换到字符串内容中。 */
export function parseUiScript(source) {
  const comments = [];
  const tree = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    locations: true,
    onComment: comments,
  });
  return { tree, comments };
}

/** 压缩后仅为经源文件注释批准的属性还原指令，未获批的伪造标记将由安装校验拒绝。 */
export function retainUiDirectives(source, tokens) {
  if (!tokens.size) return source;
  const positions = [];
  walk(parseUiScript(source).tree, [], (node) => {
    if (node.type === 'Property' && key(node) === UI_MARK && tokens.has(literal(node.value)))
      positions.push(node.start);
  });
  for (const start of positions.reverse())
    source = source.slice(0, start) + '/*! ' + UI_DIRECTIVE + ' */' + source.slice(start);
  return source;
}

/** 校验安装脚本并缓存该包实际持有的局部例外，重新加载持久化包时可重新计算。 */
export function checkPackageUi(pkg, schema = hostSchema) {
  if (!strictSdkUI(pkg)) return;
  const script = pkg.script ?? '';
  if (
    schema === hostSchema &&
    (grants.get(pkg)?.script === script || lastVerified?.script === script)
  ) {
    if (grants.get(pkg)?.script !== script) grants.set(pkg, lastVerified);
    return;
  }
  const { tree, comments } = parseUiScript(script);
  const allowed = inspectUi(tree, script, comments, schema);
  if (schema === hostSchema) {
    lastVerified = { script, allowed };
    grants.set(pkg, lastVerified);
  }
}

/** 只允许当前包带有局部指令的同名节点，不能用未声明的任意标记放行消息。 */
function exempt(pkg, node, label) {
  const token = node[UI_MARK] ?? node.props?.[UI_MARK];
  if (!token) return false;
  checkPackageUi(pkg);
  return grants.get(pkg)?.allowed.get(token) === label;
}

/** 在隔离 HTML 注册前拦截运行时拼接的自定义样式，原沙箱和权限检查仍然生效。 */
export function checkHtmlUi(pkg, args) {
  if (strictSdkUI(pkg) && styledHtml(args.html) && !exempt(pkg, args, 'html'))
    throw new Error(uiError('HTML 视图含自定义样式'));
}

/** 迭代校验运行时生成的节点和可嵌套控件，避免深层子树导致调用栈溢出。 */
export function checkUiNodes(pkg, nodes) {
  if (!strictSdkUI(pkg) || !Array.isArray(nodes)) return;
  const stack = [nodes];
  const seen = new Set();
  while (stack.length) {
    const items = stack.pop();
    if (seen.has(items)) continue;
    seen.add(items);
    for (const node of items) {
      if (!node || typeof node !== 'object') throw new Error(uiError('无效的界面节点'));
      const { type, component, props } = node;
      if (type === 'component' && typeof component !== 'string')
        throw new Error(uiError('组件缺少名称'));
      const reason = violation(
        hostSchema,
        type,
        component,
        Object.keys(node),
        Object.keys(props ?? {}),
      );
      if (reason && !exempt(pkg, node, component ?? type)) throw new Error(uiError(reason));
      if (!Object.hasOwn(hostSchema.blocks, type)) continue;
      for (const field of hostSchema.blocks[type].children)
        if (Array.isArray(node[field])) stack.push(node[field]);
    }
  }
}
