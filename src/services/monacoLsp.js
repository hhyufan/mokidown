import { LspConnection } from './lspConnection';
import i18n from '@/i18n';
import useLspStore, { selectLanguagePlugin } from '@store/useLspStore';
import useProblemsStore, { problemDocumentKey, problemPathKey } from '@store/useProblemsStore';
import { disableBundledLanguageServices } from './monacoLanguageServices';
import { invoke } from '@utils/tauriInvoke';
import { markdownLinkContext, normalizeMarkdownPathItems, markdownDirectoryItems, markdownDocumentLinks } from './markdownLspPaths';

/** 将 Monaco 的行列位置换算成从 0 起算的 LSP 位置，列仍按 UTF-16 计数。 */
export const toPosition = ({ lineNumber, column }) => ({ line: lineNumber - 1, character: column - 1 });
/** 将 LSP 的起止位置换算为从 1 起算的 Monaco 选区，保留末端不包含的语义。 */
export const toRange = (range) => ({
  startLineNumber: range.start.line + 1, startColumn: range.start.character + 1,
  endLineNumber: range.end.line + 1, endColumn: range.end.character + 1,
});
/** 获取语言请求对应的文档内容。 */
const contents = (value) => (Array.isArray(value) ? value : [value]).filter(Boolean).map((item) => ({
  value: typeof item === 'string' ? item : item.language ? `\`\`\`${item.language}\n${item.value}\n\`\`\`` : item.value,
  isTrusted: false,
}));
const dynamicCapabilities = {
  'textDocument/completion': 'completionProvider', 'textDocument/hover': 'hoverProvider',
  'textDocument/definition': 'definitionProvider', 'textDocument/references': 'referencesProvider',
  'textDocument/signatureHelp': 'signatureHelpProvider', 'textDocument/formatting': 'documentFormattingProvider',
};

/**
 * 将单个 LSP 补全项转换成 Monaco 候选，兼容列表级默认值、代码片段和附加编辑。
 * 替换范围优先使用候选自己的编辑，其次使用列表默认范围，否则替换光标前的当前词。
 * @param {object} monaco 编辑器命名空间，提供补全枚举。
 * @param {object} model 请求补全的文档模型。
 * @param {object} position 请求时的 Monaco 光标位置。
 * @param {object} item 服务端返回的候选或本地文件候选。
 * @param {object} [defaults] 补全列表中的 itemDefaults。
 */
export function completionItem(monaco, model, position, item, defaults = {}) {
  const word = model.getWordUntilPosition(position);
  const edit = item.textEdit;
  const fallback = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
    startColumn: word.startColumn, endColumn: word.endColumn };
  const range = edit?.range || edit?.replace || defaults.editRange?.replace || defaults.editRange;
  // LSP 与 Monaco 中的枚举值顺序不同，需按名称转换。
  const kinds = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface',
    'Module', 'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference',
    'Folder', 'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'];
  return {
    label: item.label, detail: item.detail,
    kind: monaco.languages.CompletionItemKind[kinds[(item.kind || 1) - 1]] ?? monaco.languages.CompletionItemKind.Text,
    documentation: contents(item.documentation)[0],
    insertText: edit?.newText ?? item.textEditText ?? item.insertText ?? item.label,
    insertTextRules: (item.insertTextFormat ?? defaults.insertTextFormat) === 2
      ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    range: range ? toRange(range) : fallback,
    sortText: item.sortText, filterText: item.filterText,
    commitCharacters: item.commitCharacters ?? defaults.commitCharacters,
    additionalTextEdits: item.additionalTextEdits?.map((edit) => ({ range: toRange(edit.range), text: edit.newText })),
    preselect: item.preselect,
    command: item.mokiCommand,
  };
}

/**
 * 为当前模型绑定选中的本地语言服务，异步启动连接并注册对应的编辑器能力。
 * 切换插件时立即撤销提供器并清理诊断。常规解绑只释放监听器、提供器和连接。
 * @returns {{dispose: Function, save?: Function}} 切换模型时调用 dispose，文件保存后可调用 save 通知服务端。
 * 没有原生环境或匹配插件时只提供空的 dispose。
 */
export function attachMonacoLsp(monaco, model, tab) {
  disableBundledLanguageServices(monaco);
  const store = useLspStore.getState();
  const language = model.getLanguageId();
  const plugin = selectLanguagePlugin(store, language);
  if (!window.__TAURI_INTERNALS__ || !plugin) {
    return {
      /** 释放当前模型关联的资源。 */
      dispose() {},
    };
  }
  const settings = plugin.manifest;
  const key = plugin.manifest.id;
  /** 更新语言连接状态。 */
  const setStatus = (status, message) => useLspStore.getState().setStatus(key, status, message);
  const providers = [];
  let disposed = false;
  /** 停止项目文件监听。 */
  let unwatch = () => {};
  let opened = false;
  let document;
  let capabilities = {};
  let version = 1;
  let diagnosticTimer;
  let changes = [];
  let pendingCompletion;
  let flushTimer;
  let changeQueue = Promise.resolve();
  const configuration = { ...(language === 'rust' && { checkOnSave: false }), ...settings.configuration };
  const connection = new LspConnection((method, params) => {
    if (disposed) return;
    if (method === 'workspace/diagnostic/refresh' && opened) pullDiagnostics();
    if (method === 'window/showMessage' && params?.type === 1) setStatus('error', params.message);
    if (method === 'client/registerCapability') {
      for (const registration of params?.registrations || []) {
        const capability = dynamicCapabilities[registration.method];
        if (capability) capabilities[capability] = registration.registerOptions || true;
        if (opened && capability === 'completionProvider') syncCompletionTriggers();
      }
    }
    if (method === 'textDocument/publishDiagnostics' && document
      && problemPathKey(params?.uri) === problemPathKey(document.uri)) {
      if (params.version != null && params.version !== version) return;
      const metadata = { uri: model.uri.toString(), filePath: tab.path || '', tabId: tab.id, modelUri: model.uri.toString(),
        fileName: tab.name,
        rootUri: document.rootUri };
      useProblemsStore.getState().replace(`lsp:${key}`, metadata, params.diagnostics || [], connection.id, params.version);
      monaco.editor.setModelMarkers(model, 'lsp', (params.diagnostics || []).map((diagnostic) => ({
        ...toRange(diagnostic.range), message: diagnostic.message,
        severity: [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning, monaco.MarkerSeverity.Info,
          monaco.MarkerSeverity.Hint][(diagnostic.severity || 1) - 1],
        source: diagnostic.source, code: diagnostic.code != null ? String(diagnostic.code) : undefined,
        tags: diagnostic.tags,
      })));
    }
  }, (error) => {
    if (!disposed) {
      setStatus('error', error);
      monaco.editor.setModelMarkers(model, 'lsp', []);
    }
  }, configuration);

  /** 释放语言服务会话绑定。 */
  function dispose(clearProblems = false) {
    if (disposed) return;
    disposed = true;
    unwatch();
    clearTimeout(flushTimer); clearTimeout(diagnosticTimer);
    completionProvider?.dispose();
    changed.dispose(); providers.forEach((provider) => provider.dispose());
    if (!model.isDisposed()) monaco.editor.setModelMarkers(model, 'lsp', []);
    if (clearProblems) useProblemsStore.getState().clearOwner(`lsp:${key}`);
    connection.dispose();
    setStatus('idle');
  }

  /** 读取服务端声明的同步方式。 */
  function syncKind() {
    const sync = capabilities.textDocumentSync;
    return typeof sync === 'number' ? sync : sync?.change ?? 0;
  }
  /** 发送尚未同步的文档变更。 */
  function flush() {
    clearTimeout(flushTimer);
    if (!opened || disposed || !changes.length) return changeQueue;
    const contentChanges = syncKind() === 2 ? changes : [{ text: model.getValue() }];
    changes = [];
    if (!syncKind()) return changeQueue;
    const params = { textDocument: { uri: document.uri, version }, contentChanges };
    changeQueue = changeQueue.then(() => connection.notify('textDocument/didChange', params));
    // 定时器触发时没有外层调用方等待，仍需捕获同步失败并更新服务状态。
    changeQueue.catch((error) => { if (!disposed) setStatus('error', error.message); });
    return changeQueue;
  }
  /** 请求当前模型的诊断信息。 */
  function pullDiagnostics() {
    if (!capabilities.diagnosticProvider || disposed) return;
    clearTimeout(diagnosticTimer);
    diagnosticTimer = setTimeout(async () => {
      const currentVersion = version;
      try {
        await flush();
        const report = await connection.request('textDocument/diagnostic', { textDocument: { uri: document.uri } });
        if (report?.kind === 'full' && currentVersion === version) connection.onNotification('textDocument/publishDiagnostics', {
          uri: document.uri, version, diagnostics: report.items,
        });
      } catch (_) { /* 请求尚未结束时，语言服务提供者可能已被动态移除。 */ }
    }, 350);
  }
  const changed = model.onDidChangeContent((event) => {
    // Monaco 在等待补全时会继续接收输入，但不会按每个字符重发请求。
    // 只跟踪原光标处连续追加的标识符，替换、删除、换行或多光标编辑都使这次请求失效。
    if (pendingCompletion) {
      const edit = event.changes[0];
      const { lineNumber, column } = pendingCompletion;
      if (event.changes.length === 1 && !event.isFlush && !event.isUndoing && !event.isRedoing
        && edit.range.startLineNumber === lineNumber && edit.range.endLineNumber === lineNumber
        && edit.range.startColumn === column && edit.range.endColumn === column
        && /^[\p{L}\p{N}\p{M}_$]+$/u.test(edit.text)) {
        pendingCompletion.column += edit.text.length;
      } else pendingCompletion = null;
    }
    version += 1;
    monaco.editor.setModelMarkers(model, 'lsp', []);
    useProblemsStore.getState().clearDocument(problemDocumentKey({ filePath: tab.path, tabId: tab.id }));
    // 同批 Monaco 编辑的偏移都以修改前的原文为准，因此从末尾开始应用。
    if (opened) changes.push(...[...event.changes].sort((a, b) => b.rangeOffset - a.rangeOffset).map((change) => ({
      range: { start: toPosition({ lineNumber: change.range.startLineNumber, column: change.range.startColumn }),
        end: toPosition({ lineNumber: change.range.endLineNumber, column: change.range.endColumn }) }, text: change.text,
    })));
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 120);
    if (opened) pullDiagnostics();
  });
  // 同步撤销插件能力，即使服务仍处于启动或初始化阶段也不能等到编辑器重绑或原生进程退出。
  unwatch = useLspStore.subscribe((state) => {
    if (selectLanguagePlugin(state, language)?.manifest.id !== key) dispose(true);
  });

  const ready = (async () => {
    setStatus('starting');
    document = await connection.start({ language, pluginId: key, filePath: tab.path || null, fileName: tab.name,
      source: model.getValue() });
    if (disposed) return;
    useProblemsStore.getState().registerDocument({ uri: model.uri.toString(), modelUri: model.uri.toString(),
      filePath: tab.path || '', tabId: tab.id, fileName: tab.name, rootUri: document.rootUri });
    Object.assign(configuration, document.initializationOptions || {});
    const result = await connection.request('initialize', {
      // 版本取自构建期注入的常量（vite.config.js 的 define），别再写死字符串。
      processId: null, clientInfo: { name: 'MokiDown', version: import.meta.env.VITE_APP_VERSION || '0.0.0' },
      rootUri: document.rootUri, workspaceFolders: [{ uri: document.rootUri, name: 'workspace' }],
      initializationOptions: configuration,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        workspace: { configuration: true, workspaceFolders: true, applyEdit: false,
          diagnostics: { refreshSupport: true } },
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: true },
          completion: { dynamicRegistration: true, completionItem: { snippetSupport: true,
            documentationFormat: ['markdown', 'plaintext'], insertReplaceSupport: false },
          },
          hover: { dynamicRegistration: true, contentFormat: ['markdown', 'plaintext'] },
          definition: { dynamicRegistration: true, linkSupport: true },
          references: { dynamicRegistration: true },
          formatting: { dynamicRegistration: true },
          signatureHelp: { dynamicRegistration: true, signatureInformation: { documentationFormat: ['markdown', 'plaintext'],
            parameterInformation: { labelOffsetSupport: true } } },
          publishDiagnostics: { versionSupport: true, tagSupport: { valueSet: [1, 2] } },
          diagnostic: { dynamicRegistration: false },
        },
        window: { workDoneProgress: true },
      },
    }, null, 60000);
    if (disposed) return;
    capabilities = { ...capabilities, ...result.capabilities };
    if (capabilities.positionEncoding && capabilities.positionEncoding !== 'utf-16') throw new Error('Language server must support UTF-16 positions');
    await connection.notify('initialized', {});
    await connection.notify('workspace/didChangeConfiguration', { settings: language === 'rust' ? { 'rust-analyzer': configuration } : configuration });
    const opening = connection.notify('textDocument/didOpen', { textDocument: { uri: document.uri, languageId: language, version,
      text: model.getValue() } });
    opened = true;
    await opening;
    if (disposed) return;
    syncCompletionTriggers();
    setStatus('ready');
    pullDiagnostics();
  })().catch((error) => {
    if (!disposed) {
      if (useLspStore.getState().statuses[key]?.status !== 'error') setStatus('error', String(error?.message || error));
      connection.dispose();
    }
  });

  /** 向语言服务提交编辑请求。 */
  async function request(capability, method, position, extra, token) {
    await ready;
    if (disposed || !opened || connection.closed || !capabilities[capability] || token?.isCancellationRequested) return null;
    await flush();
    if (disposed || connection.closed || token?.isCancellationRequested) return null;
    const requestedVersion = version;
    const result = await connection.request(method, { textDocument: { uri: document.uri },
      ...(position ? { position: toPosition(position) } : {}), ...extra }, token);
    return disposed || requestedVersion !== version || token?.isCancellationRequested ? null : result;
  }
  /** 丢弃已过期的服务结果。 */
  const guard = (fallback, callback) => async (...args) => {
    if (args[0] !== model || disposed) return fallback;
    try { return await callback(...args); } catch (_) { return fallback; }
  };
  /** 在同一个标识符上追赶最新输入，返回给 Monaco 的替换范围仍相对于它最初发起请求的位置。 */
  async function provideCompletions(model, position, context, token) {
    const cursor = { lineNumber: position.lineNumber, column: position.column };
    pendingCompletion = cursor;
    try {
      await ready;
      while (!disposed && pendingCompletion === cursor && !token?.isCancellationRequested) {
        const current = { ...cursor };
        const pathContext = key === 'mde.marksman' ? markdownLinkContext(model, current) : null;
        const trigger = current.column === position.column && context?.triggerCharacter
          && capabilities.completionProvider?.triggerCharacters?.includes(context.triggerCharacter)
          ? { triggerKind: 2, triggerCharacter: context.triggerCharacter }
          : { triggerKind: context?.triggerKind === 2 ? 3 : 1 };
        let result;
        try {
          result = await request('completionProvider', 'textDocument/completion', current, { context: trigger }, token);
        } catch (error) {
          // 部分服务在 didChange 后会主动取消前一版请求。只为仍在输入的同一词重试。
          if (current.column === cursor.column && !pathContext) throw error;
        }
        if (disposed || pendingCompletion !== cursor || token?.isCancellationRequested) break;
        if (current.column !== cursor.column) continue;
        const local = document && pathContext ? await markdownDirectoryItems(
          pathContext, document, (dirPath) => invoke('get_directory_contents', { dirPath }),
          i18n.t('editor.continuePathSuggest'),
        ) : [];
        if (disposed || pendingCompletion !== cursor || token?.isCancellationRequested) break;
        if (current.column !== cursor.column) continue;
        const items = Array.isArray(result) ? result : result?.items || [];
        const normalized = document && pathContext ? normalizeMarkdownPathItems(items, document, pathContext) : items;
        const unique = new Map([...local, ...normalized].map((item) => [item.textEdit?.newText ?? item.label, item]));
        const delta = current.column - position.column;
        const suggestions = [...unique.values()].map((item) => {
          const suggestion = completionItem(monaco, model, current, item, result?.itemDefaults);
          // 编辑器接纳候选时会自动补上输入增量，避免重复替换光标右侧的正文。
          if (delta) {
            suggestion.range.startColumn = Math.min(position.column, suggestion.range.startColumn);
            suggestion.range.endColumn = Math.max(position.column, suggestion.range.endColumn - delta);
          }
          return suggestion;
        });
        return { suggestions, incomplete: Boolean(result?.isIncomplete) };
      }
      return { suggestions: [] };
    } finally {
      if (pendingCompletion === cursor) pendingCompletion = null;
    }
  }
  const triggers = new Set(['.', ':', '<', '"', "'", '/', '@', ...(language === 'markdown' ? ['[', '(', '#'] : [])]);
  let completionProvider;
  /** 初始化之前也接收手动补全。服务声明了额外触发字符时更新 Monaco 缓存的触发列表。 */
  function syncCompletionTriggers() {
    const size = triggers.size;
    for (const character of capabilities.completionProvider?.triggerCharacters || []) triggers.add(character);
    if (completionProvider && size === triggers.size) return;
    completionProvider?.dispose();
    completionProvider = monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: [...triggers],
      provideCompletionItems: guard({ suggestions: [] }, provideCompletions),
    });
  }
  syncCompletionTriggers();
  if (key === 'mde.marksman' && monaco.languages.registerLinkProvider) providers.push(monaco.languages.registerLinkProvider(language, {
    provideLinks: guard({ links: [] }, async (model) => {
      await ready;
      return { links: disposed ? [] : markdownDocumentLinks(model.getValue(), document.uri) };
    }),
  }));
  providers.push(monaco.languages.registerHoverProvider(language, {
    provideHover: guard(null, async (_model, position, token) => {
      const result = await request('hoverProvider', 'textDocument/hover', position, {}, token);
      return result ? { contents: contents(result.contents), ...(result.range ? { range: toRange(result.range) } : {}) } : null;
    }),
  }));
  /** 将定义位置转换为编辑器坐标。 */
  function locations(result) {
    return (Array.isArray(result) ? result : result ? [result] : []).map((location) => ({
      uri: monaco.Uri.parse((location.targetUri || location.uri) === document.uri ? model.uri.toString() : location.targetUri || location.uri),
      range: toRange(location.targetSelectionRange || location.range),
    }));
  }
  providers.push(monaco.languages.registerDefinitionProvider(language, {
    provideDefinition: guard(null, async (_model, position, token) => locations(await request('definitionProvider', 'textDocument/definition', position, {}, token))),
  }));
  providers.push(monaco.languages.registerReferenceProvider(language, {
    provideReferences: guard([], async (_model, position, context, token) => locations(await request('referencesProvider', 'textDocument/references', position, { context }, token))),
  }));
  providers.push(monaco.languages.registerDocumentFormattingEditProvider(language, {
    provideDocumentFormattingEdits: guard([], async (_model, options, token) => {
      const result = await request('documentFormattingProvider', 'textDocument/formatting', null, { options }, token);
      return (result || []).map((edit) => ({ range: toRange(edit.range), text: edit.newText }));
    }),
  }));
  providers.push(monaco.languages.registerSignatureHelpProvider(language, {
    signatureHelpTriggerCharacters: ['(', ','], signatureHelpRetriggerCharacters: [')'],
    provideSignatureHelp: guard(null, async (_model, position, token) => {
      const result = await request('signatureHelpProvider', 'textDocument/signatureHelp', position, {}, token);
      if (!result) return null;
      return {
        value: {
          ...result,
          activeSignature: result.activeSignature || 0,
          activeParameter: result.activeParameter || 0,
          signatures: result.signatures.map((signature) => ({
            ...signature,
            documentation: contents(signature.documentation)[0],
            parameters: (signature.parameters || []).map((parameter) => ({
              ...parameter,
              documentation: contents(parameter.documentation)[0],
            })),
          })),
        },
        /** 注销语言能力提供器。 */
        dispose() {},
      };
    }),
  }));
  return {
    /** 通知语言服务文档已保存。 */
    async save() {
      await ready;
      const save = typeof capabilities.textDocumentSync === 'object' && capabilities.textDocumentSync.save;
      if (disposed || !opened || !save) return;
      try { await flush(); await connection.notify('textDocument/didSave', { textDocument: { uri: document.uri }, ...(save.includeText ? { text: model.getValue() } : {}) }); }
      catch (_) { /* 保存已完成，语言服务器停止不影响保存结果。 */ }
    },
    /** 清理模型监听和连接。 */
    dispose: () => dispose(),
  };
}
