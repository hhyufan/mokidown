import { repeatsProse } from './inlineOverlap';

// 仅在明确的源码语言中识别。Markdown 围栏由 sourceContext 先切出，正文中的 # 和 // 没有注释含义。
const dialects = [
  {
    language: /^(?:js|jsx|mjs|cjs|javascript(?:react)?|ts|tsx|mts|cts|typescript(?:react)?)$/,
    line: '//',
    block: '/*',
    end: '*/',
    regex: true,
  },
  {
    language:
      /^(?:c|cpp|c\+\+|csharp|c#|cs|java|kotlin|kt|swift|dart|go|golang|rust|rs|scala|objective-c|php|jsonc|json5|scss|less|sass|solidity|groovy|protobuf)$/,
    line: '//',
    block: '/*',
    end: '*/',
  },
  { language: /^(?:css|postcss)$/, block: '/*', end: '*/' },
  { language: /^(?:html|xml|xhtml|svg|vue|svelte)$/, block: '<!--', end: '-->', markup: true },
  {
    language: /^(?:sql|mysql|sqlite|pgsql|postgresql|tsql|plsql)$/,
    line: '--',
    block: '/*',
    end: '*/',
  },
  { language: /^(?:py|python|python3)$/, line: '#', triple: true },
  { language: /^(?:sh|shell|shellscript|bash|zsh|fish|yaml|yml)$/, line: '#', spaced: true },
  { language: /^(?:ruby|rb|r|perl|toml|julia|dockerfile|makefile|graphql)$/, line: '#' },
  { language: /^(?:powershell|ps1)$/, line: '#', block: '<#', end: '#>' },
  { language: /^lua$/, line: '--', block: '--[[', end: ']]' },
  { language: /^(?:hs|haskell)$/, line: '--', block: '{-', end: '-}' },
  { language: /^(?:matlab|tex|latex)$/, line: '%' },
];

/** 跳过字符串和正则字面量里的转义、字符组及伪注释，不把未闭合的普通字符串带到下一行。 */
function literalEnd(source, start, quote, regex) {
  const multiline = quote.length > 1 || quote === '\x60';
  let group = false;
  for (let i = start + quote.length; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') i++;
    else if (!multiline && /[\r\n\u2028\u2029]/.test(ch)) return i;
    else if (regex && ch === '[') group = true;
    else if (regex && ch === ']') group = false;
    else if (!group && source.startsWith(quote, i)) return i + quote.length;
  }
  return source.length;
}

/** 扫描光标前有界源码，返回尚未结束的注释及正文偏移；字符串、URL 和已闭合的注释不参与续写。 */
export function commentContext({ language, prefix = '' }) {
  const id = language?.toLowerCase();
  const rule = dialects.find(({ language: pattern }) => pattern.test(id));
  if (!rule) return null;
  const { line, block, end, markup } = rule;
  if (!(line && prefix.includes(line)) && !(block && prefix.includes(block))) return null;
  const newline = /[\r\n\u2028\u2029]/g;
  let inTag = false;
  for (let i = 0; i < prefix.length;) {
    const ch = prefix[i];
    if (block && prefix.startsWith(block, i)) {
      const bodyStart = i + block.length;
      const close = prefix.indexOf(end, bodyStart);
      if (close < 0) return { kind: 'block', marker: block, end, bodyStart };
      i = close + end.length;
      continue;
    }
    if (markup && (ch === '<' || ch === '>')) inTag = ch === '<';
    if (markup && !inTag) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '\x60') {
      const quote = rule.triple && prefix.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
      i = literalEnd(prefix, i, quote, false);
      continue;
    }
    if (line && prefix.startsWith(line, i)) {
      // 裸 URL、解释器指令和 shell 变量中的 # 不代表行注释。
      if (
        (line === '//' && prefix[i - 1] === ':') ||
        (line === '#' &&
          ((i === 0 && prefix[1] === '!') || (rule.spaced && i && !/[\s;|&]/.test(prefix[i - 1]))))
      ) {
        i += line.length;
        continue;
      }
      newline.lastIndex = i + line.length;
      if (!newline.test(prefix)) return { kind: 'line', marker: line, bodyStart: i + line.length };
      i = newline.lastIndex;
      continue;
    }
    if (
      rule.regex &&
      ch === '/' &&
      /(?:^|[=(,:;[!?]|=>|\breturn)\s*$/.test(prefix.slice(Math.max(0, i - 32), i))
    ) {
      i = literalEnd(prefix, i, '/', true);
      continue;
    }
    i += ch === '\\' ? 2 : 1;
  }
  return null;
}

/** 过滤明显的声明、赋值、调用和查询，不因说明中引用函数名或含有英文单词就拒绝整句。 */
function looksLikeCode(text) {
  return (
    /^(?:(?:export|default|async|public|static|private|protected)\s+)*(?:const|var|function|class|interface|enum|import|def|fn|struct|package)\s+\S/.test(
      text,
    ) ||
    /^(?:let\s+(?:[\w$]+\s*(?:[=:;]|$)|[[{])|using\s+[\w.]+;)/.test(text) ||
    /^(?:if|while|for|switch|catch|with)\s*\(|^(?:try|else|finally)\s*\{|^(?:return|throw|await|yield)\s+(?:\S+|.+;)$/.test(
      text,
    ) ||
    /^(?:new\s+)?[\w$]+(?:\.[\w$]+)*(?:\s*[+\-*/]?=|\(.*\)\s*;?$)|^(?:async\s+)?\([^)]*\)\s*=>/.test(
      text,
    ) ||
    /^(?:select\b.+\bfrom|insert\s+into|update\b.+\bset|delete\s+from|create\s+table)\b/i.test(
      text,
    ) ||
    /^(?:[\x60~]{3}|[{};]|<\/?[a-z][^>]*>)/i.test(text)
  );
}

/** 只续写当前行的注释正文，不允许模型关闭注释、另起代码行或重复光标两侧已有的文本。 */
export function cleanCommentInsertion(text, { prefix = '', suffix = '' }, comment) {
  if (!comment) return text;
  const { marker, end, bodyStart } = comment;
  const current = prefix
    .slice(bodyStart)
    .split(/[\r\n\u2028\u2029]/)
    .at(-1);
  const left = marker === '/*' ? current.replace(/^\s*\*+/, '') : current;
  const right = suffix
    .split(/[\r\n\u2028\u2029]/, 1)[0]
    .split(end, 1)[0]
    .trimEnd();
  let value = text
    .trimStart()
    .split(/[\r\n\u2028\u2029]/, 1)[0]
    .trimEnd();
  const escaped = /(?<!\\)\\(?:r\\)?n/.exec(value);
  if (escaped) {
    const next = value.slice(escaped.index + escaped[0].length).trimStart();
    if (next.startsWith(marker) || looksLikeCode(next))
      value = value.slice(0, escaped.index).trimEnd();
  }
  if (marker === '<!--') value = value.split('--!>', 1)[0].trimEnd();
  if (end) value = value.split(end, 1)[0].trimEnd();
  while (value.startsWith(marker)) value = value.slice(marker.length).trimStart();
  if (marker === '/*') value = value.replace(/^\*+\s*/, '');
  if (marker === '//' && text.trimStart().startsWith('///')) value = value.replace(/^\/\s*/, '');
  if (looksLikeCode(value)) return '';
  const typed = left.trim();
  const echo = typed && value.startsWith(typed);
  if (echo) value = value.slice(typed.length);
  if (right && value.endsWith(right)) value = value.slice(0, -right.length);
  if (!/[\p{L}\p{N}]/u.test(value) || /\\$/.test(value)) return '';
  if (/\s$/.test(prefix)) value = value.trimStart();
  else if (!typed || (!echo && /^\s/.test(text))) value = ' ' + value.trimStart();
  // 光标两侧的半个结束符也不能与新文本拼成完整结束符。
  if (end && (prefix.slice(1 - end.length) + value + suffix.slice(0, end.length - 1)).includes(end))
    return '';
  // 当前注释可能夹在两行说明之间。遇到实际代码即停止，不能跨函数拿旧注释作比较。
  const above = prefix.split('\n').slice(0, -1).reverse();
  const below = suffix.split('\n').slice(1);
  for (const rows of [above, below]) {
    for (const row of rows.slice(0, 4)) {
      const line = row.trim();
      const lead = line.startsWith(marker)
        ? marker
        : marker === '/*' && line.startsWith('*')
          ? '*'
          : '';
      if (!lead || line === '*/') break;
      const body = line.slice(lead.length).trim();
      if (body && repeatsProse(left + value + right, body)) return '';
    }
  }
  return value;
}
