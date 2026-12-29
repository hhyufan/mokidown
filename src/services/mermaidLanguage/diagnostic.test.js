import { describe, expect, it } from 'vitest';
import { parseMermaidDiagnostic } from './diagnostic';

const infoReason =
  'Unexpected text `info3`; an info diagram holds `info`, an optional `showInfo`, and `title`, `accTitle:` or `accDescr` statements.';
const infoError = 'Error at line 1, column 1: ' + infoReason + '\n1 | info3\n  | ^^^^^';
const unlocated = { line: null, column: null, length: null, suggestion: '' };

describe('Mermaid diagnostics', () => {
  it('uses the primary Mermaid 13 range and reason, including after front matter and comments', () => {
    const source = '---\r\ntitle: 😀\r\n---\r\n%% note\r\n\tinfo3';
    const range = { start: source.indexOf('info3'), end: source.length };
    const error = {
      code: 'SYNTAX',
      line: 5,
      column: 2,
      length: 5,
      shortMessage: infoReason,
      message: 'Error at line 5, column 2: ' + infoReason + '\n5 |  info3\n  |  ^^^^^',
      diagnostics: [{ message: infoReason, range }, { message: 'Another failure' }],
    };
    expect(parseMermaidDiagnostic(source, error)).toEqual({
      line: 5,
      column: 2,
      length: 5,
      message: infoReason,
      suggestion: 'info',
    });
  });

  it.each([infoError, new Error(infoError)])(
    'extracts the same info3 error from plain text %#',
    (error) => {
      expect(parseMermaidDiagnostic('info3', error)).toEqual({
        line: 1,
        column: 1,
        length: 5,
        message: infoReason,
        suggestion: 'info',
      });
    },
  );

  it('suggests a header only for an incorrect first keyword named by the parser', () => {
    const error =
      'Error at line 1, column 1: Expected `graph` or `flowchart`, got `flowchart3`; a flowchart starts with `flowchart` or `graph` and a direction.\n1 | flowchart3 LR\n  | ^^^^^^^^^^\nExpected: `graph` or `flowchart`';
    expect(parseMermaidDiagnostic('flowchart3 LR', error)).toMatchObject({
      length: 10,
      suggestion: 'flowchart',
    });
    expect(
      parseMermaidDiagnostic('info\ninfo3', {
        line: 2,
        column: 1,
        length: 5,
        message: infoReason,
      }).suggestion,
    ).toBe('');
    expect(
      parseMermaidDiagnostic('information', {
        line: 1,
        column: 1,
        message: infoReason.replace('info3', 'information'),
      }).suggestion,
    ).toBe('');
  });

  it('keeps the primary location and drops the expected list and related note', () => {
    const error =
      'Error at line 2, column 3: Unclosed node label.\n2 |  A[bad\n  |   ^\nExpected: label text, `]`\nNote at line 2, column 7: The text ends here.\n2 |  A[bad\n  |       ^';
    expect(parseMermaidDiagnostic('flowchart TD\n A[bad', error)).toEqual({
      line: 2,
      column: 3,
      length: 1,
      message: 'Unclosed node label.',
      suggestion: '',
    });
  });

  it('preserves a zero-width insertion point at the end of a line', () => {
    const error = 'Error at line 2, column 8: Expected a node id.\n2 |   A -->\n  |        ^';
    expect(parseMermaidDiagnostic('flowchart LR\n  A -->\n', error)).toMatchObject({
      line: 2,
      column: 8,
      length: 0,
    });
  });

  it('maps absolute agentflow ranges in UTF-16 and clips at a CRLF boundary', () => {
    const source = 'agentflow\r\n😀 bad😀\r\nnext';
    const range = { start: source.indexOf('bad'), end: source.length };
    expect(parseMermaidDiagnostic(source, { message: 'Unexpected text', range })).toEqual({
      line: 2,
      column: 4,
      length: 5,
      message: 'Unexpected text',
      suggestion: '',
    });
  });

  it('identifies an unknown diagram without repeating the source or inventing a replacement', () => {
    const error = 'No diagram type detected matching given configuration for text: foo LR\n A-->B';
    expect(parseMermaidDiagnostic('%% note\n  foo LR\n A-->B', error)).toEqual({
      line: 2,
      column: 3,
      length: 3,
      message: 'No diagram type detected matching given configuration',
      suggestion: '',
    });
  });

  it('trusts a legacy caret only when the excerpt is the exact line', () => {
    const parse =
      "Parse error on line 2:\n...graph TDA[\n-------------^\nExpecting 'TEXT', got 'EOF'";
    expect(parseMermaidDiagnostic('graph TD\nA[', parse)).toEqual({
      ...unlocated,
      line: 2,
      message: "Expecting 'TEXT', got 'EOF'",
    });
    const lexical = 'Lexical error on line 2. Unrecognized text.\n  @\n--^';
    expect(parseMermaidDiagnostic('graph TD\n  @', lexical)).toEqual({
      line: 2,
      column: 3,
      length: 1,
      message: 'Unrecognized text.',
      suggestion: '',
    });
  });

  it('maps agentic lines back through front matter and injected ER directions', () => {
    const git = {
      name: 'GitGraphParseError',
      line: 2,
      message: 'Unsupported gitGraph statement on line 2: bad',
    };
    expect(parseMermaidDiagnostic('---\ntitle: a\n---\ngitGraph\n bad', git)).toEqual({
      ...unlocated,
      line: 5,
      message: 'Unsupported gitGraph statement',
    });
    const er = 'ER_UNSUPPORTED_STATEMENT: line 3: bad !!!';
    expect(parseMermaidDiagnostic('erDiagram\n bad !!!\n Foo', er)).toEqual({
      ...unlocated,
      line: 2,
      message: 'Unsupported ER statement',
    });
    expect(parseMermaidDiagnostic('erDiagram\n bad !!!\n bad !!!', er)).toMatchObject(unlocated);
  });

  it('uses the exact state statement even when there is no reported line number', () => {
    const error = 'Unsupported state syntax: "bad ???" — expected a state declaration';
    expect(parseMermaidDiagnostic('stateDiagram-v2\n  bad ???', error)).toEqual({
      ...unlocated,
      line: 2,
      message: 'Unsupported state syntax: expected a state declaration',
    });
  });

  it.each([
    ['info', 'Unexpected renderer failure'],
    ['info', { diagnostics: [], line: 1, column: 1, message: 'Not loaded' }],
    ['info', { range: { start: 8, end: 9 }, message: 'Out of range' }],
    ['info', 'Parse error on line 8: Invalid line'],
    ['info', infoError],
    ['', 'No diagram type detected matching given configuration for text: '],
  ])('avoids pointing at nonexistent or unrelated source %#', (source, error) => {
    expect(parseMermaidDiagnostic(source, error)).toMatchObject(unlocated);
  });
});
