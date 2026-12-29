/**
 * @file 应用入口模块。
 *
 * 该文件负责组装主界面框架、全局快捷键、窗口关闭保护、拖拽投放以及
 * 各类顶层浮层的懒加载入口，是桌面端与 Web 容器共同使用的根级协调层。
 */
import { lazy, Suspense, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { listen } from '@tauri-apps/api/event';
import {
  appWindow,
  getCliArgs,
  onFileChanged,
  onOpenPaths,
  historyCapture,
  isSafUri,
  isWebPath,
  startFileWatching,
} from '@utils/tauriApi';
import { isImeComposing } from '@utils/keyboard';
import { beginWindowDrag, isWindowDragExcluded } from '@utils/windowDrag';
import { rememberDiskBaseline } from '@/services/localFileGuard';
import { receiveReaderDocument } from '@/services/readerWindows';
import { installReaderFileDrag } from '@/services/readerFileDrag';
import { invoke } from '@utils/tauriInvoke';
import { loadSettingsDocuments } from '@/services/settingsDocuments';
import {
  createFileChangeObserver,
  restoreExternalDisk,
  setLocalFileComposing,
} from '@/services/localFileOperations';
import useThemeStore from '@store/useThemeStore';
import useEditorStore, { RECOVERY_TAB_PREFIX } from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import { flushEditorBuffer, getBuffer } from '@utils/editorBuffer';

import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import useLspStore from '@store/useLspStore';
import ExtensionHost from '@components/overlays/ExtensionHost';
import { useFileManager } from '@hooks/useFileManager';
import { useWorkspaceDirectory } from '@hooks/useWorkspaceDirectory';
import { hideMovedExplorerEntry } from '@/services/workspaceFiles';
import { useResponsiveLayout } from '@hooks/useResponsiveLayout';
import { useViewportInsets } from '@hooks/useViewportInsets';
import { useBackgroundImage } from '@hooks/useBackgroundImage';
import { useBackgroundSurfaces } from '@hooks/useBackgroundSurfaces';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import { hasWorkspaceBackground, selectBackgroundTransparency } from '@utils/workspaceBackground';
import { disableNativeContextMenu } from '@utils/nativeContextMenu';
import { createFullscreenController } from '@utils/windowFullscreen';

import {
  restoreEditorSession,
  startEditorSessionTracking,
  flushEditorSession,
} from '@/services/editorSession';
import {
  discardRecoverySnapshot,
  finishRecoveryReview,
  flushRecoverySnapshot,
  loadRecoveryCandidates,
  startRecoveryTracking,
} from '@/services/recoveryService';
import Sidebar from '@layout/sidebar/Sidebar';
import TitleBar from '@layout/title-bar/TitleBar';
import TabBar from '@layout/tab-bar/TabBar';
import EditorContent from '@layout/content/EditorContent';
import Footer from '@layout/footer/Footer';
import { selectWorkspaceLayout } from '@layout/workspace/workspaceLayouts';
import OutputConsole from '@components/editor/OutputConsole';
import { handleScriptShortcut } from '@/services/scriptRunner';
import { useHotkeys } from '@hooks/useHotkeys';
import { handleEditingShortcut, runTextFieldShortcut } from '@utils/basicEditingShortcuts';
import { HOTKEY_COMMAND_EVENT } from '@utils/hotkeyCommands';
import { isCapturingShortcut } from '@/configs/hotkeys';
import ExternalFileConflictNotice from '@components/overlays/ExternalFileConflictNotice';
import TaskList from '@components/overlays/TaskList';
import VersionList from '@components/overlays/VersionList';
import CrtBoot from '@components/overlays/CrtBoot';
import RuntimeErrorBoundary from '@components/overlays/RuntimeErrorBoundary';
import useNotificationStore from '@store/useNotificationStore';
import { captureActiveEditorSnapshot, captureActiveQuickSnapshot } from '@utils/snapshotCapture';

import '@styles/App.scss';

/**
 * 应用根组件。
 *
 * 负责串起主题与认证初始化、目录恢复、全局快捷键、窗口关闭保护、
 * Tauri/浏览器双通道拖拽投放，以及所有顶层浮层的懒加载挂载。
 */
// 顶层浮层默认都不会在首屏出现，因此统一使用懒加载，避免把较重的依赖
// 提前打进入口包。
// ConflictDialog owns a second Monaco entry point (the diff editor). Gate it
// behind the same complete runtime bootstrap as the main editor so a restored
// conflict cannot race localization, token providers or theme registration.

const UnsavedChangesModal = lazy(() => import('@components/overlays/UnsavedChangesModal'));
const FileDropConflict = lazy(() => import('@components/overlays/FileDropConflict'));

const ASSOCIATED_MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mdwn', 'mkd', 'mkdn']);
const fullscreenController = createFullscreenController(appWindow);

/**
 * 判断命令行参数里的路径是否应当被当作 Markdown 关联文件打开。
 *
 * @param {string} path 待判断的文件路径。
 * @returns {boolean} 是否属于支持的 Markdown 关联文件。
 */
function isAssociatedMarkdownPath(path) {
  const ext = String(path || '')
    .split(/[\\/]/)
    .pop()
    ?.split('.')
    .pop()
    ?.toLowerCase();
  return ASSOCIATED_MARKDOWN_EXTENSIONS.has(ext);
}

/**
 * 根应用组件。
 *
 * 统一协调主题、认证、目录恢复、窗口事件、拖拽投放和全局弹窗状态，
 * 并渲染编辑器主布局与顶层模态层。
 */
function App({ skipCliArgs = false, onStartupReady }) {
  useEffect(() => {
    window.__mokiRuntimeLogs?.ready();
  }, []);
  useEffect(() => disableNativeContextMenu(), []);
  const { t } = useTranslation();
  const toggleSidebar = useEditorStore((s) => s.toggleSidebar);
  const setSidebarVisible = useEditorStore((s) => s.setSidebarVisible);
  const sidebarVisible = useEditorStore((s) => s.sidebarVisible);
  const toggleEditPreview = useEditorStore((s) => s.toggleEditPreview);
  const closeTabs = useEditorStore((s) => s.closeTabs);
  const tabs = useEditorStore((s) => s.tabRenderList);
  const activeTabId = useEditorStore((s) => s.activeTabId);

  const autoSave = useConfigStore((s) => s.autoSave);

  const backgroundConfigured = useConfigStore(hasWorkspaceBackground);
  const backgroundTransparency = useConfigStore(selectBackgroundTransparency);
  const theme = useThemeStore((s) => s.theme);
  const indentRainbowEnabled = useConfigStore((s) => s.indentRainbowEnabled);
  const indentRainbowStyle = useConfigStore((s) => s.indentRainbowStyle);
  useEffect(() => {
    document.documentElement.dataset.indentRainbow = indentRainbowEnabled
      ? indentRainbowStyle || 'surface'
      : 'off';
  }, [indentRainbowEnabled, indentRainbowStyle]);
  const { url: backgroundUrl, error: backgroundError } = useBackgroundImage();
  const hasBackground = Boolean(backgroundUrl);
  useBackgroundSurfaces({
    enabled: hasBackground,
    imageUrl: backgroundUrl,
    opacity: (100 - getBackgroundTransparency(backgroundTransparency, theme)) / 100,
  });

  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  const [unsavedPromptOpen, setUnsavedPromptOpen] = useState(false);
  const [unsavedPromptSaving, setUnsavedPromptSaving] = useState(false);
  const [pendingCloseTabIds, setPendingCloseTabIds] = useState(null);
  const savedCloseTabIds = useRef(new Map());
  const [recoveryDrafts, setRecoveryDrafts] = useState([]);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const openedRecoveryOnStartup = useRef(false);
  const [settingsReady, setSettingsReady] = useState(false);
  const [directoryReady, setDirectoryReady] = useState(false);
  const [cliReady, setCliReady] = useState(skipCliArgs || !window.__TAURI_INTERNALS__);
  const externalConflict = useEditorStore((s) => {
    const path = s.tabRenderList.find((tab) => tab.id === s.activeTabId)?.path;
    return s.externalFileConflicts.get(path);
  });
  const [selectedUnsavedTabIds, setSelectedUnsavedTabIds] = useState([]);
  const [fileDrop, setFileDrop] = useState(null);
  const [dropConflict, setDropConflict] = useState(null);
  const transferQueue = useRef(Promise.resolve());
  // Native handover emits only after the real editor window is shown.
  const [crtBoot, setCrtBoot] = useState(false);
  const finishWorkspaceEntry = useCallback(() => setCrtBoot(false), []);
  useEffect(() => {
    if (skipCliArgs || !window.__TAURI_INTERNALS__) return undefined;
    let disposed = false;
    const subscription = listen('moki:workspace-enter', () => {
      if (!disposed && useConfigStore.getState().startupAnimation !== false) setCrtBoot(true);
    });
    return () => {
      disposed = true;
      subscription.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [skipCliArgs]);
  const lastDragPositionRef = useRef(null);
  const allowWindowCloseRef = useRef(false);
  const cliArgsOpenedRef = useRef(false);
  const viewport = useResponsiveLayout();
  const { isMobileLayout, isAndroid } = viewport;
  const WorkspaceLayout = selectWorkspaceLayout(viewport);
  useWorkspaceDirectory(isAndroid);
  const isDesktopWindow = !isMobileLayout && !isAndroid;
  useViewportInsets();
  const {
    saveCurrentFile,
    saveTab,
    saveAsDialog,
    openFileDialog,
    openFileFromPath,
    loadFilesOnly,
    openDroppedPathsInEditor,
    moveDroppedPathsToExplorer,
    openDroppedBrowserFiles,
  } = useFileManager();
  // 应用级快捷键的匹配入口：键位来自注册表，可在「设置 → 快捷键」中改绑。
  const { matchAction: matchHotkey } = useHotkeys();
  const unsavedTabs = useMemo(
    () => (autoSave ? [] : tabs.filter((tab) => tab.modified)),
    [autoSave, tabs],
  );
  const promptedUnsavedTabs = useMemo(
    () =>
      pendingCloseTabIds
        ? tabs.filter(
            (tab) =>
              pendingCloseTabIds.includes(tab.id) && tab.modified && (!autoSave || !tab.path),
          )
        : unsavedTabs,
    [autoSave, pendingCloseTabIds, tabs, unsavedTabs],
  );

  /**
   * 打开未保存变更确认弹窗，并预选当前待处理标签。
   *
   * @param {Array<object>} [pendingTabs=unsavedTabs] 需要参与关闭确认的未保存标签集合。
   * @param {string[]|null} [tabIds=null] 待关闭标签；null 表示关闭窗口。
   */
  const openUnsavedClosePrompt = useCallback(
    (pendingTabs = unsavedTabs, tabIds = null) => {
      savedCloseTabIds.current.clear();
      setSelectedUnsavedTabIds(pendingTabs.map((tab) => tab.id));
      setPendingCloseTabIds(tabIds);
      setUnsavedPromptOpen(true);
    },
    [unsavedTabs],
  );

  /**
   * 请求关闭标签；关闭自动保存时，脏标签必须先由用户确认。
   *
   * @param {string[]} tabIds 目标标签 id。
   */
  const requestTabsClose = useCallback(
    (tabIds) => {
      const editor = useEditorStore.getState();
      if (tabIds.includes(editor.activeTabId)) flushEditorBuffer(editor.activeTabId);
      const targets = useEditorStore
        .getState()
        .tabRenderList.filter((item) => tabIds.includes(item.id));
      if (!targets.length) return;
      if (targets.length === 1 && targets[0].builtin === 'diff' && targets[0].id === editor.activeTabId) {
        const history = useHistoryStore.getState();
        const comparison = history.comparisons[targets[0].id];
        if (comparison) {
          history.closeComparison(comparison, openFileFromPath);
          return;
        }
      }
      const dirty = targets.filter((tab) => tab.modified && (!autoSave || !tab.path));
      if (dirty.length) {
        openUnsavedClosePrompt(
          dirty,
          targets.map(({ id }) => id),
        );
        return;
      }
      closeTabs(targets.map(({ id }) => id));
    },
    [autoSave, closeTabs, openFileFromPath, openUnsavedClosePrompt],
  );
  const requestTabClose = useCallback((tabId) => requestTabsClose([tabId]), [requestTabsClose]);
  const openSettings = useCallback(() => useEditorStore.getState().openSettingsTab(), []);

  useEffect(() => {
    useLspStore.getState().refresh();
    let cancelled = false;
    void loadSettingsDocuments().finally(() => {
      if (!cancelled) setSettingsReady(true);
    });
    const directory = useFileStore.getState().currentDir;
    if (useEditorStore.getState().sidebarVisible && directory) {
      void loadFilesOnly(directory).finally(() => {
        if (!cancelled) setDirectoryReady(true);
      });
      return () => { cancelled = true; };
    }
    setDirectoryReady(true);
    const idle = window.requestIdleCallback || ((callback) => setTimeout(callback, 1));
    const task = idle(() => {
      const directory = useFileStore.getState().currentDir;
      if (directory) loadFilesOnly(directory);
    });
    return () => (window.cancelIdleCallback || clearTimeout)(task);
  }, [loadFilesOnly]);

  useEffect(() => {
    if (isAndroid) return undefined;
    let composing = null;
    const compositionStart = (event) => {
      composing = event.target;
      setLocalFileComposing(composing);
    };
    const compositionEnd = (event) => {
      if (event.target !== composing) return;
      composing = null;
      setLocalFileComposing(false);
    };
    document.addEventListener('compositionstart', compositionStart, true);
    document.addEventListener('compositionend', compositionEnd, true);
    document.addEventListener('focusout', compositionEnd, true);
    const observer = createFileChangeObserver({
      isComposing: () => Boolean(composing?.isConnected),
    });
    const checkFile = (tab) => {
      const path = tab?.image || tab?.builtin ? null : tab?.path;
      if (path && !/^[a-z][a-z\d+.-]*:\/\//i.test(path)) observer({ path });
    };
    const checkOpenFiles = () => {
      if (!window.__TAURI_INTERNALS__ || document.hidden) return;
      const { tabs, activeTabId } = useEditorStore.getState();
      checkFile(tabs.find((tab) => tab.id === activeTabId));
      for (const tab of tabs) if (tab.id !== activeTabId) checkFile(tab);
    };
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (window.__TAURI_INTERNALS__ && state.activeTabId !== previous.activeTabId)
        checkFile(state.tabs.find((tab) => tab.id === state.activeTabId));
    });
    window.addEventListener('focus', checkOpenFiles);
    document.addEventListener('visibilitychange', checkOpenFiles);
    const unlisten = onFileChanged(observer).catch((error) => {
      console.warn('[App] Failed to subscribe to file changes:', error);
      return () => {};
    });
    return () => {
      observer.dispose();
      unsubscribe();
      window.removeEventListener('focus', checkOpenFiles);
      document.removeEventListener('visibilitychange', checkOpenFiles);
      setLocalFileComposing(false);
      document.removeEventListener('compositionstart', compositionStart, true);
      document.removeEventListener('compositionend', compositionEnd, true);
      document.removeEventListener('focusout', compositionEnd, true);
      unlisten.then((fn) => fn()).catch(console.error);
    };
  }, [isAndroid]);

  // 每隔 1 分钟对正在编辑的本地文档做一次快照：即使自动保存未触发
  // （例如持续输入没有停顿），时间线也能保持稳定粒度。内容未变时自动跳过。
  useEffect(() => {
    if (isAndroid) return undefined;
    const timer = setInterval(() => {
      const { activeTabId, tabs } = useEditorStore.getState();
      const tab = tabs.find((item) => item.id === activeTabId);
      if (
        !tab ||
        tab.image ||
        !tab.path ||
        /^[a-z][a-z\d+.-]*:\/\//i.test(tab.path) ||
        tab.path.startsWith('content://')
      )
        return;
      historyCapture(tab.path, getBuffer(tab.id, tab.content || '')).catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [isAndroid]);

  // 切换活动标签时，捕获上一个标签的终态（退出该文档），作为下次进入的初始态。
  const prevActiveIdRef = useRef(null);
  useEffect(() => {
    const prevId = prevActiveIdRef.current;
    prevActiveIdRef.current = activeTabId;
    if (!prevId || prevId === activeTabId) return;
    const tab = useEditorStore.getState().tabs.find((item) => item.id === prevId);
    if (
      !tab ||
      tab.image ||
      !tab.path ||
      /^[a-z][a-z\d+.-]*:\/\//i.test(tab.path) ||
      tab.path.startsWith('content://')
    )
      return;
    historyCapture(tab.path, getBuffer(prevId, tab.content || '')).catch(() => {});
  }, [activeTabId]);

  // 背景模式下把标记同步到 body：antd 弹层（Select / Dropdown / Picker）会
  // portal 到 body，不在 .app--background 子树内，只有 body 级才能让它们
  // 继承 --moki-glass-* 变量并参与玻璃化适配。
  useEffect(() => {
    const root = document.body;
    if (!root) return undefined;
    root.classList.toggle('moki-has-background', hasBackground);
    return () => root.classList.remove('moki-has-background');
  }, [hasBackground]);

  useEffect(() => {
    let cancelled = false;
    let stopTracking = () => {};
    let stopSessionTracking = () => {};
    (async () => {
      try {
        await restoreEditorSession();
        if (cancelled) return;
        stopSessionTracking = startEditorSessionTracking();
        const drafts = await loadRecoveryCandidates();
        if (!cancelled) setRecoveryDrafts(drafts);
      } catch (error) {
        console.warn('[App] Failed to load recovery snapshot:', error);
      } finally {
        if (!cancelled) {
          stopTracking = startRecoveryTracking();
          setRecoveryReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      stopTracking();
      stopSessionTracking();
    };
  }, []);

  useEffect(() => {
    if (isMobileLayout) {
      setSidebarVisible(false);
    }
  }, [isMobileLayout, setSidebarVisible]);

  useEffect(() => {
    if (cliArgsOpenedRef.current || isAndroid || skipCliArgs) {
      setCliReady(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await restoreEditorSession();
        const args = await getCliArgs();
        if (cancelled || !Array.isArray(args)) return;
        cliArgsOpenedRef.current = true;

        for (const path of args.filter(isAssociatedMarkdownPath)) {
          const name = path.split(/[\\/]/).pop() || path;
          await openFileFromPath(path, name);
        }
      } catch (err) {
        console.warn('[App] Failed to open associated file args:', err);
      } finally {
        if (!cancelled) setCliReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAndroid, openFileFromPath, skipCliArgs]);

  const openRecoveryComparison = useCallback((draft) => {
    const path = draft.path || draft.name;
    return useHistoryStore.getState().openFileComparison(draft.tabId || path, draft.diskContent || '', {
      recoveryId: draft.recoveryId,
      originalPath: path,
      modifiedPath: path,
      originalName: draft.name,
      modifiedName: draft.name,
      originalLabel: t(typeof draft.diskContent === 'string' ? 'sync.conflict.remote' : 'unsaved.noDiskContent'),
      modifiedLabel: t('unsaved.recoveredContent'),
      modified: draft.content || '',
    }, t('unsaved.recoveryTitle'));
  }, [t]);
  const finishStartup = useCallback(() => {
    if (recoveryDrafts.length && !openedRecoveryOnStartup.current) {
      openedRecoveryOnStartup.current = true;
      const [firstTab] = recoveryDrafts.map(openRecoveryComparison);
      useEditorStore.getState().setActiveTab(firstTab);
      useHistoryStore.getState().activateComparison(firstTab);
    }
    onStartupReady?.(backgroundUrl);
  }, [backgroundUrl, onStartupReady, openRecoveryComparison, recoveryDrafts]);
  const startupInputsReady =
    cliReady && recoveryReady && settingsReady && directoryReady &&
    (!backgroundConfigured || backgroundUrl || backgroundError);

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__ || isAndroid) return undefined;
    let disposed = false;
    let queue = Promise.resolve();
    const drain = () => {
      queue = queue
        .then(async () => {
          if (disposed) return;
          const documents = await invoke('reader_editor_handover');
          for (const document of documents || [])
            await receiveReaderDocument(document, openFileFromPath);
        })
        .catch((error) => console.error('[reader] Could not return document to editor:', error));
    };
    const subscription = listen('reader:open-in-editor', drain);
    // Register before draining: native queues requests while the editor imports or restores its session.
    void subscription
      .then(drain)
      .catch((error) => console.error('[reader] Could not register handover:', error));
    return () => {
      disposed = true;
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, [isAndroid, openFileFromPath]);

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__ || isAndroid) return undefined;
    const previews = [
      'reader:native-drag-end',
      'reader:native-preview-failed',
      'reader:native-preview-shown',
      'reader:native-preview-hidden',
    ].map((name) =>
      listen(name, (event) =>
        window.dispatchEvent(new CustomEvent(name, { detail: event.payload })),
      ),
    );
    const shellDrop = listen('reader:shell-file-drag-result', ({ payload }) => {
      if (payload.error) {
        useNotificationStore.getState().notify('error', t('drag.failed'), payload.error);
      } else if (payload.moved) {
        hideMovedExplorerEntry(payload.path);
        const directory = useFileStore.getState().currentDir;
        if (directory) void loadFilesOnly(directory);
      }
    });
    const subscription = listen('reader:tab-detach-drop', async (event) => {
      const { document, x, y } = event.payload || {};
      if (!document) return;
      try {
        await invoke('open_reader_window', { document, x, y });
        if (document.keepSource || document.modified || !document.path) return;
        const store = useEditorStore.getState();
        const source = store.tabs.find(
          (tab) => tab.id === document.id || tab.path === document.path,
        );
        if (source && !source.modified && store.getTabContent(source.id) === document.content) {
          store.closeTab(source.id);
        }
      } catch (error) {
        console.error('[reader] Could not open detached tab:', error);
        if (document.opening?.preview.token) {
          void invoke('close_drag_preview', { token: document.opening.preview.token }).catch(
            () => {},
          );
        }
      }
    });
    return () => {
      [subscription, shellDrop, ...previews].forEach((subscription) => {
        void subscription.then((stop) => stop()).catch(() => {});
      });
    };
  }, [isAndroid, loadFilesOnly, t]);

  /**
   * 处理运行中的关联打开请求。
   *
   * 应用已运行时双击关联文件，第二进程会被单实例插件拦截，原生侧转发参数
   * 并通过 `open-paths` 事件投递到这里；macOS 的系统“打开文件”事件同样
   * 汇入该通道。首启文件由上面的 get_cli_args 负责，二者互不重复。
   */
  useEffect(() => {
    if (isAndroid) return;
    let disposed = false;

    const unlistenPromise = onOpenPaths((paths) => {
      if (disposed) return;
      for (const path of paths.filter(isAssociatedMarkdownPath)) {
        const name = path.split(/[\\/]/).pop() || path;
        openFileFromPath(path, name).catch((err) =>
          console.warn('[App] Failed to open forwarded path:', err),
        );
      }
    });

    return () => {
      disposed = true;
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, [isAndroid, openFileFromPath]);

  /**
   * 应用级快捷键的执行入口。
   *
   * 全局 keydown 与 Monaco 内部注册的键位都汇聚到这里，保证两条路径行为一致。
   *
   * @param {string} actionId 动作标识。
   * @returns {boolean} 是否已处理。
   */
  const runHotkeyAction = useCallback(
    (actionId) => {
      const handlers = {
        save: saveCurrentFile,
        openFile: openFileDialog,
        search: () => {
          const input = document.querySelector('.search-dropdown--open input[role="combobox"]');
          if (input) {
            input.focus();
            input.select();
          } else setSearchOpen(true);
        },
        openSettings,
        toggleSidebar,
        togglePreview: toggleEditPreview,
        toggleFullscreen: () => {
          if (!isDesktopWindow) return;
          fullscreenController.toggle().catch(console.error);
        },
        closeTab: () => requestTabsClose([activeTabId]),
        closeOtherTabs: () =>
          requestTabsClose(tabs.filter(({ id }) => id !== activeTabId).map(({ id }) => id)),
        closeAllTabs: () => requestTabsClose(tabs.map(({ id }) => id)),
        captureSnapshot: captureActiveEditorSnapshot,
        quickSnapshot: captureActiveQuickSnapshot,
      };
      const handler = handlers[actionId];
      if (!handler) return false;
      handler();
      return true;
    },
    [
      isDesktopWindow,
      saveCurrentFile,
      openFileDialog,
      openSettings,
      toggleSidebar,
      toggleEditPreview,
      requestTabsClose,
      activeTabId,
      tabs,
    ],
  );

  /**
   * 处理应用级快捷键。
   *
   * 键位来自快捷键注册表（可在「设置 → 快捷键」中修改），统一按物理按键比较，
   * 因此不再受键盘布局影响——修复前 `Ctrl+Shift+/` 与 `e.key === '/'` 比较，
   * 而按住 Shift 后 `key` 是 `'?'`，导致该快捷键永远无法触发。
   *
   * @param {KeyboardEvent} e 键盘事件对象。
   */
  const handleKeyDown = useCallback(
    (e) => {
      if (document.querySelector('.editor-context-menu')) return;
      // 输入法组合期间不处理任何应用级快捷键：这一阶段 keyCode 会是 229，
      // 并且回车、方向键都属于输入法自身，抢过来会导致中文输入彻底失效。
      if (isImeComposing(e)) return;

      // 「设置 → 快捷键」正在录入键位时挂起全局快捷键，避免改绑 Ctrl+S 时真的保存。
      if (isCapturingShortcut()) return;

      const input = e.target?.closest?.('input, textarea');
      if (input && !input.closest('.monaco-editor, .milkdown-editor, .xterm, .moki-tree__rich-input') &&
        handleEditingShortcut(e, (action, custom) => runTextFieldShortcut(input, action, custom))) return;
      if (e.target?.closest?.('.integrated-terminal .xterm')) return;
      if (handleScriptShortcut(e)) return;

      const action = matchHotkey(e, 'app');
      if (!action) return;
      if (action.id === 'toggleSidebar' && matchHotkey(e, 'milkdown')?.id === 'markdownBold' &&
        e.target?.closest?.('.milkdown-editor') &&
        !e.target.closest('.cm-editor, input, textarea, select, button')) return;
      // F11 长按会连续触发，全屏切换只响应第一次。
      if (action.id === 'toggleFullscreen' && e.repeat) {
        e.preventDefault();
        return;
      }
      if (runHotkeyAction(action.id)) {
        e.preventDefault();
        // This capture listener already handled the action. Do not deliver the
        // same keydown to Monaco's command binding and save a second time.
        e.stopPropagation();
      }
    },
    [matchHotkey, runHotkeyAction],
  );

  useEffect(() => {
    const onKeyDown = (event) => {
      // Escape 不参与键位配置：它需要同时关闭多个浮层，且总是可用。
      // 正在录入快捷键时例外——那时 Escape 表示取消录入。
      if (event.key === 'Escape' && !isCapturingShortcut()) {
        setSearchOpen(false);
      }
      handleKeyDown(event);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [handleKeyDown]);

  // Monaco 的命令入口仍可通过事件执行；已在捕获阶段处理的实体按键
  // 会停止传播，确保同一次操作不会再走这条入口。
  useEffect(() => {
    const onCommand = (event) => {
      const actionId = event?.detail?.actionId;
      if (actionId) runHotkeyAction(actionId);
    };
    window.addEventListener(HOTKEY_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(HOTKEY_COMMAND_EVENT, onCommand);
  }, [runHotkeyAction]);

  /**
   * 请求关闭窗口；若存在未保存标签，则先转入确认流程。
   *
   * @returns {void}
   */
  const requestWindowClose = useCallback(async () => {
    if (unsavedTabs.length > 0) {
      openUnsavedClosePrompt(unsavedTabs);
      return;
    }
    if (!isDesktopWindow) return;
    flushEditorSession();
    await flushRecoverySnapshot().catch(console.error);
    allowWindowCloseRef.current = true;
    appWindow.close();
  }, [isDesktopWindow, openUnsavedClosePrompt, unsavedTabs]);

  useEffect(() => {
    if (!isDesktopWindow || typeof appWindow.onCloseRequested !== 'function') return undefined;

    const unlisten = appWindow.onCloseRequested(async (event) => {
      if (allowWindowCloseRef.current) return;
      event.preventDefault();
      flushEditorSession();
      await flushRecoverySnapshot().catch((error) => {
        console.warn('[App] Failed to flush recovery snapshot before close:', error);
      });
      const shouldPrompt =
        !useConfigStore.getState().autoSave &&
        useEditorStore.getState().tabRenderList.some((tab) => tab.modified);
      if (shouldPrompt) {
        openUnsavedClosePrompt(
          useEditorStore.getState().tabRenderList.filter((tab) => tab.modified),
        );
        return;
      }
      // 应用正常退出时，为当前活动文档捕获终态（等价于一次“退出编辑”）。
      const { activeTabId, tabs } = useEditorStore.getState();
      const activeTab = tabs.find((item) => item.id === activeTabId);
      if (
        activeTab &&
        !activeTab.image &&
        activeTab.path &&
        !/^[a-z][a-z\d+.-]*:\/\//i.test(activeTab.path) &&
        !activeTab.path.startsWith('content://')
      ) {
        historyCapture(activeTab.path, getBuffer(activeTab.id, activeTab.content || '')).catch(
          () => {},
        );
      }
      allowWindowCloseRef.current = true;
      appWindow.close();
    });

    return () => {
      unlisten.then((fn) => fn()).catch(console.error);
    };
  }, [isDesktopWindow, openUnsavedClosePrompt]);

  const handleResolveRecovery = useCallback(
    async (recoveryId, restore) => {
      const draft = recoveryDrafts.find((item) => item.recoveryId === recoveryId);
      if (!draft) return;
      if (restore) {
        const id = useEditorStore.getState().restoreRecoveredTab(draft);
        const tab = useEditorStore.getState().tabs.find((item) => item.id === id);
        if (tab?.path) {
          if (typeof draft.diskContent === 'string')
            rememberDiskBaseline(tab.path, draft.diskContent);
          if (!isAndroid && !isSafUri(tab.path))
            void startFileWatching(tab.path).catch(console.error);
        }
      }
      closeTabs([`${RECOVERY_TAB_PREFIX}${recoveryId}`]);
      setRecoveryDrafts((drafts) => drafts.filter((item) => item.recoveryId !== recoveryId));
      await finishRecoveryReview(recoveryId).catch((error) => {
        useNotificationStore.getState().notify('error', t('notification.error'), String(error));
      });
    },
    [closeTabs, isAndroid, recoveryDrafts, t],
  );

  const handleKeepExternalEdit = useCallback(() => {
    const store = useEditorStore.getState();
    if (
      !externalConflict ||
      store.externalFileConflicts.get(externalConflict.path) !== externalConflict
    )
      return;
    if (typeof externalConflict.diskContent === 'string') {
      // Acknowledge the observed disk side. The next explicit save may replace
      // it without reopening the same conflict for duplicate watcher events.
      rememberDiskBaseline(externalConflict.path, externalConflict.diskContent, externalConflict);
    }
    store.clearExternalFileConflict(externalConflict.path, externalConflict);
  }, [externalConflict]);

  const handleUseExternalDisk = useCallback(async () => {
    if (!externalConflict || typeof externalConflict.diskContent !== 'string') return;
    try {
      if (await restoreExternalDisk(externalConflict)) return;
      const pending = useEditorStore.getState().externalFileConflicts.get(externalConflict.path);
      if (!pending) return;
    } catch (error) {
      console.warn('[App] Could not restore disk content:', error);
    }
    useNotificationStore.getState().notify('error', t('sync.conflict.reloadFailed'));
  }, [externalConflict, t]);

  const handleSaveExternalAs = useCallback(async () => {
    if (!externalConflict) return;
    if (useEditorStore.getState().activeTabId === externalConflict.tabId) await saveAsDialog();
  }, [externalConflict, saveAsDialog]);

  /**
   * 保存已勾选的未保存标签，并在成功后关闭目标标签或窗口。
   *
   * @returns {Promise<void>}
   */
  const handleSaveAndContinueClose = useCallback(async () => {
    const selectedIds = new Set(selectedUnsavedTabIds);
    const tabsToSave = promptedUnsavedTabs.filter((tab) => selectedIds.has(tab.id));
    setUnsavedPromptSaving(true);
    for (const tab of tabsToSave) {
      const result = await saveTab(tab.id);
      if (!result?.ok) {
        setUnsavedPromptSaving(false);
        return;
      }
      savedCloseTabIds.current.set(tab.id, result.tabId || tab.id);
    }
    setUnsavedPromptSaving(false);

    if (pendingCloseTabIds) {
      closeTabs(pendingCloseTabIds.map((id) => savedCloseTabIds.current.get(id) || id));
      setPendingCloseTabIds(null);
      setUnsavedPromptOpen(false);
      await flushRecoverySnapshot().catch(console.error);
      return;
    }

    await flushRecoverySnapshot().catch(console.error);
    flushEditorSession();
    if (!isDesktopWindow) {
      setUnsavedPromptOpen(false);
      return;
    }
    allowWindowCloseRef.current = true;
    appWindow.close();
  }, [
    closeTabs,
    isDesktopWindow,
    pendingCloseTabIds,
    promptedUnsavedTabs,
    saveTab,
    selectedUnsavedTabIds,
  ]);

  /**
   * 放弃未保存修改并关闭目标标签或窗口。
   *
   * @returns {void}
   */
  const handleDiscardAndContinueClose = useCallback(async () => {
    if (pendingCloseTabIds) {
      closeTabs(pendingCloseTabIds.map((id) => savedCloseTabIds.current.get(id) || id));
      setPendingCloseTabIds(null);
      setUnsavedPromptOpen(false);
      await flushRecoverySnapshot().catch(console.error);
      return;
    }

    await discardRecoverySnapshot().catch(console.error);
    flushEditorSession();
    if (!isDesktopWindow) {
      setUnsavedPromptOpen(false);
      return;
    }
    allowWindowCloseRef.current = true;
    appWindow.close();
  }, [closeTabs, isDesktopWindow, pendingCloseTabIds]);

  const handleCancelUnsavedClose = useCallback(() => {
    setPendingCloseTabIds(null);
    setUnsavedPromptOpen(false);
  }, []);

  /**
   * 在关闭确认弹窗中切换某个未保存标签是否参与保存。
   *
   * @param {object} tab 待切换的标签对象。
   * @param {boolean} checked 当前复选状态。
   */
  const handleToggleUnsavedTab = useCallback((tab, checked) => {
    setSelectedUnsavedTabIds((prev) => {
      if (checked) {
        return prev.includes(tab.id) ? prev : [...prev, tab.id];
      }
      return prev.filter((id) => id !== tab.id);
    });
  }, []);

  const getDropRegion = useCallback((position, physical = false) => {
    if (!position) return null;
    const scale = physical ? window.devicePixelRatio || 1 : 1;
    const hit = document.elementFromPoint(position.x / scale, position.y / scale);
    const explorer = hit?.closest('.file-tree');
    if (explorer) {
      const folder = hit.closest('[data-drop-directory]');
      const directory = folder?.dataset.dropDirectory || useFileStore.getState().currentDir;
      if (!directory || isSafUri(directory) || isWebPath(directory)) return null;
      return { kind: 'explorer', directory, rect: (folder || explorer).getBoundingClientRect() };
    }
    const editor = hit?.closest('.editor-content, .tabbar');
    return editor ? { kind: 'editor', rect: editor.getBoundingClientRect() } : null;
  }, []);

  const showDropRegion = useCallback((region) => {
    setFileDrop((previous) =>
      previous?.kind === region?.kind &&
      previous?.directory === region?.directory &&
      ['x', 'y', 'width', 'height'].every((key) => previous?.rect[key] === region?.rect[key])
        ? previous
        : region,
    );
  }, []);
  const resolveDropConflict = useCallback(
    (source, path) =>
      new Promise((resolve) => {
        setDropConflict({ source, path, resolve });
      }),
    [],
  );
  const finishDropConflict = (name) => {
    dropConflict?.resolve(name);
    setDropConflict(null);
  };
  const handleFileDrop = useCallback(
    (paths, region, effect) => {
      showDropRegion(null);
      if (!paths.length || !region) return;
      if (region.kind === 'editor') {
        void openDroppedPathsInEditor(paths);
      } else {
        transferQueue.current = transferQueue.current.catch(console.error).then(() =>
          moveDroppedPathsToExplorer(paths, {
            directory: region.directory,
            effect,
            resolveConflict: resolveDropConflict,
          }),
        );
      }
    },
    [moveDroppedPathsToExplorer, openDroppedPathsInEditor, resolveDropConflict, showDropRegion],
  );

  useEffect(() => {
    if (isAndroid) return;
    let internalDrag = false;
    const stopInternal = installReaderFileDrag(document.body, {
      onMove: (gesture) => {
        if (!internalDrag) lastDragPositionRef.current = null;
        internalDrag = true;
        showDropRegion(getDropRegion(gesture));
      },
      onRelease: (gesture) =>
        handleFileDrop([gesture.id], getDropRegion(gesture), gesture.ctrlKey ? 'copy' : null),
      onEnd: () => {
        internalDrag = false;
        showDropRegion(null);
      },
      onError: (error) =>
        useNotificationStore.getState().notify('error', t('drag.failed'), String(error)),
    });
    const clear = () => {
      lastDragPositionRef.current = null;
      if (!internalDrag) showDropRegion(null);
    };
    if (window.__TAURI_INTERNALS__) {
      const update = ({ payload }) => {
        if (internalDrag) return;
        lastDragPositionRef.current = payload.position;
        showDropRegion(getDropRegion(payload.position, true));
      };
      const listeners = [
        listen('tauri://drag-enter', update),
        listen('tauri://drag-over', update),
        listen('tauri://drag-leave', clear),
        listen('tauri://drag-drop', ({ payload }) => {
          if (internalDrag) return;
          const region = getDropRegion(payload.position || lastDragPositionRef.current, true);
          clear();
          handleFileDrop(payload.paths || [], region);
        }),
      ];
      return () => {
        stopInternal?.();
        listeners.forEach(
          (subscription) => void subscription.then((unlisten) => unlisten()).catch(console.error),
        );
      };
    }
    const over = (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      const region = getDropRegion({ x: event.clientX, y: event.clientY });
      event.dataTransfer.dropEffect = region?.kind === 'editor' ? 'copy' : 'none';
      showDropRegion(region?.kind === 'editor' ? region : null);
    };
    const drop = (event) => {
      clear();
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length) return;
      event.preventDefault();
      if (getDropRegion({ x: event.clientX, y: event.clientY })?.kind !== 'editor') return;
      void openDroppedBrowserFiles(files);
    };
    const leave = (event) => {
      if (
        event.clientX <= 0 ||
        event.clientY <= 0 ||
        event.clientX >= innerWidth ||
        event.clientY >= innerHeight
      )
        clear();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    window.addEventListener('dragleave', leave);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragleave', leave);
    };
  }, [getDropRegion, handleFileDrop, isAndroid, openDroppedBrowserFiles, showDropRegion, t]);
  const handleAppMouseDown = (event) => {
    if (!isDesktopWindow || event.button !== 0 || event.defaultPrevented) return;
    if (isWindowDragExcluded(event.target)) return;
    beginWindowDrag(event);
  };

  return (
    <>
      <WorkspaceLayout
        viewport={viewport}
        hasBackground={hasBackground}
        onMouseDown={handleAppMouseDown}
        sidebar={
          <>
            <Sidebar onOpenSettings={openSettings} />
            {isMobileLayout && (
              <button
                className="app__sidebar-backdrop"
                type="button"
                data-open={sidebarVisible || undefined}
                aria-hidden={!sidebarVisible || undefined}
                tabIndex={sidebarVisible ? 0 : -1}
                aria-label={t('topbar.toggleSidebar')}
                onClick={() => setSidebarVisible(false)}
              />
            )}
          </>
        }
        titleBar={
          <TitleBar
            searchOpen={searchOpen}
            onOpenSearch={openSearch}
            onCloseSearch={closeSearch}
            onRequestClose={requestWindowClose}
          />
        }
        tabBar={<TabBar onRequestCloseTab={requestTabClose} onRequestCloseTabs={requestTabsClose} />}
        content={
          <>
            {externalConflict && (
              <ExternalFileConflictNotice
                key={externalConflict.path}
                conflict={externalConflict}
                onKeep={handleKeepExternalEdit}
                onUseDisk={handleUseExternalDisk}
                onSaveAs={handleSaveExternalAs}
              />
            )}
            <RuntimeErrorBoundary onFailure={finishStartup}>
              <EditorContent
                onStartupReady={startupInputsReady ? finishStartup : undefined}
                onResolveRecovery={handleResolveRecovery}
              />
            </RuntimeErrorBoundary>
          </>
        }
        consolePanel={<OutputConsole />}
        footer={<Footer />}
        dragOverlay={fileDrop && (
          <div
            className={`drag-overlay drag-overlay--${fileDrop.kind}`}
            aria-hidden="true"
            style={{
              left: fileDrop.rect.left,
              top: fileDrop.rect.top,
              width: fileDrop.rect.width,
              height: fileDrop.rect.height,
            }}
          />
        )}
      />
      <Suspense fallback={null}>
        {dropConflict && (
          <FileDropConflict
            key={dropConflict.path}
            {...dropConflict}
            resolve={finishDropConflict}
          />
        )}
        <ExtensionHost />

        {unsavedPromptOpen && (
          <UnsavedChangesModal
            open={unsavedPromptOpen}
            tabs={promptedUnsavedTabs}
            selectedTabIds={selectedUnsavedTabIds}
            onToggleTab={handleToggleUnsavedTab}
            onSaveSelected={handleSaveAndContinueClose}
            onDiscard={handleDiscardAndContinueClose}
            onCancel={handleCancelUnsavedClose}
            loading={unsavedPromptSaving}
          />
        )}
      </Suspense>
      <TaskList />
      <VersionList />
      {/* 更新后的入场动画盖在所有内容之上，播完自行卸载 */}
      {crtBoot && <CrtBoot onDone={finishWorkspaceEntry} />}
    </>
  );
}

export default App;
