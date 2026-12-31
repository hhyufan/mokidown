import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import { debounceByKey } from '@utils/debounce';
import { explorerPathKey } from '@utils/pathUtils';
import { settingsDocumentKind } from '@/services/settingsDocumentPaths';
import { getBuffer, flushEditorBuffers, subscribe as subscribeBuffer } from '@utils/editorBuffer';
import {
  clearRecoverySnapshot as clearNativeRecoverySnapshot,
  readFileContent,
  readRecoverySnapshot as readNativeRecoverySnapshot,
  writeRecoverySnapshot as writeNativeRecoverySnapshot,
} from '@utils/tauriApi';

const RECOVERY_SCHEMA_VERSION = 1;
const RECOVERY_DEBOUNCE_MS = 350;
const RECOVERY_MAX_WAIT_MS = 2000;
const discardedOnExit = new Map();
let unsubscribeBuffer = null;
let unsubscribeStore = null;
let writeChain = Promise.resolve();
let snapshotRequest = 0;
let reviewLoading = false;
let pendingDrafts = [];

/** 识别桌面运行环境。 */
function isTauriRuntime() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

/** 计算恢复文本的内容摘要。 */
async function hashText(content) {
  const bytes = new TextEncoder().encode(content || '');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

/** 只收集可恢复的文本。放弃退出后即使又收到失焦事件，也不能把已明确丢弃的同一份正文写回来。 */
function dirtyDocuments(state) {
  const meta = new Map(state.tabRenderList.map((tab) => [tab.id, tab.modified]));
  return state.tabs.filter((tab) => !tab.builtin && !tab.image && !settingsDocumentKind(tab.path)
    && (meta.get(tab.id) ?? tab.modified)
    && discardedOnExit.get(tab) !== getBuffer(tab.id, tab.content || ''));
}

/** 为未保存文档创建恢复快照。 */
async function buildSnapshot() {
  const state = useEditorStore.getState();
  const autoSave = useConfigStore.getState().autoSave;
  const dirtyTabs = dirtyDocuments(state);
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
      autoSave: autoSave && !state.externalFileConflicts.has(tab.path),
      lastSavedHash: await hashText(lastSavedContent),
      recoveryHash: await hashText(content),
      modified: true,
      content,
    } };
  }));
  // 计算摘要期间可能发生保存、关闭或再次编辑。重新核对标签和缓冲，避免旧正文覆盖更新的快照。
  const latest = useEditorStore.getState();
  const remaining = dirtyDocuments(latest);
  if (remaining.length !== drafts.length || useConfigStore.getState().autoSave !== autoSave) return null;
  for (const [index, { draft, lastSavedContent }] of drafts.entries()) {
    const tab = remaining[index];
    if (tab !== dirtyTabs[index] || (tab.content || '') !== lastSavedContent
      || getBuffer(tab.id, tab.content || '') !== draft.content) return null;
    if (latest.externalFileConflicts.has(tab.path)) draft.autoSave = false;
  }
  const tabs = drafts.map(({ draft }) => draft);
  return {
    schemaVersion: RECOVERY_SCHEMA_VERSION,
    updatedAt: Date.now(),
    activeTabId: state.activeTabId,
    tabs,
  };
}

/** 合并尚未落盘的同文档草稿。 */
function mergePendingDrafts(liveDrafts) {
  const merged = new Map(pendingDrafts.map((draft) => [draft.recoveryId, draft]));
  for (const draft of liveDrafts) {
    const pending = merged.get(draft.recoveryId);
    if (pending?.recoveryHash === draft.recoveryHash) continue;
    // 同一文件还有待确认的草稿时，用新摘要区分后续编辑，两个版本都保留。
    const recoveryId = pending ? `${draft.recoveryId}:${draft.recoveryHash}` : draft.recoveryId;
    if (!merged.has(recoveryId)) merged.set(recoveryId, { ...draft, recoveryId });
  }
  return [...merged.values()];
}

/** 将恢复快照加入写入队列。 */
function queueSnapshot(request, snapshot) {
  writeChain = writeChain.catch(() => {}).then(() => request !== snapshotRequest ? undefined : (
    snapshot.tabs.length > 0
      ? writeNativeRecoverySnapshot(snapshot)
      : clearNativeRecoverySnapshot()
  ));
  return writeChain;
}

/**
 * 刷新编辑缓冲，在原生环境中串行写入未保存标签和待确认的旧草稿。读取恢复候选期间暂停写入。
 * 较新的请求可取代旧请求。生成摘要时若快照已失效，本次仅安排重试，调用结束不保证已有新快照。
 */
export async function flushRecoverySnapshot() {
  if (!isTauriRuntime() || reviewLoading) return;
  flushEditorBuffers();
  saveLater.cancel();
  const request = ++snapshotRequest;
  const snapshot = await buildSnapshot();
  if (request !== snapshotRequest) return writeChain;
  if (!snapshot) {
    // 本轮采集的草稿已过期，保留上次成功写入的快照并稍后重试。
    scheduleRecoverySnapshot();
    return;
  }
  return queueSnapshot(request, { ...snapshot, tabs: mergePendingDrafts(snapshot.tabs) });
}

/** 普通编辑先合并短时间内的变化。持续输入也要定期留下可恢复的版本。 */
const saveLater = debounceByKey(() => {
  flushRecoverySnapshot().catch((error) => {
    console.warn('[recovery] Failed to persist draft snapshot:', error);
  });
}, RECOVERY_DEBOUNCE_MS, RECOVERY_MAX_WAIT_MS);

/** 全部文档共享一份原生清单，使用同一个截止时间。 */
function scheduleRecoverySnapshot() {
  if (isTauriRuntime()) saveLater('workspace');
}

/** 复用文件管理器的自动保存和冲突检测。单个文件失败时保留缓冲和快照，不影响其他文档。 */
async function savePendingFiles(saveTab, tabs) {
  if (!saveTab || !useConfigStore.getState().autoSave) return;
  const files = tabs.filter((tab) => tab.path && !useEditorStore.getState().externalFileConflicts.has(tab.path));
  const results = await Promise.allSettled(files.map((tab) => saveTab(tab.id)));
  if (results.some((result) => result.status === 'fulfilled' && result.value?.ok)) {
    await flushRecoverySnapshot();
  }
}

/**
 * 监听缓冲区和标签变化。窗口离开时先记录快照，再尝试写回已命名文件。
 * @param {Function} [saveTab] 受自动保存开关、版本及磁盘冲突保护的单标签保存操作。
 * @returns {Function} 解除本次监听的函数。重复启动或非原生环境返回空操作，不会解除先前的监听。
 */
export function startRecoveryTracking(saveTab) {
  if (!isTauriRuntime() || unsubscribeBuffer || unsubscribeStore) return () => {};
  unsubscribeBuffer = subscribeBuffer(scheduleRecoverySnapshot);
  unsubscribeStore = useEditorStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.tabRenderList !== previous.tabRenderList) {
      scheduleRecoverySnapshot();
    }
  });
  /** 失焦、隐藏和卸载可能连续发生，普通文件队列会在写入前复查是否仍有修改。 */
  const checkpoint = () => {
    void flushRecoverySnapshot().catch(console.error);
    void savePendingFiles(saveTab, dirtyDocuments(useEditorStore.getState())).catch(console.error);
  };
  /** 切到后台时立即收回编辑器尚未发布的最后一批输入。 */
  const handleVisibility = () => {
    if (document.visibilityState === 'hidden') checkpoint();
  };
  const stopConfig = useConfigStore.subscribe((state, previous) => {
    if (state.autoSave !== previous.autoSave) checkpoint();
  });
  window.addEventListener('blur', checkpoint);
  window.addEventListener('pagehide', checkpoint);
  document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    unsubscribeBuffer?.();
    unsubscribeStore?.();
    unsubscribeBuffer = null;
    unsubscribeStore = null;
    stopConfig();
    saveLater.cancel();
    discardedOnExit.clear();
    window.removeEventListener('blur', checkpoint);
    window.removeEventListener('pagehide', checkpoint);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

/**
 * 仅接续上次已开自动保存、当前仍在同一会话且基线未变的文档。多份候选无法判定先后，全部交给用户。
 * 未命名标签只恢复到原缓冲，不推断保存路径，也不抢占启动时的活动标签。
 */
function resumeAutoSavedTabs(candidates, saveTab) {
  if (!saveTab || !useConfigStore.getState().autoSave) return candidates;
  /** 同一磁盘路径的多个版本必须一起判断，未命名标签按各自标识区分。 */
  const keyOf = (draft) => draft.path ? explorerPathKey(draft.path) : draft.tabId;
  const counts = new Map();
  for (const draft of candidates) {
    const key = keyOf(draft);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const resumed = [];
  const review = candidates.filter((draft) => {
    if (draft.autoSave !== true || counts.get(keyOf(draft)) !== 1 ||
        (draft.path && draft.diskState !== 'unchanged')) return true;
    const state = useEditorStore.getState();
    const tab = state.tabs.find((item) => item.id === draft.tabId);
    if (!tab || tab.builtin || tab.image || tab.modified || settingsDocumentKind(tab.path) ||
        (tab.path || '') !== (draft.path || '') || state.externalFileConflicts.has(tab.path) ||
        (tab.content || '') !== (draft.diskContent || '') ||
        getBuffer(tab.id, tab.content || '') !== (tab.content || '')) return true;
    state.replaceTabContent(tab.id, { content: draft.content }, { modified: true });
    resumed.push(tab);
    return false;
  });
  if (resumed.length) {
    scheduleRecoverySnapshot();
    void savePendingFiles(saveTab, resumed).catch(console.error);
  }
  return review;
}

/**
 * 读取上一次恢复快照并核对磁盘内容。跳过已与磁盘一致的草稿，其余候选保留到用户完成确认。
 * @param {Function} [saveTab] 允许安全接续时使用的自动保存操作。省略时只读取候选。
 * @returns {Promise<object[]>} 需要人工处理的草稿，可读时附带磁盘正文供对比。
 */
export async function loadRecoveryCandidates(saveTab) {
  if (!isTauriRuntime()) return [];
  let candidates = [];
  discardedOnExit.clear();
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
    candidates = resumeAutoSavedTabs(candidates, saveTab);
  } finally {
    // 已进入人工核对的版本不再自动写回，即使下一次启动时磁盘碰巧恢复到旧基线。
    pendingDrafts = candidates.map(({ diskContent: _diskContent, diskState: _diskState, ...draft }) =>
      saveTab && draft.autoSave ? { ...draft, autoSave: false } : draft,
    );
    reviewLoading = false;
  }
  return candidates;
}

/** 对比页校订仅替换待确认副本，原生写入会重新计算正文摘要，不允许下次启动直接写回原文件。 */
export function updateRecoveryDraft(recoveryId, content) {
  const index = pendingDrafts.findIndex((draft) => draft.recoveryId === recoveryId);
  if (index < 0 || pendingDrafts[index].content === content) return;
  pendingDrafts = pendingDrafts.map((draft, i) =>
    i === index ? { ...draft, content, recoveryHash: '', autoSave: false } : draft,
  );
  scheduleRecoverySnapshot();
}

/**
 * 结束草稿确认并重新生成恢复快照。恢复后的未保存标签仍由正常快照流程保护。
 * @param {string|string[]} [recoveryId] 已处理的一个或多个草稿标识，省略时结束全部待确认项。
 */
export async function finishRecoveryReview(recoveryId) {
  const ids = new Set(Array.isArray(recoveryId) ? recoveryId : [recoveryId]);
  pendingDrafts = recoveryId == null ? [] : pendingDrafts.filter((draft) => !ids.has(draft.recoveryId));
  // 将剩余待确认的草稿和当前未保存标签合并后替换旧快照。
  await flushRecoverySnapshot();
}

/** 取消排队的常规快照并移除其中的当前编辑副本。仍有待确认的历史草稿时只保留这些草稿，否则清空快照。 */
export async function discardRecoverySnapshot() {
  if (!isTauriRuntime() || reviewLoading) return;
  const request = ++snapshotRequest;
  saveLater.cancel();
  for (const tab of dirtyDocuments(useEditorStore.getState())) {
    discardedOnExit.set(tab, getBuffer(tab.id, tab.content || ''));
  }
  await queueSnapshot(request, {
    schemaVersion: RECOVERY_SCHEMA_VERSION,
    updatedAt: Date.now(),
    activeTabId: null,
    tabs: pendingDrafts,
  });
}
