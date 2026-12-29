import { LineIndex } from '@mermaid-js/core/parser-kit';
import { diagramStart, preprocess } from '@mermaid-js/core/preprocess';

function suggestHeader(source, start, message) {
  // Only correct a numeric suffix on the diagram's actual opening token.
  // The info parser reports "Unexpected text" instead of expected keywords.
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

function legacyDiagnostic(source, lines, rows, match) {
  const line = Number(match[2]);
  const marker = /^[- \t]*(\^+)$/.exec(rows[2] ?? '');
  const reason = rows
    .slice(marker ? 3 : 1)
    .join('\n')
    .trim();
  const message = match[3] || reason || match[1] + ' error';
  // Jison often joins several lines and truncates the excerpt. Its caret then
  // has no direct relation to the column in the original document.
  const text = source.slice(lines.offset(line - 1, 0), lines.offset(line - 1, Infinity));
  if (!marker || text !== rows[1]) return { line, message };
  return { line, message, column: marker[0].indexOf('^') + 1, length: marker[1].length };
}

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

  // Agentic strips front matter before parsing gitGraph. ER line numbers
  // also omit comments and can include a generated direction statement.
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

  // MermaidError provides a primary diagnostic, with 1-based positions.
  // Recover the same fields from its first code frame for plain Error objects.
  const primary = error?.diagnostics?.[0];
  const prefix = /^Error at line (\d+), column (\d+):\s*(.*)/i.exec(rows[0]);
  const message = primary?.message || error?.shortMessage || prefix?.[3] || raw;
  // Non-parser MermaidErrors carry a default line 1 / column 1.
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
