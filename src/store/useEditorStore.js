/** @file 协调编辑器标签、正文快照、文件冲突、视图模式和工作区布局。 */

import { create } from 'zustand';
import { forgetImageSession, renameImageSession } from '@/services/imageTabSessions';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';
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

// 热更新会替换操作函数。标签和分配给它们的序号必须一起保留，否则新图会与旧图共用标识。
const hotData = import.meta.hot?.data;
const tabCounters = hotData?.tabCounters ?? { untitled: 1, image: 1 };
if (hotData) hotData.tabCounters = tabCounters;
const pluginDocsTabId = 'mokidown:plugin-docs';
/** 设置页使用的固定标签标识，用于复用标签并维护分屏返回位置。 */
export const SETTINGS_TAB_ID = 'mokidown:settings';
/** 恢复标签的保留前缀，供标签栏识别恢复入口。 */
export const RECOVERY_TAB_PREFIX = 'mokidown:recovery:';

/** 优先保留已打开的真实路径，仅 Windows 盘符和共享路径合并大小写、分隔符差异。 */
function findDocumentByPath(tabs, path) {
  if (!path) return null;
  const exact = tabs.find((item) => item.path === path);
  if (exact) return exact;
  if (!/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path)) return null;
  const key = explorerPathKey(path);
  return tabs.find((item) => item.path && explorerPathKey(item.path) === key) ?? null;
}

/**
 * 查找与标签匹配且声明了默认模式或新建模式的自定义编辑器。
 * @param {Object|undefined} tab 要检查的标签。
 * @param {Array} [customEditors] 已注册的编辑器，默认读取当前插件贡献。
 * @returns {Object|null} 支持视图模式的自定义编辑器，未匹配时返回 null。
 */
function customEditorWithModes(tab, customEditors = usePluginContributions.getState().customEditors) {
  const editor = findCustomEditorForTab(tab, customEditors);
  return editor?.defaultMode || editor?.newFileMode ? editor : null;
}

/**
 * 解析活动标签的实际视图模式。适用自定义编辑器时，依次采用标签手动设置、新建模式、
 * 编辑器默认模式和全局模式。新建模式只在带有新建标记的标签上生效。
 * @param {Object} state 包含 tabs、activeTabId 和 viewMode 的编辑器状态。
 * @param {Array} [customEditors] 可显式传入当前已注册的自定义编辑器列表。
 * @returns {string} 实际生效的视图模式。
 */
export function getEditorViewMode(state, customEditors) {
  const tab = state.tabs.find((item) => item.id === state.activeTabId);
  if (tab?.localViewMode) return tab.localViewMode;
  const editor = customEditorWithModes(tab, customEditors);
  if (!editor) return state.viewMode;
  return tab.customViewMode ?? (tab.newlyCreated ? editor.newFileMode : null) ??
    editor.defaultMode ?? state.viewMode;
}

/**
 * 在 React 中订阅当前视图模式，同时跟踪活动标签和插件编辑器的变化。
 * @returns {string} 与 getEditorViewMode 解析规则一致的视图模式。
 */
export function useEditorViewMode() {
  const customEditors = usePluginContributions((state) => state.customEditors);
  return useEditorStore((state) => getEditorViewMode(state, customEditors));
}

/** 示例文档使用自己的工具栏开关，不继承或写回用户的布局偏好。 */
export function getMarkdownToolbarVisible(state) {
  const tab = state.tabs.find((item) => item.id === state.activeTabId);
  return tab?.tour && !tab.builtin ? !!tab.tour.toolbarVisible : state.toolbarVisible;
}

/**
 * 从标签快照提取界面渲染所需的轻量元数据，避免标签栏订阅正文。
 * @param {Object|null} tab 原始标签。
 * @returns {Object|null} 含标识、显示名称、修改状态等信息的对象，空输入返回 null。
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
    ...(tab.tour && { tour: tab.tour }),
    encoding: tab.encoding || 'UTF-8',
    lineEnding: tab.lineEnding || 'LF',
  };
}

/**
 * 创建编辑器状态及操作。tabs 保存文档基线，tabRenderList 保存界面元数据，
 * 实时正文存入 editorBuffer，避免每次输入都触发全局状态更新。
 * @param {Function} set Zustand 的状态更新函数。
 * @param {Function} get 读取最新状态的函数。
 * @returns {Object} 当前会话的初始状态及操作方法。
 */
const createEditorState = (set, get) => ({
      tabs: [],
      tabRenderList: [],
      activeTabId: null,
      newlyCreatedTabId: null,
      // 地址跟随网页内部跳转。只有编辑器主动导航时才递增版本，避免回执触发重复加载。
      webSplitUrl: null,
      webSplitRevision: 0,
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
      // 未拖动时跟随导航的文字宽度。标签临时变多只撑开侧栏，不覆盖用户选定的宽度。
      sidebarPreferredWidth: null,
      /**
       * 更新侧栏最小宽度。
       * @param {number} width 实测所需的像素宽度，向上取整且至少为 220。
       */
      setSidebarMinWidth: (width) =>
        set((s) => {
          if (!Number.isFinite(width)) return s;
          const minimum = Math.max(220, Math.ceil(width));
          const sidebarWidth = Math.max(minimum, s.sidebarPreferredWidth ?? 0);
          return s.sidebarMinWidth === minimum && s.sidebarWidth === sidebarWidth
            ? s
            : { sidebarMinWidth: minimum, sidebarWidth };
        }),
      /**
       * 设置侧栏宽度，限制在当前最小宽度和常规上限 640 像素之间。最小宽度高于上限时以最小宽度为准。
       * @param {number} width 目标像素宽度，非有限值按 280 处理。
       */
      setSidebarWidth: (width) =>
        set((s) => {
          const next = Number(width);
          const sidebarWidth = Math.max(s.sidebarMinWidth, Math.min(640, Number.isFinite(next) ? next : 280));
          return {
            sidebarWidth,
            sidebarPreferredWidth: sidebarWidth > s.sidebarMinWidth ? sidebarWidth : null,
            uiStateUpdatedAt: Date.now(),
          };
        }),
      knowledgeJump: null,
      /**
       * 请求在活动文档中定位代码块。纯编辑模式下先打开分屏，过渡期间若已切换标签则忽略本次请求。
       * @param {string} language 代码块语言标记。
       * @param {number} index 该语言的代码块序号，从 1 开始。
       */
      requestKnowledgeJump: (language, index) => {
        const { activeTabId, viewMode } = get();
        /** 导航到指定文档位置。 */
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
      imageToolbarVisible: true,
      splitRatio: 0.5,
      uiStateUpdatedAt: 0,
      cursorPosition: { lineNumber: 1, column: 1 },
      characterCount: 0,
      // 各文件的待处理冲突只在当前会话中保留。
      externalFileConflicts: new Map(),

      /**
       * 按文件路径登记外部变更冲突。同一路径的新事件会替换旧记录。
       * @param {{path:string}} conflict 含文件路径的冲突对象。
       */
      setExternalFileConflict: (conflict) =>
        set((state) => ({
          externalFileConflicts: new Map(state.externalFileConflicts).set(conflict.path, conflict),
        })),
      /**
       * 移除已处理的冲突。异步处理时可指定原对象，避免误删后来发生的冲突。
       * @param {string} path 文件路径。
       * @param {Object} [expected] 仅当当前记录与此对象引用相同时清除。
       */
      clearExternalFileConflict: (path, expected) => {
        const current = get().externalFileConflicts;
        if (!current.has(path) || (expected && current.get(path) !== expected)) return;
        const remaining = new Map(current);
        remaining.delete(path);
        set({ externalFileConflicts: remaining });
      },

      /**
       * 用调用方提供的快照打开本地文件。一般打开时复用同路径标签，文件重建时用新快照替换旧内容，
       * 将旧标签未保存的编辑保留为独立草稿，并重置该文件的撤销记录与冲突状态。
       * @param {{path:string,name:string,content?:string,encoding?:string,lineEnding?:string,image?:boolean}} file 已读取的文件信息。
       * @param {Object} [options] 标签替换与激活选项。
       * @param {string} [options.replaceComparisonId] 要替换的对比标签标识，只有该标签仍活跃时才自动切换。
       * @param {() => boolean} [options.activate] 在应用快照前检查是否应切换标签，返回 false 时在后台打开。
       * @param {boolean} [options.newlyCreated=false] 文件刚完成创建，按规范化路径检查同名旧标签。
       * @returns {boolean} 打开或复用成功时返回 true，指定的对比标签已不存在时返回 false。
       */
      openFile: (file, { replaceComparisonId, activate, newlyCreated = false } = {}) => {
        const { activeTabId } = get();
        const active = activate?.() !== false && (!replaceComparisonId || activeTabId === replaceComparisonId);
        if (active && activeTabId !== file.path) flushEditorBuffer(activeTabId);
        const { tabs, tabRenderList } = get();
        const replacement = tabs.find((tab) => tab.id === replaceComparisonId && tab.builtin === 'diff');
        if (replaceComparisonId && !replacement) return false;
        const existing = findDocumentByPath(tabs, file.path);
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
          // 已删除文件的缓冲区可能仍处于打开状态，复用标签前先把未保存的正文转成草稿。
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

      /**
       * 打开图片预览标签，来源地址和来源类型均相同的标签会被复用。
       * @param {string} source 图片地址或本地文件路径。
       * @param {string} name 标签显示名称。
       * @param {{file?:boolean}} [options] file 为 true 表示来源是文件路径。
       */
      openImageTab: (source, name, { file = false } = {}) => {
        const { tabs, tabRenderList, activeTabId } = get();
        const existing = tabs.find((tab) => tab.imageSource === source && tab.imageSourceIsFile === file);
        if (existing) {
          get().setActiveTab(existing.id);
          return;
        }
        flushEditorBuffer(activeTabId);
        const tab = {
          id: `mokidown:image:${tabCounters.image++}`,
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
        flushEditorBuffer(get().activeTabId);
        const { tabs, tabRenderList } = get();
        if (tabs.some((tab) => tab.id === id)) {
          const source = tabs.find((tab) => tab.id === sourceTabId);
          const ext = name.includes('.') ? name.split('.').pop() : source?.ext || '';
          /** 更新目标标签状态。 */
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

      /**
       * 打开或复用设置标签，并记录关闭设置时可返回的文档。
       * @param {{split?:boolean,tour?:object}} [options] 请求分屏时优先保留当前文档，没有可用文档时直接激活设置标签。
       */
      openSettingsTab: ({ split = false, tour = null } = {}) => {
        const { tabs, tabRenderList, activeTabId, settingsReturnTabId } = get();
        const tab = { id: SETTINGS_TAB_ID, name: 'Settings', builtin: 'settings', modified: false, ...(tour && { tour }) };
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
      /** 退出设置分屏，保留设置标签。 */
      closeSettingsSplit: () => set({ settingsSplit: false }),

      /**
       * 打开或激活唯一的插件开发文档标签。
       * @param {string} name 首次创建标签时使用的显示名称。
       */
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
       * 打开网页标签，地址无效时忽略。按页面当前完整地址复用标签，同一本机服务的不同路由可分别打开。
       * @param {string} url 待解析的网页地址。
       * @param {Object} [options] 打开选项。
       * @param {boolean} [options.activate=true] 传 false 时在后台打开，替换活动标签时仍会跟随新标签。
       * @param {string} [options.replaceTabId] 要替换的网页标签标识。
       * @param {boolean} [options.fromSplit=false] 从分屏移入标签栏时同时关闭原分屏。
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
        /** 替换当前文档数据。 */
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

      /**
       * 将网页移到右侧分屏并移除匹配的网页标签。本机回环地址按协议和端口匹配，
       * 即使主机名或路由不同，也会一并移除指向同一服务的标签。
       * @param {string} url 待解析的地址，无效时忽略。
       */
      openWebSplit: (url) => {
        const parsed = parsePreviewAddress(url);
        if (!parsed) return;
        const { tabs, tabRenderList, activeTabId, webSplitUrl, webSplitRevision = 0 } = get();
        const closing = new Set(
          tabs
            .filter(
              (tab) =>
                tab.builtin === 'web' && samePreview(tab.webLocation || tab.url, parsed.href),
            )
            .map((tab) => tab.id),
        );
        if (parsed.href === webSplitUrl && !closing.size) return;
        const remaining = tabs.filter((tab) => !closing.has(tab.id));
        set({
          webSplitUrl: parsed.href,
          webSplitRevision: parsed.href === webSplitUrl ? webSplitRevision : webSplitRevision + 1,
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

      /** 只接收当前分屏上报的实际地址，关闭或切换后丢弃旧页面的迟到回执。 */
      setWebSplitPage: (revision, url) => {
        const { webSplitUrl, webSplitRevision } = get();
        if (!webSplitUrl || revision !== webSplitRevision || url === webSplitUrl) return;
        const parsed = parsePreviewAddress(url);
        if (parsed && parsed.href !== webSplitUrl) set({ webSplitUrl: parsed.href });
      },

      /** 关闭网页分屏，独立网页标签保持不变。 */
      closeWebSplit: () => set({ webSplitUrl: null }),

      /**
       * 页面内部跳转后，用 webLocation 匹配已有标签并在重新挂载时恢复当前地址。
       * 保留编辑器请求的原始 url，避免回执触发再次加载。图标仅检查前 8 项，过滤无效地址并去重。
       * @param {string} tabId 网页标签标识。
       * @param {string} webLocation 页面跳转后的实际地址。
       * @param {string[]} urls 按优先级排列的图标地址，允许 HTTP、HTTPS 和图片 data URI。
       */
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
       * 创建未绑定磁盘路径的草稿。传入文件快照时保留其内容并标记为未保存，否则创建空白 Markdown 标签。
       * @param {{name?:string,content?:string,encoding?:string,lineEnding?:string}|null} [file=null] 用于恢复或保留旧编辑内容的快照。
       * @param {{activate?:boolean,tour?:boolean}} [options] 导览示例有独立视图，用户编辑前不作为未保存草稿。
       */
      createUntitledTab: (file = null, { activate = true, tour = false } = {}) => {
        if (activate) flushEditorBuffer(get().activeTabId);
        const { tabs } = get();
        const sequence = tabCounters.untitled++;
        const id = `untitled-${Date.now()}-${sequence}`;
        let index = 1;
        let name = untitledFileName();
        while (tabs.some((tab) => tab.name === name)) name = untitledFileName(++index);
        name = file?.name || name;
        const content = file?.content || '';
        // 从一篇示例切到另一篇时，会话恢复仍指向进入导览前的真实文档。
        const previousTour = tour && get().getActiveTab()?.tour;
        const newTab = {
          id,
          name,
          path: '',
          ext: file ? name.split('.').slice(1).pop() || '' : 'md',
          content,
          encoding: file?.encoding || 'UTF-8',
          lineEnding: file?.lineEnding || 'LF',
          modified: Boolean(file) && !tour,
          ...(tour && {
            tour: { returnTabId: previousTour ? previousTour.returnTabId : get().activeTabId },
            localViewMode: 'preview',
          }),
        };
        setBuffer(id, content);
        set({
          tabs: [...tabs, newTab],
          tabRenderList: [...get().tabRenderList, toTabMeta(newTab)],
          ...(activate && { activeTabId: id }),
        });
        return id;
      },

      /** 将接手后的演示笔记交还普通草稿，保留当前视图、实时缓冲和撤销记录。 */
      releaseTourTab: (tabId) => {
        const tab = get().tabs.find((item) => item.id === tabId);
        if (!tab?.tour || tab.path || tab.builtin) return;
        const modified = tab.modified || getBuffer(tabId, tab.content) !== tab.content;
        /** 正文与标签栏同时解除导览标记。 */
        const release = (item) => {
          if (item.id !== tabId) return item;
          const next = { ...item, modified };
          delete next.tour;
          return next;
        };
        set((state) => ({
          tabs: state.tabs.map(release),
          tabRenderList: state.tabRenderList.map(release),
        }));
      },

      /**
       * 同步调整文档快照和标签元数据的顺序，保留各自的标识与缓冲区。
       * @param {string} draggedId 拖动的标签。
       * @param {string} targetId 作为插入位置的目标标签。
       * @param {boolean} [after=false] 为 true 时插到目标之后，否则插在之前。
       */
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

      /**
       * 一次性合并恢复的标签。恢复期间已打开的同标识标签沿用原缓冲区，不能用磁盘快照覆盖最新输入。
       * 标识不同但路径重复时，跳过未修改的副本，有修改的副本去掉路径后作为草稿保留。
       * @param {Array} restoredTabs 已读入正文的会话标签快照。
       * @param {string|null} activeId 会话中原先激活的标签标识。
       * @param {Array|null} [initialTabs=null] 开始恢复时的 tabs 数组引用，用于检测恢复期间是否已有其他操作。
       */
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
          if (number) tabCounters.untitled = Math.max(tabCounters.untitled, Number(number) + 1);
        }
      },

      /**
       * 恢复未保存的正文，优先复用没有本地修改的原标签。已有编辑冲突时另建无路径草稿，避免覆盖磁盘原件。
       * @param {Object} draft 恢复记录，含正文 content、原始路径 path、磁盘状态 diskState 和可选的磁盘快照 diskContent。
       * @returns {string} 已激活的恢复标签标识。
       */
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
          // 新建恢复标签时，已有本地编辑、文件缺失或无法按文本读取都要求保存时重新选择路径。
          path: existing || ['missing', 'blocked'].includes(draft.diskState) ? '' : path,
          ext: (draft.name || '').split('.').pop() || 'md',
          // 草稿正文单独写入缓冲区。此处只记录磁盘基线，独立副本不继承原标签的基线。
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

      /**
       * 调整标签显示名称和扩展名，保持文件路径与缓冲区标识不变。
       * @param {string} tabId 目标标签标识。
       * @param {string} newName 新显示名称。
       */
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
       * 首次保存或文件移动后，将标签绑定到新路径。同步迁移视图状态、正文缓冲和撤销记录。
       * @param {string} tabId 原标签标识。
       * @param {string} path 文件的新路径，同时作为新的标签标识。
       * @param {string} name 包含扩展名的新文件名。
       * @param {{preserveConflict?: boolean}} [options] 原文件移动时冲突跟随路径，另存为时清理旧冲突。
       */
      updateTabPath: (tabId, path, name, { preserveConflict = false } = {}) => {
        // 磁盘操作进行期间仍可输入。趁旧标识有效，同步收回富文本编辑器尚未发布的尾段。
        flushEditorBuffer(tabId);
        const tab = get().tabs.find((item) => item.id === tabId);
        if (!tab) return;
        // 文件选择和实际写入之间，用户可能又打开了目标文件。先单独保留该标签中的编辑。
        const occupied = get().tabs.find(
          (item) => item.id !== tabId && item.path && explorerPathKey(item.path) === explorerPathKey(path),
        );
        if (occupied) {
          flushEditorBuffer(occupied.id);
          const draft = get().getTabByPath(occupied.path);
          if (draft?.modified) get().createUntitledTab(draft, { activate: false });
          get().closeTab(occupied.id);
        }
        renameDocumentViewState(tabId, path);
        renameBuffer(tabId, path);
        renameMarkdownUndo(tabId, path);
        if (tab.image) renameImageSession(tabId, path);
        const conflict = get().externalFileConflicts.get(tab.path);
        const conflicts = new Map(get().externalFileConflicts);
        conflicts.delete(tab.path);
        if (conflict && preserveConflict) {
          conflicts.set(path, { ...conflict, path, tabId: path });
        }
        /** 同步重命名后的标签信息。 */
        const rename = (item) => {
          if (item.id !== tabId) return item;
          const next = { ...item, id: path, path, name, ext: name.split('.').pop() || '' };
          delete next.tour;
          delete next.localViewMode;
          return next;
        };
        set((state) => ({
          tabs: state.tabs.map(rename),
          tabRenderList: state.tabRenderList.map(rename),
          ...(conflict && { externalFileConflicts: conflicts }),
          ...(state.settingsReturnTabId === tabId && { settingsReturnTabId: path }),
          activeTabId: state.activeTabId === tabId ? path : state.activeTabId,
        }));
      },

      /**
       * 更新状态栏显示的光标位置。
       * @param {{lineNumber:number,column:number}} pos 行列均从 1 开始。
       */
      setCursorPosition: (pos) => set({ cursorPosition: pos }),
      /**
       * 更新活动文档的字符统计。
       * @param {number} count 编辑器提供的字符数。
       */
      setCharacterCount: (count) => set({ characterCount: count }),

      /** 按标签标识 tabId 关闭单个标签，清理规则同 closeTabs。 */
      closeTab: (tabId) => get().closeTabs([tabId]),
      /**
       * 批量关闭标签，释放缓冲区、撤销记录和冲突状态，按需清理历史对比及分屏。
       * 此操作不会弹出保存提示，调用方应在关闭前处理未保存的内容。
       * @param {Iterable<string>} tabIds 要关闭的标签标识，重复或不存在的标识会被忽略。
       */
      closeTabs: (tabIds) => {
        const { tabs, tabRenderList, activeTabId, externalFileConflicts } = get();
        const requested = new Set(tabIds);
        const closing = tabs.filter((tab) => requested.has(tab.id));
        if (!closing.length) return;
        const conflicts = new Map(externalFileConflicts);
        for (const { id, path, content, image } of closing) {
          // 释放缓冲区前，用当前正文记录最后一份本地历史快照。
          if (image) forgetImageSession(id);
          else if (path && !/^[a-z][a-z\d+.-]*:\/\//i.test(path)) {
            historyCapture(path, getBuffer(id, content || '')).catch(() => {});
          }
          clearBuffer(id);
          clearMarkdownUndo(id);
          conflicts.delete(path);
        }
        const remaining = tabs.filter((tab) => !requested.has(tab.id));
        const diffTabs = closing.filter((tab) => tab.builtin === 'diff').map((tab) => tab.id);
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
        // 先发布新的活动标签，再清理已关闭的对比，避免留下能被延迟清理误删的新记录。
        if (diffTabs.length) useHistoryStore.getState().discardComparisons(diffTabs);
      },

      /**
       * 切换前同步写回当前编辑器的正文。过渡期间如果活动标签已变化，则忽略过期的切换请求。
       * @param {string} tabId 要激活的现有标签标识。
       * @param {{animate?:boolean}} [options] animate 为 true 时启用窗格过渡，对比页自行处理淡入。
       */
      setActiveTab: (tabId, { animate = false } = {}) => {
        const { activeTabId: from, tabRenderList } = get();
        const opensComparison = tabRenderList.some(
          (tab) => tab.id === tabId && tab.builtin === 'diff',
        );
        /** 切换到目标标签。 */
        const activate = () => {
          const { activeTabId, tabRenderList } = get();
          if (tabId === activeTabId) return false;
          if ((animate && activeTabId !== from) || !tabRenderList.some((tab) => tab.id === tabId))
            return false;
          flushEditorBuffer(activeTabId);
          set({ activeTabId: tabId, newlyCreatedTabId: null });
          return true;
        };
        // 对比页要等 Monaco 或 Milkdown 完成布局后再淡入，避免工作区过渡阻塞其动画帧。
        if (animate && !opensComparison) transitionEditorPane(activate);
        else activate();
      },

      /**
       * 同步修改文档快照和标签栏的未保存标记，实时正文仍由 editorBuffer 维护。
       * @param {string} tabId 目标标签标识。
       * @param {boolean} [modified=true] 是否有未保存的修改。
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
       * 应用外部文件变更或恢复快照，推进内容版本以通知编辑器刷新。
       * 传入字符串正文时重置撤销记录并写入缓冲区。标记为未保存时保留原正文基线。
       * @param {string} tabId 目标标签标识。
       * @param {Object} [patch] 要合并的正文、编码或换行符等字段。
       * @param {Object} [options] 标签状态选项。
       * @param {boolean} [options.modified=false] 新正文是否仍待保存。
       * @param {boolean} [options.activate=false] 是否同时切换到此标签。
       * @returns {boolean} 找到并更新标签时返回 true。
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

      /**
       * 按实际写入的正文更新标签基线，保留缓冲区里的后续输入，并据此判断是否仍有修改待保存。
       * 此处仅按标签标识匹配，异步保存的调用方需先确认回执仍属于当前文档。
       * @param {string} tabId 已保存的标签标识。
       * @param {string} [savedContent] 写入时的正文。异步保存时应显式传入，以便与当前缓冲区比较。
       * @param {string} [encoding] 读取或写入时确认的磁盘编码，未提供时保留原编码。
       */
      markTabSaved: (tabId, savedContent, encoding) => {
        if (!tabId) return;
        const liveContent = getBuffer(tabId, undefined);
        set((state) => {
          const tab = state.tabs.find((t) => t.id === tabId);
          const content = savedContent ?? liveContent ?? tab?.content;
          const modified = (liveContent ?? tab?.content) !== content;
          const metadata = { modified, ...(encoding && { encoding }) };
          return {
            tabs: state.tabs.map((t) =>
              t.id === tabId
                ? { ...t, content: typeof content === 'string' ? content : t.content, ...metadata }
                : t,
            ),
            tabRenderList: state.tabRenderList.map((t) =>
              t.id === tabId ? { ...t, ...metadata } : t,
            ),
          };
        });
      },

      /**
       * 读取已写入缓冲区的正文，缓冲区不存在时回退到标签快照。此操作不触发编辑器回写，
       * 需要包含尚未同步的输入时，应先调用 flushEditorBuffer(tabId)。
       * @param {string} tabId 标签标识。
       * @returns {string} 当前正文，未找到时返回空字符串。
       */
      getTabContent: (tabId) => {
        if (!tabId) return '';
        if (hasBuffer(tabId)) return getBuffer(tabId, '');
        return get().tabs.find((t) => t.id === tabId)?.content || '';
      },

      /**
       * 合并实时正文和标签栏的未保存标记，生成当前活动标签的快照。
       * @returns {Object|null} 活动标签，未激活文档时返回 null。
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

      /**
       * 按路径查找文档并合并实时正文与未保存标记，Windows 的路径别名复用原标签。
       * @param {string} path 待查找的非空文件路径。
       * @returns {Object|null} 匹配的标签快照，未找到时返回 null。
       */
      getTabByPath: (path) => {
        if (!path) return null;
        const tab = findDocumentByPath(get().tabs, path);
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

      /** 切换侧栏可见性并记录布局修改时间。 */
      toggleSidebar: () =>
        set((s) => ({
          sidebarVisible: !s.sidebarVisible,
          uiStateUpdatedAt: Date.now(),
        })),
      /**
       * 设置侧栏可见性。
       * @param {boolean} visible 是否显示侧栏。
       * @param {{updatedAt?:number}} [meta] 可选的布局修改时间，单位为毫秒。
       */
      setSidebarVisible: (visible, meta = {}) =>
        set({
          sidebarVisible: visible,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),
      /**
       * 选择侧栏面板，保持现有显隐状态。
       * @param {string} view 面板标识。
       * @param {{updatedAt?:number}} [meta] 可选的布局修改时间，单位为毫秒。
       */
      setSidebarView: (view, meta = {}) =>
        set({
          sidebarView: view,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),

      /**
       * 切换视图前写回正文并记录源码折叠状态。声明独立模式的插件编辑器只更新当前标签，
       * 其余文档共用全局视图模式。
       * @param {'edit'|'preview'|'split'} mode 源码、预览或分屏模式。
       * @param {{animate?:boolean,updatedAt?:number}} [meta] 是否使用窗格过渡，以及更新全局布局时采用的毫秒时间戳。
       */
      setViewMode: (mode, meta = {}) => {
        const state = get();
        const { activeTabId: from, tabs } = state;
        const previousMode = getEditorViewMode(state);
        if (mode === 'preview' && previousMode !== mode) {
          const tab = tabs.find(({ id }) => id === from);
          if (isMarkdownTab(tab)) void loadMilkdownEditor().catch(() => {});
        }
        /** 提交本次编辑状态调整。 */
        const apply = () => {
          const state = get();
          const { activeTabId } = state;
          const viewMode = getEditorViewMode(state);
          if (meta.animate && activeTabId !== from) return false;
          if (viewMode !== mode) {
            flushEditorBuffer(activeTabId);
            // 离开源码窗格前记录折叠状态。
            captureDocumentViewState(activeTabId, 'monaco');
          }
          const tab = state.tabs.find((item) => item.id === activeTabId);
          if (tab?.localViewMode || customEditorWithModes(tab)) {
            const field = tab.localViewMode ? 'localViewMode' : 'customViewMode';
            set((current) => ({
              tabs: current.tabs.map((item) =>
                item.id === activeTabId ? { ...item, [field]: mode } : item),
            }));
          } else {
            set({ viewMode: mode, uiStateUpdatedAt: meta.updatedAt ?? Date.now() });
          }
          return viewMode !== mode;
        };
        if (meta.animate) transitionEditorPane(apply);
        else apply();
      },
      /** 切换源码和预览，普通分屏保持原状。Markdown 对比页使用自己的模式，其他对比页忽略此操作。 */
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
      /** 在分屏和源码模式之间切换，从预览模式调用时进入分屏。 */
      toggleSplit: () => {
        const state = get();
        state.setViewMode(getEditorViewMode(state) === 'split' ? 'edit' : 'split', { animate: true });
      },

      /** 切换工具栏显隐并更新布局时间。 */
      toggleToolbar: () =>
        set((s) => {
          const tab = s.tabs.find((item) => item.id === s.activeTabId);
          if (!tab?.tour || tab.builtin)
            return { toolbarVisible: !s.toolbarVisible, uiStateUpdatedAt: Date.now() };
          const tour = { ...tab.tour, toolbarVisible: !tab.tour.toolbarVisible };
          /** 让工具栏和标签栏按钮读取同一个临时状态。 */
          const update = (item) => item.id === tab.id ? { ...item, tour } : item;
          return { tabs: s.tabs.map(update), tabRenderList: s.tabRenderList.map(update) };
        }),
      // 图片默认可直接标注，切换查看模式时不影响 Markdown 的工具栏偏好。
      /** 切换图片标签编辑工具栏的可见性。 */
      toggleImageToolbar: () =>
        set((s) => ({
          imageToolbarVisible: s.imageToolbarVisible === false,
          uiStateUpdatedAt: Date.now(),
        })),
      /** 按 open 的布尔值显示或隐藏薄涂图例。 */
      setNoteLegendOpen: (open) => set({ noteLegendOpen: Boolean(open) }),
      /** 切换薄涂图例的可见状态。 */
      toggleNoteLegend: () => set((s) => ({ noteLegendOpen: !s.noteLegendOpen })),
      /**
       * 调整分屏比例。
       * @param {number} value 分栏占比，限制在 0.15 到 0.85 之间。
       */
      setSplitRatio: (value) => set({ splitRatio: Math.max(0.15, Math.min(0.85, value)) }),
      /**
       * 设置工具栏显隐。
       * @param {boolean} v 是否显示工具栏。
       * @param {{updatedAt?:number}} [meta] 可选的布局修改时间，单位为毫秒。
       */
      setToolbarVisible: (v, meta = {}) =>
        set({
          toolbarVisible: v,
          uiStateUpdatedAt: meta.updatedAt ?? Date.now(),
        }),

      /**
       * 批量恢复侧栏、视图模式、分栏比例和工具栏状态。未提供的字段沿用当前状态。
       * @param {Object} [uiState] 保存的布局快照，宽度使用像素，分栏比例使用小数。
       * @param {{updatedAt?:number}} [meta] 来源布局的毫秒时间戳，省略时保留原有修改时间。
       */
      applyLayoutSnapshot: (uiState = {}, meta = {}) =>
        set((state) => {
          const minWidth = Number(uiState.sidebarMinWidth);
          const sidebarMinWidth = Number.isFinite(minWidth)
            ? Math.max(220, Math.ceil(minWidth))
            : state.sidebarMinWidth;
          const width = Number(uiState.sidebarWidth);
          const sidebarWidth = Math.max(
            sidebarMinWidth,
            Number.isFinite(width) ? Math.min(800, width) : state.sidebarWidth,
          );
          const changedWidth = Number.isFinite(width) && width !== state.sidebarWidth;
          const splitRatio = Number(uiState.splitRatio);
          return {
            sidebarVisible:
              typeof uiState.sidebarVisible === 'boolean'
                ? uiState.sidebarVisible
                : state.sidebarVisible,
            sidebarView: uiState.sidebarView || state.sidebarView,
            sidebarMinWidth,
            sidebarWidth,
            sidebarPreferredWidth: changedWidth
              ? (sidebarWidth > sidebarMinWidth ? sidebarWidth : null)
              : state.sidebarPreferredWidth,
            viewMode: uiState.viewMode || state.viewMode,
            splitRatio: Number.isFinite(splitRatio)
              ? Math.max(0.15, Math.min(0.85, splitRatio))
              : state.splitRatio,
            toolbarVisible:
              typeof uiState.toolbarVisible === 'boolean'
                ? uiState.toolbarVisible
                : state.toolbarVisible,
            imageToolbarVisible:
              typeof uiState.imageToolbarVisible === 'boolean'
                ? uiState.imageToolbarVisible
                : state.imageToolbarVisible,
            uiStateUpdatedAt: meta.updatedAt ?? state.uiStateUpdatedAt ?? Date.now(),
          };
        }),
    });

/** 编辑器共享状态。仅持久化界面布局，标签和正文由会话与恢复服务分别管理。 */
const useEditorStore = hotData?.editorStore ?? create(
  persist(
    createEditorState,
    {
      name: 'mokidown-editor',
      storage: createPreferenceStorage(),
      /** 仅保留允许持久化的工作区字段。 */
      partialize: (state) => ({
        sidebarVisible: state.sidebarVisible,
        sidebarView: state.sidebarView,
        sidebarWidth: state.sidebarWidth,
        sidebarPreferredWidth: state.sidebarPreferredWidth,
        viewMode: state.viewMode,
        toolbarVisible: state.toolbarVisible,
        imageToolbarVisible: state.imageToolbarVisible,
        splitRatio: state.splitRatio,
        uiStateUpdatedAt: state.uiStateUpdatedAt,
      }),
    },
  ),
);

if (hotData?.editorStore) {
  // 只刷新操作方法，保留现有文档和订阅关系。
  const fresh = createEditorState(useEditorStore.setState, useEditorStore.getState);
  useEditorStore.setState(Object.fromEntries(
    Object.entries(fresh).filter(([, value]) => typeof value === 'function'),
  ));
}
if (hotData) {
  // 这里已经原位更新操作方法。若继续向入口传播，Vite 会重载整个窗口，
  // 清空只保存在内存里的编辑缓冲，未命名标签也会因此丢失正文。
  hotData.editorStore = useEditorStore;
  import.meta.hot.accept();
}

export default useEditorStore;
