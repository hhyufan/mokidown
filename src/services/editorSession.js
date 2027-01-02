import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';

import { readFileContent, startFileWatching, isSafUri } from '@utils/tauriApi';
import { prepareWorkspaceRenderer } from '@utils/editorRendererBoot';
import { rememberDiskBaseline } from './localFileGuard';
import {
  restoreDocumentViewStates,
  snapshotDocumentViewStates,
  subscribeDocumentViewState,
} from '@utils/documentViewState';

const STORAGE_KEY = 'mokidown-session';
const MAX_PARALLEL_READS = 4;
let restorePromise;
let restored = false;
let timer;

/** 读取标签和视图快照，兼容尚未迁移到独立会话存储的旧版本。 */
function readSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved?.version === 1 && Array.isArray(saved.tabs)) return saved;
    const legacy = JSON.parse(localStorage.getItem('mokidown-editor') || 'null')?.state;
    return Array.isArray(legacy?.tabs) ? { ...legacy, version: 1 } : null;
  } catch (error) {
    console.warn('[session] Could not read previous workspace:', error);
    return null;
  }
}
// 光标或布局变化可能覆盖旧版快照，必须在首次更新编辑器状态前读取。
const savedAtBoot = readSession();

/** 普通文件以当前磁盘内容为准，旧版本留下的未保存草稿优先保留。 */
async function loadTab(tab) {
  if (!tab || typeof tab.id !== 'string' || typeof tab.name !== 'string') return null;

  if (!tab.path) return { ...tab, content: tab.content || '', modified: !!tab.modified };
  if (tab.image) return { ...tab, content: '', modified: false };
  try {
    const disk = await readFileContent(tab.path);
    if (!disk?.success) return tab.modified && typeof tab.content === 'string' ? tab : null;
    rememberDiskBaseline(tab.path, disk.content || '', disk);
    if (window.__TAURI_INTERNALS__ && !isSafUri(tab.path)) {
      void startFileWatching(tab.path).catch((error) =>
        console.warn('[session] Could not watch restored file:', error),
      );
    }
    const legacyDraft = tab.modified && typeof tab.content === 'string';
    return {
      ...tab,
      content: legacyDraft ? tab.content : disk.content || '',
      encoding: disk.encoding || tab.encoding,
      lineEnding: disk.line_ending || tab.lineEnding,
      modified: !!legacyDraft,
    };
  } catch (error) {
    console.warn('[session] Could not reopen file:', tab.path, error);
    return null;
  }
}

/**
 * 启动入口、命令行文件打开和草稿恢复共享同一个任务，避免重复读取或覆盖新标签。
 * 先恢复视图状态，再并行预加载活动渲染器和读取各文件，最后按原顺序提交标签。
 */
export function restoreEditorSession() {
  if (!restorePromise) {
    restorePromise = (async () => {
      if (useConfigStore.getState().restoreLastSession === false) return;
      if (!savedAtBoot) return;
      restoreDocumentViewStates(savedAtBoot.views);
      const { tabs: initialTabs, viewMode } = useEditorStore.getState();
      const activeIndex = savedAtBoot.tabs.findIndex((tab) => tab?.id === savedAtBoot.activeTabId);
      const active = savedAtBoot.tabs[activeIndex];
      const activeRead = activeIndex >= 0 ? loadTab(active) : null;
      void prepareWorkspaceRenderer(active, viewMode, savedAtBoot.settingsActive, activeRead)
        .catch((error) => console.warn('[session] Could not preload the active renderer:', error));
      const tabs = new Array(savedAtBoot.tabs.length);
      // 首个任务优先读取活动文件，完成后与其他任务共享队列，避免长期闲置一个读取名额。
      // 按原下标保存结果，全部读完再一次性恢复标签和选中状态。
      const pending = savedAtBoot.tabs.keys();
      await Promise.all(
        Array.from({ length: Math.min(MAX_PARALLEL_READS, tabs.length) }, async (_, worker) => {
          if (worker === 0 && activeIndex >= 0) tabs[activeIndex] = await activeRead;
          for (const index of pending) {
            if (index === activeIndex) continue;
            tabs[index] = await loadTab(savedAtBoot.tabs[index]);
          }
        }),
      );
      useEditorStore
        .getState()
        .restoreSessionTabs(tabs.filter(Boolean), savedAtBoot.activeTabId, initialTabs);
      if (savedAtBoot.settingsOpen) {
        // 上次选中的文件可能已删除，也可能已有启动参数指定的文件抢先打开。
        const { activeTabId } = useEditorStore.getState();
        useEditorStore.getState().openSettingsTab();
        if (!savedAtBoot.settingsActive && activeTabId) {
          useEditorStore.getState().setActiveTab(activeTabId);
        }
      }
    })().finally(() => {
      restored = true;
    });
  }
  return restorePromise;
}

/** 只持久化标签元信息和各视图的位置，正文草稿由恢复服务单独管理。 */
export function flushEditorSession() {
  clearTimeout(timer);
  timer = undefined;
  // 恢复期间的临时空工作区不能覆盖上次会话。
  if (!restored) return;
  const { tabs, activeTabId: current } = useEditorStore.getState();
  // 未接手的演示文档不参与会话恢复，仍记录进入导览前的活动标签。
  const files = tabs.filter((tab) =>
    !tab.builtin && !tab.imageSource && (!tab.tour || tab.modified || tab.path));
  const activeTabId = files.some((tab) => tab.id === current)
    ? current
    : tabs.find((tab) => tab.id === current)?.tour?.returnTabId ?? current;
  const snapshot = {
    version: 1,
    activeTabId: files.some((tab) => tab.id === activeTabId)
      ? activeTabId
      : (files.at(-1)?.id ?? null),
    tabs: files.map(({ id, name, path, ext, image, encoding, lineEnding, externalFileId }) => ({
      id,
      name,
      path,
      ext,
      image,
      encoding,
      lineEnding,
      externalFileId,
    })),
    views: snapshotDocumentViewStates(files.map((tab) => tab.id)),
    settingsOpen: tabs.some((tab) => tab.builtin === 'settings' && !tab.tour),
    settingsActive: tabs.some((tab) => tab.builtin === 'settings' && tab.id === activeTabId),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch (error) {
    console.warn('[session] Could not save workspace:', error);
  }
}

/** 将连续的视图变化合并到下一次会话快照。已有待执行任务时保留原定时间，避免长时间滚动推迟写入。 */
export function scheduleEditorSession() {
  // 连续滚动时仍按固定间隔保存，避免每次更新都推迟写入。
  if (!restored || timer !== undefined) return;
  timer = setTimeout(flushEditorSession, 700);
}

/** 标签结构和活动项变化时立即保存，视图变化合并写入，离开页面时补写最后一次状态。 */
export function startEditorSessionTracking() {
  const unsubscribeStore = useEditorStore.subscribe((state, previous) => {
    if (state.tabRenderList !== previous.tabRenderList) {
      const metadataChanged =
        state.tabRenderList.length !== previous.tabRenderList.length ||
        state.tabRenderList.some((tab, index) =>
          ['id', 'name', 'path', 'externalFileId'].some(
            (key) => tab[key] !== previous.tabRenderList[index]?.[key],
          ),
        );
      if (metadataChanged) {
        flushEditorSession();
        return;
      }
      // 代演写入会在同一轮内恢复为干净基线，延迟取快照只会保留用户接手后的草稿。
      if (state.tabs.some((tab) => tab.tour && tab.modified)) scheduleEditorSession();
    }
    if (state.activeTabId !== previous.activeTabId) flushEditorSession();
  });
  const unsubscribeViews = subscribeDocumentViewState(scheduleEditorSession);
  /** 页面隐藏时同步编辑会话状态。 */
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flushEditorSession();
  };
  window.addEventListener('pagehide', flushEditorSession);
  window.addEventListener('blur', flushEditorSession);
  document.addEventListener('visibilitychange', onVisibility);
  flushEditorSession();
  return () => {
    flushEditorSession();
    unsubscribeStore();
    unsubscribeViews();
    window.removeEventListener('pagehide', flushEditorSession);
    window.removeEventListener('blur', flushEditorSession);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
