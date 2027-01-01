/** 比较自然语言时忽略大小写、标点、强调和链接地址。源码比较另走逐行精确匹配。 */
function words(value) {
  return (
    value
      .replace(/\[([^\]\n]+)\](?:\([^()\n]*\)|\[[^\]\n]*\])/g, '$1')
      .normalize('NFKC')
      .toLowerCase()
      .match(/[a-z0-9_]+|[\p{L}\p{N}]/gu) ?? []
  );
}

/** 检出整句复述，以及在已写好的说明前后拼上少量新文字的情况。 */
export function repeatsProse(candidate, existing) {
  const a = words(candidate);
  const b = words(existing);
  if (!a.length || !b.length) return false;
  const left = a.join('');
  const right = b.join('');
  if (left === right) return true;
  if (Math.min(left.length, right.length) < 8 || Math.min(a.length, b.length) < 3) return false;
  if (left.includes(right) || right.includes(left)) return true;
  // 共享一个 API 名本身不算重复。比较完整分句，例如一行解释环境限制，另一行解释释放时机。
  for (const clause of existing.split(/[，,。！？；;：:\n]/)) {
    const terms = words(clause);
    const phrase = terms.join('');
    if (terms.length >= 4 && phrase.length >= 9 && left.includes(phrase)) return true;
  }
  if (Math.min(a.length, b.length) < 8) return false;
  const pairs = new Set(b.slice(1).map((term, i) => b[i] + ' ' + term));
  let common = 0;
  for (let i = 1; i < a.length; i++) {
    if (pairs.delete(a[i - 1] + ' ' + a[i])) common++;
  }
  return common >= 0.8 * (Math.max(a.length, b.length) - 1);
}

/** 只截去与后文重合的整行或整段。程序中的孤立括号、短标识符和普通缩进仍可重复。 */
export function trimFollowingLines(text, suffix, markdown) {
  if (!suffix.trim()) return text;
  const next = suffix
    .split('\n')
    .find((line) => line.trim())
    ?.trim();
  if (!next || next.length < (markdown ? 6 : 10)) return text;
  const lines = text.split('\n');
  const at = lines.findIndex((line) => {
    const value = line.trim();
    return value === next || (markdown && value.length >= 6 && repeatsProse(value, next));
  });
  return at < 0 ? text : lines.slice(0, at).join('\n').trimEnd();
}
