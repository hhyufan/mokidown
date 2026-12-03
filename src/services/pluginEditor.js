import i18n from '@/i18n';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';
import { getBuffer, setBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import { sha256 } from '../../shared/plugin-package.mjs';

const handlers = new Set();
export function registerPluginEditor(getDocumentId, applyEdits, selection = {}) {
  const handler = { getDocumentId, applyEdits, ...selection }; handlers.add(handler);
  return () => handlers.delete(handler);
}
export async function getPluginDocument(documentId) {
  const state = useEditorStore.getState();
  const tab = state.tabs.find((tab) => tab.id === (documentId || state.activeTabId));
  if (!tab) return null;
  flushEditorBuffer(tab.id);
  const content = getBuffer(tab.id, tab.content);
  return { id: tab.id, path: tab.path || null, name: tab.name, content, checksum: await sha256(content), language: tab.ext || '' };
}

export async function getPluginSelection(documentId) {
  const document = await getPluginDocument(documentId);
  if (!document) return null;
  const handler = [...handlers].reverse().find((entry) => entry.getDocumentId() === document.id);
  if (!handler?.getSelection) throw new Error(i18n.t('pluginErrors.sourceEditor'));
  const { from, to } = handler.getSelection();
  return { documentId: document.id, from, to, text: document.content.slice(from, to), checksum: document.checksum };
}

export async function setPluginSelection({ documentId, expectedChecksum, from, to = from }) {
  const document = await getPluginDocument(documentId);
  if (!document) throw new Error(i18n.t('pluginErrors.documentClosed'));
  if (document.checksum !== expectedChecksum) throw new Error(i18n.t('pluginErrors.documentChanged'));
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > document.content.length) throw new Error('Invalid UTF-16 selection range');
  const current = useEditorStore.getState().tabs.find((tab) => tab.id === document.id);
  if (!current || getBuffer(document.id, current.content) !== document.content) throw new Error(i18n.t('pluginErrors.documentChanged'));
  const handler = [...handlers].reverse().find((entry) => entry.getDocumentId() === document.id);
  if (!handler?.setSelection) throw new Error(i18n.t('pluginErrors.sourceEditor'));
  handler.setSelection({ from, to });
  return true;
}
export async function applyPluginEdits({ documentId, expectedChecksum, edits }) {
  const tab = useEditorStore.getState().tabs.find((tab) => tab.id === documentId);
  if (!tab) throw new Error(i18n.t('pluginErrors.documentClosed'));
  flushEditorBuffer(documentId);
  const content = getBuffer(documentId, tab.content);
  const checksum = await sha256(content);
  const current = useEditorStore.getState().tabs.find((item) => item.id === documentId);
  if (!current || checksum !== expectedChecksum || getBuffer(documentId, current.content) !== content) throw new Error(i18n.t('pluginErrors.readBeforeEdit'));
  if (!Array.isArray(edits) || !edits.length || edits.length > 1000) throw new Error('Invalid editor edits');
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let end = -1;
  for (const edit of sorted) {
    if (!Number.isInteger(edit.from) || !Number.isInteger(edit.to) || edit.from < 0 || edit.to < edit.from || edit.to > content.length || edit.from < end || typeof edit.text !== 'string') throw new Error('Edits must contain non-overlapping UTF-16 ranges');
    end = edit.to;
  }
  const handler = [...handlers].reverse().find((handler) => handler.getDocumentId() === documentId);
  const result = sorted.reduceRight((text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to), content);
  if (result.length > 32 * 1024 * 1024) throw new Error('Editor edit exceeds the document size limit');
  if (!handler) {
    const custom = findCustomEditorForTab(current, usePluginContributions.getState().customEditors);
    if (!custom) throw new Error(i18n.t('pluginErrors.richTextEdits'));
    setBuffer(documentId, result);
    useEditorStore.getState().replaceTabContent(documentId, { content: result }, { modified: result !== current.content });
    return { documentId, checksum: await sha256(result) };
  }
  handler.applyEdits(sorted);
  return { documentId, checksum: await sha256(result) };
}
