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

/** 为未保存文档创建恢复快照。 */
async function buildSnapshot() {
  const state = useEditorStore.getState();
  const metaById = new Map(state.tabRenderList.map((tab) => [tab.id, tab]));
  const dirtyTabs = state.tabs.filter((tab) => !tab.image && !settingsDocumentKind(tab.path) && (metaById.get(tab.id)?.modified ?? tab.modified));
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
  // 计算摘要期间可能发生保存、关闭或再次编辑。重新核对标签和缓冲，避免旧正文覆盖更新的快照。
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
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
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

/** 延后保存最新恢复状态。 */
function scheduleRecoverySnapshot() {
  if (!isTauriRuntime()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    flushRecoverySnapshot().catch((error) => {
      console.warn('[recovery] Failed to persist draft snapshot:', error);
    });
  }, RECOVERY_DEBOUNCE_MS);
}

/**
 * 监听编辑缓冲和标签状态变化，停止输入一秒后写入恢复快照，窗口失焦时立即尝试写入。
 * @returns {Function} 解除本次监听的函数。重复启动或非原生环境返回空操作，不会解除先前的监听。
 */
export function startRecoveryTracking() {
  if (!isTauriRuntime() || unsubscribeBuffer || unsubscribeStore) return () => {};
  unsubscribeBuffer = subscribeBuffer(scheduleRecoverySnapshot);
  unsubscribeStore = useEditorStore.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.tabRenderList !== previous.tabRenderList) {
      scheduleRecoverySnapshot();
    }
  });
  /** 失焦时及时保存恢复数据。 */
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

/**
 * 读取上一次恢复快照并核对磁盘内容。跳过已与磁盘一致的草稿，其余候选保留到用户完成确认。
 * @returns {Promise<object[]>} 未命名草稿直接返回，有路径的草稿附带磁盘状态。可读时还会带上磁盘正文供对比。
 */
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

/**
 * 结束草稿确认并重新生成恢复快照。恢复后的未保存标签仍由正常快照流程保护。
 * @param {string} [recoveryId] 指定已处理的草稿标识，省略时结束全部待确认项。
 */
export async function finishRecoveryReview(recoveryId) {
  pendingDrafts = recoveryId == null
    ? []
    : pendingDrafts.filter((draft) => draft.recoveryId !== recoveryId);
  // 将剩余待确认的草稿和当前未保存标签合并后替换旧快照。
  await flushRecoverySnapshot();
}

/** 取消排队的常规快照并移除其中的当前编辑副本。仍有待确认的历史草稿时只保留这些草稿，否则清空快照。 */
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
