import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkDocumentMetadata from '@utils/remarkDocumentMetadata';
import remarkMarkdownHtml from '@utils/remarkMarkdownHtml';
import remarkTaskListSpacing from '@utils/remarkTaskListSpacing';
import { isImageAddress } from '@utils/imageFileTypes';
import { restoreBase64ModelText } from './monacoBase64Projection';

const syntax = [remarkDocumentMetadata, remarkGfm, remarkTaskListSpacing, remarkMath];
export const remarkPlugins = [...syntax, remarkMarkdownHtml];
const parser = unified().use(remarkParse).use(syntax);
const previewParser = unified().use(remarkParse).use(remarkPlugins);

/** 按预览规则解析 Markdown，返回已处理 HTML 片段的顶层块。 */
export function parseMarkdownBlocks(source) {
  return previewParser.runSync(previewParser.parse(source), source).children;
}

/**
 * 大纲、预览和源码折叠共用拆分 HTML 后的语法树。完整 HTML 之后若没有空行，
 * 初始语法树会把后续 Markdown 一并归入 HTML，此时计算折叠会漏掉同级标题。
 */
export function parseMarkdownAnalysis(source) {
  const tree = previewParser.parse(source);
  const documentEnd = tree.position.end.line + 1;
  const blocks = previewParser.runSync(tree, source).children;
  return { blocks, folds: collectFoldingRanges(blocks, documentEnd) };
}

/** 在源码偏移处查找 Markdown 图片、引用定义或 HTML 图片，未命中时返回 null。 */
export function markdownImageAt(source, offset) {
  const tree = parser.parse(source);
  const definitions = new Map();
  /** 查找目标章节。 */
  const find = (node) => {
    const { start, end } = node.position;
    if (offset < start.offset || offset > end.offset) return null;
    for (const child of node.children ?? []) {
      const image = find(child);
      if (image) return image;
    }
    const address = node.url ?? definitions.get(node.identifier);
    if (address && (node.type === 'image' || node.type === 'imageReference' ||
        (['link', 'linkReference'].includes(node.type) && isImageAddress(address)))) {
      return { address, alt: node.alt };
    }
    if (node.type === 'html') {
      for (const tag of node.value.matchAll(/<img\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
        const at = start.offset + tag.index;
        if (offset < at || offset > at + tag[0].length) continue;
        const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0]);
        if (src) return { address: src[1] ?? src[2] ?? src[3] };
      }
    }
    return null;
  };
  /** 收集引用定义。 */
  const collectDefinitions = (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    node.children?.forEach(collectDefinitions);
  };
  collectDefinitions(tree);
  return find(tree);
}

/** 读取 Monaco 光标所在图片。Markdown 优先使用语法树，普通文本按所在行识别地址。 */
export function sourceImageAt(model, position) {
  if (!model?.getLineContent || !position) return null;
  if (model.getLanguageId?.() === 'markdown' && model.getOffsetAt) {
    const image = markdownImageAt(model.getValue(), model.getOffsetAt(position));
    if (image) return { ...image, address: restoreBase64ModelText(model, image.address) };
  }
  const line = model.getLineContent(position.lineNumber);
  const offset = position.column - 1;
  for (const match of line.matchAll(/"([^"]+)"|'([^']+)'|[^\s<>"'()[\]{}]+/g)) {
    const address = match[1] ?? match[2] ?? match[0];
    if (offset >= match.index && offset <= match.index + match[0].length &&
        isImageAddress(address)) return { address: restoreBase64ModelText(model, address) };
  }
  return null;
}

/** 对比块内容时排除源码位置和列表空行标志，避免前文增删引起无关差异。 */
export function markdownBlockKey(blocks) {
  return JSON.stringify(blocks, (property, value) =>
    property === 'position' || property === 'spread' ? undefined : value,
  );
}

// 以同类节点的文档顺序连接 Markdown 行号和 ProseMirror 位置，不依赖标题文本唯一。
/** 计算 Markdown 折叠锚点。 */
export function markdownFoldAnchors(source) {
  const anchors = [];
  const { blocks, folds } = parseMarkdownAnalysis(source);
  const ends = new Map(folds.map(({ kind, start, end }) => [`${kind}:${start}`, end]));
  /** 遍历章节节点提取锚点。 */
  const visit = (nodes) => {
    for (const node of nodes) {
      const kind = { heading: 'heading', code: 'code_block', listItem: 'list_item' }[node.type];
      if (kind) {
        const start = node.position.start.line;
        anchors.push({ kind, start, end: ends.get(`${kind}:${start}`) });
      }
      if (node.children) visit(node.children);
    }
  };
  visit(blocks);
  return anchors;
}

/** 同级或更高层级的标题会结束前一节。末节延伸至 documentEnd，终点均不包含在区间内。 */
export function headingSections(blocks, documentEnd) {
  const sections = [];
  const open = [];
  for (const block of blocks) {
    if (!block.level) continue;
    while (open.length && open.at(-1).level >= block.level) open.pop().end = block.start;
    const section = { ...block, end: documentEnd };
    sections.push(section);
    open.push(section);
  }
  return sections;
}

/** 返回源码里可折叠的标题、代码块和嵌套列表，行号从 1 开始并包含末行。 */
export function markdownFoldingRanges(source) {
  return parseMarkdownAnalysis(source).folds;
}

/** 未投影文档按语法节点定位图片，忽略普通代码示例中的数据地址。 */
export function markdownBase64Ranges(source) {
  if (!/data:image\//i.test(source)) return [];
  const ranges = [];
  /** 递归访问可折叠内容。 */
  const visit = (node) => {
    if (['image', 'definition', 'html'].includes(node.type)) {
      const { start, end } = node.position;
      const raw = source.slice(start.offset, end.offset);
      const pattern = node.type === 'html'
        ? /<img\b[^>]*?\s+src\s*=\s*["']?(data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+)[^>]*>/gi
        : /(?:\(|:)\s*<?(data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+)/gi;
      if (node.type === 'html' || /^data:image\/[\w.+-]+;base64,/i.test(node.url)) {
        for (const match of raw.matchAll(pattern)) {
          const before = raw.slice(0, match.index + match[0].indexOf(match[1]));
          const lines = before.split(/\r\n|\r|\n/);
          const column = (lines.length === 1 ? start.column : 1) + lines.at(-1).length;
          ranges.push({
            line: start.line + lines.length - 1,
            start: column,
            end: column + match[1].length,
          });
        }
      }
    }
    node.children?.forEach(visit);
  };
  visit(parser.parse(source));
  return ranges;
}

/** 收集可隐藏的文档范围。 */
function collectFoldingRanges(blocks, documentEnd) {
  const headings = blocks
    .filter((node) => node.type === 'heading')
    .map((node) => ({
      level: node.depth,
      start: node.position.start.line,
      headingEnd: node.position.end.line,
    }));
  const sections = headingSections(headings, documentEnd)
    .filter(({ headingEnd, end: sectionEnd }) => headingEnd < sectionEnd - 1)
    .map(({ start, end: sectionEnd }) => ({ kind: 'heading', start, end: sectionEnd - 1 }));
  const ranges = [...sections];
  /** 扫描节点边界生成范围。 */
  const visit = (nodes) => {
    for (const node of nodes) {
      const { start, end } = node.position;
      if (
        (node.type === 'code' && end.line > start.line) ||
        (node.type === 'listItem' && node.children.some((child) => child.type === 'list'))
      ) {
        ranges.push({
          kind: node.type === 'code' ? 'code_block' : 'list_item',
          start: start.line,
          end: end.line,
        });
      }
      if (node.children) visit(node.children);
    }
  };
  visit(blocks);
  return ranges;
}

/** 判断当前节点是否为列表。 */
const isList = (node) => node.tagName === 'ol' || node.tagName === 'ul';
/** 创建折叠状态标识。 */
const foldMarker = () => ({
  type: 'element',
  tagName: 'span',
  properties: { className: ['md-preview__fold-ellipsis'], ariaHidden: 'true' },
  children: [],
});

/** 将源码位置附到预览内容的外层节点，供折叠、滚动同步和自定义渲染器共用。 */
export function rehypeMarkdownSections() {
  return (tree) => {
    const blocks = tree.children.filter(
      (node) => node.type === 'element' || (node.type === 'text' && node.value.trim()),
    );
    const sections = new Map(
      headingSections(
        blocks.map((node, index) => ({
          level: /^h[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 0,
          start: index,
        })),
        blocks.length,
      ).map((section) => [section.start, section.end]),
    );
    /** 准备列表层级与折叠信息。 */
    function prepareLists(node) {
      if (!node.children) return;
      for (const child of node.children) {
        prepareLists(child);
        if (!isList(node) || child.tagName !== 'li' || !child.position) continue;
        const list = child.children.findIndex(isList);
        if (list < 0) continue;
        const label = child.children.find(
          (item) =>
            item.tagName === 'p' || item.properties?.className?.includes('md-preview__task-label'),
        );
        if (label) label.children.push(foldMarker());
        else child.children.splice(list, 0, foldMarker());
        child.properties.className = [
          ...(child.properties.className || []),
          'md-preview__foldable-item',
        ];
        child.properties.dataMdItem = child.position.start.line;
      }
    }

    tree.children = blocks.map((node, index) => {
      prepareLists(node);
      const end = sections.get(index);
      const fold = end > index + 1 ? end : undefined;
      const code = node.tagName === 'pre' && node.position?.start.line < node.position?.end.line;
      const language =
        code &&
        node.children
          .find((child) => child.tagName === 'code')
          ?.properties.className?.find((name) => name.startsWith('language-'))
          ?.slice(9);
      if (fold) {
        node.properties.dataMdHeading = node.position?.start.line;
        node.children.push(foldMarker());
      }
      return {
        type: 'element',
        tagName: 'div',
        properties: {
          className: ['md-preview__source-block', ...(code ? ['md-preview__foldable-code'] : [])],
          dataMdStart: node.position?.start.line,
          dataMdEnd: node.position?.end.line,
          dataMdFold: fold,
          dataMdCode: code ? language || '' : undefined,
        },
        children: [node],
      };
    });
  };
}
