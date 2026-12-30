import { diagramStart, preprocess } from '@mermaid-js/core/preprocess';
import { createLanguageService, firstPartyFacets } from '@mermaid-js/language-service';
import { completeData, highlightData, maskGanttPrefixes } from './data';
import { completeGraphs, graphCompletionSource, highlightGraphs } from './graphs';
import { completeSpecial } from './special';
import { completeZenUml, highlightZenUml } from './zenuml';

export { inlineMarkdown, mermaidFences } from '@mermaid-js/language-service';
export { parseMermaidDiagnostic } from './diagnostic';

const service = createLanguageService();

// 上游只枚举已加载的语法。首行候选固定列出支持的图类型，避免打开过的文档影响列表。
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

/** 生成图表语法信息。 */
function describe(source) {
  const pre = preprocess(source);
  const start = diagramStart(source, pre);
  const header = /^[\w-]+/.exec(source.slice(start))?.[0] ?? '';
  return { start, header, pre };
}

/**
 * 按图表类型预加载解析模块，不加载渲染器。分栏与所见即所得编辑器并发请求时复用 Mermaid 的加载缓存。
 * @param {Iterable<string>} [sources] 每项为一段独立源码，有前置配置时一并加载 YAML。省略时预加载全部语法。
 * @returns {Promise<unknown>} 加载完成后即可同步查询这些图表的补全和高亮。
 */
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

/** 捕获本次语言分析所需状态。 */
function snapshot(text, header) {
  // 服务会按 URI 缓存最近一次快照。取得独立快照后立即关闭，避免保留旧语法树或让相邻代码块共享符号。
  const doc = service.update('mermaid', header === 'gantt' ? maskGanttPrefixes(text) : text);
  service.close('mermaid');
  return doc;
}

/** 生成图表高亮分词。 */
function tokens(doc) {
  return doc.semanticTokens().map(({ range: { start: from, end: to }, type }) => ({
    from, to, kind: type,
  }));
}

/**
 * 按原文偏移合并两组有序区间，每组内部不得重叠。补充区间优先，例如甘特任务文本内的状态词。
 * 被覆盖的基础区间只保留两侧剩余部分，所有区间均为左闭右开的 UTF-16 偏移。
 */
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

/**
 * 根据语法快照生成高亮区间，再细分数据字段、图形元信息和前置配置。
 * @param {string} source 单个 Mermaid 代码块的完整正文，不含 Markdown 围栏。
 * @returns {Array<{from:number,to:number,kind:string}>} 按原文顺序排列的左闭右开区间，可直接用于编辑器装饰。
 */
export function highlightMermaid(source) {
  const { start, header, pre } = describe(source);
  const doc = snapshot(source, header);
  let spans = doc.type === 'zenuml' ? highlightZenUml(source) : tokens(doc);
  // 错误的图表声明可能让整图失去语义标记。保留能识别的声明关键字，单独标记误输入的数字后缀。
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
  // 官方服务能补全前置配置但不标记其字段。临时添加 YAML 图头解析，再扣除图头长度并换算回原文偏移。
  if (pre.frontMatter) {
    const { start, end } = pre.frontMatter.yamlRange;
    const yaml = tokens(snapshot('yaml\n' + source.slice(start, end), 'yaml'));
    spans = overlay(spans, yaml.filter(t => t.from >= 5).map(t => ({
      ...t, from: start + t.from - 5, to: start + t.to - 5,
    })));
  }
  return spans;
}

/** 构造结构相关的补全项。 */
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

/** 图表声明、前置配置和正文分别处理。注释内禁用补全，字符串内部只保留能识别其具体语法的数据项。 */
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

/**
 * 合并官方语法建议与编辑器补充项。同名候选保留第一项，丢弃超出源码或未覆盖光标的替换范围。
 * @param {string} source 单个图表的原始源码，应先用 prepareMermaid 加载对应语法。
 * @param {number} [offset=source.length] 从源码起点计算的 UTF-16 光标偏移。
 * @returns {{from:number,to:number,items:Array}} 顶层范围取首项，空列表时收拢到光标。各候选也携带自己的替换范围。
 */
export function completeMermaid(source, offset = source.length) {
  const unique = new Map();
  for (const item of suggestions(source, offset)) {
    if (item.from < 0 || item.from > offset || item.to < offset || item.to > source.length) continue;
    if (!unique.has(item.label)) unique.set(item.label, item);
  }
  const items = [...unique.values()];
  return { from: items[0]?.from ?? offset, to: items[0]?.to ?? offset, items };
}
