import { create } from 'zustand';

/** 将诊断中的 file URI 解码为本地或共享路径。其他 URI 和无法解析的地址保留原值。 */
export function diagnosticPath(uri = '') {
  uri = String(uri || '');
  if (!uri.startsWith('file:')) return uri;
  try {
    const url = new URL(uri);
    const path = decodeURIComponent(url.pathname);
    return url.hostname && url.hostname !== 'localhost' ? `//${url.hostname}${path}` : path.replace(/^\/([a-z]:\/)/i, '$1');
  } catch (_) { return uri; }
}
/** 生成问题列表的路径比较键。统一分隔符和末尾斜杠，Windows 盘符及共享路径忽略大小写。 */
export function problemPathKey(value = '') {
  let path = diagnosticPath(value).replace(/\\/g, '/');
  if (path.length > 1 && !/^[a-z]:\/$/i.test(path)) path = path.replace(/\/$/, '');
  return /^(?:[a-z]:\/|\/\/)/i.test(path) ? path.toLowerCase() : path;
}
/** 为诊断批次和跳转目标生成同一文档标识，依次使用文件路径、未保存标签标识和文档 URI。 */
export function problemDocumentKey(document) {
  return document.filePath ? problemPathKey(document.filePath) : document.tabId ? `tab:${document.tabId}` : problemPathKey(document.uri);
}
const useProblemsStore = create((set) => ({
  documents: {}, batches: {}, pendingJump: null,
  /** 更新文档信息，同一标签改用新标识时移除旧文档及其诊断。 */
  registerDocument: (document) => set((state) => {
    const key = problemDocumentKey(document);
    const documents = { ...state.documents, [key]: { ...state.documents[key], ...document, key } };
    const batches = { ...state.batches };
    for (const [oldKey, old] of Object.entries(documents)) {
      if (oldKey !== key && document.tabId && old.tabId === document.tabId) {
        delete documents[oldKey];
        for (const [id, batch] of Object.entries(batches)) if (batch.key === oldKey) delete batches[id];
      }
    }
    return { documents, batches };
  }),
  /** 按来源和文档整批替换诊断。generation 相同时忽略较旧的文档版本，未知严重级别按错误处理。 */
  replace: (owner, document, diagnostics, generation, version) => set((state) => {
    const key = problemDocumentKey(document), id = JSON.stringify([owner, key]);
    const previous = state.batches[id];
    if (generation === previous?.generation && version != null && previous?.version > version) return state;
    return {
      documents: { ...state.documents, [key]: { ...state.documents[key], ...document, key } },
      batches: { ...state.batches, [id]: { owner, key, generation, version, diagnostics: diagnostics.map((diagnostic) => ({
        ...diagnostic, severity: [1, 2, 3, 4].includes(diagnostic.severity) ? diagnostic.severity : 1,
      })) } },
    };
  }),
  /** 清除指定文档的全部诊断，保留已登记的文档信息。 */
  clearDocument: (key) => set((state) => Object.values(state.batches).some((batch) => batch.key === key) ?
    { batches: Object.fromEntries(Object.entries(state.batches).filter(([, batch]) => batch.key !== key)) } : state),
  /** 清除指定来源的诊断。传入 lsp 时匹配所有以 lsp: 开头的插件来源。 */
  clearOwner: (owner) => set((state) => ({ batches: Object.fromEntries(Object.entries(state.batches).filter(([, batch]) => owner === 'lsp' ? !batch.owner.startsWith('lsp:') : batch.owner !== owner)) })),
  /** 取消文档登记，同时删除该文档在各来源下的诊断。 */
  forgetDocument: (key) => set((state) => ({
    documents: Object.fromEntries(Object.entries(state.documents).filter(([id]) => id !== key)),
    batches: Object.fromEntries(Object.entries(state.batches).filter(([, batch]) => batch.key !== key)),
  })),
  /** 用新目标替换待处理的跳转，每次请求都分配独立令牌。 */
  requestJump: (jump) => set({ pendingJump: { ...jump, token: crypto.randomUUID() } }),
  /** 仅当令牌匹配时结束跳转，防止迟到的回执清除新请求。 */
  finishJump: (token) => set((state) => state.pendingJump?.token === token ? { pendingJump: null } : state),
}));

/**
 * 合并各来源的诊断，排除已移除的文档和缺少位置或消息的条目。按文档、范围、级别、消息、来源和代码去重。
 * @returns {object[]} 按级别、文档和位置排序的问题，额外附带从 1 起算的显示行列。
 */
export function collectProblems(state) {
  const problems = new Map();
  for (const batch of Object.values(state.batches)) {
    const document = state.documents[batch.key];
    if (!document) continue;
    for (const diagnostic of batch.diagnostics) {
      if (!diagnostic.range || !diagnostic.message) continue;
      const id = JSON.stringify([batch.key, diagnostic.range, diagnostic.severity, diagnostic.message, diagnostic.source || '', diagnostic.code ?? '']);
      problems.set(id, { ...document, ...diagnostic, id, line: diagnostic.range.start.line + 1, column: diagnostic.range.start.character + 1 });
    }
  }
  return [...problems.values()].sort((a, b) => a.severity - b.severity || a.key.localeCompare(b.key) || a.line - b.line || a.column - b.column || a.message.localeCompare(b.message));
}
/** 按活动标签的文件路径或临时标识筛选当前文档的问题，沿用全局列表的去重规则和顺序。 */
export function selectFileProblems(state, active) {
  const key = active ? problemDocumentKey({ filePath: active.path, tabId: active.id }) : '';
  return collectProblems(state).filter((problem) => problem.key === key);
}
export default useProblemsStore;
