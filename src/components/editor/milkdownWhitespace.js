import { remarkStringifyOptionsCtx } from '@milkdown/kit/core';
import { bulletListSchema, paragraphSchema, headingSchema, hardbreakSchema } from '@milkdown/kit/preset/commonmark';
import { extendListItemSchemaForTask } from '@milkdown/kit/preset/gfm';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { GapCursor } from '@milkdown/kit/prose/gapcursor';
import { writeInlineContent } from './milkdownRawText';

/** 打开文件时若默认选中了 HTML 块，优先把光标放入后续正文，否则尝试停在块后的间隙。 */
export function initialEditingSelection(state) {
  if (
    !(state.selection instanceof NodeSelection) ||
    state.selection.node.type.name !== 'html_block'
  )
    return null;
  const text = TextSelection.findFrom(state.doc.resolve(state.selection.to), 1, true);
  if (text) return text;
  const boundary = state.doc.resolve(state.selection.to);
  return GapCursor.valid(boundary) ? new GapCursor(boundary) : null;
}

/** 判断空白段落是否正在编辑。 */
const isEditingParagraph = (node) => node?.data?.mokiEmptyParagraph;

/** 识别不同列表之间的分隔空白。 */
function separatesLists(node, parent, state) {
  if (!isEditingParagraph(node) || !parent || !state) return false;
  const index = state.indexStack.at(-1);
  const children = parent.children;
  const before = children[index - 1];
  if (before?.type !== 'list') return false;
  let next = index + 1;
  while (isEditingParagraph(children[next])) next++;
  const after = children[next];
  return after?.type === 'list' && before.ordered === after.ordered;
}

/** 为 Markdown 序列化计算空段落之间的分隔行数。常规段落返回 undefined，沿用默认规则。 */
export function joinEditingParagraphs(left, right, parent, state) {
  // 非 1 开头的有序列表不能直接打断段落。空任务的原始标记在重新解析时也属于段落。
  if (
    parent?.type === 'listItem' &&
    (left.type === 'paragraph' || left.data?.mokiEmptyTaskMarker) &&
    right.type === 'list' &&
    right.ordered &&
    right.start !== 1
  )
    return 1;
  // 保留必要的分隔行，每个用户输入的空段落额外占一行。
  if (isEditingParagraph(left)) return separatesLists(left, parent, state) ? 1 : 0;
  if (isEditingParagraph(right)) return 1;
  return undefined;
}

/** 配置空段落、行内换行和块间光标，让编辑器中的空行在 Markdown 往返转换后仍可编辑。 */
export function configureEditingWhitespace(ctx, { readOnly = false } = {}) {
  for (const list of [bulletListSchema, extendListItemSchemaForTask]) {
    ctx.update(list.key, (getSchema) => (editorCtx) => {
      const schema = getSchema(editorCtx);
      return {
        ...schema,
        toMarkdown: {
          ...schema.toMarkdown,
          /** 普通列表的紧凑标志来自字符串属性，交给 Markdown 排版时必须是布尔值。 */
          runner(state, node) {
            const compact = node.attrs.spread === 'false' && node.attrs.checked == null;
            const item = compact ? node.type.create({ ...node.attrs, spread: false }, node.content, node.marks) : node;
            schema.toMarkdown.runner(state, item);
          },
        },
      };
    });
  }
  ctx.update(paragraphSchema.key, (getSchema) => (editorCtx) => {
    const schema = getSchema(editorCtx);
    return {
      ...schema,
      createGapCursor: true,
      toMarkdown: {
        ...schema.toMarkdown,
        /** 在序列化时保留必要的空行。 */
        runner(state, node) {
          if (!node.content.size) {
            const parent = state.top();
            if (
              parent.type === 'listItem' &&
              typeof parent.props.checked === 'boolean' &&
              !parent.children?.length
            ) {
              // GFM 会把占位空格并入列表前缀，导致重读时子项的缩进少一列。空任务直接输出原始标记。
              state.addNode('html', undefined, parent.props.checked ? '[x]' : '[ ]', {
                data: { mokiEmptyTaskMarker: true },
              });
            } else {
              state.addNode('html', undefined, '', { data: { mokiEmptyParagraph: true } });
            }
          } else {
            // Milkdown 的防抖监听器可能在视图销毁后才序列化最后一次事务，这里只能依赖文档节点。
            state.openNode('paragraph');
            writeInlineContent(state, node.content);
            state.closeNode();
          }
        },
      },
    };
  });
  ctx.update(headingSchema.key, (getSchema) => (editorCtx) => {
    const schema = getSchema(editorCtx);
    return {
      ...schema,
      createGapCursor: true,
      toMarkdown: {
        ...schema.toMarkdown,
        /** 标题内的链接和强调沿用正文的转义规则，保留原有级别及换行处理。 */
        runner(state, node) {
          state.openNode('heading', undefined, { depth: node.attrs.level });
          writeInlineContent(state, node.content);
          state.closeNode();
        },
      },
    };
  });
  ctx.update(hardbreakSchema.key, (getSchema) => (editorCtx) => {
    const schema = getSchema(editorCtx);
    return {
      ...schema,
      parseDOM: [
        {
          tag: 'br[data-is-inline="true"]',
          /** 解析空白节点属性。 */
          getAttrs: () => ({ isInline: true }),
        },
        ...schema.parseDOM,
      ],
      /** 渲染空白段落。 */
      toDOM: (node) =>
        node.attrs.isInline && !readOnly
          ? ['br', { 'data-type': 'hardbreak', 'data-is-inline': 'true' }]
          : schema.toDOM(node),
    };
  });
  ctx.update(remarkStringifyOptionsCtx, (options) => ({
    ...options,
    join: [...(options.join || []), joinEditingParagraphs],
    handlers: {
      ...options.handlers,
      /** 还原空白对应的文本。 */
      text: (node) => node.value,
      // CommonMark 会跨空行合并同类列表。单独的换行标签再次解析后可作为空段落分隔列表。
      html: Object.assign(
        (node, parent, state, info) => {
          if (separatesLists(node, parent, state)) return '<br>';
          return options.handlers?.html
            ? options.handlers.html(node, parent, state, info)
            : node.value || '';
        },
        { peek: options.handlers?.html?.peek ?? (() => '<') },
      ),
    },
  }));
}
