import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { attachMonacoLsp, completionItem, toRange, toPosition } from './monacoLsp';
import useLspStore from '@store/useLspStore';
import useProblemsStore, { collectProblems } from '@store/useProblemsStore';
import { invoke } from '@tauri-apps/api/core';

const mock = vi.hoisted(() => ({ connections: [], document: null, diagnostics: false, startPromise: null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('./lspConnection', () => ({ LspConnection: class {
  /** 保留语言客户端收到的通知、退出回调与配置。 */
  constructor(onNotification, onExit, configuration) {
    Object.assign(this, { onNotification, onExit, configuration, closed: false });
    this.start = vi.fn(async () => mock.startPromise || mock.document || ({ uri: 'file:///test.py', rootUri: 'file:///', filePath: '/test.py' }));
    this.notify = vi.fn(async () => {});
    this.request = vi.fn(async (method) => method === 'initialize' ? { capabilities: {
      textDocumentSync: 2, completionProvider: { triggerCharacters: ['<'] }, hoverProvider: true, definitionProvider: true,
      workspace: { fileOperations: { didCreate: { filters: [] } } },
      diagnosticProvider: mock.diagnostics ? {} : undefined,
    } } : method === 'textDocument/diagnostic' ? { kind: 'full', items: [
      { message: 'syntax error', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
    ] } : { items: [{ label: 'print', kind: 3 }] });
    this.dispose = vi.fn(() => { this.closed = true; });
    mock.connections.push(this);
  }
} }));
let changed;
let monaco;
let model;
let providers;
let binding;
let providerDisposables;
beforeEach(() => {
  useProblemsStore.setState({ documents: {}, batches: {}, pendingJump: null });
  window.__TAURI_INTERNALS__ = {};
  useLspStore.setState({ enabled: true, installed: [{ enabled: true, manifest: { id: 'mde.pyright', languages: ['python'], args: [] } }], preferred: {}, statuses: {}, operations: {} });
  providers = {};
  providerDisposables = [];
  monaco = {
    editor: { setModelMarkers: vi.fn() },
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
    languages: {
      CompletionItemKind: { Text: 0, Function: 1 },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
    },
    Uri: {
      /** 解析测试模型使用的资源地址。 */
      parse: (value) => value,
    },
  };
  for (const kind of ['CompletionItem', 'Hover', 'Definition', 'Reference', 'DocumentFormattingEdit', 'SignatureHelp', 'Link']) {
    monaco.languages[`register${kind}Provider`] = vi.fn((_language, provider) => {
      providers[kind] = provider;
      const disposable = { dispose: vi.fn() }; providerDisposables.push(disposable); return disposable;
    });
  }
  model = {
    uri: {
      /** 为内存模型提供稳定的资源标识。 */
      toString: () => 'inmemory://test',
    },
    /** 返回模型的测试语言标识以选择对应编辑逻辑。 */
    getLanguageId: () => 'python',
    /** 读取模拟文本模型当前持有的内容。 */
    getValue: () => 'print("🦀")',
    /** 模拟模型正文变化的事件订阅。 */
    onDidChangeContent: (callback) => {
      changed = callback;
      return { dispose: vi.fn() };
    },
    /** 模拟调用方检查文档模型是否已释放。 */
    isDisposed: () => false,
    /** 返回光标之前参与补全的词及其范围。 */
    getWordUntilPosition: () => ({ startColumn: 1, endColumn: 3 }),
  };
  mock.connections.length = 0;
  mock.document = null;
  mock.diagnostics = false;
  mock.startPromise = null;
  invoke.mockReset();
});
afterEach(() => { binding?.dispose(); binding = null; vi.useRealTimers(); });
/** 将指定文档注册到模拟语言服务。 */
async function open() {
  binding = attachMonacoLsp(monaco, model, { name: 'test.py', path: '/test.py' });
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.pyright']?.status).toBe('ready'));
  return mock.connections.at(-1);
}
it('同文件定义回到发起请求的对比模型，跨文件定义沿用真实文件地址', async () => {
  const uri = 'file:///C:/notes/main.py';
  mock.document = { uri, rootUri: 'file:///C:/notes' };
  binding = attachMonacoLsp(monaco, model, { name: 'main.py', path: 'C:/notes/main.py' },
    { comparison: true, readOnly: true });
  expect(mock.connections).toHaveLength(0);
  expect(providers.CompletionItem).toBeUndefined();
  expect(providers.DocumentFormattingEdit).toBeUndefined();
  const position = { lineNumber: 1, column: 1 };
  const first = providers.Definition.provideDefinition(model, position);
  const service = mock.connections[0];
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } };
  const other = 'file:///C:/notes/utils.py';
  service.request.mockImplementation(async (method) => method === 'initialize'
    ? { capabilities: { definitionProvider: true } }
    : [{ uri: 'file:///c%3A/notes/main.py', range }, { uri: other, range }]);
  expect((await first).map((item) => item.uri)).toEqual([model.uri, other]);
  expect(useProblemsStore.getState().documents).toEqual({});
  binding.dispose();
  expect(service.closed).toBe(true);
});

it('binds Markdown link completions and publishes missing-reference diagnostics to Problems', async () => {
  /** 模拟模型切换语言后的语言标识。 */
  model.getLanguageId = () => 'markdown';
  mock.document = { uri: 'file:///C:/notes/readme.md', rootUri: 'file:///C:/notes' };
  /** 提供用例指定的模型正文读取行为。 */
  model.getValue = () => '# Notes\n\n[[missing]]';
  useLspStore.setState({ installed: [{ enabled: true, manifest: { id: 'mde.marksman', languages: ['markdown'], args: ['server'] } }] });
  binding = attachMonacoLsp(monaco, model, { id: 'readme', name: 'readme.md', path: '/notes/readme.md' });
  const connection = mock.connections[0];
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.marksman']?.status).toBe('ready'));
  expect(providers.CompletionItem.triggerCharacters).toEqual(expect.arrayContaining(['[', '(', '#', '/']));
  const range = { start: { line: 2, character: 0 }, end: { line: 2, character: 11 } };
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///c%3A/notes/readme.md', version: 1,
    diagnostics: [{ message: 'Missing document', severity: 2, source: 'marksman', range }] });
  expect(monaco.editor.setModelMarkers).toHaveBeenLastCalledWith(model, 'lsp', [expect.objectContaining({ message: 'Missing document', severity: 4, startLineNumber: 3 })]);
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(1);
  useLspStore.getState().setEnabled(false);
  expect(connection.closed).toBe(true);
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(0);
});

it('completes the current directory and makes the accepted Markdown link clickable', async () => {
  /** 模拟模型切换语言后的语言标识。 */
  model.getLanguageId = () => 'markdown';
  /** 提供用例指定的模型正文读取行为。 */
  model.getValue = () => '[Read](./)';
  mock.document = { uri: 'file:///C:/notes/sub/main.md', rootUri: 'file:///C:/notes' };
  useLspStore.setState({ installed: [{ enabled: true, manifest: { id: 'mde.marksman', languages: ['markdown'] } }] });
  binding = attachMonacoLsp(monaco, model, { id: 'main', name: 'main.md', path: 'C:/notes/sub/main.md' });
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.marksman']?.status).toBe('ready'));
  mock.connections[0].request.mockResolvedValueOnce({ items: [
    { label: 'sub/notes.md', textEdit: { range: { start: { line: 0, character: 7 }, end: { line: 0, character: 9 } }, newText: '/sub/notes.md' } },
    { label: 'parent.md', textEdit: { newText: '/parent.md' } },
  ] });
  invoke.mockResolvedValueOnce([{ name: 'notes.md', is_dir: false }, { name: 'child', is_dir: true }]);
  const result = await providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 10 }, {}, {});
  expect(invoke).toHaveBeenCalledWith('get_directory_contents', { dirPath: 'C:/notes/sub/' });
  expect(result.suggestions.map((item) => item.insertText)).toContain('./notes.md');
  expect(result.suggestions.map((item) => item.insertText)).not.toContain('../parent.md');
  expect(result.suggestions.find((item) => item.insertText === './child/').command).toEqual({
    id: 'editor.action.triggerSuggest', title: i18n.t('editor.continuePathSuggest'),
  });
  /** 提供用例指定的模型正文读取行为。 */
  model.getValue = () => '[Read](./notes.md)';
  expect(await providers.Link.provideLinks(model)).toMatchObject({ links: [{ url: 'file:///C:/notes/sub/notes.md' }] });
});

const htmlPlugin = { enabled: true, manifest: { id: 'mde.html', languages: ['html'] } };
const markdownPlugin = { enabled: true, manifest: { id: 'mde.marksman', languages: ['markdown'] } };
const htmlUri = 'file:///C:/notes/README.md.mokidown.html';

/** 构造包含中文和代理对的 Markdown 源码，按光标前缀模拟 Monaco 词边界。 */
function openMarkdown(source, installed = [htmlPlugin]) {
  /** 使用与源码编辑器一致的语言标识。 */
  model.getLanguageId = () => 'markdown';
  /** 返回包含未保存内容的文档。 */
  model.getValue = () => source;
  /** 读取输入词的起点，供没有显式替换范围的候选使用。 */
  model.getWordUntilPosition = ({ lineNumber, column }) => {
    const prefix = model.getValue().split('\n')[lineNumber - 1].slice(0, column - 1);
    return { startColumn: column - prefix.match(/[\w-]*$/)[0].length, endColumn: column };
  };
  useLspStore.setState({ installed });
  mock.document = { uri: 'file:///C:/notes/README.md', rootUri: 'file:///C:/notes' };
  binding = attachMonacoLsp(monaco, model, { id: 'readme', name: 'README.md', path: 'C:/notes/README.md' });
  mock.document = { uri: htmlUri, rootUri: 'file:///C:/notes' };
}

it('只为当前 Marksman 会话分批补索引，保留原始断链直到服务器发出新诊断', async () => {
  const body = Array.from({ length: 129 }, (_, i) => `[SDK](plugins/${i}.md)`);
  openMarkdown(body.join('\n'), [markdownPlugin]);
  const connection = mock.connections[0];
  connection.id = 'active';
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.marksman']?.status).toBe('ready'));
  const diagnostics = body.map((text, line) => ({
    message: 'Missing', code: '2', source: 'Marksman',
    range: { start: { line, character: 0 }, end: { line, character: text.length } },
  }));
  /** 模拟索引前后的服务端诊断。 */
  const publish = (version, items) => connection.onNotification('textDocument/publishDiagnostics', {
    uri: 'file:///C:/notes/README.md', version, diagnostics: items,
  });
  publish(0, diagnostics);
  expect(invoke).not.toHaveBeenCalled();
  publish(1, diagnostics);
  publish(1, diagnostics);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(invoke.mock.calls[0][1].uris).toHaveLength(128);
  expect(invoke).toHaveBeenLastCalledWith('lsp_index_markdown_links', {
    sessionId: 'active', uris: ['file:///C:/notes/plugins/128.md'],
  });
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(129);
  publish(1, diagnostics.slice(0, 1));
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(1);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('只在 Markdown 标签内按需启动 HTML 服务并按原始 UTF-16 行列自动补全', async () => {
  openMarkdown('正文\n`<code>`\n~~~html\n<br>\n~~~\n🌟 <');
  expect(providers.CompletionItem.triggerCharacters).toEqual(expect.arrayContaining(['<', ' ', '=', '/', '"']));
  expect(monaco.languages.registerCompletionItemProvider).toHaveBeenCalledWith('markdown', providers.CompletionItem);
  expect(providers.DocumentFormattingEdit).toBeUndefined();
  const { provideCompletionItems } = providers.CompletionItem;
  for (const lineNumber of [1, 2, 4]) {
    expect(await provideCompletionItems(model, { lineNumber, column: 3 }, {}, {})).toEqual({ suggestions: [] });
  }
  const cursor = { lineNumber: 6, column: 5 };
  await providers.Hover.provideHover(model, cursor, { isCancellationRequested: true });
  expect(mock.connections).toHaveLength(0);
  const result = await provideCompletionItems(model, cursor, { triggerKind: 1, triggerCharacter: '<' }, {});
  expect(result.suggestions).toHaveLength(1);
  const connection = mock.connections[0];
  const source = '  \n        \n       \n    \n   \n   <';
  expect(connection.start).toHaveBeenCalledWith({ language: 'html', pluginId: 'mde.html',
    filePath: 'C:/notes/README.md.mokidown.html', fileName: 'README.md.mokidown.html', source });
  expect(connection.notify).toHaveBeenCalledWith('textDocument/didOpen', {
    textDocument: { uri: htmlUri, languageId: 'html', version: 1, text: source },
  });
  expect(connection.request).toHaveBeenLastCalledWith('textDocument/completion', {
    textDocument: { uri: htmlUri }, position: { line: 5, character: 4 }, context: { triggerKind: 2, triggerCharacter: '<' },
  }, {});
  await binding.save();
  expect(connection.notify).not.toHaveBeenCalledWith('textDocument/didSave', expect.anything());
  expect(useProblemsStore.getState().documents).toEqual({});
});

it('只同步新的 HTML 投影，过滤跨入正文的补全、附加编辑和悬停范围', async () => {
  openMarkdown('前言 <x-note ta>');
  const position = { lineNumber: 1, column: 8 };
  await providers.CompletionItem.provideCompletionItems(model, position, {}, {});
  const connection = mock.connections[0];
  /** 模拟标签前插入普通文字，标签本身也发生偏移。 */
  model.getValue = () => '新前言 <x-note ta>';
  typeAt(1, '新');
  const range = { start: { line: 0, character: 12 }, end: { line: 0, character: 14 } };
  const outside = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  connection.request.mockResolvedValueOnce({ items: [
    { label: 'tabindex', textEdit: { range, newText: 'tabindex="$1"' }, insertTextFormat: 2 },
    { label: 'invalid', textEdit: { range: outside, newText: '<p>' } },
    { label: 'unsafe', additionalTextEdits: [{ range: outside, newText: '<body>' }] },
  ] });
  const result = await providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 15 }, {}, {});
  expect(result.suggestions).toMatchObject([{ label: 'tabindex', insertTextRules: 4, range: toRange(range) }]);
  expect(connection.notify).toHaveBeenCalledWith('textDocument/didChange', {
    textDocument: { uri: htmlUri, version: 2 }, contentChanges: [{ text: '    <x-note ta>' }],
  });
  expect(connection.request).toHaveBeenLastCalledWith('textDocument/completion',
    expect.objectContaining({ context: { triggerKind: 1 } }), {});
  connection.request.mockResolvedValueOnce({ contents: '说明', range: outside });
  expect(await providers.Hover.provideHover(model, position, {})).toBeNull();
  expect(connection.notify.mock.calls.filter(([method]) => method === 'textDocument/didChange')).toHaveLength(1);
  expect(monaco.editor.setModelMarkers).not.toHaveBeenCalled();
});

it('切换及重启 HTML 插件不打断 Marksman，也不会清除主文档的诊断', async () => {
  openMarkdown('ABC <strong>正文</strong>', [markdownPlugin]);
  const markdown = mock.connections[0];
  const original = providers.CompletionItem;
  const cursor = { lineNumber: 1, column: 8 };
  let previous = useLspStore.getState();
  useLspStore.setState({ installed: [markdownPlugin, htmlPlugin] });
  expect(binding.refresh(useLspStore.getState(), previous)).toBe(true);
  expect(await original.provideCompletionItems(model, cursor, {}, {})).toEqual({ suggestions: [] });
  expect((await original.provideCompletionItems(model, { lineNumber: 1, column: 2 }, {}, {})).suggestions).toHaveLength(1);
  await providers.CompletionItem.provideCompletionItems(model, cursor, {}, {});
  expect(monaco.languages.registerDocumentFormattingEditProvider).toHaveBeenCalledTimes(1);
  const html = mock.connections[1];
  const range = { start: { line: 0, character: 5 }, end: { line: 0, character: 11 } };
  html.request.mockResolvedValueOnce({ contents: { kind: 'markdown', value: 'strong' }, range });
  expect(await providers.Hover.provideHover(model, cursor, {})).toEqual({
    contents: [{ value: 'strong', isTrusted: false }], range: toRange(range),
  });
  markdown.onNotification('textDocument/publishDiagnostics', { uri: 'file:///C:/notes/README.md', diagnostics: [{ range, message: 'Markdown' }] });
  html.onNotification('textDocument/publishDiagnostics', { uri: htmlUri, diagnostics: [{ range, message: 'HTML' }] });
  previous = useLspStore.getState();
  useLspStore.getState().restart('mde.html');
  expect(binding.refresh(useLspStore.getState(), previous)).toBe(true);
  expect(html.closed).toBe(true);
  await providers.CompletionItem.provideCompletionItems(model, cursor, {}, {});
  const restarted = mock.connections[2];
  let finish;
  restarted.request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = providers.Hover.provideHover(model, cursor, {});
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  previous = useLspStore.getState();
  useLspStore.setState({ installed: [markdownPlugin] });
  expect(restarted.closed).toBe(true);
  binding.refresh(useLspStore.getState(), previous);
  finish({ contents: '迟到的文档' });
  expect(await pending).toBeNull();
  expect(markdown.closed).toBe(false);
  expect((await original.provideCompletionItems(model, cursor, {}, {})).suggestions).toHaveLength(1);
  expect(monaco.editor.setModelMarkers).toHaveBeenCalledTimes(1);
  expect(collectProblems(useProblemsStore.getState())).toMatchObject([{ message: 'Markdown' }]);
});

it('converts UTF-16 ranges and LSP completion snippets and import edits', () => {
  expect(toPosition({ lineNumber: 2, column: 5 })).toEqual({ line: 1, character: 4 });
  const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 3 } };
  expect(toRange(range).startColumn).toBe(2);
  const suggestion = completionItem(monaco, model, { lineNumber: 1, column: 3 }, {
    label: 'print', kind: 3, insertTextFormat: 2, textEdit: { range, newText: 'print($1)' },
    additionalTextEdits: [{ range, newText: 'import sys' }],
  });
  expect(suggestion).toMatchObject({ kind: 1, insertText: 'print($1)', insertTextRules: 4,
    range: { startColumn: 2 }, additionalTextEdits: [{ text: 'import sys' }] });
});
it('flushes unsaved edits before completion and uses one document version per change batch', async () => {
  const connection = await open();
  changed({ changes: [{ rangeOffset: 0, range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: 'x' }] });
  const result = await providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 }, {}, {});
  expect(result.suggestions[0].label).toBe('print');
  const change = connection.notify.mock.calls.find(([method]) => method === 'textDocument/didChange');
  expect(change[1]).toMatchObject({ textDocument: { version: 2 }, contentChanges: [{ text: 'x', range: { start: { line: 0, character: 0 } } }] });
  expect(connection.notify.mock.invocationCallOrder.at(-1)).toBeLessThan(connection.request.mock.invocationCallOrder.at(-1));
});
it('drops stale diagnostics, isolates other models and clears markers on disposal', async () => {
  const connection = await open();
  const diagnostic = { message: 'bad', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///other.py', diagnostics: [diagnostic] });
  expect(monaco.editor.setModelMarkers).not.toHaveBeenCalled();
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', version: 1, diagnostics: [diagnostic] });
  expect(monaco.editor.setModelMarkers.mock.calls.at(-1)[2][0]).toMatchObject({ severity: 8, startLineNumber: 1 });
  const count = monaco.editor.setModelMarkers.mock.calls.length;
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', version: 0, diagnostics: [diagnostic] });
  expect(monaco.editor.setModelMarkers).toHaveBeenCalledTimes(count);
  expect(await providers.Hover.provideHover({}, { lineNumber: 1, column: 1 })).toBeNull();
  binding.dispose();
  expect(connection.dispose).toHaveBeenCalled();
  expect(monaco.editor.setModelMarkers.mock.calls.at(-1)[2]).toEqual([]);
});
it('retains current-file diagnostics across disposal and replaces an empty diagnostic publication', async () => {
  const connection = await open();
  const diagnostic = { message: 'project warning', severity: 2, range: { start: { line: 7, character: 2 }, end: { line: 7, character: 5 } } };
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', diagnostics: [diagnostic] });
  expect(collectProblems(useProblemsStore.getState())).toMatchObject([{ filePath: '/test.py', line: 8, column: 3, severity: 2 }]);
  binding.dispose();
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(1);
  // A future session's empty publication clears the corresponding file, not other files.
  binding = null;
  const next = await open();
  next.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', diagnostics: [] });
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
});
it('leaves providers untouched when disabled', () => {
  useLspStore.setState({ enabled: false });
  binding = attachMonacoLsp(monaco, model, { name: 'test.py' });
  expect(mock.connections).toHaveLength(0);
  expect(providers).toEqual({});
});
it.each(['global', 'plugin', 'removed'])('immediately revokes providers and late diagnostics when %s is disabled', async (action) => {
  const connection = await open();
  const diagnostic = { message: 'old diagnostic', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', diagnostics: [diagnostic] });
  if (action === 'global') useLspStore.getState().setEnabled(false);
  else if (action === 'plugin') {
    invoke.mockResolvedValueOnce(undefined);
    await useLspStore.getState().togglePlugin('mde.pyright', false);
  } else useLspStore.setState({ installed: [] });
  expect(connection.dispose).toHaveBeenCalledTimes(1);
  expect(providerDisposables.every((provider) => provider.dispose.mock.calls.length === 1)).toBe(true);
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
  connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', diagnostics: [diagnostic] });
  expect(monaco.editor.setModelMarkers.mock.calls.at(-1)[2]).toEqual([]);
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
  expect(await providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 }, {}, {})).toEqual({ suggestions: [] });
});
it('cancels a binding that is disabled while the native server is starting', async () => {
  let complete;
  mock.startPromise = new Promise((resolve) => { complete = resolve; });
  binding = attachMonacoLsp(monaco, model, { name: 'test.py' });
  const connection = mock.connections[0];
  useLspStore.getState().setEnabled(false);
  complete({ uri: 'file:///test.py', rootUri: 'file:///' });
  await Promise.resolve(); await Promise.resolve();
  expect(connection.dispose).toHaveBeenCalledTimes(1);
  expect(connection.request).not.toHaveBeenCalled();
  expect(connection.notify).not.toHaveBeenCalled();
  expect(useLspStore.getState().statuses['mde.pyright'].status).toBe('idle');
});
it('drops an already-requested completion that arrives after disabling', async () => {
  const connection = await open();
  let complete;
  connection.request.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
  const completion = providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 }, {}, {});
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
  useLspStore.getState().setEnabled(false);
  complete({ items: [{ label: 'staleCompletion', kind: 3 }] });
  expect((await completion).suggestions).toEqual([]);
});
it('disables immediately even while the native command is pending and rolls back a failed disable', async () => {
  const connection = await open();
  let fail;
  invoke.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const disabling = useLspStore.getState().togglePlugin('mde.pyright', false);
  const failed = expect(disabling).rejects.toThrow('native failure');
  expect(connection.dispose).toHaveBeenCalledTimes(1);
  expect(useLspStore.getState().installed[0].enabled).toBe(false);
  expect(await providers.Hover.provideHover(model, { lineNumber: 1, column: 3 }, {})).toBeNull();
  fail(new Error('native failure')); await failed;
  expect(useLspStore.getState().installed[0].enabled).toBe(true);
  await open();
  expect(mock.connections).toHaveLength(2);
});
it('revokes an uninstalling plugin before native removal finishes and can reconnect after re-enabling', async () => {
  const connection = await open();
  let complete;
  invoke.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
  const removal = useLspStore.getState().uninstall('mde.pyright');
  expect(connection.dispose).toHaveBeenCalledTimes(1);
  const closed = attachMonacoLsp(monaco, model, { name: 'test.py' });
  expect(mock.connections).toHaveLength(1);
  closed.dispose();
  complete(); await removal;
  expect(useLspStore.getState().installed).toEqual([]);
  useLspStore.setState({ installed: [{ enabled: true, manifest: { id: 'mde.pyright', languages: ['python'] } }] });
  await open();
  expect(mock.connections).toHaveLength(2);
  expect((await providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 }, {}, {})).suggestions[0].label).toBe('print');
});
it('pulls fresh diagnostics when a server finishes loading its workspace', async () => {
  mock.diagnostics = true;
  const connection = await open();
  vi.useFakeTimers();
  await vi.advanceTimersByTimeAsync(400);
  connection.request.mockClear();
  monaco.editor.setModelMarkers.mockClear();
  connection.onNotification('workspace/diagnostic/refresh');
  await vi.advanceTimersByTimeAsync(400);
  expect(connection.request).toHaveBeenCalledWith('textDocument/diagnostic', { textDocument: { uri: 'file:///test.py' } });
  expect(monaco.editor.setModelMarkers.mock.calls.at(-1)[2][0].message).toBe('syntax error');
});
it.each(['css', 'scss', 'less'])('%s 服务未配置时仍获得有效的诊断配置节', async (language) => {
  /** 切换测试模型语言以检查每种样式表的独立配置。 */
  model.getLanguageId = () => language;
  useLspStore.setState({ installed: [{ enabled: true, manifest: { id: 'mde.css', languages: [language] } }] });
  binding = attachMonacoLsp(monaco, model, { name: 'style.' + language });
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.css']?.status).toBe('ready'));
  expect(mock.connections[0].configuration[language]).toEqual({});
});
it('索引分阶段进行时等最后一个工作区任务完成再拉取当前诊断', async () => {
  mock.diagnostics = true;
  const connection = await open();
  vi.useFakeTimers();
  /** 用并行的工作区令牌模拟框架引用和项目文件分别完成加载。 */
  const progress = (token, kind) => connection.onNotification('$/progress', { token, value: { kind } });
  progress(0, 'begin');
  progress('index', 'begin');
  connection.request.mockClear();
  connection.onNotification('workspace/diagnostic/refresh');
  await vi.advanceTimersByTimeAsync(500);
  progress(0, 'end');
  await vi.advanceTimersByTimeAsync(300);
  expect(connection.request).not.toHaveBeenCalled();
  progress('index', 'end');
  await vi.advanceTimersByTimeAsync(300);
  expect(connection.request).toHaveBeenCalledTimes(1);
  expect(collectProblems(useProblemsStore.getState())[0].message).toBe('syntax error');
});
it('同版本刷新先返回空结果，迟到的旧错误不能重新标红', async () => {
  mock.diagnostics = true;
  const connection = await open();
  vi.useFakeTimers();
  const old = Promise.withResolvers();
  connection.request.mockResolvedValueOnce(old.promise).mockResolvedValueOnce({ kind: 'full', items: [] });
  connection.onNotification('workspace/diagnostic/refresh');
  await vi.advanceTimersByTimeAsync(400);
  connection.onNotification('workspace/diagnostic/refresh');
  await vi.advanceTimersByTimeAsync(400);
  old.resolve({ kind: 'full', items: [
    { message: 'stale', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } },
  ] });
  await vi.advanceTimersByTimeAsync(0);
  expect(monaco.editor.setModelMarkers).toHaveBeenCalledTimes(1);
  expect(monaco.editor.setModelMarkers.mock.calls[0][2]).toEqual([]);
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
});
it('未同步输入期间丢弃无版本旧推送，同步完仍保留真实错误', async () => {
  const connection = await open();
  vi.useFakeTimers();
  const diagnostic = { message: 'unknown symbol', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };
  /** 模拟只推送不附文档版本的语言服务。 */
  const publish = () => connection.onNotification('textDocument/publishDiagnostics', { uri: 'file:///test.py', diagnostics: [diagnostic] });
  changed({ changes: [{ rangeOffset: 0, range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: 'x' }] });
  publish();
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
  await vi.advanceTimersByTimeAsync(150);
  publish();
  expect(collectProblems(useProblemsStore.getState())[0].message).toBe('unknown symbol');
});
it('uses backend Rust single-file project configuration instead of a source path as a manifest', async () => {
  /** 模拟模型切换语言后的语言标识。 */
  model.getLanguageId = () => 'rust';
  useLspStore.setState({ installed: [{ enabled: true, manifest: { id: 'mde.rust', languages: ['rust'] } }] });
  const project = { sysroot: 'C:/Rust', crates: [{ root_module: 'C:/main.rs', edition: '2021', deps: [] }] };
  mock.document = { uri: 'file:///C:/main.rs', rootUri: 'file:///C:/', standalone: true,
    initializationOptions: { linkedProjects: [project] } };
  binding = attachMonacoLsp(monaco, model, { name: 'main.rs', path: 'C:/main.rs' });
  const connection = mock.connections[0];
  await vi.waitFor(() => expect(useLspStore.getState().statuses['mde.rust']?.status).toBe('ready'));
  const initialize = connection.request.mock.calls.find(([method]) => method === 'initialize');
  expect(initialize[1].initializationOptions.linkedProjects).toEqual([project]);
  const configuration = connection.notify.mock.calls.find(([method]) => method === 'workspace/didChangeConfiguration');
  expect(configuration[1].settings['rust-analyzer'].linkedProjects).toEqual([project]);
  binding.dispose();
});

/** 在一行内模拟连续键入，保持与 Monaco 相同的零长度插入范围。 */
function typeAt(column, text) {
  changed({ changes: [{ rangeOffset: column - 1, text, range: {
    startLineNumber: 1, endLineNumber: 1, startColumn: column, endColumn: column,
  } }] });
}

it('等待期间连续输入时按最新前缀补全，保留 Monaco 原始的覆盖范围', async () => {
  const connection = await open();
  let resolveFirst;
  connection.request.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
  connection.request.mockResolvedValueOnce({ items: [{ label: 'capitalize', textEdit: {
    newText: 'capitalize', range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } },
  } }] });
  const result = providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 5 }, {}, {});
  await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'));
  typeAt(5, 'c');
  typeAt(6, 'ap');
  resolveFirst({ items: [{ label: 'old' }] });
  expect((await result).suggestions).toMatchObject([{
    label: 'capitalize', range: { startColumn: 5, endColumn: 5 },
  }]);
  expect(connection.request).toHaveBeenLastCalledWith('textDocument/completion',
    expect.objectContaining({ position: { line: 0, character: 7 } }), {});
});

it('服务器取消旧请求后追赶新前缀，并使用服务端动态声明的触发符', async () => {
  const connection = await open();
  connection.onNotification('client/registerCapability', { registrations: [
    { method: 'textDocument/completion', registerOptions: { triggerCharacters: ['%'] } },
  ] });
  expect(providers.CompletionItem.triggerCharacters).toContain('%');
  let rejectFirst;
  connection.request.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }));
  const result = providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 },
    { triggerKind: 1, triggerCharacter: '%' }, {});
  await vi.waitFor(() => expect(rejectFirst).toBeTypeOf('function'));
  expect(connection.request).toHaveBeenLastCalledWith('textDocument/completion',
    expect.objectContaining({ context: { triggerKind: 2, triggerCharacter: '%' } }), {});
  typeAt(3, 'p');
  rejectFirst(new Error('Content modified'));
  expect((await result).suggestions[0].label).toBe('print');
});

it.each([[3, '\n'], [1, 'x'], [3, ' ']])('其他编辑使等待中的补全失效，列 %i 内容 %j', async (column, text) => {
  const connection = await open();
  let resolveFirst;
  connection.request.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
  const result = providers.CompletionItem.provideCompletionItems(model, { lineNumber: 1, column: 3 }, {}, {});
  await vi.waitFor(() => expect(resolveFirst).toBeTypeOf('function'));
  typeAt(column, text);
  resolveFirst({ items: [{ label: 'old' }] });
  expect((await result).suggestions).toEqual([]);
  expect(connection.request.mock.calls.filter(([method]) => method === 'textDocument/completion')).toHaveLength(1);
});
