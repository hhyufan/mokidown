const bracketPairs = [
  ['(', ')', 'round'], ['[', ']', 'square'], ['{', '}', 'curly'], ['<', '>', 'angle'],
  ['（', '）', 'fullwidthRound'], ['【', '】', 'fullwidthSquare'], ['「', '」', 'corner'],
  ['『', '』', 'doubleCorner'], ['《', '》', 'bookTitle'],
];
export const markdownBrackets = new Map(bracketPairs);
const closers = new Set(markdownBrackets.values());
const openByClose = new Map([...markdownBrackets].map(([open, close]) => [close, open]));
export const markdownPairOptions = [
  ...bracketPairs, ['*', '*', 'asterisk'], ['_', '_', 'underscore'], ['~', '~', 'tilde'],
  ['`', '`', 'backtick'], ['$', '$', 'math'],
].map(([open, close, name]) => ({ value: open, label: `${open} ${close}`, name }));
const defaultPairs = markdownPairOptions.map(({ value }) => value);

/** 按默认顺序保留受支持的配对符号并去重。false 表示关闭全部配对。 */
export function normalizeMarkdownPairs(value) {
  if (value === false) return [];
  return defaultPairs.filter((symbol) => !Array.isArray(value) || value.includes(symbol));
}

/** 兼容旧版布尔开关和新版符号列表，分开返回总开关与用户勾选项，关闭时保留原选择。 */
export function normalizeMarkdownPairSettings(config = {}, defaults = {}) {
  const { markdownSmartPairs: pairs, markdownSmartPairsEnabled: enabled } = config;
  return {
    markdownSmartPairsEnabled: typeof enabled === 'boolean' ? enabled
      : typeof pairs === 'boolean' ? pairs : defaults.markdownSmartPairsEnabled !== false,
    markdownSmartPairs: normalizeMarkdownPairs(typeof pairs === 'boolean' ? undefined : pairs ?? defaults.markdownSmartPairs),
  };
}

/** 返回应传给配对处理器的当前设置。总开关关闭时直接返回 false。 */
export function activeMarkdownPairs(config) {
  return config.markdownSmartPairsEnabled === false ? false : config.markdownSmartPairs;
}

/** 按左侧符号查找开关，输入闭合符时沿用对应开符号的设置。 */
export function markdownPairEnabled(value, symbol) {
  return value !== false && (!Array.isArray(value) || value.includes(openByClose.get(symbol) || symbol));
}

/** 统计标记前的反斜杠以判断是否转义。 */
function isEscaped(text, offset) {
  let previous = offset;
  while (text[previous - 1] === '\\') previous--;
  return (offset - previous) % 2 === 1;
}

/** 判断光标是否位于两个独立、未转义的反引号之间，排除连续多反引号。 */
export function isEmptyBacktickPair(text, offset) {
  return text[offset - 1] === '`' && text[offset] === '`' && text[offset - 2] !== '`'
    && text[offset + 1] !== '`' && !isEscaped(text, offset - 1);
}

/** 区分反引号自动成对、越过闭合符和行首围栏。返回 null 时交给编辑器默认输入。 */
export function markdownBacktickEdit(text, offset) {
  if (isEmptyBacktickPair(text, offset)) {
    return /^( {0,3})``$/.test(text) ? { kind: 'fence' } : { kind: 'skip' };
  }
  if (text[offset] === '`') return { kind: 'skip' };
  if (text[offset - 1] === '`' && text[offset - 2] !== '`' && !isEscaped(text, offset - 1)) return { kind: 'pair' };
  return null;
}

/** 返回光标两侧空星号对单侧的宽度，斜体为 1、粗体为 2，其余返回 0。 */
export function emptyAsteriskPair(text, offset) {
  const width = text[offset - 2] === '*' ? 2 : 1;
  const start = offset - width, end = offset + width;
  return start >= 0 && text[start - 1] !== '*' && text[end] !== '*'
    && text.slice(start, end) === '*'.repeat(width * 2) && !isEscaped(text, start) ? width : 0;
}

/** 识别星号、反引号、下划线和双波浪线空对。返回单侧宽度，不支持的组合返回 0。 */
export function emptyMarkdownMarkPair(text, offset) {
  const symbol = text[offset];
  if (symbol === '*') return emptyAsteriskPair(text, offset);
  if (symbol === '`') return Number(isEmptyBacktickPair(text, offset));
  if (symbol !== '_' && symbol !== '~') return 0;
  const width = text[offset + 1] === symbol ? 2 : 1;
  const start = offset - width, end = offset + width;
  if (start < 0 || (symbol === '~' && width !== 2) || isEscaped(text, start)
    || text[start - 1] === symbol || text[end] === symbol
    || text.slice(start, end) !== symbol.repeat(width * 2)) return 0;
  // 标识符内的下划线按普通字符处理。
  if (symbol === '_' && /[\p{L}\p{N}]/u.test((text[start - 1] || '') + (text[end] || ''))) return 0;
  return width;
}

/** 计算星号补齐或跳过操作。text 是待插入文本，advance 是从原光标起算的移动量。 */
export function markdownAsteriskEdit(text, offset) {
  // 空对优先：*|* 再输入 * 扩成 **|**（粗体空对），**|** 再输入 * 保持空对。
  const pairWidth = emptyAsteriskPair(text, offset);
  if (pairWidth === 1) return { text: '**', advance: 1 };
  if (pairWidth === 2) return { text: '', advance: 0 };
  if (text[offset] === '*') {
    const pair = markdownPairDeletion(text, offset, 'Delete');
    if (pair && pair[0].to !== offset && offset >= pair[1].from) return { text: '', advance: 1 };
  }
  if (text[offset - 1] === '*' && text[offset - 2] !== '*' && text[offset] !== '*' && !isEscaped(text, offset - 1)) {
    const closing = markdownPairDeletion(text, offset, 'Backspace')?.[1];
    if (!closing || offset - 1 < closing.from) return { text: '*', advance: 0 };
  }
  return null;
}

/** 在当前行内寻找宽度相同的成对反引号，判断光标是否位于行内代码中。 */
export function inMarkdownCodeSpan(text, offset) {
  const runs = [...text.matchAll(/`+/g)];
  for (let index = 0; index < runs.length; index++) {
    const start = runs[index];
    if (start.index >= offset) return false;
    if (isEscaped(text, start.index)) continue;
    const end = runs.findIndex((run, next) => next > index && run[0].length === start[0].length);
    if (end < 0) continue;
    if (offset <= runs[end].index) return true;
    index = end;
  }
  return false;
}

/** 越过已有右括号，或在空白、行末与合法闭合符前补齐一对括号。转义后的开括号不配对。 */
export function matchingMarkdownBracket(text, offset, input) {
  if (closers.has(input) && text[offset] === input) return { text: '', advance: 1 };
  const close = markdownBrackets.get(input);
  if (!close || !/^[\s)\]}>）】」』》]?$/.test(text[offset] || '')) return null;
  return isEscaped(text, offset) ? null : { text: input + close, advance: 1 };
}

// 一对 `$` 的认法与 milkdownMathMark 的 mathDraftRange 同源：贴着字母数字冒号反斜杠的那枚
// 是正文里的价钱符号，连写到第三枚不再是定界符，正文只剩空白或跨了占位符都不算式子。
// 收尾那枚的宽度跟着开界符走，所以行内 `$x$` 与单行块级 `$$x$$` 各配各的对。
// 返回收尾那枚的下标，配不成对给 -1。
/** 查找与数学公式起始符配对的结束位置。 */
function mathPairClosing(text, start, width) {
  if (width > 2 || isEscaped(text, start)) return -1;
  if (start > 0 && /[\w:/\\]/.test(text[start - 1])) return -1;
  for (let close = start + width; close < text.length; ) {
    if (text[close] !== '$') {
      close++;
      continue;
    }
    let end = close;
    while (text[end + 1] === '$') end++;
    if (end - close + 1 === width && !isEscaped(text, close)) {
      const body = text.slice(start + width, close);
      // 空对（`$|$`）与 `*|*` 同规矩：两枚一起删。只摊着一串空白的那对连草稿都算不上，
      // 跨了占位符（代码片段那类不可拆的单元）也不是一整段式子。
      if (body.includes('\ufffc') || (body && !body.trim())) return -1;
      return close;
    }
    close = end + 1;
  }
  return -1;
}

// 在单行源码中返回需要同时删除的两个区间，偏移从零开始。
// 行内代码按整体跳过，避免误删其中的标点。
/** 计算成对删除 Markdown 标记所需的编辑范围。 */
export function markdownPairDeletion(text, offset, key, includeMarkup = true) {
  const target = key === 'Backspace' ? offset - 1 : offset;
  const character = text[target];
  if (!character || text.length > 65536 || (!markdownBrackets.has(character) && !closers.has(character)
    && (!includeMarkup || !/^[*_~`$]$/.test(character)))) return null;
  const brackets = [], marks = new Map();
  /** 判断删除位置是否命中配对符号并计算两端删除量。 */
  const hit = (open, close, width = 1, remove = 1) => {
    if ((target >= open && target < open + width) || (target >= close && target < close + width)) {
      return [{ from: open + width - remove, to: open + width }, { from: close, to: close + remove }];
    }
    return null;
  };
  for (let index = 0; index < text.length; index++) {
    const token = text[index];
    if (token === '\\') { index++; continue; }
    if (includeMarkup && token === '`') {
      const start = index;
      while (text[index + 1] === '`') index++;
      const width = index - start + 1;
      let close = index + 1;
      while ((close = text.indexOf('`', close)) >= 0) {
        let end = close + 1;
        while (text[end] === '`') end++;
        if (end - close === width) {
          const pair = hit(start, close, width);
          if (pair) return pair;
          index = end - 1;
          break;
        }
        close = end;
      }
    } else if (includeMarkup && /[*_~]/.test(token)) {
      const start = index;
      while (text[index + 1] === token) index++;
      const width = index - start + 1;
      if (width > 3 || (token === '~' && width > 2)) continue;
      const before = text[start - 1] || ' ', after = text[index + 1] || ' ';
      if (token === '_' && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) continue;
      const id = token.repeat(width), opening = marks.get(id);
      if (opening != null && /\S/.test(before)) {
        const pair = hit(opening, start, width, token === '~' ? width : 1);
        if (pair) return pair;
        marks.delete(id);
      } else if (/\S/.test(after)) marks.set(id, start);
    } else if (includeMarkup && token === '$') {
      const start = index;
      while (text[index + 1] === '$') index++;
      const width = index - start + 1;
      const close = mathPairClosing(text, start, width);
      if (close < 0) continue;
      const pair = hit(start, close, width, width);
      if (pair) return pair;
      // 整对一起跨过去：里那些被反斜杠躲过的 `$` 不该再当第二个开界符。
      index = close + width - 1;
    } else if (markdownBrackets.has(token)) brackets.push({ index, close: markdownBrackets.get(token) });
    else if (closers.has(token) && brackets.at(-1)?.close === token) {
      const opening = brackets.pop();
      const pair = hit(opening.index, index);
      if (pair) return pair;
    }
  }
  if (includeMarkup && character === '*' && emptyAsteriskPair(text, offset) && !inMarkdownCodeSpan(text, offset)) {
    return [{ from: offset - 1, to: offset }, { from: offset, to: offset + 1 }];
  }
  return null;
}
