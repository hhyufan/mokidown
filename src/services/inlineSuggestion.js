import { cleanCommentInsertion, commentContext } from './inlineComment';
import { listInsertion } from './inlineMarkdown';
import { trimFollowingLines } from './inlineOverlap';

const fence = /^[ \t]*(\x60{3,}|~{3,})[ \t]*([\w.+#-]*)[^\n]*$/;
const diagram = /^(?:flowchart(?:-elk)?|graph)\s+(?:TD|TB|BT|LR|RL)\s*;?$/i;
const declaration =
  /^(?:sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|kanban|zenuml|architecture-beta|block-beta|xychart-beta)$/i;

/** 识别围栏的闭合行，短标记和另一种围栏都属于正文。 */
function closes(line, marker) {
  const value = line.trim();
  return value.length >= marker.length && [...value].every((char) => char === marker[0]);
}

/** Monaco 编辑 Markdown 源码时，在围栏内部只向提供方传递本代码块的语言和内容。 */
export function sourceContext(context) {
  if (context.language !== 'markdown' || !/[\x60~]{3}/.test(context.prefix)) return context;
  const lines = context.prefix.split(/\r?\n/);
  let block;
  for (let i = 0; i < lines.length - 1; i++) {
    if (block) {
      if (closes(lines[i], block.marker)) block = null;
    } else {
      const match = fence.exec(lines[i]);
      if (match) block = { marker: match[1], language: match[2].toLowerCase(), start: i + 1 };
    }
  }
  if (!block) return context;
  const rest = context.suffix.split(/\r?\n/);
  const end = rest.findIndex((line, index) => index > 0 && closes(line, block.marker));
  return {
    ...context,
    language: block.language || 'plaintext',
    prefix: lines.slice(block.start).join('\n'),
    suffix: rest.slice(0, end < 0 ? rest.length : end).join('\n'),
  };
}

/** 对已处于源码区的光标，剥离模型额外包装的围栏、结束后的解释和截断响应中的开始标记。 */
function unwrapCode(text, mermaid) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim());
  let open = start;
  if (mermaid && !fence.test(lines[start]))
    open = lines.findIndex((line) => /^[ \t]*(?:\x60{3,}|~{3,})\s*(?:mermaid|mmd)\s*$/i.test(line));
  const marker = fence.exec(lines[open])?.[1];
  if (!marker) return text;
  const end = lines.findIndex((line, i) => i > open && closes(line, marker));
  return lines.slice(open + 1, end < 0 ? lines.length : end).join('\n');
}

/** 比较标题时忽略层级标记、排版空格和大小写，保留实际插入部分的原始格式。 */
function titleKey(line) {
  return line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+#+$/, '')
    .replace(/(\*\*|__|\x60)(.+?)\1/g, '$2')
    .replace(/\s/g, '')
    .toLowerCase();
}

/** 复用已有换行及缩进，去重后第一条新语句仍需从独立一行开始。 */
function nextLine(prefix, body) {
  if (!body.trim()) return '';
  const indent = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (indent.trim()) return '\n' + body;
  return body.startsWith(indent) ? body.slice(indent.length) : body;
}

/** 仅匹配紧邻光标的整行重复，跳过单独的括号等可能合法连续出现的语法。 */
function removeEcho(prefix, text, markdown, mermaid) {
  const before = prefix.trimEnd().split('\n');
  const last = before.at(-1).trim();
  if (!last) return text;
  const lines = text.split('\n');
  let start = lines.findIndex((line) => line.trim());
  if (start < 0) return '';
  const initial = start;
  let first = lines[start].trim();
  const hasHeading = /^#{1,6}\s+/;
  const isTitle = markdown && (hasHeading.test(last) || hasHeading.test(first));
  if (isTitle && titleKey(last) === titleKey(first)) {
    return nextLine(prefix, lines.slice(start + 1).join('\n'));
  }

  // 图表声明只允许一份。方向由用户原文决定，不能让模型把 TD 改成 LR。
  if (mermaid) {
    const header = before
      .find((line) => diagram.test(line.trim()) || declaration.test(line.trim()))
      ?.trim();
    if (header) {
      while (diagram.test(first) || declaration.test(first)) {
        if (!(diagram.test(header) && diagram.test(first)) && first !== header) return '';
        do {
          start++;
        } while (start < lines.length && !lines[start].trim());
        first = lines[start]?.trim() ?? '';
      }
      if (
        lines
          .slice(start)
          .some((line) => diagram.test(line.trim()) || declaration.test(line.trim()))
      )
        return '';
    }
  }

  // 先找最长的行重叠，允许模型在回显时调整两端缩进。
  const limit = Math.min(before.length, lines.length - start, 100);
  for (let count = limit; count > 0; count--) {
    if (count === 1 && (last.length < 3 || !/[\p{L}\p{N}]/u.test(last))) break;
    if (before.slice(-count).every((line, i) => line.trim() === lines[start + i].trim()))
      return nextLine(prefix, lines.slice(start + count).join('\n'));
  }
  if (start !== initial) {
    const partial = prefix.slice(prefix.lastIndexOf('\n') + 1).trimStart();
    if (partial && first.startsWith(partial)) {
      lines[start] = lines[start].trimStart().slice(partial.length);
      return lines.slice(start).join('\n');
    }
    return nextLine(prefix, lines.slice(start).join('\n'));
  }
  if (prefix.length >= 8 && text.startsWith(prefix)) return text.slice(prefix.length);
  if (markdown && /^#{1,6} $/.test(prefix.split('\n').at(-1)) && hasHeading.test(first))
    return text.trimStart().replace(/^#{1,6}\s+/, '');
  const current = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (
    current.trim() &&
    text.startsWith(current) &&
    (current.trim().length >= 3 ||
      (!markdown && /^[\w$]+$/.test(current) && /^\w/.test(text.slice(current.length))))
  )
    return text.slice(current.length);
  return text;
}

const section = /^(?:#{1,6}\s+|(?:\d+[.)]|[-*+>])\s+|\x60{3,}|~{3,})/;
const numbered = /^(#{1,6})\s+(\d+)[.)]\s+/;

/** 识别被额外转义的一整段回复。普通程序字符串、路径、公式及行内代码不参与反转义。 */
function restoreLines(text, mermaid) {
  if (!text.includes('\\n')) return text;
  const escaped = /(?<!\\)\\(?:r\\)?n/g;
  const parts = text.split(escaped);
  if (parts.length < 2) return text;
  const structural = parts.some(
    (line) =>
      section.test(line.trim()) || diagram.test(line.trim()) || declaration.test(line.trim()),
  );
  if (!structural && !mermaid && !/^\\(?:r\\)?n(?:\\n|[^\w])/.test(text)) return text;
  if (mermaid && !structural && !parts.some((part) => /-->|->>|-->>/.test(part))) return text;
  // 已经分行的正常围栏中，字面量 \n 是代码的一部分。
  if (/\n/.test(text) && /^(?:\x60{3,}|~{3,})/m.test(text)) return text;
  if (/(?:[A-Za-z]:\\|(?<!\x60)\x60(?!\x60)[^\x60\n]+\\n[^\x60\n]*\x60|\$[^$\n]*\\n)/.test(text))
    return text;
  if (!mermaid && !structural && text.startsWith('\\n'))
    return text.replace(/^(?:\\n)+/, (s) => '\n'.repeat(s.length / 2));
  return parts.join('\n');
}

/** 补齐模型省去的图表围栏，仅接管有独立声明和正文的图表，已有代码块逐行原样保留。 */
function markdownBlocks(text, prefix) {
  const lines = text.split('\n');
  let previous = prefix
    .split('\n')
    .reverse()
    .find((line) => numbered.test(line))
    ?.match(numbered);
  let marker;
  let rawDiagram = false;
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (marker) {
      if (closes(line, marker)) marker = undefined;
      result.push(line);
      continue;
    }
    marker = fence.exec(line)?.[1];
    const next = /^(\d+)[.)]\s+/.exec(line);
    const title = /^#{1,6}\s+/.test(line);
    const header = diagram.test(line.trim()) || declaration.test(line.trim());
    if (rawDiagram && (marker || title || next || header || !line.trim())) {
      result.push('\x60\x60\x60', '');
      rawDiagram = false;
    }
    if (
      previous &&
      next &&
      Number(previous[2]) + 1 === Number(next[1]) &&
      (diagram.test(lines[i + 1]?.trim()) ||
        declaration.test(lines[i + 1]?.trim()) ||
        fence.exec(lines[i + 1])?.[2] === 'mermaid')
    )
      line = previous[1] + ' ' + line;
    if (numbered.test(line)) previous = numbered.exec(line);
    if (
      header &&
      lines[i + 1]?.trim() &&
      !fence.test(lines[i + 1]) &&
      (i === 0 ||
        !lines[i - 1].trim() ||
        /^(?:#{1,6}\s+)?\d+[.)]\s+/.test(lines[i - 1]) ||
        /^#{1,6}\s+/.test(lines[i - 1]))
    ) {
      result.push('\x60\x60\x60mermaid');
      rawDiagram = true;
    }
    result.push(line);
  }
  if (rawDiagram) result.push('\x60\x60\x60');
  return result.join('\n');
}

/** 只有行尾紧接明确的新块或新语句时才补换行。续写半句、未闭合箭头或行中插入不换行。 */
function separateLines(prefix, text, suffix, markdown, mermaid) {
  const current = prefix.slice(prefix.lastIndexOf('\n') + 1).trimEnd();
  if (!current.trim() || !text.trim() || /^\s*\n/.test(text) || suffix.split('\n', 1)[0].trim())
    return text;
  if (markdown) {
    if (/^#{1,6}$/.test(current)) return text;
    if (
      section.test(text.trimStart()) ||
      (/^#{1,6}\s+\S/.test(current) && /[。！？.!?]\s*(?:\n|$)/.test(text.split('\n')[0]))
    )
      return '\n\n' + text;
  } else if (mermaid) {
    if (/^\s*;/.test(text)) return text;
    if (
      diagram.test(current.trim()) ||
      declaration.test(current.trim()) ||
      (/(?:-->|->>|-->>|---|==>|-\.-?>).*\S/.test(current) &&
        /^\s*[\w\p{L}]+\s*(?:[[({]|--|->|==)/u.test(text))
    )
      return '\n' + text;
  } else if (
    (/[;{}]$/.test(current) || /^(?:const|let|var)\s+.+\s*=\s*.+[\w"'\])]$/.test(current.trim())) &&
    /^\s*(?:const|let|var|function|if|for|while|return|class|import|export|def)\b/.test(text)
  )
    return '\n' + text;
  return text;
}

/** 内置模型和插件共用同一插入值。只在代码环境处理外围标记，Markdown 的合法代码块原样保留。 */
export function cleanInsertion(value, { language, prefix, suffix }) {
  if (typeof value !== 'string') return '';
  let text = value.slice(0, 8192).replace(/\r\n?/g, '\n').replaceAll('\0', '');
  if (!text.trim()) return '';
  prefix = prefix.replace(/\r\n?/g, '\n');
  suffix = suffix.replace(/\r\n?/g, '\n');
  // 注释不能走源码的补换行逻辑，否则模型追加的代码会逃到注释外部。
  const context = { language, prefix, suffix };
  const comment = commentContext(context);
  if (comment) return cleanCommentInsertion(text, context, comment);
  const markdown = /^(markdown|md)$/i.test(language);
  const mermaid = /^(mermaid|mmd)$/i.test(language);
  if (markdown || mermaid) text = restoreLines(text, mermaid);
  if (!markdown) text = unwrapCode(text, mermaid);
  text = removeEcho(prefix, text, markdown, mermaid);
  if (mermaid) {
    // 图头和已有边后经常带一个已输入的换行。模型再补一个时沿用当前行的缩进。
    if (/\n[ \t]*$/.test(prefix) && /^\s*\n/.test(text))
      text = nextLine(prefix, text.replace(/^(?:[ \t]*\n)+/, ''));
    text = text.replace(/\n[ \t]*(?:\x60{3,}|~{3,})\s*$/, '');
    if (/^[ \t]*(?:\x60{3,}|~{3,})/m.test(text)) return '';
  }
  if (suffix && text.endsWith(suffix)) text = text.slice(0, -suffix.length);
  else if (suffix) {
    const lines = suffix.split('\n', 50);
    for (let count = lines.length; count > 0; count--) {
      const existing = lines.slice(0, count).join('\n');
      if (existing.trim() && text.endsWith(existing)) {
        text = text.slice(0, -existing.length);
        break;
      }
    }
  }
  text = trimFollowingLines(text, suffix, markdown);
  if (!text.trim()) return '';
  if (markdown) {
    text = listInsertion(text, context);
    if (!text) return '';
    text = markdownBlocks(text, prefix);
  }
  return separateLines(prefix, text, suffix, markdown, mermaid);
}
