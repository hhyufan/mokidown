import { commitPrefixes } from '../../utils/mermaidCommitLabels';
import { prepareGantt } from '../../utils/mermaidGantt';

// The renderer uses #58; to keep the colon inside a task name. The parser needs
// a one-code-unit substitute so every completion and token still fits the source.
export const maskGanttPrefixes = source => prepareGantt(source, '：');

const formats = {
  dateformat: ['YYYY-MM-DD', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD HH:mm:ss', 'HH:mm', 'X', 'x'],
  axisformat: ['%Y-%m-%d', '%m-%d', '%m/%d', '%H:%M', '%b %d', '%Y-%m'],
  todaymarker: ['off'],
};
const intervals = ['day', 'week', 'month', 'hour', 'minute', 'second', 'millisecond'];
const gitId = /^(?:commit|merge)\b(?:[^"'%]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')*?\bid:\s*(["']?)([a-z]*)$/i;

function choices(items, word, offset, suffix = '', kind = 'value') {
  return items.filter(label => label.toLowerCase().startsWith(word.toLowerCase()))
    .map(label => ({ label, kind, insertText: label, from: offset - word.length, to: offset + suffix.length }));
}

function prefixes(word, offset, rest, bracket, quote) {
  if (quote === '' && /^\s*["']/.test(rest)) return [];
  const suffix = /^[a-z]*/i.exec(rest)[0];
  const next = rest.slice(suffix.length);
  const separator = /^(?:[:：(!\]]|#58;)/.test(next) ? '' : bracket ? '] ' : ': ';
  return choices(commitPrefixes, word, offset, suffix, 'type').map(item => {
    const text = item.label + separator;
    // Git ids must be quoted. Keep an existing closing quote from the editor.
    if (quote !== undefined && (!quote || !next)) {
      const end = quote || '"';
      return { ...item, kind: 'snippet', insertText: (quote ? '' : end) + text + '${1:message}' + end };
    }
    return { ...item, insertText: text };
  });
}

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

function seriesValues(doc, offset, type, rest) {
  const [kind, close] = type === 'radar' ? ['axis', '}'] : ['category', ']'];
  if (rest && rest !== close) return [];
  const symbols = doc.symbols().filter(s => s.kind === kind && s.range.start < offset);
  if (!symbols.length) return [];
  const values = symbols.map((_, i) => '${' + (i + 1) + ':1}').join(', ');
  return [snippet('values', values + (rest ? '' : close), offset)];
}

// Mermaid's Sankey lexer only recognizes ASCII fields. Keep the names in
// localized rows available to the editor, including CSV labels with commas.
const sankeyRow = /^(?![ \t]*%%)("(?:[^"\r\n]|"")*"|[^",\r\n]+),("(?:[^"\r\n]|"")*"|[^",\r\n]+),[ \t]*(\d+(?:\.\d+)?)[ \t]*$/dgm;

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

// Supplement the native language service only where it has no syntax for a
// MokiDown feature, a free-form value, or the first row of an empty chart.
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
      // Task data is a single string token, split at the task and actor names.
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
