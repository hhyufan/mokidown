import useEditorStore from '@store/useEditorStore';
import { getBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import i18n from '@/i18n';
import { prepareSettingsDocumentSave } from './settingsDocuments';
import { readFileContent, saveFile } from '@utils/tauriApi';
import {
  classifyFileVersions,
  getDiskBaseline,
  rememberDiskBaseline,
  withFileOperation,
} from './localFileGuard';

let composingTarget = null;
export function setLocalFileComposing(target) {
  composingTarget = target;
}
const isInputComposing = () => composingTarget === true || Boolean(composingTarget?.isConnected);

// Call only while holding the path's operation queue. Read editor state AFTER IO;
// neither a captured Zustand state nor a watcher event is a disk snapshot.
async function inspectFile(path, isCurrent = () => true, tabId, replacement) {
  const matches = (tab) => !tab.image && tab.path === path && (!tabId || tab.id === tabId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!isCurrent() || !useEditorStore.getState().tabs.some(matches)) return null;
    const baseline = getDiskBaseline(path);
    const disk = await readFileContent(path).catch(() => null);
    if (!isCurrent()) return null;
    if (baseline !== getDiskBaseline(path)) continue;
    const state = useEditorStore.getState();
    const tab = state.tabs.find(matches);
    if (!tab) return null;
    flushEditorBuffer(tab.id);
    if (!isCurrent()) return null;
    const editorContent = getBuffer(tab.id, tab.content || '');
    const diskContent = disk?.content || '';
    return {
      state,
      tab,
      disk,
      editorContent,
      diskContent,
      outcome:
        disk?.blockedReason && disk.blockedReason !== 'missing'
          ? 'blocked'
          : disk?.success
            ? classifyFileVersions({
                baseContent: baseline?.content ?? tab.content ?? '',
                editorContent: replacement ?? editorContent,
                diskContent,
              })
            : 'unavailable',
    };
  }
  return null;
}

function clearConflict(path) {
  useEditorStore.getState().clearExternalFileConflict(path);
}

function reportConflict(path, version) {
  const { state, tab, disk, diskContent } = version;
  const conflict = state.externalFileConflicts.get(path);
  const kind = version.outcome === 'blocked' ? 'blocked' : disk?.success ? 'modified' : 'removed';
  if (
    conflict?.path === path &&
    conflict.kind === kind &&
    conflict.diskContent === disk?.content &&
    conflict.blockedReason === disk?.blockedReason
  )
    return;
  state.setExternalFileConflict({
    path,
    tabId: tab.id,
    kind,
    ...(kind === 'blocked' ? { blockedReason: disk.blockedReason, message: disk.message } : {}),
    ...(disk?.success
      ? {
          diskContent,
          encoding: disk.encoding || tab.encoding,
          lineEnding: disk.line_ending || tab.lineEnding,
        }
      : {}),
  });
}

function reloadExternal(path, version) {
  const { state, tab, disk, diskContent } = version;
  if (
    !state.replaceTabContent(tab.id, {
      content: diskContent,
      encoding: disk.encoding || tab.encoding,
      lineEnding: disk.line_ending || tab.lineEnding,
    })
  )
    return false;
  rememberDiskBaseline(path, diskContent, disk);
  clearConflict(path);
  return true;
}

/** Compare and save as one operation; queued autosaves use the current buffer. */
export function saveExistingFile(
  path,
  initialContent,
  encoding,
  tabId,
  expectedRevision,
  { replacement } = {},
) {
  return withFileOperation(path, async () => {
    const isCurrent = () =>
      !isInputComposing() &&
      (replacement === undefined || getBuffer(tabId, initialContent) === initialContent) &&
      (expectedRevision == null ||
        useEditorStore
          .getState()
          .tabs.some(
            (tab) =>
              tab.id === tabId &&
              tab.path === path &&
              (tab.contentRevision ?? 0) === expectedRevision,
          ));
    const version = await inspectFile(path, isCurrent, tabId, replacement);
    if (!version) return { success: false, superseded: true };
    const { state, tab, outcome, editorContent, diskContent } = version;
    if (
      outcome === 'conflict' ||
      outcome === 'unavailable' ||
      outcome === 'blocked' ||
      (outcome === 'external-only' && replacement !== undefined)
    ) {
      reportConflict(path, version);
      return { success: false, conflict: true };
    }
    if (outcome === 'external-only') {
      reloadExternal(path, version);
      return { success: false, externalReloaded: true };
    }
    const content = replacement ?? editorContent;
    let publishSettings;
    try { publishSettings = prepareSettingsDocumentSave(path, content); }
    catch (error) { return { success: false, message: i18n.t(error.message, { defaultValue: error.message }) }; }
    const result =
      outcome === 'converged' || content === diskContent
        ? { success: true, converged: true, file_path: path }
        : await saveFile(path, content, encoding || tab.encoding, { operationHeld: true });
    if (result?.success) {
      publishSettings?.();
      rememberDiskBaseline(path, content);
      const current = useEditorStore
        .getState()
        .tabs.find((item) => item.id === tab.id && item.path === path);
      if (current) {
        // Apply a diff only after writing it, and keep edits made while writing.
        if (
          content !== editorContent &&
          current.contentRevision === tab.contentRevision &&
          getBuffer(tab.id, current.content) === editorContent
        ) {
          state.replaceTabContent(tab.id, { content });
        } else {
          state.markTabSaved(tab.id, content);
        }
      }
      clearConflict(path);
    }
    return { ...result, savedContent: content, previousContent: editorContent };
  });
}

/** Resolve the reviewed conflict against the current file under the same lock as saves. */
export function restoreExternalDisk(conflict) {
  const { path, tabId } = conflict;
  const isCurrent = () => {
    const current = useEditorStore.getState().externalFileConflicts.get(path);
    return current?.tabId === tabId;
  };
  return withFileOperation(path, async () => {
    if (!isCurrent() || isInputComposing()) return false;
    const version = await inspectFile(path, () => isCurrent() && !isInputComposing(), tabId);
    if (!version || version.tab.id !== tabId) return false;
    if (!version.disk?.success) {
      if (version.disk?.blockedReason) reportConflict(path, version);
      return false;
    }
    return reloadExternal(path, version);
  });
}

export function reconcileFileChange(path, { isCurrent = () => true, confirmMissing = false } = {}) {
  return withFileOperation(path, async () => {
    const version = await inspectFile(path, () => isCurrent() && !isInputComposing());
    if (!version) return 'superseded';
    const { state, tab, outcome, diskContent } = version;
    if (outcome === 'blocked') {
      reportConflict(path, version);
      return outcome;
    }
    if (outcome === 'unavailable') {
      if (confirmMissing) reportConflict(path, version);
      return outcome;
    }
    if (outcome === 'conflict') reportConflict(path, version);
    else if (outcome === 'external-only') reloadExternal(path, version);
    else {
      rememberDiskBaseline(path, diskContent, version.disk);
      if (version.editorContent === diskContent && (
        tab.content !== diskContent || tab.modified || state.tabRenderList.some((item) => item.id === tab.id && item.modified)
      )) state.markTabSaved(tab.id, diskContent);
      clearConflict(path);
    }
    return outcome;
  });
}

/** Coalesce atomic replace events; confirm missing files after the replace gap. */
export function createFileChangeObserver({
  delay = 100,
  maxWait = 400,
  isComposing = () => false,
  onError = console.warn,
} = {}) {
  const pending = new Map();
  let disposed = false;
  const schedule = (event) => {
    if (disposed || !event?.path) return;
    const previous = pending.get(event.path);
    if (previous) clearTimeout(previous.timer);
    // Continuous writes must not postpone the first read indefinitely.
    const entry = { deadline: previous?.deadline ?? Date.now() + maxWait };
    pending.set(event.path, entry);
    const isCurrent = () => !disposed && pending.get(event.path) === entry;
    const check = async (confirmMissing = false) => {
      if (!isCurrent()) return;
      entry.deadline = null;
      if (isComposing() || isInputComposing()) {
        entry.timer = setTimeout(() => check(confirmMissing), delay);
        return;
      }
      try {
        const outcome = await reconcileFileChange(event.path, {
          isCurrent: () => isCurrent() && !isComposing(),
          confirmMissing,
        });
        if (!isCurrent()) return;
        if (outcome === 'superseded' && (isComposing() || isInputComposing())) {
          entry.timer = setTimeout(() => check(confirmMissing), delay);
        } else if (outcome === 'unavailable' && !confirmMissing) {
          entry.timer = setTimeout(() => check(true), delay);
        } else pending.delete(event.path);
      } catch (error) {
        if (isCurrent()) pending.delete(event.path);
        onError(error);
      }
    };
    entry.timer = setTimeout(() => check(), Math.min(delay, Math.max(0, entry.deadline - Date.now())));
  };
  schedule.dispose = () => {
    disposed = true;
    pending.forEach((entry) => clearTimeout(entry.timer));
    pending.clear();
  };
  return schedule;
}
