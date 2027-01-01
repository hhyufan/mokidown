/** 只提取行首缩进，保留用户的 Tab 和空格组合。 */
const indent = (line) => line.match(/^[ \t]*/)[0];

/** 从邻近的块首与块内行推断一级缩进，未找到样例时采用编辑器设置。 */
function localUnit(lines, opens, fallback) {
  for (let i = lines.length - 2; i >= 0; i--) {
    if (!opens(lines[i]) || !lines[i + 1].trim()) continue;
    const parent = indent(lines[i]);
    const child = indent(lines[i + 1]);
    const extra = child.slice(parent.length);
    if (child.startsWith(parent) && /^(?:\t| {1,8})$/.test(extra)) return extra;
  }
  return fallback;
}

/** 只移动候选的基准缩进，光标前已有的空白、行内续写和用户原文不参与替换。 */
export function alignCodeInsertion(text, { prefix, suffix, language, indentUnit }) {
  if (!text.trim() || !language || /^(?:plaintext|text|latex|tex|makefile)$/i.test(language)) return text;
  const before = prefix.split('\n');
  const current = before.at(-1);
  const blank = !current.trim();
  const fresh = blank || /^[ \t]*\n/.test(text);
  if (!fresh && !text.includes('\n')) return text;
  // 字符串中的换行、模板和文档字符串可能携带有意义的空白。
  if (/[\x60]|"""|'''/.test(text) || (!fresh && /["'\x60]/.test(current))) return text;
  const python = /^(?:py|python3?)$/i.test(language);
  const rust = /^(?:rs|rust)$/i.test(language);
  /** 仅对清晰的块开头补足一级，不根据任意冒号缩进。 */
  const opens = (line) => /[{[(]\s*$/.test(line) || (python && /:\s*$/.test(line));
  const lines = (blank ? text.replace(/^(?:[ \t]*\n)+/, '') : text).split('\n');
  const first = fresh ? lines.findIndex((line) => line.trim()) : 0;
  const head = lines[first].trimStart();
  const previous = blank ? before.findLast((line) => line.trim()) || '' : current;
  const parent = indent(previous);
  const unit = localUnit(before, opens, indentUnit || (python || rust ? '    ' : '  '));
  const closes = /^[}\])]/.test(head);
  let base = blank && current ? current : parent;
  if (fresh && opens(previous) && !closes && base.length <= parent.length) base = parent + unit;
  if (fresh && closes && !opens(previous) && base.endsWith(unit)) base = base.slice(0, -unit.length);
  // Rust 模块中的导入和属性之间不能插入循环或局部语句，即使模型把它缩进成了函数体。
  if (rust && fresh && !base && /^(?:let|for|while|loop|return|if|match)\b/.test(head)
    && /^(?:#\[|(?:pub\s+)?(?:use|mod|fn|struct|enum|impl|trait)\s)/.test(suffix.replace(/^(?:[ \t]*\n)+/, '')))
    return '';

  // 返回值可能是完整的缩进块，也可能首行从光标起写、其余各行已经使用文档的绝对缩进。
  let origin = fresh ? indent(lines[first]) : '';
  const next = lines.slice(first + 1).find((line) => line.trim());
  if (!origin && base && next && next.startsWith(base)) {
    const block = opens(fresh ? head : current + head);
    if (!block || next.startsWith(base + unit) || /^[}\])]/.test(next.trimStart())) origin = base;
  }
  for (let i = first + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (lines[i].startsWith(origin)) lines[i] = base + lines[i].slice(origin.length);
  }
  if (fresh) {
    // 插入范围从光标开始，不能回删用户已经键入的空白。
    lines[first] = (blank ? base.slice(current.length) : base) + head;
  }
  return lines.join('\n');
}
