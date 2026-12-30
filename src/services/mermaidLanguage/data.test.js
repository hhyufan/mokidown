import { beforeAll, describe, expect, it } from 'vitest';
import { diagrams } from '../../../tests/fixtures/mermaid-diagrams.mjs';
import { prepareGantt } from '../../utils/mermaidGantt';
import { completeMermaid, highlightMermaid, prepareMermaid } from './index';
import { maskGanttPrefixes } from './data';

beforeAll(async () => { await prepareMermaid(); });

/** 提取 Mermaid 补全项的显示名称以断言候选集合。 */
function labels(text) {
  return completeMermaid(text).items.map(item => item.label);
}

/** 按语法类别提取 Mermaid 源码中的着色词。 */
function words(text, kind) {
  return highlightMermaid(text).filter(span => span.kind === kind)
    .map(({ from, to }) => text.slice(from, to));
}

describe('Mermaid chart completions', () => {
  it.each([
    [diagrams.gitSimple + '\ncheckout dr', 'draft'],
    [diagrams.gitFlow + '\nmerge ', 'dev'],
    ['gitGraph\ncommit type: ', 'HIGHLIGHT'],
    ['gitGraph\ncommit\nbranch dev\ncommit id: "pick"\ncheckout main\ncherry-pick id: ', '"pick"'],
    [diagrams.ganttPrefix + '\nReview :after ', 'save'],
    ['gantt\nReview :done, ', 'crit'],
    ['gantt\nReview :a, 2026-12-18, 3', '3d'],
    ['gantt\ndateFormat Y', 'YYYY-MM-DD'],
    ['gantt\naxisFormat %m', '%m/%d'],
    ['gantt\ntickInterval 2w', '2week'],
    ['pie ', 'showData'],
    ['pie\n"Label"', ':'],
    ['journey\nReview: ', '5'],
    [diagrams.journey + '\nReview: 3: ', '作者'],
    ['timeline ', 'TD'],
    ['quadrantChart\nx-axis Low ', '-->'],
    [diagrams.quadrant + ' ', 'radius'],
    ['sankey\n', 'source,target,value'],
    [diagrams.sankey + '\n草稿,', '校对'],
    [diagrams.packet + '\n', '32'],
    ['xychart-beta ', 'horizontal'],
    ['xychart\ny-axis 0 ', '-->'],
    [diagrams.radar + '\ncurve third{', 'write'],
    ['radar\ngraticule ', 'polygon'],
    [diagrams.venn + '\nunion A,', 'B'],
    [diagrams.treemap + '\n"New"', ':::'],
    ['treemap\nclassDef hot fill:#faa;\n"Root":::', 'hot'],
    ['kanban\n', 'column'],
    [diagrams.kanban + '\n    d[Review]@{priority: ', 'High'],
  ])('offers a valid item in context %#', (source, expected) => {
    expect(labels(source)).toContain(expected);
  });

  it('excludes invalid references and keeps prefixes out of ordinary values', () => {
    expect(labels(diagrams.gitFlow + '\nmerge ')).not.toContain('main');
    expect(labels(diagrams.venn + '\nunion A,')).not.toContain('A');
    expect(labels(diagrams.sankey + '\n草稿,')).not.toContain('草稿');
    expect(labels('gitGraph\ncommit tag: "fe')).not.toContain('feat');
    expect(labels('gantt\nsection fe')).not.toContain('feat');
    expect(labels('gantt\n%% fe')).not.toContain('feat');
    const accessible = 'gantt\naccDescr {\nfe\n}';
    expect(completeMermaid(accessible, accessible.indexOf('fe') + 2).items).toEqual([]);
    const existing = 'gitGraph\ncommit id: "initial"';
    expect(completeMermaid(existing, existing.indexOf('"')).items).toEqual([]);
  });

  it('replaces just the typed prefix and preserves auto-closed punctuation', () => {
    const source = 'gitGraph\ncommit id: "😀"\ncommit id: "fe"';
    const result = completeMermaid(source, source.length - 1);
    const item = result.items.find(entry => entry.label === 'feat');
    const edited = source.slice(0, item.from ?? result.from) + item.insertText + source.slice(item.to ?? result.to);
    expect(edited).toBe('gitGraph\ncommit id: "😀"\ncommit id: "feat: "');
    expect(labels('gantt\n  [bug')).toContain('bugfix');
  });

  it('fills series using the declared axes or categories without duplicating the closing bracket', () => {
    const xy = diagrams.xy + '\nline []';
    const items = completeMermaid(xy, xy.length - 1).items;
    expect(items.find(item => item.label === 'values').insertText).toBe('${1:1}, ${2:1}, ${3:1}');
    const radar = completeMermaid(diagrams.radar + '\ncurve next{').items;
    expect(radar.find(item => item.label === 'values').insertText).toBe('${1:1}, ${2:1}, ${3:1}, ${4:1}}');
    expect(labels(diagrams.xy + '\nline [12, ')).not.toContain('values');
  });

  it('distinguishes a new kanban column from an indented card', () => {
    expect(labels('kanban\n')).not.toContain('card');
    expect(labels('kanban\n  todo[Tasks]\n    ')).toContain('card');
    expect(labels('kanban\n  todo[Tasks]\n    ')).not.toContain('column');
  });
});

describe('MokiDown chart syntax', () => {
  it('masks only task prefix colons and keeps the original UTF-16 offsets', () => {
    const source = 'gantt\r\ndateFormat YYYY-MM-DD HH:mm\r\nfix:2026-12-18 10:00, 1h\r\n'
      + '  feat(ui)!: 😀 :save, 2026-12-18 11:00, 1h';
    expect(maskGanttPrefixes(source)).toBe(source.replace('!:', '!：'));
    expect(prepareGantt(source)).toBe(source.replace('!:', '!#58;'));
    expect(labels(source + '\r\n  Review :after s')).toContain('save');
  });

  it('distinguishes commit types and scopes from tags, timestamps and task references', () => {
    const git = diagrams.gitCommits + '\ncommit tag: "fix: tag"';
    expect(words(git, 'type')).toEqual(['feat', 'fix', 'docs', 'test', 'release']);
    expect(words(git, 'property')).toContain('ui');
    expect(words(diagrams.ganttAliases, 'type')).toEqual(['bugfix', 'hotfix', 'DOC', 'tests', 'deps']);
    expect(words(diagrams.ganttPrefix, 'keyword')).toEqual(expect.arrayContaining(['done', 'after', 'milestone']));
    expect(words(diagrams.ganttPrefix, 'number')).toContain('2d');
    expect(words(diagrams.journey, 'number')).toEqual(['5', '4', '3']);
    expect(words(diagrams.sankey, 'number')).toEqual(['12', '8', '12', '8']);
  });
});
