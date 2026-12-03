import useEditorStore from '@store/useEditorStore';
import { settingsDocumentKind } from '@/services/settingsDocumentPaths';
import { getBuffer, flushEditorBuffers, subscribe as subscribeBuffer } from '@utils/editorBuffer';
import {
  clearRecoverySnapshot as clearNativeRecoverySnapshot,
  readFileContent,
  readRecoverySnapshot as readNativeRecoverySnapshot,
  writeRecoverySnapshot as writeNativeRecoverySnapshot,
} from '@utils/tauriApi';

const RECOVERY_SCHEMA_VERSION = 1;
const RECOVERY_DEBOUNCE_MS = 1000;
let timer = null;
let unsubscribeBuffer = null;
let unsubscribeStore = null;
let writeChain = Promise.resolve();
let snapshotRequest = 0;
let reviewLoading = false;
let pendingDrafts = [];

function isTauriRuntime() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

async function hashText(content) {
  const bytes = new TextEncoder().encode(content || '');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

async function buildSnapshot() {
  const state = useEditorStore.getState();
  const metaById = new Map(state.tabRenderList.map((tab) => [tab.id, tab]));
  const dirtyTabs = state.tabs.filter((tab) => !settingsDocumentKind(tab.path) && (metaById.get(tab.id)?.modified ?? tab.modified));
  const drafts = await Promise.all(dirtyTabs.map(async (tab) => {
    const content = getBuffer(tab.id, tab.content || '');
    const lastSavedContent = tab.content || '';
    return { lastSavedContent, draft: {
      recoveryId: tab.recoveryId || tab.id,
      tabId: tab.id,
      name: tab.name || 'Untitled.md',
      path: tab.path || '',
      encoding: tab.encoding || 'UTF-8',
      lineEnding: tab.lineEnding || 'LF',
      lastSavedHash: await hashText(lastSavedContent),
      recoveryHash: await hashText(content),
      modified: true,
      content,
    } };
  }));
  // Hashing is asynchronous. A save, close, or new edit may have made these
  // captured drafts obsolete before the hashes finish.
  const latest = useEditorStore.getState();
  const tabs = drafts.filter(({ draft, lastSavedContent }) => {
    const tab = latest.tabs.find((item) => item.id === draft.tabId);
    const meta = latest.tabRenderList.find((item) => item.id === draft.tabId);
    return tab && (meta?.modified ?? tab.modified)
      && (tab.content || '') === lastSavedContent
      && getBuffer(tab.id, tab.content || '') === draft.content;
  }).map(({ draft }) => draft);
  const latestMeta = new Map(latest.tabRenderList.map((tab) => [tab.id, tab.modified]));
  if (tabs.length !== latest.tabs.filter((tab) => !settingsDocumentKind(tab.path) && (latestMeta.get(tab.id) ?? tab.modified)).length) return null;
  return {
    schemaVersion: RECOVERY_SCHEMA_VERSION,
    updatedAt: Date.now(),
    activeTabId: state.activeTabId,
    tabs,
  };
}

function mergePendingDrafts(liveDrafts) {
  const merged = new Map(pendingDrafts.map((draft) => [draft.recoveryId, draft]));
  for (const draft of liveDrafts) {
    const pending = merged.get(draft.recoveryId);
    if (pending?.recoveryHash === draft.recoveryHash) continue;
    // Keep both versions if a file already awaiting review is edited again.
    const recoveryId = pending ? `${draft.recoveryId}:${draft.recoveryHash}` : draft.recoveryId;
    if (!merged.has(recoveryId)) merged.set(recoveryId, { ...draft, recoveryId });
  }
  return [...merged.values()];
}

function queueSnapshot(request, snapshot) {
  writeChain = writeChain.catch(() => {}).then(() => request !== snapshotRequest ? undefined : (
    snapshot.tabs.length > 0
      ? writeNativeRecoverySnapshot(snapshot)
      : clearNativeRecoverySnapshot()
  ));
  return writeChain;
}

export async function flushRecoverySnapshot() {
  if (!isTauriRuntime() || reviewLoading) return;
  flushEditorBuffers();
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const request = ++snapshotRequest;
  const snapshot = await buildSnapshot();
  if (request !== snapshotRequest) return writeChain;
  if (!snapshot) {
    // Keep the previous snapshot if an edit invalidated the captured drafts.
    scheduleRecoverySnapshot();
    return;
  }
  return queueSnapshot(request, { ...snapshot, tabs: mergePendingDrafts(snapshot.tabs) });
}

function scheduleRecoverySnapshot() {
  if (!isTauriRuntime()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    flushRecoverySnapshot().catch((error) => {
      console.warn('[recovery] Failed to persist draft snapshot:', error);
    });
  }, RECOVERY_DEBOUNCE_MS);
}

export function startRecoveryTracking() {
  if (!isTauriRuntime() || unsubscribeBuffer || unsubscribeStore) return () => {};
  unsubscribeBuffer = subscribeBuffer(scheduleRecoverySnapshot);
  unsubscribeStore = useEditorStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.tabRenderList !== previous.tabRenderList) {
      scheduleRecoverySnapshot();
    }
  });
  const handleBlur = () => flushRecoverySnapshot().catch(() => {});
  window.addEventListener('blur', handleBlur);
  return () => {
    unsubscribeBuffer?.();
    unsubscribeStore?.();
    unsubscribeBuffer = null;
    unsubscribeStore = null;
    window.removeEventListener('blur', handleBlur);
  };
}

export async function loadRecoveryCandidates() {
  if (!isTauriRuntime()) return [];
  const candidates = [];
  reviewLoading = true;
  snapshotRequest++;
  try {
    const snapshot = await readNativeRecoverySnapshot();
    for (const draft of snapshot?.tabs || []) {
      if (!draft.path) {
        candidates.push(draft);
        continue;
      }
      try {
        const disk = await readFileContent(draft.path);
        if (!disk?.success) {
          candidates.push({ ...draft, diskState: disk?.blockedReason && disk.blockedReason !== 'missing' ? 'blocked' : 'missing' });
          continue;
        }
        const diskHash = await hashText(disk.content || '');
        if (diskHash !== draft.recoveryHash) {
          candidates.push({ ...draft, diskContent: disk.content || '', diskState: diskHash === draft.lastSavedHash ? 'unchanged' : 'changed' });
        }
      } catch {
        candidates.push({ ...draft, diskState: 'missing' });
      }
    }
  } finally {
    pendingDrafts = candidates.map(({ diskContent: _diskContent, diskState: _diskState, ...draft }) => draft);
    reviewLoading = false;
  }
  return candidates;
}

export async function finishRecoveryReview(recoveryId) {
  pendingDrafts = recoveryId == null
    ? []
    : pendingDrafts.filter((draft) => draft.recoveryId !== recoveryId);
  // Replace the previous snapshot atomically with the current unsaved tabs.
  await flushRecoverySnapshot();
}

export async function discardRecoverySnapshot() {
  if (!isTauriRuntime() || reviewLoading) return;
  const request = ++snapshotRequest;
  if (timer) { clearTimeout(timer); timer = null; }
  await queueSnapshot(request, {
    schemaVersion: RECOVERY_SCHEMA_VERSION,
    updatedAt: Date.now(),
    activeTabId: null,
    tabs: pendingDrafts,
  });
}
