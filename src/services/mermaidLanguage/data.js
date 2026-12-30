import { commitPrefixes } from '../../utils/mermaidCommitLabels';
import { prepareGantt } from '../../utils/mermaidGantt';

// 给甘特图解析器传入任务名前缀的等长副本。渲染时可用 #58; 转义冒号，编辑时改用单个全角冒号，避免后续标记和补全偏移错位。
/** 屏蔽影响甘特图词法识别的前缀。 */
export const maskGanttPrefixes = source => prepareGantt(source, '：');

const formats = {
  dateformat: ['YYYY-MM-DD', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD HH:mm:ss', 'HH:mm', 'X', 'x'],
  axisformat: ['%Y-%m-%d', '%m-%d', '%m/%d', '%H:%M', '%b %d', '%Y-%m'],
  todaymarker: ['off'],
};
const intervals = ['day', 'week', 'month', 'hour', 'minute', 'second', 'millisecond'];
const gitId = /^(?:commit|merge)\b(?:[^"'%]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*?\bid:\s*(["']?)([a-z]*)$/i;

/** 构造枚举型候选项。 */
function choices(items, word, offset, suffix = '', kind = 'value') {
  return items.filter(label => label.toLowerCase().startsWith(word.toLowerCase()))
    .map(label => ({ label, kind, insertText: label, from: offset - word.length, to: offset + suffix.length }));
}

/** 筛选当前位置适用的前缀。 */
function prefixes(word, offset, rest, bracket, quote) {
  if (quote === '' && /^\s*["']/.test(rest)) return [];
  const suffix = /^[a-z]*/i.exec(rest)[0];
  const next = rest.slice(suffix.length);
  const separator = /^(?:[:：(!\]]|#58;)/.test(next) ? '' : bracket ? '] ' : ': ';
  return choices(commitPrefixes, word, offset, suffix, 'type').map(item => {
    const text = item.label + separator;
    // Git 提交 ID 必须带引号，保留编辑器已经补齐的结束引号。
    if (quote !== undefined && (!quote || !next)) {
      const end = quote || '"';
      return { ...item, kind: 'snippet', insertText: (quote ? '' : end) + text + '${1:message}' + end };
    }
    return { ...item, insertText: text };
  });
}

/** 生成带占位的补全片段。 */
function snippet(label, insertText, offset) {
  return { label, insertText, from: offset, to: offset, kind: 'snippet' };
}

const rows = {
  gantt: ['task', '${1:Task} :${2:id}, ${3:2026-01-01}, ${4:1d}'],
  pie: ['slice', '"${1:Label}": ${2:10}'],
  journey: ['task', '${1:Task}: ${2:5}: ${3:Actor}'],
  timeline: ['period', '${1:2026} : ${2:Event}'],
  quadrantChart: ['point', '${1:Point}: [${2:0.5}, ${3:0.5}]'],
  treemap: ['leaf', '"${1:Item}": ${2:10}'],
  packet: ['+8', '+${1:8}: "${2:Field}"'],
};

/** 解析看板中的当前行。 */
function kanbanRow(doc, offset, indent) {
  const column = doc.symbols().find(s => s.kind === 'column' && s.range.start < offset);
  const depth = column && doc.lines().position(column.nameRange.start).column;
  const items = [];
  if (!column || indent <= depth) items.push(snippet('column', '${1:todo}[${2:To do}]', offset));
  if (column) {
    const pad = indent <= depth ? ' '.repeat(depth + 2 - indent) : '';
    items.push(snippet('card', pad + '${1:item}[${2:Task}]@{ priority: ${3:High} }', offset));
  }
  return items;
}

/** 按光标之前已声明的轴或分类数生成逐项可编辑的数值，沿用已有的右括号。 */
function seriesValues(doc, offset, type, rest) {
  const [kind, close] = type === 'radar' ? ['axis', '}'] : ['category', ']'];
  if (rest && rest !== close) return [];
  const symbols = doc.symbols().filter(s => s.kind === kind && s.range.start < offset);
  if (!symbols.length) return [];
  const values = symbols.map((_, i) => '${' + (i + 1) + ':1}').join(', ');
  return [snippet('values', values + (rest ? '' : close), offset)];
}

// Mermaid 的桑基图词法器只识别 ASCII 字段。单独收集非英文名称，保留带引号字段中的逗号和双引号转义。
const sankeyRow = /^(?![ \t]*%%)("(?:[^"\r\n]|"")*"|[^",\r\n]+),("(?:[^"\r\n]|"")*"|[^",\r\n]+),[ \t]*(\d+(?:\.\d+)?)[ \t]*$/dgm;

/** 提取桑基图数据项。 */
function sankeyItems(source, offset, line, rest) {
  const out = line || rest ? [] : [snippet('source,target,value', '${1:Source},${2:Target},${3:10}', offset)];
  if (!/[\u0080-\uffff]/.test(source)) return out;
  const field = /^(?:("(?:[^"]|"")*"|[^",]+),\s*)?([^",]*)$/.exec(line);
  if (!field) return out;
  const names = new Set();
  for (const row of source.matchAll(sankeyRow)) {
    if (row.index <= offset && offset <= row.index + row[0].length) continue;
    names.add(row[1].trim());
    names.add(row[2].trim());
  }
  names.delete(field[1]?.trim());
  return [...out, ...choices([...names], field[2], offset, /^[^,"]*/.exec(rest)[0].trimEnd(), 'variable')];
}

/**
 * 为原生语法未覆盖的自由输入值、空行模板及 MokiDown 提交前缀生成候选。
 * @param {string} source 未替换甘特前缀的图表正文。
 * @param {number} offset 原文中的 UTF-16 光标偏移。
 * @param {string} diagram 原始图表声明，允许带 -beta 后缀。
 * @param {Object} doc 与源码等长的解析快照，提供折叠区、符号和行列信息。
 * @returns {Array} 包含替换范围的补充项。注释行与已识别的多行无障碍描述内不补全。
 */
export function completeData(source, offset, diagram, doc) {
  const type = diagram.replace(/-beta$/, '');
  if (!Object.hasOwn(rows, type) && !['gitGraph', 'kanban', 'sankey', 'xychart', 'radar'].includes(type)) return [];
  if (/accDescr\s*\{/i.test(source) && doc.foldingRanges().some(({ kind, range }) =>
    kind === 'accDescr' && range.start < offset && offset < range.end)) return [];
  const start = source.lastIndexOf('\n', offset - 1) + 1;
  const line = source.slice(start, offset).trimStart();
  const rest = source.slice(offset).split(/\r?\n/, 1)[0];
  if (line.startsWith('%%')) return [];
  if (!line && !rest && Object.hasOwn(rows, type)) return [snippet(...rows[type], offset)];
  switch (type) {
    case 'gitGraph': {
      const match = gitId.exec(line);
      if (match) return prefixes(match[2], offset, rest, false, match[1]);
      break;
    }
    case 'gantt': {
      const option = /^(dateFormat|axisFormat|tickInterval|todayMarker)\s+(.*)$/i.exec(line);
      if (option) {
        const key = option[1].toLowerCase();
        const word = option[2];
        const count = /^\d+/.exec(word)?.[0] ?? '1';
        return choices(formats[key] ?? intervals.map(unit => count + unit), word, offset, rest.trimEnd());
      }
      const prefix = /^(\[?)([a-z]*)$/i.exec(line);
      if (prefix && line) return prefixes(prefix[2], offset, rest, prefix[1]);
      break;
    }
    case 'journey': {
      const score = /^(?!(?:title|section|accTitle|accDescr)\b)[^:#%]+:\s*(\d*)$/i.exec(line);
      if (score) return choices(['1', '2', '3', '4', '5'], score[1], offset, /^\d*/.exec(rest)[0]);
      break;
    }
    case 'kanban':
      if (!line && !rest) return kanbanRow(doc, offset, offset - start);
      if (/\]$/.test(line) && !rest) return [snippet('@{', '@{ assigned: ${1:User}, priority: ${2:High} }', offset)];
      break;
    case 'xychart':
      if (/^(?:bar|line)\s*\[\s*$/.test(line)) return seriesValues(doc, offset, type, rest);
      break;
    case 'radar':
      if (/^curve\s+.+\{\s*$/.test(line)) return seriesValues(doc, offset, type, rest);
      break;
    case 'sankey':
      return sankeyItems(source, offset, line, rest);
  }
  return [];
}

const prefixParts = /^(\[?)([a-z]+)(?:(\()([^()\r\n]+)(\)))?(!)?(:|：|#58;|\])\s*\S/i;
const partKinds = ['punctuation', 'type', 'punctuation', 'property', 'punctuation', 'operator', 'punctuation'];

/** 标记行首的指令关键字。 */
function highlightPrefix(text, from, out) {
  const match = prefixParts.exec(text);
  if (!match || !!match[1] !== (match[7] === ']') || !commitPrefixes.includes(match[2].toLowerCase())) return;
  for (const [index, kind] of partKinds.entries()) {
    const part = match[index + 1];
    if (!part) continue;
    out.push({ from, to: from + part.length, kind });
    from += part.length;
  }
}

const taskFields = /[:,]|\b(?:done|active|crit|milestone|vert|after|until|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|\d+(?:\.\d+)?(?:ms|[dwymMhs])?)\b/g;

/**
 * 按图表语义细分提交前缀、任务字段和桑基图数据，不改变原生标记。
 * @param {string} source 原始图表正文。
 * @param {string} diagram 原始图表声明。
 * @param {Array} spans 按源码顺序排列的语义标记，用于区分提交 ID 和普通字符串。
 * @returns {Array} 仅返回需要覆盖原生着色的区间，交由上层合并。
 */
export function highlightData(source, diagram, spans) {
  const out = [];
  if (diagram === 'sankey' || diagram === 'sankey-beta') {
    for (const row of source.matchAll(sankeyRow)) {
      for (const [index, [from, to]] of row.indices.slice(1).entries()) {
        out.push({ from, to, kind: index === 2 ? 'number' : 'variable' });
      }
    }
    return out;
  }
  if (!['gitGraph', 'gantt', 'journey'].includes(diagram)) return out;
  for (const [index, { from, to, kind }] of spans.entries()) {
    const text = source.slice(from, to);
    if (diagram === 'gitGraph') {
      const previous = spans[index - 1];
      if (/^['"]/.test(text) && previous && source.slice(previous.from, previous.to) === 'id:') {
        highlightPrefix(text.slice(1, -1), from + 1, out);
      }
    } else if (diagram === 'gantt' && kind === 'variable') {
      highlightPrefix(text, from, out);
    } else if (kind === 'string' && /^[:,]/.test(text)) {
      // 任务数据整体被识别为字符串，只细分状态、时间和分隔符，任务名与参与者仍沿用原色。
      for (const match of text.matchAll(taskFields)) {
        const start = from + match.index;
        const field = match[0];
        const token = /^\d/.test(field) ? 'number' : field.length === 1 ? 'punctuation' : 'keyword';
        out.push({ from: start, to: start + field.length, kind: token });
      }
    }
  }
  return out;
}
