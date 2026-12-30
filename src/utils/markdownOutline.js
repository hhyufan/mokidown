import { parseMarkdownBlocks } from '../components/editor/markdownSections';
import { collectTasks } from './taskListTree';

const htmlHeading = /^\s*<h([1-6])(?:\s[^>]*)?>(.*)$/i;
const htmlLookahead = 10;
/** 规范化标题文字以便比较锚点。 */
const normalizeLabel = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * 对齐用户点击时的旧条目与刷新后的大纲。常规点击直接返回原条目。
 * 同名同级条目按出现顺序匹配，数量改变时无法确定原目标，取消这次跳转。
 */
export function resolveOutlineItem(item, previous, current) {
  if (previous === current) return item;
  /** 匹配候选标题与目标定位信息。 */
  const matches = (entry) =>
    entry.type === item.type && entry.text === item.text &&
    entry.level === item.level && entry.indent === item.indent;
  const before = previous.filter(matches);
  const after = current.filter(matches);
  if (before.length !== after.length) return null;
  return after[before.indexOf(item)] ?? null;
}

/** 提取节点中的可读标题文本。 */
function labelOf(node) {
  if (node.type === 'html') return '';
  if (node.type === 'image' || node.type === 'imageReference') return node.alt || '';
  if (node.type === 'text') {
    // 引用定义缺失时，保留链接中可见的文字。
    return node.value.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  }
  return node.children?.map(labelOf).join('') ?? node.value ?? ' ';
}

/**
 * 提取标题、嵌套列表和任务状态，所有行号均从 1 开始。
 * @param {string} content 原始 Markdown。
 * @param {Array} [parsedBlocks] 后台分析已经转换好的节点，传入后可省去重复解析。
 */
export function extractItems(content, parsedBlocks) {
  if (!content) return [];
  const items = [];
  let currentHeadingLevel = 0;
  const blocks = parsedBlocks ?? parseMarkdownBlocks(content);
  const tasks = new Map(
    collectTasks(
      { children: blocks },
      (node) => node.children || [],
      (node) =>
        node.type === 'listItem' && typeof node.checked === 'boolean'
          ? { node, checked: node.checked }
          : null,
    ).map(({ node, state }) => [node, state]),
  );

  /** 把标题层级和来源位置写入大纲。 */
  function addHeading(level, text, line, indent) {
    if (!text) return;
    currentHeadingLevel = level;
    items.push({ type: 'heading', level, text, line, ...(indent > 0 ? { indent } : {}) });
  }

  /** 从内联 HTML 中提取标题信息。 */
  function visitHtml(node, indent, start) {
    const lines = node.value.split(/\r\n|\n|\r/);
    for (let i = 0; i < lines.length; i++) {
      const match = htmlHeading.exec(lines[i]);
      if (!match) continue;
      const level = Number(match[1]);
      const closing = new RegExp(`</h${level}>`, 'i');
      const line = start + i;
      let text = match[2];
      let end = i;
      if (!closing.test(text)) {
        let pending = text;
        for (let j = i + 1; j < lines.length && j - i <= htmlLookahead; j++) {
          pending += `\n${lines[j]}`;
          if (closing.test(pending)) {
            text = pending;
            end = j;
            break;
          }
        }
      }
      addHeading(level, normalizeLabel(text.replace(/<[^>]*>/g, '')), line, indent);
      // 未闭合的标题可能把后续 Markdown 一并吞入 HTML，需继续解析余下内容。
      if (!closing.test(text) && end === i && i + 1 < lines.length) {
        visit(parseMarkdownBlocks(lines.slice(i + 1).join('\n')), indent, line);
        return;
      }
      i = end;
    }
  }

  /** 遍历 Markdown 语法树收集可导航标题。 */
  function visit(nodes, indent, offset) {
    for (const node of nodes) {
      const line = node.position.start.line + offset;
      if (node.type === 'heading') {
        addHeading(node.depth, normalizeLabel(labelOf(node)), line, indent);
      } else if (node.type === 'list') {
        node.children.forEach((item, index) => {
          const label = item.children[0];
          const text = label?.type === 'paragraph' ? normalizeLabel(labelOf(label)) : '';
          const entry = {
            type: node.ordered ? 'list-ordered' : 'list-unordered',
            indent,
            ...(node.ordered ? { order: (node.start ?? 1) + index } : {}),
            ...(typeof item.checked === 'boolean'
              ? { checked: item.checked, taskState: tasks.get(item) ?? String(item.checked) }
              : {}),
            text,
            line: item.position.start.line + offset,
            parentLevel: currentHeadingLevel,
          };
          items.push(entry);
          const section = currentHeadingLevel;
          const firstChild = items.length;
          visit(item.children, indent + 1, offset);
          currentHeadingLevel = section;
          if (items.length > firstChild) entry.endLine = item.position.end.line + offset;
          else if (!text && entry.taskState == null) items.pop();
        });
      } else if (node.type === 'html') {
        visitHtml(node, indent, line);
      } else if (node.type === 'blockquote' || node.type === 'footnoteDefinition') {
        const section = currentHeadingLevel;
        visit(node.children, indent + 1, offset);
        currentHeadingLevel = section;
      }
    }
  }
  visit(blocks, 0, 0);
  return items;
}

/** 列表通过结束行识别子项，顶层标题则看相邻条目是否仍属于当前章节。 */
function canCollapseItem(item, next) {
  return (
    item.endLine != null ||
    (item.type === 'heading' &&
      !item.indent &&
      Boolean(next) &&
      (next.type !== 'heading' || next.indent > 0 || next.level > item.level))
  );
}

/** 行号、列表序号和勾选状态可能随编辑改变。把可含任意分隔符的正文放在键的末尾。 */
function collapseKey(item) {
  return `${item.type}:${item.level ?? item.parentLevel}:${item.indent ?? 0}:${item.text}`;
}

/** 只改正文或勾选任务时，条目和位置不变的同名章节也可沿用当前折叠。 */
function sameOutlinePosition(item, other) {
  return (
    item.line === other.line &&
    item.endLine === other.endLine &&
    item.type === other.type &&
    item.level === other.level &&
    item.parentLevel === other.parentLevel &&
    item.indent === other.indent &&
    item.text === other.text
  );
}

/**
 * 将同一文档的折叠状态从旧大纲迁移到新大纲。结构或行号改变时只保留两边都唯一且仍有
 * 子项的分支，不按同名章节的出现顺序猜测。线性扫描，避免全部折叠后逐项查找。
 * @param {Array} previous 折叠时的大纲条目。
 * @param {Array} current 更新后的完整条目，包含当前窗口之外和已隐藏的行。
 * @param {Record<number, boolean>} collapsed 按旧条目索引保存的折叠状态。
 * @returns {Record<number, boolean>} 按新条目索引保存的折叠状态。
 */
export function remapOutlineCollapse(previous, current, collapsed) {
  if (
    previous === current ||
    (previous.length === current.length &&
      previous.every((item, i) => sameOutlinePosition(item, current[i])))
  )
    return collapsed;
  const candidates = new Map();
  for (const index of Object.keys(collapsed)) {
    const item = previous[index];
    if (collapsed[index] && item?.text) candidates.set(collapseKey(item), { from: Number(index) });
  }
  if (!candidates.size) return {};
  // 未折叠的同名项也会造成歧义。先排除旧大纲中的重复，再记录新位置。
  for (let index = 0; index < previous.length; index++) {
    const key = collapseKey(previous[index]);
    const match = candidates.get(key);
    if (match && match.from !== index) candidates.delete(key);
  }
  for (let index = 0; index < current.length; index++) {
    const key = collapseKey(current[index]);
    const match = candidates.get(key);
    if (!match) continue;
    if (match.to != null) candidates.delete(key);
    else match.to = index;
  }
  const next = {};
  for (const { to } of candidates.values()) {
    if (to != null && canCollapseItem(current[to], current[to + 1])) next[to] = true;
  }
  return next;
}

/**
 * 计算层级关系和折叠后的可见性。每个祖先只进出栈各一次，
 * 每行用折叠计数判断可见性，避免长列表反复向前扫描。
 */
export function outlineRows(items, collapsed) {
  const ancestors = [];
  const lists = [];
  let collapsedAncestors = 0;
  let collapsedLists = 0;
  return items.map((item, index) => {
    const section = item.type === 'heading' && !item.indent;
    if (section) {
      while (ancestors.length && ancestors.at(-1).level >= item.level) {
        const popped = ancestors.pop();
        if (collapsed[popped.index]) collapsedAncestors -= 1;
      }
    }
    while (lists.length && item.line > lists.at(-1).endLine) {
      const popped = lists.pop();
      if (collapsed[popped.index]) collapsedLists -= 1;
    }
    const hidden = collapsedAncestors > 0 || collapsedLists > 0;
    const canCollapse = canCollapseItem(item, items[index + 1]);
    const parent = lists.at(-1)?.index ?? ancestors.at(-1)?.index;
    if (section) {
      ancestors.push({ level: item.level, index });
      if (collapsed[index]) collapsedAncestors += 1;
    }
    if (item.endLine != null) {
      lists.push({ index, endLine: item.endLine });
      if (collapsed[index]) collapsedLists += 1;
    }
    return { item, index, parent, hidden, canCollapse };
  });
}
