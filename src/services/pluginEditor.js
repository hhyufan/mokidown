import i18n from '@/i18n';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';
import { getBuffer, setBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import { sha256 } from '../../shared/plugin-package.mjs';

const handlers = new Set();
/**
 * 注册当前编辑器实例的文档操作，同一文档优先使用最近注册且仍有效的实例。
 * @param {Function} getDocumentId 返回实例此刻绑定的文档标识，允许切换标签后复用实例。
 * @param {Function} applyEdits 接收按起点升序排列的原文编辑。若编辑器会规范化换行等内容，同步返回实际写入的完整原文。
 * @param {object} [selection] 可选的 getSelection 和 setSelection 实现。
 * @returns {Function} 卸载时调用以注销本实例。
 */
export function registerPluginEditor(getDocumentId, applyEdits, selection = {}) {
  const handler = { getDocumentId, applyEdits, ...selection };
  handlers.add(handler);
  return () => handlers.delete(handler);
}

/** 同步收集原文和文档标识，调用方可在等待校验之前读取同一帧的选区。 */
function readSnapshot(documentId) {
  const state = useEditorStore.getState();
  const tab = state.tabs.find((tab) => tab.id === (documentId || state.activeTabId));
  if (!tab) return null;
  flushEditorBuffer(tab.id);
  return {
    id: tab.id,
    path: tab.path || null,
    name: tab.name,
    content: getBuffer(tab.id, tab.content),
    language: tab.ext || '',
  };
}

/**
 * 刷新编辑缓冲并读取包含未保存改动的正文快照，校验值用于后续选区和编辑请求。
 * @param {string} [documentId] 缺省时读取当前标签。
 * @returns {Promise<object|null>} 包含正文、路径、语言和校验值的快照，标签不存在时返回 null。
 */
export async function getPluginDocument(documentId) {
  const snapshot = readSnapshot(documentId);
  return snapshot && { ...snapshot, checksum: await sha256(snapshot.content) };
}

/**
 * 读取指定文档或当前标签的源码选区，返回 UTF-16 半开区间、所选文本及文档校验值。
 * 标签不存在时返回 null，已打开但没有源码选区接口时拒绝请求。
 */
export async function getPluginSelection(documentId) {
  const document = readSnapshot(documentId);
  if (!document) return null;
  const handler = [...handlers]
    .reverse()
    .find((entry) => entry.getSelection && entry.getDocumentId() === document.id);
  if (!handler?.getSelection) throw new Error(i18n.t('pluginErrors.sourceEditor'));
  const { from, to } = handler.getSelection();
  return {
    documentId: document.id,
    from,
    to,
    text: document.content.slice(from, to),
    checksum: await sha256(document.content),
  };
}

/**
 * 在指定校验值对应的源码快照中设置选区。异步校验后再次核对缓冲，避免光标落在已变化的正文上。
 * @param {{documentId: string, expectedChecksum: string, from: number, to?: number}} request 从零起算的 UTF-16 半开区间，省略终点时只移动光标。
 * @param {() => void} [check] 由宿主传入，等待快照期间插件停用时抛错，阻止旧会话移动光标。
 * @returns {Promise<boolean>} 设置成功返回 true。文档关闭、快照过期、区间非法或无源码选区接口时拒绝。
 */
export async function setPluginSelection({ documentId, expectedChecksum, from, to = from }, check) {
  const document = await getPluginDocument(documentId);
  check?.();
  if (!document) throw new Error(i18n.t('pluginErrors.documentClosed'));
  if (document.checksum !== expectedChecksum)
    throw new Error(i18n.t('pluginErrors.documentChanged'));
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < from ||
    to > document.content.length
  )
    throw new Error('Invalid UTF-16 selection range');
  const current = useEditorStore.getState().tabs.find((tab) => tab.id === document.id);
  if (!current || getBuffer(document.id, current.content) !== document.content)
    throw new Error(i18n.t('pluginErrors.documentChanged'));
  const handler = [...handlers]
    .reverse()
    .find((entry) => entry.setSelection && entry.getDocumentId() === document.id);
  if (!handler?.setSelection) throw new Error(i18n.t('pluginErrors.sourceEditor'));
  handler.setSelection({ from, to });
  return true;
}

/** Markdown 即时视图和自定义视图按原文顺序一次性拼接，避免每条编辑都复制整篇长文。 */
export function mergeEdits(source, sorted) {
  const parts = [];
  let cursor = 0;
  for (const { from, to, text } of sorted) {
    parts.push(source.slice(cursor, from), text);
    cursor = to;
  }
  parts.push(source.slice(cursor));
  return parts.join('');
}

/** 获取已挂载源码编辑器的插入点。等 Monaco 视图就绪后再显示导览指针。 */
export function sourceCaret(documentId, offset) {
  const handler = [...handlers]
    .reverse()
    .find((entry) => entry.sourceCaret && entry.getDocumentId() === documentId);
  return handler?.sourceCaret(offset) ?? null;
}

/** 把已校验的原文编辑同步交给当前文档的真实编辑器。实例尚未挂载时由调用方决定是否重试。 */
export function applyRegisteredEdits(documentId, sorted, content) {
  const handler = [...handlers].reverse().find((entry) => entry.getDocumentId() === documentId);
  if (!handler) return null;
  const applied = handler.applyEdits(sorted);
  return typeof applied === 'string' ? applied : mergeEdits(content, sorted);
}

/**
 * 将 1 至 1000 条互不重叠的编辑应用到同一份原文。异步校验期间文档发生变化时拒绝整批请求。
 * 优先交给编辑器实例执行。没有实例时仅允许自定义编辑器直接替换缓冲和标签内容，不写磁盘。
 * @param {object} request 提供 documentId、读取快照的 expectedChecksum 和 edits，每条编辑用 UTF-16 半开区间及替换文本表示。
 * @param {() => void} [check] 由宿主传入，校验正文期间插件停用时抛错，阻止旧会话写入。
 * @returns {Promise<object>} 文档标识及编辑后正文的校验值。
 */
export async function applyPluginEdits({ documentId, expectedChecksum, edits }, check) {
  const tab = useEditorStore.getState().tabs.find((tab) => tab.id === documentId);
  if (!tab) throw new Error(i18n.t('pluginErrors.documentClosed'));
  flushEditorBuffer(documentId);
  const content = getBuffer(documentId, tab.content);
  const checksum = await sha256(content);
  check?.();
  const current = useEditorStore.getState().tabs.find((item) => item.id === documentId);
  if (
    !current ||
    checksum !== expectedChecksum ||
    getBuffer(documentId, current.content) !== content
  )
    throw new Error(i18n.t('pluginErrors.readBeforeEdit'));
  if (!Array.isArray(edits) || !edits.length || edits.length > 1000)
    throw new Error('Invalid editor edits');
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let end = -1;
  let resultLength = content.length;
  for (const edit of sorted) {
    if (
      !Number.isInteger(edit.from) ||
      !Number.isInteger(edit.to) ||
      edit.from < 0 ||
      edit.to < edit.from ||
      edit.to > content.length ||
      edit.from < end ||
      typeof edit.text !== 'string'
    )
      throw new Error('Edits must contain non-overlapping UTF-16 ranges');
    end = edit.to;
    resultLength += edit.text.length - (edit.to - edit.from);
  }
  if (resultLength > 32 * 1024 * 1024)
    throw new Error('Editor edit exceeds the document size limit');
  let result = applyRegisteredEdits(documentId, sorted, content);
  if (result === null) {
    const custom = findCustomEditorForTab(current, usePluginContributions.getState().customEditors);
    if (!custom) throw new Error(i18n.t('pluginErrors.richTextEdits'));
    result = mergeEdits(content, sorted);
    setBuffer(documentId, result);
    useEditorStore
      .getState()
      .replaceTabContent(documentId, { content: result }, { modified: result !== current.content });
  }
  return { documentId, checksum: await sha256(result) };
}
