import { beforeAll, describe, expect, it } from 'vitest';
import { parseZenuml } from '@mermaid-js/diagram-zenuml';
import { diagrams } from '../../../tests/fixtures/mermaid-diagrams.mjs';
import { completeMermaid, highlightMermaid, prepareMermaid } from './index';

beforeAll(async () => { await prepareMermaid(); });

/** 提取 Mermaid 补全项的显示名称以断言候选集合。 */
function labels(text) {
  return completeMermaid(text).items.map(item => item.label);
}

/** 读取图表源码中各片段的语法令牌类型。 */
function tokenKinds(text) {
  return Object.fromEntries(highlightMermaid(text).map(t => [text.slice(t.from, t.to), t.kind]));
}

/** 在光标处应用候选文本并返回补全后的图表源码。 */
function replaceAtCursor(text, label) {
  const source = text.replace('¦', '');
  const { items } = completeMermaid(source, text.indexOf('¦'));
  const item = items.find(candidate => candidate.label === label);
  expect(item).toBeDefined();
  return source.slice(0, item.from) + item.insertText + source.slice(item.to);
}

describe('Mermaid graph completions', () => {
  it.each([
    ['graph ', 'LR'],
    ['flowchart-elk ', 'TD'],
    [diagrams.swimlane + '\na --> ', 'b'],
    [diagrams.flowchart + '\nB -->|ok| ', 'C'],
    ['flowchart LR\nclassDef hot fill:red\nA:::', 'hot'],
    ['flowchart LR\nA@{shape: diam', 'diamond'],
    ['agentflow LR\nTask@{shape: ', 'decision'],
    ['agentflow-beta LR\nflow pipeline\n ', 'end'],
    [diagrams.sequence + '\nB-->>', 'A'],
    [diagrams.sequence + '\nnote over ', 'B'],
    ['sequenceDiagram\nalt ready\n', 'else'],
    [diagrams.state + '\n草稿 --> ', '发布'],
    ['stateDiagram\nstate Active {\n [*] --> Waiting\n Waiting --> ', 'Waiting'],
    ['classDiagram\nclass Foo\nFoo ', '<|--'],
    ['classDiagram\nclass Foo {\n  +Str', 'String'],
    ['classDiagram\nclass Foo{+Str', 'String'],
    ['classDiagram\nclass Foo {\n  <<i', '<<interface>>'],
    ['erDiagram\nNOTE {\n  da', 'date'],
    ['erDiagram\nNOTE {\n  int id ', 'PK'],
    [diagrams.er + '\nNOTE ||--o{ ', 'NOTEBOOK'],
    [diagrams.block + '\na --> ', 'b'],
    ['block-beta\ncolumns ', '2'],
    [diagrams.arch + '\nservice cache(server)[Cache] in ', 'api'],
    [diagrams.arch + '\napp:R -- L:', 'db'],
    [diagrams.usecase + '\nUser --> ', 'Open'],
    [diagrams.requirement + '\nApp - ', 'satisfies'],
    ['requirementDiagram\nrequirement login {\n risk: ', 'medium'],
  ])('completes the expected symbol or keyword for case %#', (text, expected) => {
    expect(labels(text)).toContain(expected);
  });

  it('keeps the cursor inside incomplete bodies and ignores comments and ER cardinalities', () => {
    expect(labels('requirementDiagram\nelement App {\n ')).toEqual(['type', 'docref']);
    expect(labels('stateDiagram-v2\nstate Active {\n %% }\n ')).toContain('}');
    expect(labels('classDiagram\nnamespace Models {\n ')).not.toContain('+run()');
    expect(labels('erDiagram\nBOOK ||--o{ CHAPTER : contains\n')).not.toContain('int');
    expect(labels('flowchart LR\n%% style A fill:')).toEqual([]);
  });

  it('replaces only the CSS property or value at the cursor', () => {
    expect(replaceAtCursor('flowchart TD\nstyle A fill:#fff,str¦oke:blue', 'stroke'))
      .toBe('flowchart TD\nstyle A fill:#fff,stroke:blue');
    expect(replaceAtCursor('flowchart TD\nclassDef hot stroke-width:2¦', '2px'))
      .toBe('flowchart TD\nclassDef hot stroke-width:2px');
  });

  it('distinguishes member visibility, types, calls and labels even on one line', () => {
    expect(tokenKinds('classDiagram\nclass Note{+save()}')).toMatchObject({
      '+': 'operator', save: 'function', '(': 'punctuation',
    });
    expect(tokenKinds(diagrams.class)).toMatchObject({ String: 'type', title: 'variable', save: 'function' });
    expect(tokenKinds('classDiagram\nNote : #read(int id) String\nApp --> Note : reads')).toMatchObject({
      '#': 'operator', read: 'function', int: 'type', id: 'variable', String: 'type', ': reads': 'string',
    });
    expect(tokenKinds(diagrams.er)).toMatchObject({ int: 'type', id: 'variable', PK: 'keyword' });
  });

  it('colors metadata without interpreting punctuation inside a quoted label', () => {
    const text = 'flowchart LR\nA@{ shape: rect, label: "😃, shape: fake", w: 120 }';
    expect(tokenKinds(text)).toMatchObject({
      shape: 'property', rect: 'value', label: 'property', '"😃, shape: fake"': 'string', 120: 'number',
    });
    expect(tokenKinds(diagrams.agent)).toMatchObject({ kind: 'property', task: 'value' });
    expect(tokenKinds('sequenceDiagram\nparticipant A@{type: actor}')).toMatchObject({
      type: 'property', actor: 'value',
    });
  });

  it.each([
    ['flowchart', '-->'], ['flowchartElk', '-->'], ['swimlane', '-->'], ['agent', '-->'],
    ['sequence', '->>'], ['state', '-->'], ['class', '--'], ['er', 'o{'], ['block', '-->'],
    ['arch', '--'], ['usecase', '-->'], ['requirement', '->'], ['zen', '->'],
  ])('highlights relationships in the %s example', (key, arrow) => {
    const text = diagrams[key];
    const operators = highlightMermaid(text).filter(span => span.kind === 'operator')
      .map(({ from, to }) => text.slice(from, to));
    expect(operators).toContain(arrow);
  });
});

describe('ZenUML', () => {
  it('completes only appropriate participants, calls and annotations', () => {
    expect(labels(diagrams.zen + '\nApp->')).toContain('Storage');
    expect(labels(diagrams.zen + '\nApp.')).toEqual(['save']);
    expect(labels('zenuml\ngroup Servers {\n ')).toContain('@Database');
    expect(labels('zenuml\ngroup Servers {\n ')).not.toContain('if');
    expect(labels('zenuml\nif (ready) {\n}\n')).toContain('else');
    expect(labels('zenuml\n// @Da')).toEqual([]);
    expect(labels('zenuml\nA->B: if')).toEqual([]);
  });

  it('preserves quoted participant names, UTF-16 offsets, existing arguments and partial arrows', () => {
    const body = 'zenuml\r\ntitle 😀\r\n@Actor "Test User"\r\n';
    expect(replaceAtCursor(body + 'API->Te¦', 'Test User')).toBe(body + 'API->"Test User"');
    expect(replaceAtCursor(body + 'API-¦', '-->')).toBe(body + 'API-->');
    expect(replaceAtCursor(body + '@D¦atabase DB', '@Database')).toBe(body + '@Database DB');
    expect(replaceAtCursor(body + 'API.read()\r\nAPI.re¦ad(1)', 'read')).toBe(body + 'API.read()\r\nAPI.read(1)');
  });

  it('parses every inserted template and colors declarations, method calls and comments', () => {
    const snippets = completeMermaid('zenuml\n').items.filter(item => item.kind === 'snippet');
    expect(snippets.length).toBeGreaterThan(0);
    for (const { insertText } of snippets) {
      const text = 'zenuml\n' + insertText.replace(/\$\{\d+:([^}]+)\}/g, '$1');
      expect(parseZenuml(text).diagnostics.filter(d => d.severity === 'error'), text).toEqual([]);
    }
    const source = 'zenuml\n@Actor User\nUser->API.save("😀") // save';
    expect(tokenKinds(source)).toMatchObject({ '@Actor': 'type', save: 'function', '"😀"': 'string', '// save': 'comment' });
  });
});
