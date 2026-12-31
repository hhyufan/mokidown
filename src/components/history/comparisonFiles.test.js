import { expect, it } from 'vitest';
import { comparisonFiles } from './comparisonFiles';
import { isMarkdownComparison } from '@store/useHistoryStore';

it('手动对比同名文件时保留最短的可区分路径，不凭同名认定为移动', () => {
  const external = { originalPath: 'C:\\a\\src\\main.ts', modifiedPath: 'C:/b/src/main.ts' };
  const { original, modified } = comparisonFiles({ external });
  expect(original.parent).toBe('a/src/');
  expect(modified.parent).toBe('b/src/');
  expect(modified.relation).toBeUndefined();
  expect(comparisonFiles({ external: { ...external, changeCode: 'R' } }).modified.relation).toBe(
    'history.moved',
  );
  expect(comparisonFiles({ external: { ...external, changeCode: 'C' } }).modified.relation).toBe(
    'workspaceDiff.status.copied',
  );
});

it('按 Git 变更类型展示改名或复制，不把历史路径差异当成明确改名', () => {
  const external = { originalPath: '/doc.md', modifiedPath: '/doc.html' };
  expect(comparisonFiles({ external: { ...external, changeCode: 'R' } }).modified.relation).toBe(
    'workspaceDiff.status.renamed',
  );
  expect(
    comparisonFiles({ external: { ...external, gitReference: 'abc' } }).modified.relation,
  ).toBe('history.pathChanged');
  expect(comparisonFiles({ external }).modified.relation).toBeUndefined();
  expect(isMarkdownComparison(null, { external })).toBe(false);
});

it('两侧都是 Markdown 才允许渲染比较，单独修改路径分隔符不会产生改名提示', () => {
  const tab = { id: 'doc', name: 'now.md', path: 'C:/now.md' };
  expect(isMarkdownComparison(tab, { tabId: 'doc', originalPath: 'C:/before.html' })).toBe(false);
  expect(isMarkdownComparison(tab, { tabId: 'doc', originalPath: 'C:/before.md' })).toBe(true);
  expect(comparisonFiles({ originalPath: 'C:\\now.md' }, tab).modified.relation).toBeUndefined();
});

it('插件历史只用原文件名标识左侧，右侧仍然指向当前工作区文件', () => {
  const tab = { id: 'doc', name: 'new.md', path: '/notes/new.md' };
  const diff = { tabId: tab.id, originalName: 'old.txt', pluginId: 'test.plugin' };
  const { original, modified } = comparisonFiles(diff, tab);
  expect(original.name).toBe('old.txt');
  expect(modified).toMatchObject({
    name: 'new.md',
    path: tab.path,
    relation: 'workspaceDiff.status.renamed',
  });
  expect(isMarkdownComparison(tab, diff)).toBe(false);
});
