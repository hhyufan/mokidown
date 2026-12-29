/**
 * ?????????????
 *
 * ???????????????????????????????????????????
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  setBuffer,
  getBuffer,
  hasBuffer,
  clearBuffer,
  renameBuffer,
  flushEditorBuffer,
} from '@utils/editorBuffer';
import { clearMarkdownUndo, renameMarkdownUndo } from '@utils/markdownUndo';
import { historyCapture } from '@utils/tauriApi';
import { captureDocumentViewState, renameDocumentViewState } from '@utils/documentViewState';
import { transitionEditorPane } from '@utils/editorPaneTransition';
import { untitledFileName } from '@utils/untitledFileName';
import { parsePreviewAddress, samePreview } from '@utils/previewAddress';
import { explorerPathKey } from '@utils/pathUtils';
import useHistoryStore, { comparisonForTab, isMarkdownComparison } from './useHistoryStore';
import usePluginContributions, { findCustomEditorForTab } from './usePluginContributions';
import { isMarkdownTab, loadMilkdownEditor } from '@utils/editorRendererBoot';

let untitledCounter = 1;
let imageTabCounter = 1;
const pluginDocsTabId = 'mokidown:plugin-docs';
export const SETTINGS_TAB_ID = 'mokidown:settings';
export const RECOVERY_TAB_PREFIX = 'mokidown:recovery:';

function customEditorWithModes(tab, customEditors = usePluginContributions.getState().customEditors) {
  const editor = findCustomEditorForTab(tab, customEditors);
  return editor?.defaultMode || editor?.newFileMode ? editor : null;
}

export function getEditorViewMode(state, customEditors) {
  const tab = state.tabs.find((item) => item.id === state.activeTabId);
  const editor = customEditorWithModes(tab, customEditors);
  if (!editor) return state.viewMode;
  return tab.customViewMode ?? (tab.newlyCreated ? editor.newFileMode : null) ??
    editor.defaultMode ?? state.viewMode;
}

export function useEditorViewMode() {
  const customEditors = usePluginContributions((state) => state.customEditors);
  return useEditorStore((state) => getEditorViewMode(state, customEditors));
}

/**
 * 编辑器主 store。
 *
 * 拆分保存中的“标签持久化快照”和“用于 UI 渲染的 tab 元信息”，并把
 * 高频编辑内容外置到 `editorBuffer`，从而避免输入过程中反复触发全局渲染。
 */
/**
 * ?????? UI ?????????????
 */
function toTabMeta(tab) {
  if (!tab) return null;
  return {
    id: tab.id,
    name: tab.name,
    path: tab.path,
    ext: tab.ext,
    image: tab.image,
    imageSource: tab.imageSource,
    imageSourceIsFile: tab.imageSourceIsFile,
    builtin: tab.builtin,
    url: tab.url,
    webLocation: tab.webLocation,
    favicon: tab.favicon,
    faviconUrls: tab.faviconUrls,
    modified: !!tab.modified,
    encoding: tab.encoding || 'UTF-8',
    lineEnding: tab.lineEnding || 'LF',
  };
}

const createEditorState = (set, get) => ({
      tabs: [],
      tabRenderList: [],
      activeTabId: null,
      newlyCreatedTabId: null,
      // 右侧分屏打开的网页地址；null 表示没有网页分屏。
      webSplitUrl: null,
      noteLegendOpen: false,
      settingsSplit: false,
      settingsReturnTabId: null,
      // 每当代码层主动替换标签内容时递增。
      // MonacoEditor 订阅这个版本号刷新 model，避免直接订阅内容对象引发
      // 过于频繁的快照比较与 React `getSnapshot` 警告。
      tabsRevision: 0,
      sidebarVisible: true,
      sidebarView: 'explorer',
      sidebarWidth: 280,
      sidebarMinWidth: 220,
      setSidebarMinWidth: (width) =>
        set((s) => {
          const minimum = Math.max(220, Math.ceil(width));
          return s.sidebarMinWidth === minimum ? s : { sidebarMinWidth: minimum };
        }),
      setSidebarWidth: (width) =>
        set((s) => {
          const next = Number(width);
          return {
            sidebarWidth: Math.max(
              s.sidebarMinWidth,
              Math.min(Math.max(640, s.sidebarMinWidth), Number.isFinite(next) ? next : 280),
            ),
          };
        }),
      knowledgeJump: null,
      requestKnowledgeJump: (language, index) => {
        const { activeTabId, viewMode } = get();
        const jump = () => {
          const state = get();
          if (state.activeTabId !== activeTabId) return false;
          const split = state.viewMode === 'edit';
          set({
            knowledgeJump: { tabId: activeTabId, language, index, nonce: Date.now() },
            viewMode: split ? 'split' : state.viewMode,
          });
          return split;
        };
        if (viewMode === 'edit') transitionEditorPane(jump);
        else jump();
      },
      viewMode: 'edit',
      toolbarVisible: false,
      splitRatio: 0.5,
      uiStateUpdatedAt: 0,
      cursorPosition: { lineNumber: 1, column: 1 },
      characterCount: 0,
      // Runtime-only. Each tab can have its own unresolved disk change.
      externalFileConflicts: new Map(),

      setExternalFileConflict: (conflict) =>
        set((state) => ({
          externalFileConflicts: new Map(state.externalFileConflicts).set(conflict.path, conflict),
        })),
      clearExternalFileConflict: (path, expected) => {
        const current = get().externalFileConflicts;
        if (!current.has(path) || (expected && current.get(path) !== expected)) return;
        const remaining = new Map(current);
        remaining.delete(path);
        set({ externalFileConflicts: remaining });
      },

      /**
       * 打开本地文件。
       *
       * `tabs` 保留持久化内容快照，`tabRenderList` 只保留渲染所需轻量元数据；
       * 真正的实时编辑内容交给 `editorBuffer` 托管。
       */
      openFile: (file, { replaceComparisonId, activate, newlyCreated = false } = {}) => {
        const { activeTabId } = get();
        const active = activate?.() !== false && (!replaceComparisonId || activeTabId === replaceComparisonId);
        if (active && activeTabId !== file.path) flushEditorBuffer(activeTabId);
        const { tabs, tabRenderList } = get();
        const replacement = tabs.find((tab) => tab.id === replaceComparisonId && tab.builtin === 'diff');
        if (replaceComparisonId && !replacement) return false;
        const existing = tabs.find((tab) => tab.path === file.path || (
          newlyCreated && tab.path && explorerPathKey(tab.path) === explorerPathKey(file.path)
        ));
        if (existing && !newlyCreated) {
          set({
            ...(replacement ? {
              tabs: tabs.filter((tab) => tab.id !== replaceComparisonId),
              tabRenderList: tabRenderList.filter((tab) => tab.id !== replaceComparisonId),
            } : {}),
            ...(active ? { activeTabId: existing.id, newlyCreatedTabId: null } : {}),
          });
          return true;
        }
        if (existing) {
          // A deleted file can still have an open buffer. Preserve any unsaved edits
          // in a draft before binding this tab to the newly created file.
          flushEditorBuffer(existing.id);
          const draft = get().getTabByPath(existing.path);
          if (draft?.modified) get().createUntitledTab(draft, { activate: false });
        }
        const current = get();
        const revision = Math.max(current.tabsRevision, existing?.contentRevision ?? 0) + 1;
        const newTab = {
          id: existing?.id ?? file.path,
          name: file.name,
          path: file.path,
          ext: file.name.split('.').pop() || '',
          ...(file.image && { image: true }),
          content: file.content || '',
          encoding: file.encoding || 'UTF-8',
          lineEnding: file.lineEnding || 'LF',
          modified: false,
          ...(newlyCreated && { contentRevision: revision, newlyCreated: true }),
        };
        const replaceId = existing?.id ?? replacement?.id;
        const conflicts = newlyCreated ? new Map(current.externalFileConflicts) : null;
        if (newlyCreated) {
          clearMarkdownUndo(newTab.id);
          conflicts.delete(file.path);
          if (existing) conflicts.delete(existing.path);
        }
        setBuffer(newTab.id, newTab.content);
        set({
          tabs: replaceId
            ? current.tabs.map((tab) => tab.id === replaceId ? newTab : tab)
            : [...current.tabs, newTab],
          tabRenderList: replaceId
            ? current.tabRenderList.map((tab) => tab.id === replaceId ? toTabMeta(newTab) : tab)
            : [...current.tabRenderList, toTabMeta(newTab)],
          ...(newlyCreated && { tabsRevision: revision, externalFileConflicts: conflicts }),
          ...(active ? { activeTabId: newTab.id, newlyCreatedTabId: newlyCreated ? newTab.id : null } : {}),
        });
        return true;
      },

      openImageTab: (source, name, { file = false } = {}) => {
        const { tabs, tabRenderList, activeTabId } = get();
        const existing = tabs.find((tab) => tab.imageSource === source && tab.imageSourceIsFile === file);
        if (existing) {
          get().setActiveTab(existing.id);
          return;
        }
        flushEditorBuffer(activeTabId);
        const tab = {
          id: `mokidown:image:${imageTabCounter++}`,
          name,
          path: null,
          ext: name.split('.').pop() || '',
          image: true,
          imageSource: source,
          imageSourceIsFile: file,
          content: '',
          modified: false,
        };
        set({
          tabs: [...tabs, tab],
          tabRenderList: [...tabRenderList, toTabMeta(tab)],
          activeTabId: tab.id,
        });
      },

      /**
       * 为一次历史对比创建独立标签页，避免对比覆盖当前文件标签。
       *
       * @param {{ id: string, name: string, sourceTabId: string }} comparison 对比标签信息。
       */
      openComparisonTab: ({ id, name, sourceTabId }) => {
        const { tabs, tabRenderList, activeTabId } = get();
        flushEditorBuffer(activeTabId);
        if (tabs.some((tab) => tab.id === id)) {
          const source = tabs.find((tab) => tab.id === sourceTabId);
          const ext = name.includes('.') ? name.split('.').pop() : source?.ext || '';
          const update = (list) => list.map((tab) => (tab.id === id ? { ...tab, name, ext } : tab));
          set({
            tabs: update(tabs),
            tabRenderList: update(tabRenderList),
            activeTabId: id,
          });
          return;
        }
        const source = tabs.find((tab) => tab.id === sourceTabId);
        const tab = {
          id,
          name,
          path: null,
          ext: name.includes('.') ? name.split('.').pop() : source?.ext || '',
          builtin: 'diff',
          modified: false,
        };
        set({
          tabs: [...tabs, tab],
          tabRenderList: [...tabRenderList, toTabMeta(tab)],
          activeTabId: id,
        });
      },

      openSettingsTab: ({ split = false } = {}) => {
        const { tabs, tabRenderList, activeTabId, settingsReturnTabId } = get();
        const tab = { id: SETTINGS_TAB_ID, name: 'Settings', builtin: 'settings', modified: false };
        const existing = tabs.some(({ id }) => id === tab.id);
        const activeDocument = tabs.find((entry) => entry.id === activeTabId && !entry.builtin);
        const otherDocument =
          activeDocument ||
          tabs.find((entry) => entry.id === settingsReturnTabId && !entry.builtin) ||
          tabs.findLast((entry) => !entry.builtin);
        if (activeTabId) flushEditorBuffer(activeTabId);
        set({
          ...(existing
            ? {}
            : { tabs: [...tabs, tab], tabRenderList: [...tabRenderList, toTabMeta(tab)] }),
          activeTabId: split && otherDocument ? otherDocument.id : tab.id,
          settingsReturnTabId: otherDocument?.id ?? null,
          settingsSplit: Boolean(split && otherDocument),
        });
      },
      closeSettingsSplit: () => set({ settingsSplit: false }),

      openPluginDocs: (name) => {
        const { tabs, tabRenderList, activeTabId } = get();
        if (activeTabId === pluginDocsTabId) return;
        flushEditorBuffer(activeTabId);
        if (tabs.some((tab) => tab.id === pluginDocsTabId)) {
          set({ activeTabId: pluginDocsTabId });
          return;
        }
        const tab = {
          id: pluginDocsTabId,
          name,
          ext: 'html',
          builtin: 'pluginDocs',
          modified: false,
        };
        set({
          tabs: [...tabs, tab],
          tabRenderList: [...tabRenderList, toTabMeta(tab)],
          activeTabId: tab.id,
        });
      },

      /**
       * 打开网页链接：activate 为 false 时只建标签、不切换。
       *
       * @param {string} url 网页地址。
       * @param {{ activate?: boolean, replaceTabId?: string, fromSplit?: boolean }} [options] 打开选项。
       * @returns {void}
       */
      openWebTab: (url, options = {}) => {
        const { activate = true, replaceTabId, fromSplit = false } = options;
        const parsed = parsePreviewAddress(url);
        if (!parsed) return;
        const { tabs, tabRenderList, activeTabId, webSplitUrl } = get();
        const existing = tabs.find(
          (tab) => tab.builtin === 'web' && (tab.webLocation || tab.url) === parsed.href,
        );
        const replacing = tabs.find((tab) => tab.builtin === 'web' && tab.id === replaceTabId);
        const id = existing?.id || replacing?.id || `web:${crypto.randomUUID()}`;
        if (activate && activeTabId !== id) flushEditorBuffer(activeTabId);
        const tab = {
          id,
          name: parsed.hostname || parsed.href,
          url: parsed.href,
          ext: 'html',
          builtin: 'web',
          modified: false,
        };
        const replace = (list, entry) => {
          if (existing)
            return replacing && replacing.id !== id
              ? list.filter((item) => item.id !== replacing.id)
              : list;
          return replacing ? list.map((item) => (item.id === id ? entry : item)) : [...list, entry];
        };
        set({
          tabs: replace(tabs, tab),
          tabRenderList: replace(tabRenderList, toTabMeta(tab)),
          ...(activate || (replacing && replacing.id === activeTabId) ? { activeTabId: id } : {}),
          ...(fromSplit || samePreview(webSplitUrl, parsed.href) ? { webSplitUrl: null } : {}),
        });
      },

      openWebSplit: (url) => {
        const parsed = parsePreviewAddress(url);
        if (!parsed) return;
        const { tabs, tabRenderList, activeTabId } = get();
        const closing = new Set(
          tabs
            .filter(
              (tab) =>
                tab.builtin === 'web' && samePreview(tab.webLocation || tab.url, parsed.href),
            )
            .map((tab) => tab.id),
        );
        const remaining = tabs.filter((tab) => !closing.has(tab.id));
        set({
          webSplitUrl: parsed.href,
          ...(closing.size
            ? {
                tabs: remaining,
                tabRenderList: tabRenderList.filter((tab) => !closing.has(tab.id)),
                activeTabId: closing.has(activeTabId)
                  ? (remaining.at(-1)?.id ?? null)
                  : activeTabId,
              }
            : {}),
        });
      },

      closeWebSplit: () => set({ webSplitUrl: null }),

      setWebTabPage: (tabId, webLocation, urls) => {
        const { tabs, tabRenderList } = get();
        const tab = tabs.find((entry) => entry.id === tabId && entry.builtin === 'web');
        if (!tab) return;
        const faviconUrls = [
          ...new Set(
            urls.slice(0, 8).filter(
              (url) =>
                typeof url === 'string' &&
                url.length < 16384 &&
                /^(https?:\/\/|data:image\/)/i.test(url),
            ),
          ),
        ];
        if (
          webLocation === tab.webLocation &&
          faviconUrls.length === tab.faviconUrls?.length &&
          faviconUrls.every((url, index) => url === tab.faviconUrls[index])
        )
          return;
        set({
          tabs: tabs.map((entry) =>
            entry.id === tabId ? { ...entry, webLocation, faviconUrls } : entry,
          ),
          tabRenderList: tabRenderList.map((entry) =>
            entry.id === tabId ? { ...entry, webLocation, faviconUrls } : entry,
          ),
        });
      },

      /**
       * 创建未命名标签，初始内容只落在内存缓冲中，等待首次保存拿到真实路径。
       */
      createUntitledTab: (file = null, { activate = true } = {}) => {
        if (activate) flushEditorBuffer(get().activeTabId);
        const { tabs } = get();
        const sequence = untitledCounter++;
        const id = `untitled-${Date.now()}-${sequence}`;
        let index = 1;
        let name = untitledFileName();
        while (tabs.some((tab) => tab.name === name)) name = untitledFileName(++index);
        name = file?.name || name;
        const content = file?.content || '';
        const newTab = {
          id,
          name,
          path: '',
          ext: file ? name.split('.').slice(1).pop() || '' : 'md',
          content,
          encoding: file?.encoding || 'UTF-8',
          lineEnding: file?.lineEnding || 'LF',
          modified: Boolean(file),
        };
        setBuffer(id, content);
        set({
          tabs: [...tabs, newTab],
          tabRenderList: [...get().tabRenderList, toTabMeta(newTab)],
          ...(activate && { activeTabId: id }),
        });
      },

      /** Reorder both document snapshots and tab metadata without changing identity or buffers. */
      reorderTabs: (draggedId, targetId, after = false) => {
        const state = get();
        if (
          draggedId === targetId ||
          !state.tabs.some((tab) => tab.id === draggedId) ||
          !state.tabs.some((tab) => tab.id === targetId)
        )
          return;
        const order = state.tabRenderList.map((tab) => tab.id).filter((id) => id !== draggedId);
        order.splice(order.indexOf(targetId) + (after ? 1 : 0), 0, draggedId);
        if (order.every((id, index) => state.tabRenderList[index].id === id)) return;
        const tabsById = new Map(state.tabs.map((tab) => [tab.id, tab]));
        const metaById = new Map(state.tabRenderList.map((tab) => [tab.id, tab]));
        set({
          tabs: order.map((id) => tabsById.get(id)),
          tabRenderList: order.map((id) => metaById.get(id)),
        });
      },

      /** Restore a session in one update; files opened meanwhile retain priority. */
      restoreSessionTabs: (restoredTabs, activeId, initialTabs = null) => {
        const current = get();
        const tabsToKeep = current.tabs === initialTabs ? [] : current.tabs;
        const existing = new Map(tabsToKeep.map((tab) => [tab.id, tab]));
        const paths = new Set(tabsToKeep.map((tab) => tab.path).filter(Boolean));
        const unique = new Map();
        for (const tab of restoredTabs) {
          if (existing.has(tab.id)) continue;
          const duplicate = tab.path && paths.has(tab.path);
          if (duplicate && !tab.modified) continue;
          if (tab.path) paths.add(tab.path);
          unique.set(tab.id, {
            ...tab,
            path: duplicate ? '' : tab.path,
            ext: tab.ext || tab.name.split('.').pop() || 'md',
          });
        }
        for (const tab of tabsToKeep) unique.set(tab.id, tab);
        const tabs = [...unique.values()];
        for (const tab of tabs) if (!existing.has(tab.id)) setBuffer(tab.id, tab.content || '');
        set({
          tabs,
          tabRenderList: tabs.map(toTabMeta),
          activeTabId:
            (tabsToKeep.length && current.activeTabId) ||
            (unique.has(activeId) ? activeId : tabs[0]?.id || null),
          tabsRevision: current.tabsRevision + 1,
        });
        for (const tab of tabs) {
          const number = /^Untitled-(\d+)(?:\.md)?$/.exec(tab.name)?.[1];
          if (number) untitledCounter = Math.max(untitledCounter, Number(number) + 1);
        }
      },

      /** Restore a draft as a dirty tab without writing over its original disk file. */
      restoreRecoveredTab: (draft) => {
        flushEditorBuffer(get().activeTabId);
        const { tabs, tabRenderList } = get();
        const baseId = draft.tabId || draft.path || `recovered-${Date.now()}`;
        const path = draft.path || '';
        const existing = tabs.find((tab) =>
          path ? tab.path === path : tab.id === baseId && !tab.path,
        );
        const content = draft.content || '';
        const metadata = {
          encoding: draft.encoding || existing?.encoding || 'UTF-8',
          lineEnding: draft.lineEnding || existing?.lineEnding || 'LF',
        };
        if (
          existing &&
          !existing.modified &&
          getBuffer(existing.id, existing.content) === existing.content
        ) {
          get().replaceTabContent(
            existing.id,
            { ...metadata, content },
            { modified: true, activate: true },
          );
          return existing.id;
        }
        const id = tabs.some((tab) => tab.id === baseId)
          ? `recovered-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          : baseId;
        const recovered = {
          id,
          name: draft.name || 'Recovered.md',
          // A second dirty copy must have its own editor and Save As target.
          path: existing || ['missing', 'blocked'].includes(draft.diskState) ? '' : path,
          ext: (draft.name || '').split('.').pop() || 'md',
          content: existing ? '' : draft.diskContent || '',
          ...metadata,
          modified: true,
        };
        setBuffer(id, content);
        set({
          tabs: [...tabs, recovered],
          tabRenderList: [...tabRenderList, toTabMeta(recovered)],
          activeTabId: id,
          tabsRevision: get().tabsRevision + 1,
        });
        return id;
      },

      /** ????????????????????? */
      renameTab: (tabId, newName) => {
        set((state) => ({
          tabs: state.tabs.map((t) =>
            t.id === tabId ? { ...t, name: newName, ext: newName.split('.').pop() || t.ext } : t,
          ),
          tabRenderList: state.tabRenderList.map((t) =>
            t.id === tabId ? { ...t, name: newName, ext: newName.split('.').pop() || t.ext } : t,
          ),
        }));
      },

      /**
       * 为标签绑定真实路径。
       *
       * 常用于未命名标签首次保存或外部云文档“认领”为本地文件后，顺带把
       * `editorBuffer` 的键也从旧 tabId 迁移到新路径。
       */
      updateTabPath: (tabId, path, name) => {
        renameDocumentViewState(tabId, path);
        renameBuffer(tabId, path);
        renameMarkdownUndo(tabId, path);
        const oldPath = get().tabs.find((tab) => tab.id === tabId)?.path;
        get().clearExternalFileConflict(oldPath);
        set((state) => ({
          tabs: state.tabs.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  id: path,
                  path,
                  name,
                  ext: name.split('.').pop() || '',
                }
              : t,
          ),
          tabRenderList: state.tabRenderList.map((t) =>
            t.id === tabId
              ? {
                  ...t,
                  id: path,
                  path,
                  name,
                  ext: name.split('.').pop() || '',
                }
              : t,
          ),
          activeTabId: state.activeTabId === tabId ? path : state.activeTabId,
        }));
      },

      /** ??????????????? */
      setCursorPosition: (pos) => set({ cursorPosition: pos }),
      /** ?????????????? */
      setCharacterCount: (count) => set({ characterCount: count }),

      /** ??????????????????????? */
      closeTab: (tabId) => get().closeTabs([tabId]),
      closeTabs: (tabIds) => {
        const { tabs, tabRenderList, activeTabId, externalFileConflicts } = get();
        const requested = new Set(tabIds);
        const closing = tabs.filter((tab) => requested.has(tab.id));
        if (!closing.length) return;
        const conflicts = new Map(externalFileConflicts);
        for (const { id, path, content } of closing) {
          // Take the final history snapshot before releasing the document buffer.
          if (path && !/^[a-z][a-z\d+.-]*:\/\//i.test(path)) {
            historyCapture(path, getBuffer(id, content || '')).catch(() => {});
          }
          clearBuffer(id);
          clearMarkdownUndo(id);
          conflicts.delete(path);
        }
        const remaining = tabs.filter((tab) => !requested.has(tab.id));
        const diffTabs = closing.filter((tab) => tab.builtin === 'diff').map((tab) => tab.id);
        if (diffTabs.length) {
          // 动态引入，避免 editor / history 两个 store 的静态循环依赖。
          void import('@store/useHistoryStore').then(({ default: history }) => {
            history.getState().discardComparisons(diffTabs);
          });
        }
        // 关闭最后一个网页标签时同步收起网页分屏，否则分屏用的原生网页视图会留在原地。
        const closedWebTab = closing.some((tab) => tab.builtin === 'web');
        const remainingWebTab = remaining.some((tab) => tab.builtin === 'web');
        set({
          tabs: remaining,
          tabRenderList: tabRenderList.filter((tab) => !requested.has(tab.id)),
          activeTabId: requested.has(activeTabId) ? (remaining.at(-1)?.id ?? null) : activeTabId,
          externalFileConflicts: conflicts,
          ...(closedWebTab && !remainingWebTab ? { webSplitUrl: null } : {}),
          ...(requested.has(SETTINGS_TAB_ID)
            ? { settingsSplit: false, settingsReturnTabId: null }
            : {}),
        });
      },

      /** ??????????? */
      setActiveTab: (tabId, { animate = false } = {}) => {
        const { activeTabId: from, tabRenderList } = get();
        const opensComparison = tabRenderList.some(
          (tab) => tab.id === tabId && tab.builtin === 'diff',
        );
        const activate = () => {
          const { activeTabId, tabRenderList } = get();
          if (tabId === activeTabId) return false;
          if ((animate && activeTabId !== from) || !tabRenderList.some((tab) => tab.id === tabId))
            return false;
          flushEditorBuffer(activeTabId);
          set({ activeTabId: tabId, newlyCreatedTabId: null });
          return true;
        };
        // Comparisons fade in once Monaco or Milkdown is ready. They can need live
        // layout and animation frames, so don't hold them behind a workspace snapshot.
        if (animate && !opensComparison) transitionEditorPane(activate);
        else activate();
      },

      /**
       * 只更新标签脏状态，不直接改写内容本身。
       *
       * 编辑流程通常在“保存后第一次输入”时调用它；实时正文仍保存在
       * `editorBuffer` 中，等到持久化成功后再回写到 `tabs`。
       */
      markTabDirty: (tabId, modified = true) => {
        if (!tabId) return;
        const tab = get().tabRenderList.find((t) => t.id === tabId);
        if (!tab || tab.modified === modified) return;
        set((state) => ({
          // 两处都要同步 modified，避免冲突检测读到过期脏状态。
          tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, modified } : t)),
          tabRenderList: state.tabRenderList.map((t) => (t.id === tabId ? { ...t, modified } : t)),
        }));
      },

      /**
       * 用外部内容快照替换指定标签的持久化内容。
       *
       * 常用于文件监听器回写、远端同步落盘等场景；如果 patch 中包含文本，
       * 会先同步更新 `editorBuffer`，再推进 `tabsRevision` 通知编辑器刷新。
       */
      replaceTabContent: (tabId, patch = {}, { modified = false, activate = false } = {}) => {
        const tab = get().tabs.find((item) => item.id === tabId);
        if (!tab) return false;
        const next = {
          ...tab,
          ...patch,
          modified,
          contentRevision: (tab.contentRevision ?? 0) + 1,
        };
        if (typeof patch.content === 'string') {
          clearMarkdownUndo(tabId);
          setBuffer(tabId, patch.content);
          if (modified) next.content = tab.content;
        }
        set((state) => ({
          tabs: state.tabs.map((item) => (item.id === tabId ? next : item)),
          tabRenderList: state.tabRenderList.map((item) =>
            item.id === tabId ? { ...item, ...toTabMeta(next) } : item,
          ),
          tabsRevision: state.tabsRevision + 1,
          ...(activate ? { activeTabId: tabId } : {}),
        }));
        return true;
      },

      /** ????? `fileId` ????????? */

      /**
       * 保存实际落盘的快照；保存期间的新输入继续保持未保存状态。
       */
      markTabSaved: (tabId, savedContent) => {
        if (!tabId) return;
        const liveContent = getBuffer(tabId, undefined);
        set((state) => {
          const tab = state.tabs.find((t) => t.id === tabId);
          const content = savedContent ?? liveContent ?? tab?.content;
          const modified = (liveContent ?? tab?.content) !== content;
          return {
            tabs: state.tabs.map((t) =>
              t.id === tabId
                ? { ...t, content: typeof content === 'string' ? content : t.content, modified }
                : t,
            ),
            tabRenderList: state.tabRenderList.map((t) =>
              t.id === tabId ? { ...t, modified } : t,
            ),
          };
        });
      },

      /** ???????????????????????? */
      getTabContent: (tabId) => {
        if (!tabId) return '';
        if (hasBuffer(tabId)) return getBuffer(tabId, '');
        return get().tabs.find((t) => t.id === tabId)?.content || '';
      },

      /**
       * 获取当前激活标签的“实时视图”。
       *
       * 返回值会优先合并缓冲区中的最新正文与 `tabRenderList` 中的脏状态。
       */
      getActiveTab: () => {
        const { tabs, activeTabId } = get();
        const tab = tabs.find((t) => t.id === activeTabId) || null;
        if (!tab) return null;
        const meta = get().tabRenderList.find((t) => t.id === activeTabId);
        const buffered = hasBuffer(tab.id) ? getBuffer(tab.id, tab.content) : tab.content;
        return {
          ...tab,
          content: buffered,
          modified: meta?.modified ?? tab.modified,
        };
      },

      /** ?????????????????????? */
      getTabByPath: (path) => {
        if (!path) return null;
        const tab = get().tabs.find((t) => t.path === path) || null;
        if (!tab) return null;
        const meta = get().tabRenderList.find((t) => t.id === tab.id || t.path === path);
        // 优先读取实时编辑缓冲区，避免使用落后于编辑器的持久化内容。
        const buffered = hasBuffer(tab.id) ? getBuffer(tab.id, tab.content) : tab.content;
        return {
          ...tab,
          content: buffered,
          modified: meta?.modified ?? tab.modified,
        };
      },

      /** ????? `fileId` ?????????? */

      /** ??????????? UI ?????? */
      toggleSidebar: () =>
        set((s) => ({
          sidebarVisible: !s.sidebarVisible,
          uiStateUpdatedAt: Date.now(),
        })),
      /** ???????????? */
      setSidebarVisible: (visible, meta = {}) =>
        set({
          sidebarVisible: visible,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),
      setSidebarView: (view, meta = {}) =>
        set({
          sidebarView: view,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),

      /** ?????????? */
      setViewMode: (mode, meta = {}) => {
        const state = get();
        const { activeTabId: from, tabs } = state;
        const previousMode = getEditorViewMode(state);
        if (mode === 'preview' && previousMode !== mode) {
          const tab = tabs.find(({ id }) => id === from);
          if (isMarkdownTab(tab)) void loadMilkdownEditor().catch(() => {});
        }
        const apply = () => {
          const state = get();
          const { activeTabId } = state;
          const viewMode = getEditorViewMode(state);
          if (meta.animate && activeTabId !== from) return false;
          if (viewMode !== mode) {
            flushEditorBuffer(activeTabId);
            // Capture folding before switching away from the source pane.
            captureDocumentViewState(activeTabId, 'monaco');
          }
          const tab = state.tabs.find((item) => item.id === activeTabId);
          if (customEditorWithModes(tab)) {
            set((current) => ({
              tabs: current.tabs.map((item) =>
                item.id === activeTabId ? { ...item, customViewMode: mode } : item),
            }));
          } else {
            set({ viewMode: mode, uiStateUpdatedAt: meta.updatedAt ?? Date.now() });
          }
          return viewMode !== mode;
        };
        if (meta.animate) transitionEditorPane(apply);
        else apply();
      },
      toggleEditPreview: () => {
        const state = get();
        const { activeTabId, tabRenderList, setViewMode } = state;
        const viewMode = getEditorViewMode(state);
        const comparison = useHistoryStore.getState();
        const diff = comparisonForTab(comparison, activeTabId);
        if (diff) {
          if (
            isMarkdownComparison(
              tabRenderList.find((tab) => tab.id === activeTabId),
              diff,
            )
          )
            comparison.toggleViewMode(activeTabId);
        } else if (viewMode !== 'split') {
          setViewMode(viewMode === 'edit' ? 'preview' : 'edit', { animate: true });
        }
      },
      /** ????????????????? */
      toggleSplit: () => {
        const state = get();
        state.setViewMode(getEditorViewMode(state) === 'split' ? 'edit' : 'split', { animate: true });
      },

      toggleToolbar: () =>
        set((s) => ({
          toolbarVisible: !s.toolbarVisible,
          uiStateUpdatedAt: Date.now(),
        })),
      setNoteLegendOpen: (open) => set({ noteLegendOpen: Boolean(open) }),
      toggleNoteLegend: () => set((s) => ({ noteLegendOpen: !s.noteLegendOpen })),
      setSplitRatio: (value) => set({ splitRatio: Math.max(0.15, Math.min(0.85, value)) }),
      setToolbarVisible: (v, meta = {}) =>
        set({
          toolbarVisible: v,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),

      applyLayoutSnapshot: (uiState = {}, meta = {}) =>
        set((state) => {
          const minWidth = Number(uiState.sidebarMinWidth);
          const sidebarMinWidth = Number.isFinite(minWidth)
            ? Math.max(220, Math.ceil(minWidth))
            : state.sidebarMinWidth;
          const width = Number(uiState.sidebarWidth);
          const splitRatio = Number(uiState.splitRatio);
          return {
            sidebarVisible:
              typeof uiState.sidebarVisible === 'boolean'
                ? uiState.sidebarVisible
                : state.sidebarVisible,
            sidebarView: uiState.sidebarView || state.sidebarView,
            sidebarMinWidth,
            sidebarWidth: Number.isFinite(width)
              ? Math.max(sidebarMinWidth, Math.min(800, width))
              : state.sidebarWidth,
            viewMode: uiState.viewMode || state.viewMode,
            splitRatio: Number.isFinite(splitRatio)
              ? Math.max(0.15, Math.min(0.85, splitRatio))
              : state.splitRatio,
            toolbarVisible:
              typeof uiState.toolbarVisible === 'boolean'
                ? uiState.toolbarVisible
                : state.toolbarVisible,
            uiStateUpdatedAt: meta.updatedAt ?? state.uiStateUpdatedAt ?? Date.now(),
          };
        }),
    });

// A lazy editor can import a timestamped Vite URL while the tab bar is still
// subscribed to the earlier module. Keep one live store across both imports.
const hotData = import.meta.hot?.data;
const useEditorStore = hotData?.editorStore ?? create(
  persist(
    createEditorState,
    {
      name: 'mokidown-editor',
      partialize: (state) => ({
        sidebarVisible: state.sidebarVisible,
        sidebarView: state.sidebarView,
        sidebarWidth: state.sidebarWidth,
        viewMode: state.viewMode,
        toolbarVisible: state.toolbarVisible,
        splitRatio: state.splitRatio,
        uiStateUpdatedAt: state.uiStateUpdatedAt,
      }),
    },
  ),
);

if (hotData?.editorStore) {
  // Refresh action implementations without replacing documents or subscriptions.
  const fresh = createEditorState(useEditorStore.setState, useEditorStore.getState);
  useEditorStore.setState(Object.fromEntries(
    Object.entries(fresh).filter(([, value]) => typeof value === 'function'),
  ));
}
if (hotData) hotData.editorStore = useEditorStore;

export default useEditorStore;
