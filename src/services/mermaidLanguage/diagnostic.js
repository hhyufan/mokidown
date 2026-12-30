import { LineIndex } from '@mermaid-js/core/parser-kit';
import { diagramStart, preprocess } from '@mermaid-js/core/preprocess';

/** 为无效图表头查找近似写法。 */
function suggestHeader(source, start, message) {
  // 仅修正图表首词多出的数字后缀。info 解析器只报 Unexpected text，不会列出预期关键字。
  const word = /^[\w-]+/.exec(source.slice(start))?.[0];
  if (!word || !message.includes('`' + word + '`')) return '';
  if (start !== diagramStart(source, preprocess(source))) return '';
  if (/^info\d+$/.test(word) && message.startsWith('Unexpected text')) return 'info';
  const expected = message.match(/^Expected (.+?), got /)?.[1] ?? '';
  for (const [, header] of expected.matchAll(/`([\w-]+)`/g)) {
    if (word.startsWith(header) && /^\d+$/.test(word.slice(header.length))) return header;
  }
  return '';
}

/** 解析旧版图表错误消息。 */
function legacyDiagnostic(source, lines, rows, match) {
  const line = Number(match[2]);
  const marker = /^[- \t]*(\^+)$/.exec(rows[2] ?? '');
  const reason = rows
    .slice(marker ? 3 : 1)
    .join('\n')
    .trim();
  const message = match[3] || reason || match[1] + ' error';
  // Jison 可能拼接多行并截断错误摘录，插入符位置只有在摘录与原行完全一致时才可用作列号。
  const text = source.slice(lines.offset(line - 1, 0), lines.offset(line - 1, Infinity));
  if (!marker || text !== rows[1]) return { line, message };
  return { line, message, column: marker[0].indexOf('^') + 1, length: marker[1].length };
}

/** 提取图表报错位置和原因。 */
function readDiagnostic(source, lines, error) {
  const raw = String(error?.message ?? '').trim();
  const rows = raw.split(/\r\n?|\n/);
  const unknown = /^(No diagram type detected.*?) for text:/i.exec(rows[0]);
  if (unknown) {
    const start = diagramStart(source, preprocess(source));
    const word = /^\S+/.exec(source.slice(start))?.[0];
    return { message: unknown[1], range: word && { start, end: start + word.length } };
  }
  const legacy = /^(Parse|Lexical|Syntax) error on line (\d+)[.:]?\s*(.*)/i.exec(rows[0]);
  if (legacy) return legacyDiagnostic(source, lines, rows, legacy);

  // Agentic 解析 gitGraph 前会移除前置配置。ER 行号还会跳过注释或计入生成的方向声明，需按唯一原句反查。
  const git = /^(Unsupported gitGraph statement) on line (\d+): .*/.exec(raw);
  if (error?.name === 'GitGraphParseError' || git) {
    const line =
      (error.line ?? Number(git?.[2])) + lines.position(preprocess(source).bodyStart).line;
    return {
      line,
      message: git?.[1] ?? raw,
    };
  }
  const er = /^ER_UNSUPPORTED_STATEMENT: line \d+: (.+)/.exec(raw);
  const state = /^Unsupported state syntax: "(.+)" — (.*)/.exec(raw);
  if (er || state) {
    const statement = (er ?? state)[1];
    const matches = source
      .split(/\r\n?|\n/)
      .flatMap((row, i) => (row.trim() === statement ? [i + 1] : []));
    const message = er ? 'Unsupported ER statement' : 'Unsupported state syntax: ' + state[2];
    return { message, line: matches.length === 1 ? matches[0] : null };
  }

  // MermaidError 的首条诊断使用从 1 开始的行列。普通异常则从第一处代码摘录还原相同信息。
  const primary = error?.diagnostics?.[0];
  const prefix = /^Error at line (\d+), column (\d+):\s*(.*)/i.exec(rows[0]);
  const message = primary?.message || error?.shortMessage || prefix?.[3] || raw;
  // 非语法错误也可能携带默认的第 1 行第 1 列，缺少实际诊断时不据此跳转。
  if (error?.diagnostics?.length === 0 && !prefix) return { message };
  const range = primary?.range ?? error?.range;
  const marker = /^ +\| +(\^+)$/.exec(rows[2] ?? '');
  const excerpt = /^ *(\d+) \| (.*)$/.exec(rows[1] ?? '');
  const line = error?.line ?? (prefix && Number(prefix[1]));
  if (prefix && excerpt) {
    const text = source.slice(lines.offset(line - 1, 0), lines.offset(line - 1, Infinity));
    if (Number(excerpt[1]) !== line || text.replace(/\t/g, ' ') !== excerpt[2]) return { message };
  }
  return {
    message,
    range,
    line,
    column: error?.column ?? (prefix && Number(prefix[2])),
    length: error?.length ?? marker?.[1].length,
  };
}

/**
 * 将不同解析器的错误统一映射到原始代码块。只返回可验证的位置，避免把用户带到无关字符。
 * @param {string} source 渲染前的完整原文，包含注释、前置配置与原始换行。
 * @param {unknown} error 渲染器异常或错误文本。
 * @returns {{line:?number,column:?number,length:?number,message:string,suggestion:string}} 行列从 1 开始，长度按 UTF-16 计算并截在行尾。未知位置为 null，无修正建议时返回空串。
 */
export function parseMermaidDiagnostic(source, error) {
  const lines = new LineIndex(source);
  const failure = typeof error === 'string' ? { message: error } : error;
  const { message, range, line, column, length } = readDiagnostic(source, lines, failure);
  const result = { line: null, column: null, length: null, message, suggestion: '' };
  if (range && (!Number.isInteger(range.start) || range.start < 0 || range.start > source.length))
    return result;
  const at = range && lines.position(range.start);
  const row = line ?? (at && at.line + 1);
  const col = column ?? (at && at.column + 1);
  if (!Number.isInteger(row) || row < 1 || row > lines.lineCount) return result;
  result.line = row;
  const end = lines.offset(row - 1, Infinity);
  const start = lines.offset(row - 1, 0) + col - 1;
  if (!Number.isInteger(col) || col < 1 || start > end) return result;
  result.column = col;
  const width = range ? range.end - range.start : length;
  if (Number.isInteger(width) && width >= 0) result.length = Math.min(width, end - start);
  result.suggestion = suggestHeader(source, start, message);
  return result;
}
