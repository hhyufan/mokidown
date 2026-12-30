import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { MessageChannel } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { createPluginClient } from '../plugins/sdk/index.mjs';
import { collectApiReference } from './plugin-api-reference.mjs';

const declarations = await readFile(new URL('../plugins/sdk/index.d.ts', import.meta.url), 'utf8');

test('文档接口和真实 SDK 实例的公开成员双向一致，重载分别显示', () => {
  const { port1, port2 } = new MessageChannel();
  const sdk = createPluginClient(port1);
  try {
    const groups = collectApiReference(declarations);
    const entries = [...groups.values()].flat();
    const paths = Object.entries(sdk).flatMap(([name, value]) =>
      value && Object.getPrototypeOf(value) === Object.prototype
        ? Object.keys(value).map((key) => name + '.' + key)
        : [name],
    );
    assert.deepEqual(new Set(entries.map((member) => member.path)), new Set(paths));
    assert.equal(new Set(entries.map((member) => member.label)).size, entries.length);
    assert.equal(entries.filter((member) => member.path === 'customEditors.postMessage').length, 2);
    assert.ok(
      groups.get('workspace.write').every((member) => /\.(write|delete)$/.test(member.path)),
    );
    const edit = groups.get('editor.edit').find((member) => member.path === 'editor.applyEdits');
    assert.match(edit.signature, /expectedChecksum: string, edits: TextEdit\[\]/);
    assert.match(edit.doc, /校验值/);
  } finally {
    sdk.dispose();
    port1.close();
    port2.close();
  }
});

test('未分类的读写方法和已失效的文档条目会使构建失败', () => {
  const extra = declarations.replace('listDocuments():', 'newOperation(): void; listDocuments():');
  assert.throws(() => collectApiReference(extra), /editor\.newOperation/);
  assert.throws(
    () => collectApiReference(declarations.replace(/listDocuments\(\):[^;]+;/, '')),
    /editor\.listDocuments/,
  );
});

test('命名空间说明来自类型声明，跨能力的工作区读写都保留相同约束', () => {
  const groups = collectApiReference(declarations);
  for (const capability of ['workspace.files', 'workspace.write']) {
    for (const member of groups.get(capability)) {
      assert.equal(member.namespace, 'workspace');
      assert.match(member.namespaceDoc, /32 MiB/);
    }
  }
  const missing = declarations.replace(/\/\*\* 按插件标识隔离的持久存储[^\n]*\*\//, '');
  assert.throws(() => collectApiReference(missing), /缺少中文说明：storage/);
});

test('生成页每组只显示一次命名空间约束，筛选方法时隐藏无关说明', async (t) => {
  const docs = new URL('../public/docs/plugins/', import.meta.url);
  const dom = new JSDOM(await readFile(new URL('index.html', docs), 'utf8'), {
    url: 'https://example.org/?theme=dark',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  t.after(() => window.close());
  window.ResizeObserver = class {
    observe() {}
  };
  window.eval(await readFile(new URL('plugin-docs.js', docs), 'utf8'));
  const { document } = window;
  const filter = document.getElementById('api-filter');
  const visible = (selector) =>
    [...document.querySelectorAll(selector)].filter((node) => !node.closest('[hidden]'));
  function search(query) {
    filter.value = query;
    filter.dispatchEvent(new window.Event('input'));
    return visible('.api-member').map((row) => row.dataset.member);
  }
  assert.deepEqual(search('键长'), [
    'storage.get',
    'storage.set',
    'storage.keys',
    'storage.delete',
  ]);
  assert.equal(visible('.api-namespace').length, 1);
  assert.deepEqual(search('32 mib'), [
    'workspace.list',
    'workspace.read',
    'workspace.write',
    'workspace.delete',
  ]);
  assert.equal(visible('.api-namespace').length, 2);
  assert.deepEqual(search('管理侧栏时间线'), [
    'versions.set',
    'versions.remove',
    'versions.onDidSelect',
    'versions.onDidRequestRefresh',
  ]);
  assert.equal(visible('.api-namespace').length, 1);
  assert.deepEqual(search('editor.showDiff'), ['editor.showDiff']);
  assert.equal(visible('.api-namespace').length, 1);
  assert.match(visible('.api-namespace')[0].textContent, /sdk\.editor/);
  assert.equal(search('expectedChecksum').length, 2);
  assert.equal(search('customEditors.postMessage').length, 2);
  assert.deepEqual(search('sdk.nonExistent'), []);
  assert.equal(document.getElementById('api-empty').hidden, false);
  assert.equal(search('').length, document.querySelectorAll('.api-member').length);
  assert.equal(document.getElementById('api-empty').hidden, true);
  const globalSearch = document.getElementById('docs-search');
  globalSearch.value = '键长';
  globalSearch.dispatchEvent(new window.Event('input'));
  assert.ok(document.querySelector('#search-results a[href="#api"]'));
});
