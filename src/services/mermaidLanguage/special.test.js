import { createLanguageService } from '@mermaid-js/language-service';
import { beforeAll, describe, expect, it } from 'vitest';
import { diagrams } from '../../../tests/fixtures/mermaid-diagrams.mjs';
import { completeMermaid, highlightMermaid, prepareMermaid } from './index';

const parser = createLanguageService();
beforeAll(async () => {
  await prepareMermaid();
  await parser.preload({
    types: ['c4', 'eventmodeling', 'wardley', 'mindmap', 'treeView', 'ishikawa', 'railroad'],
  });
});

/** 提取 Mermaid 补全项的显示名称以断言候选集合。 */
function labels(text) {
  return completeMermaid(text).items.map((item) => item.label);
}

describe('Mermaid architecture, outline and grammar completions', () => {
  it.each([
    [diagrams.context + '\nRel(writer, ', 'app'],
    [diagrams.container + '\nUpdateElementStyle(d', 'db'],
    [diagrams.component + '\nRel_Back(q, ', 'app'],
    [diagrams.dynamic + '\nRelIndex(2, ', 'user'],
    [diagrams.deployment + '\nRel(app, ', 'db'],
    ['C4Context\ndirection R', 'RL'],
    ['C4Container\nContainer(app, "App, v2", $', 'techn'],
    ['c4-beta ', 'deployment'],
    [diagrams.c4beta + '\nwriter --> ', 'app'],
    [diagrams.c4beta + '\nstyle softwareSystem line:', 'dotted'],
    [diagrams.event + '\nrf ', '04'],
    [diagrams.event + '\ntf 04 ', 'pcr'],
    [diagrams.event + '\ntf 04 cmd Edit ->> ', '02'],
    [diagrams.wardley + '\nLo', 'Local storage'],
    [diagrams.wardley + '\nAuthor -> ', 'Note editor'],
    [diagrams.wardley + '\ncomponent Cache [0.3, 0.5] ', '(buy)'],
    [diagrams.cynefin + '\ncomplex --> ', 'clear'],
    [diagrams.tree + '\n    index.js icon(', 'icon(file)'],
    [diagrams.mindmap + '\n    ', '::icon()'],
    [diagrams.railroad + '\nother = sequence(', 'terminal'],
    [diagrams.railroadEbnf + '\nother = "a" | ', 'expr'],
    [diagrams.railroadAbnf + '\nother = "a" / ', 'expr'],
    [diagrams.railroadPeg + '\nother <- ', 'expr'],
  ])('keeps diagram-specific keywords and references %#', (text, expected) => {
    expect(labels(text)).toContain(expected);
  });

  it.each([
    ['C4Context\r\nPerson(p, "😀, user", ^)', 'description'],
    ['C4Deployment\nDeployment_Node(n, "Server") ^', 'block'],
    [diagrams.context + '\nRel(writer, app, ^)', 'label'],
    [diagrams.c4beta + '\nwriter --> app ^', 'label'],
    ['c4-beta deployment\ndeploymentNode host "Host" instances ^', 'instances'],
    [diagrams.event + '\nnote 02 ^', 'block'],
    ['eventmodeling\ndata ^', 'payload'],
    ['wardley\nanchor ^', 'name'],
    ['wardley\nnote ^', 'text'],
    [diagrams.wardley + '\ncomponent Cache [^]', 'visibility, evolution'],
    [diagrams.wardley + '\npipeline Local storage {\n  component SSD [^]\n}', 'evolution'],
    ['mindmap\n  ro^', 'root'],
    ['mindmap\n  root((Topic))\n  ^', 'branch'],
    ['treeView\n  Notebook\n    ^', 'file'],
    ['ishikawa-beta\n^', 'effect'],
    ['ishikawa\n  Effect\n    ^', 'cause with details'],
    ['railroad-beta\n^', 'rule'],
    ['railroad\nexpr = terminal(^);', 'text'],
    ['railroad-ebnf\nexpr = ^;', 'repeat'],
    ['railroad-abnf-beta\nexpr = ^;', 'range'],
    ['railroad-peg-beta\nexpr <- ^;', 'choice'],
  ])('parses the inserted snippet without duplicating delimiters %#', (marked, label) => {
    const source = marked.replace('^', '');
    const item = completeMermaid(source, marked.indexOf('^')).items.find((i) => i.label === label);
    expect(item?.kind).toBe('snippet');
    const indent = source
      .slice(source.lastIndexOf('\n', item.from - 1) + 1, item.from)
      .match(/^\s*/)[0];
    const text = item.insertText
      .replace(/\$\{\d+:([^}]+)\}/g, '$1')
      .replaceAll('\n', '\n' + indent);
    const edited = source.slice(0, item.from) + text + source.slice(item.to);
    const doc = parser.update('test', edited);
    expect(doc.facet).toBeDefined();
    expect(doc.diagnostics().filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('respects nested scopes, comments and distinct grammar operators', () => {
    expect(labels(diagrams.wardley + '\npipeline Note editor {\n  ')).not.toContain('Author');
    expect(labels(diagrams.cynefin + '\ncomplex --> ')).not.toContain('complex');
    expect(labels('c4-beta container\ngroup api "API" {\n  ')).not.toContain('direction');
    expect(labels(diagrams.context + '\n%% direction ')).toEqual([]);
    expect(labels('C4Context\nPerson(p, "name, ')).not.toContain('label');
    expect(labels('railroad-ebnf\nexpr = "a | ')).not.toContain('literal');
    expect(labels('eventmodeling\ndata Name {\ntf ')).not.toContain('01');
    expect(labels('railroad-ebnf\nexpr = "a" / ')).not.toContain('literal');
    expect(labels('railroad-peg\nexpr <- "a" / ')).toContain('literal');
  });

  it.each([
    ['deployment', 'Deployment_Node', 'keyword'],
    ['c4beta', '-->', 'operator'],
    ['event', 'cmd', 'keyword'],
    ['wardley', 'Note editor', 'node'],
    ['mindmap', '笔记', 'string'],
    ['tree', 'notes.md', 'node'],
    ['ishikawa', '保存失败', 'string'],
    ['cynefin', 'complex', 'variable'],
    ['railroad', 'nonterminal', 'keyword'],
    ['railroadEbnf', '|', 'operator'],
    ['railroadAbnf', '/', 'operator'],
    ['railroadPeg', '<-', 'operator'],
  ])('highlights %s in its own grammar', (key, word, kind) => {
    const source = diagrams[key];
    const matching = highlightMermaid(source).filter((t) => source.slice(t.from, t.to) === word);
    expect(matching.map((t) => t.kind)).toContain(kind);
  });
});
