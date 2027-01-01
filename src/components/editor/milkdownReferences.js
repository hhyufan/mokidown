import { imageSchema, linkSchema } from '@milkdown/kit/preset/commonmark';
import { Plugin } from '@milkdown/kit/prose/state';
import { $nodeSchema, $prose, $remark } from '@milkdown/kit/utils';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const definitionType = 'moki_reference_definition';
const definitionParser = unified().use(remarkParse);

/** 扫描引用与定义时穿透引用块、列表和表格，遵守同名定义首次出现优先的规则。 */
function visitReferences(node, definitions, uses, source, quoteDepth = 0) {
  if (node.type === 'definition') {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
    const { start, end } = node.position;
    node.value = source.slice(start.offset, end.offset);
    // 父级引用会给每一行重新补上前缀，续行只保留定义自身的缩进。
    for (let level = 0; level < quoteDepth; level++) {
      node.value = node.value.replace(/\n[ \t]*>[ \t]?/g, '\n');
    }
  } else if (node.type === 'linkReference' || node.type === 'imageReference') {
    uses.push(node);
  }
  const depth = node.type === 'blockquote' ? quoteDepth + 1 : quoteDepth;
  node.children?.forEach((child) => visitReferences(child, definitions, uses, source, depth));
}

/** 保留引用写法及未用定义，视图仍复用普通链接和图片的渲染与交互。 */
function remarkReferences() {
  const data = this.data();
  (data.toMarkdownExtensions ||= []).push({
    join: [
      /** 相邻定义只换一次行，避免每次保存都把紧凑列表拆开。 */
      (left, right) => left.type === 'definition' && right.type === 'definition' ? 0 : undefined,
    ],
    handlers: {
      /** 定义正文按用户编辑的字面内容输出，允许输入过程中暂时缺少冒号或地址。 */
      definition: (node) => node.value ?? '',
    },
  });
  return (tree, file) => {
    const definitions = new Map();
    const uses = [];
    visitReferences(tree, definitions, uses, String(file.value));
    for (const node of uses) {
      const { identifier, referenceType, label } = node;
      const definition = definitions.get(identifier);
      if (!definition) continue;
      const { url, title } = definition;
      node.type = node.type === 'linkReference' ? 'link' : 'image';
      node.reference = { identifier, referenceType, label, url, title };
      node.url = url;
      node.title = title;
    }
  };
}

const referencesPlugin = $remark('mokiReferences', () => remarkReferences);

const referenceDefinition = $nodeSchema(definitionType, () => ({
  group: 'block',
  content: 'text*',
  marks: '',
  defining: true,
  code: true,
  parseDOM: [{ tag: 'div[data-moki-definition]', preserveWhitespace: 'full' }],
  /** 引用定义可直接用纯文本编辑，避免将地址重新解释为行内标记。 */
  toDOM: () => ['div', { 'data-moki-definition': '' }, 0],
  parseMarkdown: {
    /** 仅接收 CommonMark 已确认的定义，普通方括号继续作为正文。 */
    match: (node) => node.type === 'definition',
    /** 保留文档中的原始定义，包括大小写、引号和标题。 */
    runner(state, node, type) {
      state.openNode(type).addText(node.value).closeNode();
    },
  },
  toMarkdown: {
    /** 按原顺序输出定义，未被正文使用的备用链接也需要写回。 */
    match: (node) => node.type.name === definitionType,
    /** 使用定义节点而非段落，避免自动插入额外转义。 */
    runner(state, node) {
      state.addNode('definition', undefined, node.textContent);
    },
  },
}));

/** 单独编辑某处链接地址时解除这处绑定，不影响引用相同定义的其他位置。 */
export function activeReference(attrs) {
  const ref = attrs.reference;
  return ref && ref.url === (attrs.href ?? attrs.src) && ref.title === attrs.title ? ref : null;
}

/** 保留预设的普通链接和图片规则，只对携带有效定义的引用使用引用式序列化。 */
export function configureEditingReferences(ctx) {
  for (const schema of [linkSchema, imageSchema]) {
    const isImage = schema === imageSchema;
    ctx.update(schema.key, (getSchema) => (editorCtx) => {
      const base = getSchema(editorCtx);
      return {
        ...base,
        attrs: { ...base.attrs, reference: { default: null } },
        /** 绑定记录只在文档模型里使用，不把内部对象写到 HTML 和外部剪贴板。 */
        toDOM(node, inline) {
          const spec = base.toDOM(node, inline);
          delete spec[1].reference;
          return spec;
        },
        parseMarkdown: {
          ...base.parseMarkdown,
          /** 视图使用解析后的地址，导出时需要原标签和完整、折叠或简写形式。 */
          runner(state, node, type) {
            if (!node.reference) return base.parseMarkdown.runner(state, node, type);
            const { url, title, alt, reference } = node;
            if (isImage) state.addNode(type, { src: url, alt, title, reference });
            else state.openMark(type, { href: url, title, reference }).next(node.children).closeMark(type);
          },
        },
        toMarkdown: {
          ...base.toMarkdown,
          /** 改变简写引用的显示文字时由 Markdown 序列化器自动补全显式标签。 */
          runner(state, node) {
            const ref = activeReference(node.attrs);
            if (!ref || ref.missing) return base.toMarkdown.runner(state, node);
            const { identifier, referenceType, label } = ref;
            const props = { identifier, referenceType, label };
            if (isImage) state.addNode('imageReference', undefined, undefined, { ...props, alt: node.attrs.alt });
            else state.withMark(node, 'linkReference', undefined, props);
          },
        },
      };
    });
  }
}

/** 只在本次实际变动的范围内查找定义，普通按键不重新解析整篇文档。 */
function touchesDefinition(doc, from, to) {
  const start = doc.resolve(from);
  if (start.parent.isTextblock && to <= start.end()) return start.parent.type.name === definitionType;
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    if (node.type.name === definitionType) found = true;
    return !found;
  });
  return found;
}

/** 使用每一步在变换前后的局部范围，避免普通输入为寻找变更位置遍历整个长文。 */
function changedDefinition(tr) {
  return tr.mapping.maps.some((map, index) => {
    let changed = false;
    map.forEach((from, to, nextFrom, nextTo) => {
      changed ||= touchesDefinition(tr.docs[index], from, to) ||
        touchesDefinition(tr.docs[index + 1] ?? tr.doc, nextFrom, nextTo);
    });
    return changed;
  });
}

/** 每个定义块只在文本改变后重新解析，避免键入时重复解析未更改的其余定义。 */
function collectDefinitions(doc, cache) {
  const definitions = new Map();
  doc.descendants((node) => {
    if (node.type.name !== definitionType) return !node.isTextblock;
    if (!cache.has(node)) cache.set(node, definitionParser.parse(node.textContent).children);
    for (const def of cache.get(node)) {
      if (def.type === 'definition' && !definitions.has(def.identifier))
        definitions.set(def.identifier, def);
    }
    return false;
  });
  return definitions;
}

/** 更新受定义影响的目标。编辑到一半或删除定义时暂用普通链接保住地址，定义恢复后重新绑定。 */
function resolvedAttrs(attrs, definitions) {
  const ref = activeReference(attrs);
  if (!ref) return null;
  const def = definitions.get(ref.identifier);
  if (!def) return ref.missing ? null : { ...attrs, reference: { ...ref, missing: true } };
  const { url, title } = def;
  if (!ref.missing && url === ref.url && title === ref.title) return null;
  const reference = { ...ref, url, title };
  delete reference.missing;
  return { ...attrs, [attrs.href == null ? 'src' : 'href']: url, title, reference };
}

const updateReferences = $prose(() => {
  const cache = new WeakMap();
  return new Plugin({
    /** 地址和提示跟随共享定义刷新，追加的事务与这次编辑一起撤销。 */
    appendTransaction(transactions, _previous, state) {
      if (!transactions.some(changedDefinition)) return null;
      const definitions = collectDefinitions(state.doc, cache);
      const tr = state.tr;
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') {
          const attrs = resolvedAttrs(node.attrs, definitions);
          if (attrs) tr.setNodeMarkup(pos, null, attrs);
        }
        const link = state.schema.marks.link.isInSet(node.marks);
        if (!link) return;
        const attrs = resolvedAttrs(link.attrs, definitions);
        if (attrs) tr.addMark(pos, pos + node.nodeSize, link.type.create(attrs));
      });
      return tr.docChanged ? tr : null;
    },
  });
});

export const milkdownReferences = [referencesPlugin, referenceDefinition, updateReferences].flat();
