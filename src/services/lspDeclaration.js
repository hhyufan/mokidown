/** 从服务定位的声明前向上读取连续注释，遇到空行、其他声明或不完整的注释即停。 */
function precedingComment(lines, index) {
  let end = index - 1;
  while (end >= 0 && /^\s*(?:@[\w.]+(?:\(.*\))?|#\[.*\]|\[.+\])\s*$/.test(lines[end])) end--;
  if (end < 0) return '';
  const docs = [];
  if (/\*\/\s*$/.test(lines[end])) {
    for (let i = end; i >= 0; i--) {
      const line = lines[i].trim();
      if (i < end && line.includes('*/')) break;
      const start = line.startsWith('/*');
      docs.unshift(line.replace(/\*\/$/, '').replace(/^(?:\/\*+[!]?|\*)\s?/, ''));
      if (start) return docs.join('\n').trim();
    }
    return '';
  }
  for (let i = end; i >= 0; i--) {
    const line = lines[i].match(/^\s*(?:\/{2,}!?|#+!?|--+|;+)\s?(.*)$/);
    if (!line) break;
    docs.unshift(line[1]);
  }
  return docs.join('\n').trim();
}

/** 只取声明行和跨行参数。括号内的默认值与解构模式不作为函数体的起点。 */
function declarationHeader(lines, index) {
  let depth = 0;
  let signature = '';
  for (let i = index; i < lines.length && i < index + 10; i++) {
    const line = lines[i].trim();
    let quote = '';
    for (let j = 0; j < line.length; j++) {
      const char = line[j];
      if (quote) {
        if (char === '\\') j++;
        else if (char === quote) quote = '';
      } else if (/["\x60]/.test(char) || (char === "'" && line.indexOf("'", j + 1) > j))
        quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (!depth && (char === '{' || char === ';' || line.startsWith('//', j)))
        return { signature: (signature + line.slice(0, j)).trim(), end: i };
    }
    signature += line;
    if (depth <= 0) return { signature, end: i };
    signature += ' ';
  }
  return { signature: '', end: index };
}

/** 读取 Python 定义后的首个完整文档字符串，不把普通字符串或后续函数体显示为说明。 */
function docstring(lines, end) {
  const match = lines
    .slice(end + 1)
    .join('\n')
    .match(/^\s*[ru]?("""|''')([\s\S]*?)\1/i);
  return match?.[2].trim() || '';
}

/** 仅解析 LSP 已定位的源码片段，绝不在项目里按同名文本猜测定义。 */
export function declarationAt(lines, start, language) {
  if (!Array.isArray(lines)) return null;
  const index = Math.min(16, start.line);
  const line = lines[index];
  if (!line?.trim() || start.character > line.length || /^\s*(?:\/\/|\/\*|# |--)/.test(line))
    return null;
  const { signature, end } = declarationHeader(lines, index);
  if (!signature || signature.length > 1200) return null;
  const docs = (language === 'python' && docstring(lines, end)) || precedingComment(lines, index);
  // 保留声明和函数签名，避免把赋值右边的普通字符串、密钥或整个表达式当成签名。
  const callable = /\(/.test(signature) && !/^[^()]*=\s*[\w$.]+\s*\(/.test(signature);
  const label = callable
    ? signature.replace(/\s*=>\s*.+$/, ' => …')
    : signature.split(/\s*=(?!=|>)/, 1)[0];
  if (!label.trim() || (!docs && !callable && !/[:\s]/.test(label))) return null;
  return { label: label.trim(), docs: docs.slice(0, 2400) };
}
