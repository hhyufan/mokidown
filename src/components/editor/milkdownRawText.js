import { Fragment } from '@milkdown/kit/prose/model';
import { $markSchema, $remark } from '@milkdown/kit/utils';

const escapeType = 'mokiCharacterEscape';
export const characterEscapeMarkName = 'moki_character_escape';

/** 连续的相同实体可能合并为单个文本节点，只还原仍与原值一致的字符，保留中间的新输入。 */
function escapedSource(text, { entity, decoded }) {
  if (entity && decoded) return text.replaceAll(decoded, entity);
  return [...text].map((char) => `\\${char}`).join('');
}

/** 序列化前拼回链接或强调中的转义片段，避免 Milkdown 将实体两边的空格挪到标记外。 */
function rejoinEscapedText(fragment) {
  let parts;
  fragment.forEach((child, _, index) => {
    if (!child.isText || child.marks.length < 2) return;
    const escape = child.marks.find((mark) => mark.type.name === characterEscapeMarkName);
    if (!escape) return;
    parts ??= [...fragment.content];
    parts[index] = child.type.schema.text(escapedSource(child.text, escape.attrs), escape.removeFromSet(child.marks));
  });
  return parts ? Fragment.fromArray(parts) : fragment;
}

const groupMarks = new Set(['link', 'strong', 'emphasis', 'strike_through']);

/** 找出覆盖连续片段的最外层标记，避免内部换样式时把同一个链接拆开，或把强调里的空格移走。 */
function enclosingMark(nodes, start) {
  let end = start + 1;
  let outer;
  for (const mark of nodes[start].marks) {
    if (!groupMarks.has(mark.type.name)) continue;
    let to = start + 1;
    while (to < nodes.length && mark.isInSet(nodes[to].marks)) to++;
    if (to > end || (outer && to === end && mark.type.name === 'link')) {
      end = to;
      outer = mark;
    }
  }
  return { outer, end };
}

/** 复用各标记自己的 Markdown 类型与属性。成组输出时只在整个范围结束后闭合，内部空白属于原文。 */
function writeInlineRuns(state, nodes, table) {
  for (let i = 0; i < nodes.length;) {
    const node = nodes[i];
    const { outer, end } = enclosingMark(nodes, i);
    if (outer) {
      outer.type.spec.toMarkdown.runner({
        /** 将单段标记转换为容纳多个行内子节点的容器。 */
        withMark: (_mark, type, value, props) => state.openNode(type, value, props),
      }, outer, node);
      const children = nodes.slice(i, end).map((child) => child.mark(outer.removeFromSet(child.marks)));
      writeInlineRuns(state, children, table);
      state.closeNode();
    } else if (table && node.type.name === 'hardbreak') {
      state.addNode('html', undefined, '<br>');
    } else {
      state.next(node);
    }
    i = end;
  }
}

/** 正文、标题和表格使用同一套行内分组，只有表格保留末尾换行并转成单元格内的换行标签。 */
export function writeInlineContent(state, content, { table = false } = {}) {
  if (!table && content.lastChild?.type.name === 'hardbreak')
    content = content.cut(0, content.size - content.lastChild.nodeSize);
  const inline = rejoinEscapedText(content);
  if (!table && inline.childCount < 2) state.next(inline);
  else writeInlineRuns(state, inline.content, table);
}

const explicitEscape = $markSchema(characterEscapeMarkName, () => ({
  attrs: {
    entity: { default: null, validate: 'string|null' },
    decoded: { default: null, validate: 'string|null' },
  },
  inclusive: false,
  priority: 1000,
  parseDOM: [{ tag: 'span[data-moki-character-escape]' }],
  /** 输出保留源码的文本节点。 */
  toDOM: () => ['span', { 'data-moki-character-escape': '' }, 0],
  parseMarkdown: {
    /** 识别原始文本标记。 */
    match: (node) => node.type === escapeType,
    /** 将原始文本传入编辑器。 */
    runner: (state, node, type) => {
      const attrs = node.entity ? { entity: node.entity, decoded: node.value } : null;
      state.openMark(type, attrs).addText(node.value).closeMark(type);
    },
  },
  toMarkdown: {
    /** 匹配需要原样输出的节点。 */
    match: (mark) => mark.type.name === characterEscapeMarkName,
    /** 保留未经转换的 Markdown 片段。 */
    runner: (state, mark, node) => {
      state.addNode(escapeType, undefined, node.text, mark.attrs);
      return true;
    },
  },
}));

// Markdown 语法判定要读的段落文本：转义过的字符（文件里的 `\$` 读进来就是挂了上面
// 那个 mark 的正文，反斜杠不进文档）既不是公式定界符也开不了斜体，换成占位符摘掉。
// 占位符用 inline 子节点的记号 `\ufffc`，既有判定一律当「跨了别的节点」避让；长度不变，
// 下标还能和文档位置一个一个对上。
/** 读取待扫描的语法文本。 */
export function syntaxScanText(block) {
  const value = block.textBetween(0, block.content.size, '\n', '\ufffc');
  const type = block.type.schema.marks[characterEscapeMarkName];
  if (!type) return value;
  let result = value;
  let offset = 0;
  block.forEach((node) => {
    if (node.isText && type.isInSet(node.marks)) {
      result = result.slice(0, offset) + '\ufffc'.repeat(node.text.length) + result.slice(offset + node.text.length);
    }
    offset += node.nodeSize;
  });
  return result;
}

const rawText = $remark(
  'mokiRawMarkdownText',
  () =>
    /** 为 Markdown 解析保留原始文本范围。 */
    function remarkRawMarkdownText() {
      const data = this.data();
      (data.fromMarkdownExtensions ||= []).push({
        enter: {
          /** 单独记录字符引用的源码，交给原解析器解码数字、十六进制及命名实体。 */
          characterReference(token) {
            this.enter({ type: escapeType, entity: this.sliceSerialize(token), value: '' }, token);
          },
          /** 识别字符转义的起始位置。 */
          characterEscape(token) {
            this.enter({ type: escapeType, value: '' }, token);
          },
        },
        exit: {
          /** 结束字符引用，避免其后的普通正文被合并进同一段转义文本。 */
          characterReference(token) {
            this.exit(token);
          },
          /** 解析转义后的实际字符。 */
          characterEscapeValue(token) {
            this.stack.at(-1).value = this.sliceSerialize(token);
          },
          /** 保留转义字符对应的原文。 */
          characterEscape(token) {
            this.exit(token);
          },
        },
      });
      (data.toMarkdownExtensions ||= []).push({
        handlers: {
          /** 单独的转义字符保持其原始写法。 */
          [escapeType]: (node) => escapedSource(node.value, node),
        },
      });
    },
);

export const milkdownRawText = [...explicitEscape, rawText];
