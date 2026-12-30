import { Kind } from '@mermaid-js/core/parser-kit';
import {
  parseZenuml, ZenumlTokenKind as T, zenumlTokens, ZENUML_PARTICIPANT_KINDS,
} from '@mermaid-js/diagram-zenuml';

// Mermaid 13 提供 ZenUML 解析器，但没有对应的语言服务适配器，需在此映射词法类别。
const categories = new Map();
for (const [category, kinds] of Object.entries({
  comment: [Kind.Comment, Kind.Directive, T.ZenComment, T.Wrapper],
  string: [T.String, T.AsyncText, T.TitleText, T.Divider],
  value: [T.Literal, T.Color, T.Emoji],
  type: [T.Annotator, T.Stereotype],
  variable: [T.Ident],
  number: [T.Number],
  operator: [T.Arrow, T.ReturnArrow, T.Op, T.Equals],
  punctuation: [T.LBrace, T.RBrace, T.LParen, T.RParen, T.Dot, T.Comma, T.Colon, T.Semi],
})) {
  for (const kind of kinds) categories.set(kind, category);
}

/**
 * 把 ZenUML 词法标记转换为编辑器区间。跳过换行和错误标记，并按上下文区分方法调用与构造表达式。
 * @param {string} source ZenUML 原文。
 * @returns {Array<{from:number,to:number,kind:string}>} 以原始 UTF-16 偏移表示的高亮区间。
 */
export function highlightZenUml(source) {
  const tokens = zenumlTokens(source);
  const result = [];
  for (const [i, { kind, range }] of tokens.entries()) {
    if (kind === Kind.Newline || kind === Kind.Error) continue;
    const method = tokens[i - 1]?.kind === T.Dot
      || (kind === T.Ident && tokens[i + 1]?.kind === T.LParen && tokens[i - 1]?.kind !== T.New);
    result.push({
      from: range.start, to: range.end,
      kind: method ? 'function' : categories.get(kind) ?? 'keyword',
    });
  }
  return result;
}

const annotations = ZENUML_PARTICIPANT_KINDS.filter(name => name !== 'participant')
  .map(name => '@' + name[0].toUpperCase() + name.slice(1));
const statements = [
  'title', 'accTitle', 'accDescr', 'group', 'if', 'while', 'for', 'forEach', 'loop', 'opt',
  'par', 'try', 'critical', 'section', 'frame', 'ref', 'return', 'new', 'const', 'readonly',
  'static', 'await', '@return', '@reply',
];
const templates = {
  if: 'if (${1:condition}) {\n  ${2:Service.run()}\n}',
  group: 'group ${1:Backend} {\n  @Database ${2:DB}\n}',
  loop: 'loop (${1:condition}) {\n  ${2:Service.run()}\n}',
  try: 'try {\n  ${1:Service.run()}\n} catch (${2:error}) {\n  ${3:return error}\n}',
  ref: 'ref("${1:Title}", ${2:Service})',
};

/**
 * 在解析器报告的当前位置生成语句、参与者、方法和表达式候选。
 * @param {string} source 包含图表声明的 ZenUML 原文。
 * @param {number} [offset=source.length] 光标在源码中的 UTF-16 偏移。
 * @returns {Array} 可直接插入或替换当前词的建议，字符串和注释中返回空数组。
 */
export function completeZenUml(source, offset = source.length) {
  const { probe, symbols, tokens, statements: spans } = parseZenuml(source, { keepTokens: true, probe: offset });
  if (probe.mode !== 'INITIAL' && probe.mode !== 'paren') return [];
  const { start, end, kind, length } = tokens;
  /** 取得未加工的时序片段。 */
  const raw = i => source.slice(start[i], end[i]);
  const line = source.slice(source.lastIndexOf('\n', offset - 1) + 1, offset);
  const partialArrow = line.match(/-{1,2}$/)?.[0];
  const from = partialArrow ? offset - partialArrow.length : probe.prefix.start;
  const prefix = source.slice(from, offset).toLowerCase();
  const before = line.slice(0, line.length - (offset - from)).trim();
  let to = offset;
  let previous = -1;
  for (let i = 0; i < length && start[i] <= offset; i++) {
    if (end[i] <= from && kind[i] !== Kind.Newline && kind[i] !== Kind.EOF) previous = i;
    if (end[i] < offset) continue;
    if (start[i] < offset && ['comment', 'string'].includes(categories.get(kind[i]))) return [];
    if (start[i] === from && (kind[i] === T.Ident || kind[i] === T.Annotator
      || (kind[i] >= T.Header && !categories.has(kind[i])))) to = end[i];
  }
  const items = new Map();
  /** 追加识别出的语法项。 */
  function add(label, kind, insertText = label) {
    if (label.toLowerCase().startsWith(prefix)) items.set(label, { label, kind, from, to, insertText });
  }
  /** 提取时序图参与方。 */
  function participants() {
    for (const { name, range } of symbols) {
      if (range.start !== from) add(name, 'variable', source.slice(range.start, range.end));
    }
  }

  if (partialArrow) {
    add('->', 'operator');
    add('-->', 'operator');
  } else if (kind[previous] === T.Dot && previous > 0) {
    // 只列出同一接收者已经调用过的方法，光标后已有参数列表时不再插入括号。
    const receiver = raw(previous - 1);
    const hasArgs = /^\s*\(/.test(source.slice(to));
    for (let i = 2; i < length; i++) {
      if (kind[i - 1] !== T.Dot || kind[i + 1] !== T.LParen || start[i] === from) continue;
      if (raw(i - 2) === receiver) add(raw(i), 'function', raw(i) + (hasArgs ? '' : '()'));
    }
  } else if (/(?:->|@return|@reply|\bnew|@Starter\(|\bref\(.*,)$/.test(before)) {
    participants();
    if (probe.expected.includes(T.New)) add('new', 'keyword');
  } else if (probe.mode === 'paren' || /\breturn$/.test(before)) {
    for (const label of ['true', 'false', 'null', 'nil']) add(label, 'value');
    for (let i = 1; i < length && start[i] < from; i++) {
      if (kind[i] === T.Equals && kind[i - 1] === T.Ident) add(raw(i - 1), 'variable');
    }
  } else if (/(?:=|\bawait)$/.test(before)) {
    participants();
    add('new', 'keyword');
    if (before.endsWith('=')) add('await', 'keyword');
  } else if (!before || /[{};]$/.test(before)) {
    for (const label of annotations) add(label, 'type');
    if (spans.some(s => s.kind === 'group' && s.range.start < from && s.range.end >= offset
      && kind[previous] !== T.RBrace)) return [...items.values()];
    for (const label of statements) add(label, templates[label] ? 'snippet' : 'keyword', templates[label]);
    if (kind[previous] === T.RBrace) {
      if (probe.expected.includes(T.Else)) add('else', 'keyword');
      if (probe.expected.includes(T.Catch)) add('catch', 'keyword');
      if (probe.expected.includes(T.Finally)) add('finally', 'keyword');
    }
    participants();
  } else if (probe.expected.includes(T.As)) {
    add('as', 'keyword');
    if (!before.startsWith('@')) {
      add('->', 'operator');
      add('-->', 'operator');
    }
  }
  return [...items.values()];
}
