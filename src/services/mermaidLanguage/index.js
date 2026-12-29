import { diagramStart, preprocess } from '@mermaid-js/core/preprocess';
import { createLanguageService, firstPartyFacets } from '@mermaid-js/language-service';
import { completeData, highlightData, maskGanttPrefixes } from './data';
import { completeGraphs, graphCompletionSource, highlightGraphs } from './graphs';
import { completeSpecial } from './special';
import { completeZenUml, highlightZenUml } from './zenuml';

export { inlineMarkdown, mermaidFences } from '@mermaid-js/language-service';
export { parseMermaidDiagnostic } from './diagnostic';

const service = createLanguageService();

// The upstream list only contains the grammars already loaded. Keep the initial
// picker independent of which documents have been visited in this window.
const headers = [
  'flowchart', 'graph', 'flowchart-elk', 'sequenceDiagram', 'classDiagram',
  'stateDiagram-v2', 'stateDiagram', 'erDiagram', 'requirementDiagram',
  'gitGraph', 'gantt', 'pie', 'journey', 'timeline', 'mindmap', 'quadrantChart',
  'kanban', 'eventmodeling', 'C4Context', 'C4Container', 'C4Component',
  'C4Dynamic', 'C4Deployment', 'c4-beta', 'zenuml', 'info',
  ...['agentflow', 'architecture', 'block', 'swimlane', 'usecase', 'xychart',
    'sankey', 'packet', 'radar', 'venn', 'treemap', 'treeView', 'wardley',
    'ishikawa', 'cynefin', 'railroad', 'railroad-ebnf', 'railroad-abnf',
    'railroad-peg', 'json', 'yaml'].flatMap(name => [name, name + '-beta']),
];

function describe(source) {
  const pre = preprocess(source);
  const start = diagramStart(source, pre);
  const header = /^[\w-]+/.exec(source.slice(start))?.[0] ?? '';
  return { start, header, pre };
}

// Imports parser facets only, never the renderer. Each load is memoized by
// Mermaid, including concurrent requests from the split and WYSIWYG editors.
export function prepareMermaid(sources) {
  if (!sources) return service.preload();
  const types = new Set();
  for (const source of sources) {
    const { start, pre } = describe(source);
    if (pre.frontMatter) types.add('yaml');
    const body = source.slice(start);
    const entry = firstPartyFacets.find(row => row.detector(body));
    if (entry) types.add(entry.id);
  }
  return service.preload({ types: [...types] });
}

function snapshot(text, header) {
  // The service retains the latest snapshot per URI. Don't keep closed notes
  // or their ASTs alive, and don't share symbols between adjacent fences.
  const doc = service.update('mermaid', header === 'gantt' ? maskGanttPrefixes(text) : text);
  service.close('mermaid');
  return doc;
}

function tokens(doc) {
  return doc.semanticTokens().map(({ range: { start: from, end: to }, type }) => ({
    from, to, kind: type,
  }));
}

// More specific spans (e.g. a status inside a Gantt task) take precedence.
// Both inputs are ordered, non-overlapping UTF-16 ranges.
function overlay(base, extra) {
  if (!extra.length) return base;
  const result = [];
  let index = 0;
  for (const token of base) {
    let { from } = token;
    while (index < extra.length && extra[index].to <= from) index++;
    for (let i = index; i < extra.length && extra[i].from < token.to; i++) {
      if (from < extra[i].from) result.push({ ...token, from, to: extra[i].from });
      from = extra[i].to;
    }
    if (from < token.to) result.push({ ...token, from });
  }
  return result.concat(extra).sort((a, b) => a.from - b.from);
}

export function highlightMermaid(source) {
  const { start, header, pre } = describe(source);
  const doc = snapshot(source, header);
  let spans = doc.type === 'zenuml' ? highlightZenUml(source) : tokens(doc);
  // Invalid headers can leave the entire diagram without semantic tokens.
  // Preserve the recognized keyword and color an accidental number separately.
  if (header && !spans.some(token => token.from <= start && token.to > start)) {
    const stem = header.replace(/\d+$/, '');
    if (headers.includes(stem)) {
      spans = overlay(spans, [
        { from: start, to: start + stem.length, kind: 'keyword' },
        ...(stem === header ? [] : [{ from: start + stem.length, to: start + header.length, kind: 'number' }]),
      ]);
    }
  }
  if (doc.facet?.id === 'json') {
    for (const span of spans) {
      if ((span.kind === 'string' || span.kind === 'variable') && /^\s*:/.test(source.slice(span.to))) {
        span.kind = 'property';
      }
    }
  }
  spans = overlay(spans, highlightData(source, header, spans));
  spans = overlay(spans, highlightGraphs(source, header, spans));
  // The official service completes configuration keys but omits their tokens.
  if (pre.frontMatter) {
    const { start, end } = pre.frontMatter.yamlRange;
    const yaml = tokens(snapshot('yaml\n' + source.slice(start, end), 'yaml'));
    spans = overlay(spans, yaml.filter(t => t.from >= 5).map(t => ({
      ...t, from: start + t.from - 5, to: start + t.to - 5,
    })));
  }
  return spans;
}

function structureItems(source, offset, header) {
  const line = source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset);
  const yaml = header.startsWith('yaml');
  const match = yaml ? /(?:^|:\s+|-\s+)([a-z]*)$/i.exec(line.trimStart())
    : /(?:^|[:[,])\s*([a-z]*)$/i.exec(line);
  if (!match) return [];
  const prefix = match[1];
  const from = offset - prefix.length;
  const to = offset + /^[a-z]*/i.exec(source.slice(offset))[0].length;
  const values = ['true', 'false', 'null'].map(label => ({ label, kind: 'value', insertText: label }));
  if (yaml && !line.trim()) {
    values.push({ label: 'key', kind: 'snippet', insertText: '${1:key}: ${2:value}' },
      { label: '- item', kind: 'snippet', insertText: '- ${1:item}' });
  }
  if (!yaml) {
    values.push({ label: '{}', kind: 'snippet', insertText: '{"${1:key}": ${2:null}}' },
      { label: '[]', kind: 'snippet', insertText: '[${1:null}]' });
  }
  return values.filter(item => item.label.startsWith(prefix)).map(item => ({ ...item, from, to }));
}

function suggestions(source, offset) {
  const { start, header, pre } = describe(source);
  const prefix = source.slice(start, offset);
  const inConfig = pre.diagnostics.some(d => d.code === 'UNCLOSED_FRONT_MATTER');
  if (offset >= start && offset <= start + header.length && !inConfig
    && !/^\s*%%/.test(source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset))) {
    return headers.filter(label => label.toLowerCase().startsWith(prefix.toLowerCase()))
      .map(label => ({ label, insertText: label, from: start, to: start + header.length, kind: 'keyword' }));
  }
  const doc = snapshot(graphCompletionSource(source, header), header);
  const native = doc.completions(offset).map(({ range, ...item }) => ({
    ...item, from: range.start, to: range.end,
  }));
  if (offset < start || inConfig) return native;
  if (doc.type === 'zenuml') return completeZenUml(source, offset);
  const token = doc.semanticTokens().find(t => t.range.start < offset && offset <= t.range.end);
  if (token?.type === 'comment') return [];
  if (token?.type === 'macro' && source.startsWith('%%', token.range.start)) return native;
  const extra = completeData(source, offset, header, doc) ?? [];
  if (token?.type !== 'string' || token.range.end === offset) {
    extra.push(...completeGraphs(source, offset, header), ...completeSpecial(source, offset, header, doc));
    if (doc.facet?.id === 'json') extra.push(...structureItems(source, offset, header));
  }
  return extra.some(item => item.exclusive) ? extra : [...native, ...extra];
}

export function completeMermaid(source, offset = source.length) {
  const unique = new Map();
  for (const item of suggestions(source, offset)) {
    if (item.from < 0 || item.from > offset || item.to < offset || item.to > source.length) continue;
    if (!unique.has(item.label)) unique.set(item.label, item);
  }
  const items = [...unique.values()];
  return { from: items[0]?.from ?? offset, to: items[0]?.to ?? offset, items };
}
