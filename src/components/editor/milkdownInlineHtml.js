import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { markdownUrlTransform } from '@utils/markdownAssets';
import { sanitizeMilkdownHtml } from './milkdownHtmlBlock';

const inlineHtmlKey = new PluginKey('moki-inline-html');

/** 识别需由文字装饰呈现的单个标签，保留没有 href 的命名锚点交给原 HTML 预览。 */
export function inlineHtmlTag(value) {
  const format = /^<(\/?)(kbd|mark|sub|sup|small|u|s|b|i|strong|em|ins|del|code)\s*>$/i.exec(value);
  if (format) return format;
  const anchor = /^<(\/?)(a)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>$/i.exec(value);
  return anchor && (anchor[1] || /\shref\s*=/i.test(value)) ? anchor : null;
}

/** 仅复制净化并通过 Markdown 地址校验的 href，跳过 HTML 原子与已有链接，避免嵌套点击目标。 */
function decorateAnchor(block, open, end, decorations) {
  const template = document.createElement('template');
  template.innerHTML = sanitizeMilkdownHtml(block.child(open.index).attrs.value);
  const raw = template.content.firstElementChild?.getAttribute('href');
  const href = markdownUrlTransform(raw?.trim(), 'href');
  if (!href) return;

  let from = open.from;
  for (let index = open.index + 1; index < end; index++) {
    const child = block.child(index);
    const to = from + child.nodeSize;
    if (child.isText && !child.marks.some((mark) => mark.type.name === 'link')) {
      decorations.push(Decoration.inline(from, to, { nodeName: 'a', href }));
    }
    from = to;
  }
}

/** 在同一段内配对 HTML 原子，把样式施加在中间的可编辑文字上，原始标记留在文档中。 */
function collectInlineHtml(block, start, decorations) {
  if (block.childCount < 3) return;
  const stack = [];
  block.forEach((node, offset, index) => {
    if (node.type.name !== 'html') return;
    const tag = inlineHtmlTag(node.attrs.value);
    if (!tag) return;
    const name = tag[2].toLowerCase();
    if (!tag[1]) {
      stack.push({ name, index, from: start + offset + node.nodeSize });
      return;
    }
    if (name === 'a' && !stack.some((entry) => entry.name === 'a')) return;
    const open = stack.pop();
    if (open?.name !== name) {
      stack.length = 0;
      return;
    }
    if (open.from >= start + offset) return;
    if (name === 'a') {
      if (!stack.some((entry) => entry.name === 'a'))
        decorateAnchor(block, open, index, decorations);
      return;
    }
    const attrs = { nodeName: name };
    if (name === 'kbd') attrs.class = 'md-preview__kbd';
    if (index - open.index > 2) attrs['data-moki-html-fragment'] = '';
    decorations.push(Decoration.inline(open.from, start + offset, attrs));
  });
}

/** 仅重新扫描与改动相交的完整段落，未触及的段落随事务映射位置。 */
function decorateInlineHtml(doc, previous = DecorationSet.empty, from = 0, to = doc.content.size) {
  const additions = [];
  let first;
  let last;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return;
    const start = pos + 1;
    first ??= start;
    last = start + node.content.size;
    if (!node.type.spec.code) collectInlineHtml(node, start, additions);
    return false;
  });
  if (first == null) return previous;
  return previous.remove(previous.find(first, last)).add(doc, additions);
}

export const milkdownInlineHtml = $prose(
  () =>
    new Plugin({
      key: inlineHtmlKey,
      state: {
        /** 首次载入时识别各段的行内 HTML。 */
        init: (_, state) => decorateInlineHtml(state.doc),
        /** 选区移动不解析正文，文档变更只刷新首末差异之间的段落。 */
        apply(tr, decorations) {
          if (!tr.docChanged) return decorations;
          const from = tr.before.content.findDiffStart(tr.doc.content);
          if (from == null) return decorations;
          const end = tr.before.content.findDiffEnd(tr.doc.content);
          return decorateInlineHtml(
            tr.doc,
            decorations.map(tr.mapping, tr.doc),
            from,
            Math.max(from, end.b),
          );
        },
      },
      props: {
        /** 向视图提供配对标签的文字样式。 */
        decorations: (state) => inlineHtmlKey.getState(state),
      },
    }),
);
