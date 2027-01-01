import { LspConnection } from './lspConnection';
import { bareAny, createHoverStartup, hasHover, lastWordPosition } from './lspHover';
import { hoverSymbol, javascriptReference, resolveSymbolHover } from './lspSymbolHover';
import { localizedHover, localizedSignature, lspLocale, serviceError } from './lspLocalization';
import i18n from '@/i18n';
import { normalizeLanguage } from '@/i18n/language';
import useLspStore, { selectLanguagePlugin } from '@store/useLspStore';
import useProblemsStore, { problemDocumentKey, problemPathKey } from '@store/useProblemsStore';
import { disableBundledLanguageServices } from './monacoLanguageServices';
import { invoke } from '@utils/tauriInvoke';
import { markdownLinkContext, normalizeMarkdownPathItems, markdownDirectoryItems, markdownDocumentLinks, missingMarkdownTargets } from './markdownLspPaths';
import { markdownHtml, mayContainMarkdownHtml } from './markdownHtml';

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

/** 为普通键入和 Markdown 自动配对共用相同的插件开关与标签边界判断。 */
export function usesMarkdownHtmlService(model, position) {
  return Boolean(window.__TAURI_INTERNALS__ && selectLanguagePlugin(useLspStore.getState(), 'html')
    && mayContainMarkdownHtml(model, position) && markdownHtml(model).contains(position));
}

/**
 * 绑定文档语言服务，Markdown 可额外启用独立的 HTML 服务，两者分别响应插件切换和重启。
 * @returns {{refresh: Function, dispose: Function, save: Function}} 保存只通知真实文档，解绑释放全部会话。
 */
export function attachMonacoLsp(monaco, model, tab, options = {}) {
  disableBundledLanguageServices(monaco);
  const primary = model.getLanguageId();
  const languages = primary === 'markdown' ? [primary, 'html'] : [primary];
  const sessions = new Map();
  /** 只重建配置变化的服务，避免切换 HTML 时打断 Markdown 的诊断和导航请求。 */
  function refresh(state, previous) {
    if (!window.__TAURI_INTERNALS__) return false;
    let changed = false;
    for (const language of languages) {
      const plugin = selectLanguagePlugin(state, language);
      const before = previous && selectLanguagePlugin(previous, language);
      const restart = plugin && state.restartRequest !== previous?.restartRequest
        && (!state.restartRequest?.pluginId || state.restartRequest.pluginId === plugin.manifest.id);
      if (before === plugin && !restart) continue;
      sessions.get(language)?.dispose(before?.manifest.id !== plugin?.manifest.id);
      sessions.delete(language);
      if (plugin) sessions.set(language, attachService(monaco, model, tab, language, plugin, options));
      changed = true;
    }
    return changed;
  }
  refresh(useLspStore.getState());
  let locale = normalizeLanguage(i18n.language);
  /** 服务端通常只在 initialize 读取区域设置，切换界面语言后重新协商。 */
  function updateLocale(next) {
    if (normalizeLanguage(next) === locale) return;
    locale = normalizeLanguage(next);
    refresh(useLspStore.getState());
  }
  i18n.on('languageChanged', updateLocale);
  return {
    refresh,
    /** 虚拟 HTML 文档不会写入工作区，保存只通知主语言服务。 */
    save: () => sessions.get(primary)?.save(),
    /** 模型切换或关闭时同时释放主文档及其内嵌服务。 */
    dispose() {
      i18n.off('languageChanged', updateLocale);
      for (const session of sessions.values()) session.dispose();
      sessions.clear();
    },
  };
}

/** 为主语言或 Markdown 中的 HTML 投影绑定一组独立的 LSP 提供器。 */
function attachService(monaco, model, tab, language, plugin, { comparison, readOnly }) {
  const modelLanguage = model.getLanguageId();
  const embedded = language !== modelLanguage;
  /** HTML 只接收保留原始 UTF-16 行列的标签文本，隐藏 Markdown 正文和代码示例。 */
  const source = () => embedded ? markdownHtml(model).text : model.getValue();
  /** 在启用 HTML 插件时，只有光标所在语言可以响应补全和悬停。 */
  function accepts(position) {
    return modelLanguage !== 'markdown' || usesMarkdownHtmlService(model, position) === embedded;
  }
  const settings = plugin.manifest;
  const key = settings.id;
  /** 更新语言连接状态。 */
  const setStatus = (status, message) => {
    if (!readOnly) useLspStore.getState().setStatus(key, status, message ? serviceError(message) : '');
  };
  const providers = [];
  let disposed = false;
  /** 停止项目文件监听。 */
  let unwatch = () => {};
  let opened = false;
  let document;
  let capabilities = {};
  let version = 1;
  let syncedVersion;
  let diagnosticTimer;
  let diagnosticGeneration = 0;
  let changes = [];
  let pendingCompletion;
  let flushTimer;
  let changeQueue = Promise.resolve();
  let connection;
  let ready;
  const hoverStartup = createHoverStartup();
  const hoverRegistrations = new Set();
  let staticHover;
  const checkedLinks = new Set();
  /** 让 Marksman 自行建立遗漏的索引并重新发布诊断，同一版文档的回报不能触发反复检查。 */
  async function indexMissingLinks(diagnostics) {
    const current = version;
    const targets = missingMarkdownTargets(diagnostics, source, document.uri).filter((uri) => !checkedLinks.has(uri));
    targets.forEach((uri) => checkedLinks.add(uri));
    for (let start = 0; start < targets.length; start += 128) {
      if (disposed || connection.closed || current !== version) return;
      await invoke('lsp_index_markdown_links', { sessionId: connection.id, uris: targets.slice(start, start + 128) });
    }
  }
  const configuration = { ...(language === 'rust' && { checkOnSave: false }), ...settings.configuration };
  /** 响应服务端动态能力注册，只有主文档可以更新问题面板和编辑器标记。 */
  function onNotification(method, params) {
    if (disposed) return;
    if (method === '$/progress') hoverStartup.progress(params);
    if (method === 'workspace/diagnostic/refresh' && opened) pullDiagnostics();
    if (method === 'window/showMessage' && params?.type === 1) setStatus('error', params.message);
    if (method === 'client/registerCapability') {
      for (const registration of params?.registrations || []) {
        const capability = dynamicCapabilities[registration.method];
        if (capability) capabilities[capability] = registration.registerOptions || true;
        if (capability === 'hoverProvider') {
          hoverRegistrations.add(registration.id);
          hoverStartup.registered();
        }
        if (opened && capability === 'completionProvider') syncCompletionTriggers();
      }
    }
    if (method === 'client/unregisterCapability') {
      for (const registration of params?.unregisterations || params?.unregistrations || []) {
        if (registration.method === 'textDocument/hover') hoverRegistrations.delete(registration.id);
      }
      capabilities.hoverProvider = staticHover || hoverRegistrations.size > 0;
    }
    if (!embedded && method === 'textDocument/publishDiagnostics' && document
      && problemPathKey(params?.uri) === problemPathKey(document.uri)) {
      // 没带版本的推送也不可能诊断尚未发出的修改。新推送还要使较早的同版本拉取失效。
      if (!opened || syncedVersion !== version || (params.version != null && params.version !== version)) return;
      hoverStartup.ready();
      if (readOnly) return;
      diagnosticGeneration++;
      if (key === 'mde.marksman' && capabilities.workspace?.fileOperations?.didCreate && syncedVersion === version) {
        // 原始错误照常展示，补索引失败时也不吞掉断链或标题错误。
        indexMissingLinks(params.diagnostics || []).catch(() => {});
      }
      const metadata = { uri: model.uri.toString(), filePath: tab.path || '', tabId: tab.id, modelUri: model.uri.toString(),
        fileName: tab.name,
        rootUri: document.rootUri };
      // 对比草稿与普通标签共享真实路径，但不共享内容或工作区问题记录。
      if (!comparison) useProblemsStore.getState().replace(`lsp:${key}`, metadata, params.diagnostics || [], connection.id, version);
      monaco.editor.setModelMarkers(model, 'lsp', (params.diagnostics || []).map((diagnostic) => ({
        ...toRange(diagnostic.range), message: diagnostic.message,
        severity: [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning, monaco.MarkerSeverity.Info,
          monaco.MarkerSeverity.Hint][(diagnostic.severity || 1) - 1],
        source: diagnostic.source, code: diagnostic.code != null ? String(diagnostic.code) : undefined,
        tags: diagnostic.tags,
      })));
    }
  }
  /** 记录意外退出，隔离内嵌服务的故障以保留主文档诊断。 */
  function onExit(error) {
    if (!disposed) {
      hoverStartup.cancel();
      setStatus('error', error);
      if (!embedded) monaco.editor.setModelMarkers(model, 'lsp', []);
    }
  }

  /** 释放语言服务会话绑定。 */
  function dispose(clearProblems = false) {
    if (disposed) return;
    disposed = true;
    hoverStartup.cancel();
    unwatch();
    clearTimeout(flushTimer); clearTimeout(diagnosticTimer);
    completionProvider?.dispose();
    changed.dispose(); providers.forEach((provider) => provider.dispose());
    if (!embedded && !model.isDisposed()) monaco.editor.setModelMarkers(model, 'lsp', []);
    if (!embedded && !comparison && clearProblems) useProblemsStore.getState().clearOwner(`lsp:${key}`);
    if (connection) {
      connection.dispose();
      setStatus('idle');
    }
  }

  /** 读取服务端声明的同步方式。 */
  function syncKind() {
    const sync = capabilities.textDocumentSync;
    return typeof sync === 'number' ? sync : sync?.change ?? 0;
  }
  /** 发送尚未同步的文档变更。 */
  function flush() {
    clearTimeout(flushTimer);
    if (!opened || disposed || syncedVersion === version) return changeQueue;
    // 增删围栏可能改变整段投影，不能把 Markdown 的原始编辑直接发送给 HTML 服务。
    const contentChanges = !embedded && syncKind() === 2 ? changes : [{ text: source() }];
    syncedVersion = version;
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
    if (embedded || readOnly || !capabilities.diagnosticProvider || disposed) return;
    clearTimeout(diagnosticTimer);
    const generation = ++diagnosticGeneration;
    diagnosticTimer = setTimeout(async () => {
      const currentVersion = version;
      /** 文档未变化时，服务的刷新通知也可能使先前的项目分析结果过期。 */
      const stale = () => disposed || connection.closed || currentVersion !== version || generation !== diagnosticGeneration;
      try {
        // 部分服务先报告已初始化，随后才解析项目依赖。沿用有时间上限的索引等待。
        await hoverStartup.workspace();
        if (stale()) return;
        await flush();
        if (stale()) return;
        const report = await connection.request('textDocument/diagnostic', { textDocument: { uri: document.uri } });
        if (report?.kind === 'full' && !stale()) connection.onNotification('textDocument/publishDiagnostics', {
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
    hoverStartup.cancel();
    checkedLinks.clear();
    // 内嵌服务没有后台诊断，直到下一次有效请求前才重新投影并同步最新版本。
    if (embedded) return;
    monaco.editor.setModelMarkers(model, 'lsp', []);
    if (!comparison) useProblemsStore.getState().clearDocument(problemDocumentKey({ filePath: tab.path, tabId: tab.id }));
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

  /** 首次命中标签时才启动 HTML 服务，使用同目录下的虚拟 URI 解析相对路径。 */
  async function initialize() {
    connection = new LspConnection(onNotification, onExit, configuration);
    setStatus('starting');
    const suffix = embedded ? '.mokidown.html' : '';
    document = await connection.start({ language, pluginId: key, filePath: tab.path ? tab.path + suffix : null,
      fileName: tab.name + suffix, source: source() });
    if (disposed) return;
    if (!embedded && !comparison) useProblemsStore.getState().registerDocument({ uri: model.uri.toString(), modelUri: model.uri.toString(),
      filePath: tab.path || '', tabId: tab.id, fileName: tab.name, rootUri: document.rootUri });
    Object.assign(configuration, document.initializationOptions || {});
    const locale = lspLocale();
    if (key === 'mde.typescript') configuration.locale ??= locale;
    // 下列服务会直接读取配置属性。返回空对象才能沿用各自的默认规则，null 会使 CSS 诊断中断。
    if (key === 'mde.csharp') configuration.csharp ??= {};
    if (key === 'mde.css') configuration[language] ??= {};
    if (key === 'mde.html') {
      for (const section of ['html', 'css', 'javascript', 'js/ts']) configuration[section] ??= {};
    }
    const result = await connection.request('initialize', {
      // 版本取自构建期注入的常量（vite.config.js 的 define），别再写死字符串。
      processId: null, locale, clientInfo: { name: 'MokiDown', version: import.meta.env.VITE_APP_VERSION || '0.0.0' },
      rootUri: document.rootUri, workspaceFolders: [{ uri: document.rootUri, name: 'workspace' }],
      initializationOptions: configuration,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        workspace: { configuration: true, workspaceFolders: true, applyEdit: false,
          ...(key === 'mde.marksman' && { fileOperations: { didCreate: true } }),
          diagnostics: { refreshSupport: true } },
        textDocument: {
          synchronization: { dynamicRegistration: false, didSave: !embedded },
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
    staticHover = result.capabilities.hoverProvider;
    if (hoverRegistrations.size) capabilities.hoverProvider = true;
    if (capabilities.positionEncoding && capabilities.positionEncoding !== 'utf-16') throw new Error('Language server must support UTF-16 positions');
    await connection.notify('initialized', {});
    await connection.notify('workspace/didChangeConfiguration', { settings: language === 'rust' ? { 'rust-analyzer': configuration } : configuration });
    if (disposed) return;
    syncedVersion = version;
    hoverStartup.opened();
    const opening = connection.notify('textDocument/didOpen', { textDocument: { uri: document.uri, languageId: language, version,
      text: source() } });
    opened = true;
    await opening;
    if (disposed) return;
    syncCompletionTriggers();
    setStatus('ready');
    pullDiagnostics();
  }
  /** 补全与悬停共用启动任务，初始化失败后由插件重启操作恢复。 */
  function start() {
    ready ??= initialize().catch((error) => {
      if (!disposed) {
        if (useLspStore.getState().statuses[key]?.status !== 'error') setStatus('error', String(error?.message || error));
        connection.dispose();
      }
    });
    return ready;
  }
  // 只读快照只在首次悬停或导航时启动服务，不和右栏抢占启动资源。
  if (!embedded && !readOnly) start();

  /** 向语言服务提交编辑请求。 */
  async function request(capability, method, position, extra, token) {
    const requestedVersion = version;
    await start();
    if (disposed || requestedVersion !== version || !opened || connection.closed || !capabilities[capability] || token?.isCancellationRequested) return null;
    await flush();
    if (disposed || requestedVersion !== version || connection.closed || token?.isCancellationRequested) return null;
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
    if (token?.isCancellationRequested || !accepts(position)) return { suggestions: [] };
    const cursor = { lineNumber: position.lineNumber, column: position.column };
    pendingCompletion = cursor;
    try {
      await start();
      while (!disposed && pendingCompletion === cursor && !token?.isCancellationRequested) {
        const current = { ...cursor };
        if (current.column !== position.column && !accepts(current)) break;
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
        const html = embedded && markdownHtml(model);
        const suggestions = [...unique.values()].map((item) => {
          const suggestion = completionItem(monaco, model, current, item, result?.itemDefaults);
          if (html && (suggestion.command || !html.containsRange(suggestion.range)
            || suggestion.additionalTextEdits?.some((edit) => !html.containsRange(edit.range)))) return null;
          // 编辑器接纳候选时会自动补上输入增量，避免重复替换光标右侧的正文。
          if (delta) {
            suggestion.range.startColumn = Math.min(position.column, suggestion.range.startColumn);
            suggestion.range.endColumn = Math.max(position.column, suggestion.range.endColumn - delta);
          }
          return suggestion;
        }).filter(Boolean);
        return { suggestions, incomplete: Boolean(result?.isIncomplete) };
      }
      return { suggestions: [] };
    } finally {
      if (pendingCompletion === cursor) pendingCompletion = null;
    }
  }
  const triggers = new Set(['.', ':', '<', '"', "'", '/', '@', ...(language === 'markdown' ? ['[', '(', '#'] : [])]);
  if (embedded) for (const trigger of [' ', '=']) triggers.add(trigger);
  let completionProvider;
  /** 初始化之前也接收手动补全。服务声明了额外触发字符时更新 Monaco 缓存的触发列表。 */
  function syncCompletionTriggers() {
    if (readOnly) return;
    const size = triggers.size;
    for (const character of capabilities.completionProvider?.triggerCharacters || []) triggers.add(character);
    if (completionProvider && size === triggers.size) return;
    completionProvider?.dispose();
    completionProvider = monaco.languages.registerCompletionItemProvider(modelLanguage, {
      triggerCharacters: [...triggers],
      provideCompletionItems: guard({ suggestions: [] }, provideCompletions),
    });
  }
  syncCompletionTriggers();
  if (!embedded && !readOnly && key === 'mde.marksman' && monaco.languages.registerLinkProvider) providers.push(monaco.languages.registerLinkProvider(language, {
    provideLinks: guard({ links: [] }, async (model) => {
      await ready;
      return { links: disposed ? [] : markdownDocumentLinks(model.getValue(), document.uri) };
    }),
  }));
  /** 已加载的目标模型可能含有未保存的文档注释，不为悬停创建临时标签或模型。 */
  async function definitionExcerpt({ uri, position, key: path }) {
    const target = path === problemPathKey(document.uri) ? model
      : monaco.editor.getModels?.().find((entry) => entry.uri.scheme === 'file' && problemPathKey(entry.uri.fsPath) === path);
    if (!target) return invoke('lsp_definition_source', { sessionId: connection.id, uri, line: position.line }).catch(() => null);
    if (target.isDisposed() || target.getLineCount() <= position.line) return null;
    const lines = [];
    for (let line = Math.max(1, position.line - 15); line <= Math.min(target.getLineCount(), position.line + 17); line++) {
      if (target.getLineLength(line) > 4096) return null;
      lines.push(target.getLineContent(line));
    }
    return lines;
  }
  /** 先查原始悬停，再按插件声明的能力补充定义和调用签名。 */
  async function serviceHover(position, word, symbol, token, cancelled) {
    /** 位置属于发起请求的模型版本，不能在索引等待结束后套用到下一版正文。 */
    const stale = () => cancelled() || !opened || connection.closed;
    await start();
    if (stale()) return null;
    if (!capabilities.hoverProvider && !(symbol && (capabilities.definitionProvider || capabilities.signatureHelpProvider)))
      await hoverStartup.capability(token);
    if (stale()) return null;
    const cold = capabilities.hoverProvider && hoverStartup.cold();
    /** 始终先问实际命中列；只有服务没有回答词尾位置时才做边界校正。 */
    const query = (at) => request('hoverProvider', 'textDocument/hover', at, {}, token).catch(() => null);
    let target = position;
    let result = await query(target);
    if (stale()) return null;
    if (!hasHover(result)) {
      const last = lastWordPosition(position, word);
      if (last && accepts(last)) {
        target = last;
        result = await query(target);
      }
    }
    if (cold && word && !stale() && (!hasHover(result) || (key === 'mde.typescript' && bareAny(result)))) {
      await hoverStartup.index(token);
      if (stale()) return null;
      const retry = await query(target);
      if (hasHover(retry)) result = retry;
    }
    if (stale()) return null;
    if (!capabilities.hoverProvider) {
      await flush();
      if (stale()) return null;
      result = null;
    }
    if (!symbol) return result;
    const resolved = await resolveSymbolHover({
      result, symbol, language, document, stale, excerpt: definitionExcerpt,
      /** 可选能力失败或服务拒绝未打开的文件时，保留已经拿到的内容。 */
      query: (method, params) => stale() || !capabilities[method + 'Provider'] ? null
        : connection.request('textDocument/' + method, params, token, 900).catch(() => null),
    });
    if (!hasHover(resolved) && capabilities.hoverProvider && !stale()
      && await hoverStartup.workspace(token) && !stale()) return query(target);
    return resolved;
  }
  providers.push(monaco.languages.registerHoverProvider(modelLanguage, {
    provideHover: guard(null, async (_model, position, token) => {
      if (token?.isCancellationRequested || !accepts(position)) return null;
      const current = version;
      /** 插件禁用、鼠标离开或模型变更后，连本地参考信息也不能继续显示。 */
      const cancelled = () => disposed || current !== version || token?.isCancellationRequested;
      const word = model.getWordAtPosition?.(position);
      const symbol = embedded || language === 'markdown' ? null : hoverSymbol(model, position, word);
      let result = await serviceHover(position, word, symbol, token, cancelled);
      // 不能让本地同名方法抢先覆盖慢启动的项目或依赖类型。仅在服务启动失败时单独回退。
      if (!cancelled() && !hasHover(result) && key === 'mde.typescript' && (!opened || connection.closed))
        result = await javascriptReference(symbol);
      if (cancelled() || !hasHover(result)) return null;
      const range = result.range && toRange(result.range);
      if (embedded && range && !markdownHtml(model).containsRange(range)) return null;
      let items = contents(result.contents);
      items = await localizedHover(items, word?.word, key).catch(() => items);
      return cancelled() ? null : { contents: items, ...(range ? { range } : {}) };
    }),
  }));
  // 内嵌片段没有单独的磁盘文件，禁止虚拟文档的格式化、跨文件跳转等操作波及宿主。
  if (embedded) return { dispose };
  /** 将定义位置转换为编辑器坐标。 */
  function locations(result) {
    return (Array.isArray(result) ? result : result ? [result] : []).map((location) => {
      const uri = location.targetUri || location.uri;
      return {
        uri: problemPathKey(uri) === problemPathKey(document.uri) ? model.uri : monaco.Uri.parse(uri),
        range: toRange(location.targetSelectionRange || location.range),
      };
    });
  }
  providers.push(monaco.languages.registerDefinitionProvider(language, {
    provideDefinition: guard(null, async (_model, position, token) => locations(await request('definitionProvider', 'textDocument/definition', position, {}, token))),
  }));
  providers.push(monaco.languages.registerReferenceProvider(language, {
    provideReferences: guard([], async (_model, position, context, token) => locations(await request('referencesProvider', 'textDocument/references', position, { context }, token))),
  }));
  if (readOnly) return { dispose };
  providers.push(monaco.languages.registerDocumentFormattingEditProvider(language, {
    provideDocumentFormattingEdits: guard([], async (_model, options, token) => {
      const result = await request('documentFormattingProvider', 'textDocument/formatting', null, { options }, token);
      return (result || []).map((edit) => ({ range: toRange(edit.range), text: edit.newText }));
    }),
  }));
  providers.push(monaco.languages.registerSignatureHelpProvider(language, {
    signatureHelpTriggerCharacters: ['(', ','], signatureHelpRetriggerCharacters: [')'],
    provideSignatureHelp: guard(null, async (_model, position, token) => {
      const current = version;
      const result = await request('signatureHelpProvider', 'textDocument/signatureHelp', position, {}, token);
      if (!result) return null;
      const signatures = key === 'mde.typescript'
        ? await Promise.all(result.signatures.map(localizedSignature)).catch(() => result.signatures)
        : result.signatures;
      if (disposed || current !== version || token?.isCancellationRequested) return null;
      return {
        value: {
          ...result,
          activeSignature: result.activeSignature || 0,
          activeParameter: result.activeParameter || 0,
          signatures: signatures.map((signature) => ({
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
    dispose,
  };
}
