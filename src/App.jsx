/**
 * @file 应用入口模块。
 *
 * 该文件负责组装主界面框架、全局快捷键、窗口关闭保护、拖拽投放以及
 * 各类顶层浮层的懒加载入口，是桌面端与 Web 容器共同使用的根级协调层。
 */
import { Bounds } from '@components/ui/Primitives';
import { lazy, Suspense, useEffect, useState, useCallback, useRef } from 'react';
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
import { explorerPathKey } from '@utils/pathUtils';
import { isImeComposing } from '@utils/keyboard';
import { beginWindowDrag, isWindowDragExcluded } from '@utils/windowDrag';
import { rememberDiskBaseline } from '@/services/localFileGuard';
import { receiveReaderDocument } from '@/services/readerWindows';
import { installReaderFileDrag } from '@/services/readerFileDrag';
import { invoke } from '@utils/tauriInvoke';
import { loadSettingsDocuments } from '@/services/settingsDocuments';
import { rememberOnboarding, rememberSetup } from '@/services/onboarding';
import {
  createFileChangeObserver,
  restoreExternalDisk,
  setLocalFileComposing,
} from '@/services/localFileOperations';
import { useAppearancePreview, useDisplayTheme } from '@store/useAppearancePreview';
import useEditorStore, { RECOVERY_TAB_PREFIX } from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import { getBuffer } from '@utils/editorBuffer';

import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import useLspStore from '@store/useLspStore';
import ExtensionHost from '@components/overlays/ExtensionHost';
import { useFileManager } from '@hooks/useFileManager';
import { useDocumentClose } from '@hooks/useDocumentClose';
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
} from '@/services/editorSession';
import {
  finishRecoveryReview,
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

const Onboarding = lazy(() => import('@components/onboarding/Onboarding'));
const InitialSetup = lazy(() => import('@components/onboarding/InitialSetup'));

/**
 * 应用根组件。
 *
 * 负责串起主题与认证初始化、目录恢复、全局快捷键、窗口关闭保护、
 * Tauri/浏览器双通道拖拽投放，以及所有顶层浮层的懒加载挂载。
 */
// 关闭未保存文档或拖入重名文件时再加载确认弹窗。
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
function App({ skipCliArgs = false, onStartupReady, firstLaunch = false }) {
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

  const backgroundConfigured = useConfigStore(hasWorkspaceBackground);
  const backgroundTransparency = useConfigStore(selectBackgroundTransparency);
  const theme = useDisplayTheme();
  const indentRainbowEnabled = useConfigStore((s) => s.indentRainbowEnabled);
  const indentRainbowStyle = useConfigStore((s) => s.indentRainbowStyle);
  useEffect(() => {
    document.documentElement.dataset.indentRainbow = indentRainbowEnabled
      ? indentRainbowStyle || 'surface'
      : 'off';
  }, [indentRainbowEnabled, indentRainbowStyle]);
  const { url: savedBackground, error: backgroundError } = useBackgroundImage();
  const preview = useAppearancePreview((s) => s.background);
  const backgroundUrl = preview ? preview.url : savedBackground;
  const hasBackground = Boolean(backgroundUrl);
  useBackgroundSurfaces({
    enabled: hasBackground,
    imageUrl: backgroundUrl,
    opacity: (100 - getBackgroundTransparency(preview?.transparency ?? backgroundTransparency, theme)) / 100,
  });

  const [searchOpen, setSearchOpen] = useState(false);
  const [onboarding, setOnboarding] = useState(null);
  /** 完成首次设置后才按用户的选择打开临时导览笔记。 */
  const launchEditor = (tour) => {
    rememberSetup(true);
    if (!tour) rememberOnboarding(false);
    setOnboarding(tour ? 'preparing' : null);
  };
  /** 笔记已就绪时，在同一帧收起设置并开始演示。 */
  const startTour = useCallback(() => {
    setOnboarding((stage) => (stage === 'preparing' ? 'startup' : stage));
  }, []);
  /** 打开全局搜索。 */
  const openSearch = useCallback(() => setSearchOpen(true), []);
  /** 关闭搜索界面。 */
  const closeSearch = useCallback(() => setSearchOpen(false), []);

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
  const [fileDrop, setFileDrop] = useState(null);
  const [dropConflict, setDropConflict] = useState(null);
  const transferQueue = useRef(Promise.resolve());
  // 原生层在编辑器窗口实际显示后才发送进入工作区的事件。
  const [crtBoot, setCrtBoot] = useState(false);
  /** 结束工作区入场动画。 */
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
    saveTabAs,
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
  /** 对比页操作和标签关闭共用一次草稿清理，保留未关闭的其他恢复记录。 */
  const handleFinishRecovery = useCallback(async (ids) => {
    setRecoveryDrafts((drafts) => drafts.filter((item) => !ids.includes(item.recoveryId)));
    await finishRecoveryReview(ids).catch((error) => {
      useNotificationStore.getState().notify('error', t('notification.error'), String(error));
    });
  }, [t]);
  const { requestTabsClose, requestWindowClose, unsavedPrompt } = useDocumentClose({
    onCloseRecovery: handleFinishRecovery,
    isDesktopWindow,
    saveTab,
    saveTabAs,
    openFileFromPath,
  });
  /** 将单个标签交给批量关闭流程。 */
  const requestTabClose = useCallback((tabId) => requestTabsClose([tabId]), [requestTabsClose]);
  /** 激活设置标签。 */
  const openSettings = useCallback(() => useEditorStore.getState().openSettingsTab(), []);

  useEffect(() => {
    useLspStore.getState().refresh();
    let cancelled = false;
    void loadSettingsDocuments({ includeLocalSettings: false }).finally(() => {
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

  // 文件队列在核对磁盘后也要避开输入法组词。Android 不监听外部文件，仍需要这层保护。
  useEffect(() => {
    let composing = null;
    /** 标记输入法开始组合文本。 */
    const compositionStart = (event) => {
      composing = event.target;
      setLocalFileComposing(composing);
    };
    /** 结束输入法组合状态。 */
    const compositionEnd = (event) => {
      if (event.target !== composing) return;
      composing = null;
      setLocalFileComposing(false);
    };
    document.addEventListener('compositionstart', compositionStart, true);
    document.addEventListener('compositionend', compositionEnd, true);
    document.addEventListener('focusout', compositionEnd, true);
    return () => {
      if (composing) setLocalFileComposing(false);
      document.removeEventListener('compositionstart', compositionStart, true);
      document.removeEventListener('compositionend', compositionEnd, true);
      document.removeEventListener('focusout', compositionEnd, true);
    };
  }, []);

  useEffect(() => {
    if (isAndroid) return undefined;
    const observer = createFileChangeObserver();
    /** 核对打开文件与磁盘版本。 */
    const checkFile = (tab) => {
      const path = tab?.image || tab?.builtin ? null : tab?.path;
      if (path && !/^[a-z][a-z\d+.-]*:\/\//i.test(path)) observer({ path });
    };
    /** 检查当前工作区全部文件标签。 */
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
    const unlisten = onFileChanged(({ path } = {}) => {
      if (!path) return;
      const key = explorerPathKey(path);
      checkFile(useEditorStore.getState().tabs.find((tab) =>
        !tab.image && !tab.builtin && tab.path && explorerPathKey(tab.path) === key,
      ));
    }).catch((error) => {
      console.warn('[App] Failed to subscribe to file changes:', error);
      return () => {};
    });
    return () => {
      observer.dispose();
      unsubscribe();
      window.removeEventListener('focus', checkOpenFiles);
      document.removeEventListener('visibilitychange', checkOpenFiles);
      unlisten.then((fn) => fn()).catch(console.error);
    };
  }, [isAndroid]);

  // 每分钟独立检查一次本地文档的历史快照，关闭自动保存也能保留时间线，内容未变时跳过。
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

  // 背景模式下把标记同步到 body：MokiDown UI 弹层（Select / Dropdown / Picker）会
  // portal 到 body，不在 .app--background 子树内，只有 body 级才能让它们
  // 继承 --moki-glass-* 变量并参与玻璃化适配。
  useEffect(() => {
    const root = document.body;
    if (!root) return undefined;
    root.classList.toggle('moki-has-background', hasBackground);
    return () => root.classList.remove('moki-has-background');
  }, [hasBackground]);

  // 读取设置之后再决定是否接续自动保存。切换语言或保存回调变化不应重复加载启动草稿。
  const saveTabRef = useRef(saveTab);
  saveTabRef.current = saveTab;
  useEffect(() => {
    if (!settingsReady) return;
    let cancelled = false;
    /** 通过普通自动保存的版本检查和文件队列补存，不打开另存为对话框。 */
    const savePendingTab = (id) => saveTabRef.current(id, { automatic: true, closing: true });
    /** 恢复监听尚未建立时也允许组件安全卸载。 */
    let stopTracking = () => {};
    /** 在会话监听建立前允许安全清理。 */
    let stopSessionTracking = () => {};
    (async () => {
      try {
        // 工作区恢复期间不要写会话快照。先恢复原标签，再对照磁盘检查待处理的草稿。
        await restoreEditorSession();
        if (cancelled) return;
        stopSessionTracking = startEditorSessionTracking();
        const drafts = await loadRecoveryCandidates(savePendingTab);
        if (!cancelled) setRecoveryDrafts(drafts);
      } catch (error) {
        console.warn('[App] Failed to load recovery snapshot:', error);
      } finally {
        if (!cancelled) {
          stopTracking = startRecoveryTracking(savePendingTab);
          setRecoveryReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      stopTracking();
      stopSessionTracking();
    };
  }, [settingsReady]);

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

  /** 对照恢复草稿与已保存内容。 */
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
  /** 结束启动阶段并交接工作区。 */
  const finishStartup = useCallback(() => {
    if (recoveryDrafts.length && !openedRecoveryOnStartup.current) {
      openedRecoveryOnStartup.current = true;
      const [firstTab] = recoveryDrafts.map(openRecoveryComparison);
      useEditorStore.getState().setActiveTab(firstTab);
      useHistoryStore.getState().activateComparison(firstTab);
    }
    onStartupReady?.(backgroundUrl);
    if (firstLaunch && !isAndroid && !skipCliArgs && !recoveryDrafts.length) {
      const { currentDir, recentFiles } = useFileStore.getState();
      if (!useEditorStore.getState().tabs.length && !currentDir && !recentFiles.length) {
        rememberSetup(false);
        setOnboarding('setup');
      }
    }
  }, [backgroundUrl, firstLaunch, isAndroid, onStartupReady, openRecoveryComparison, recoveryDrafts, skipCliArgs]);
  const startupInputsReady =
    cliReady && recoveryReady && settingsReady && directoryReady &&
    (!backgroundConfigured || backgroundUrl || backgroundError);

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__ || isAndroid) return undefined;
    let disposed = false;
    let queue = Promise.resolve();
    /** 依次消费等待中的打开请求。 */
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
    // 编辑器加载和恢复会话期间，原生层会暂存请求。先订阅新请求，再取出已排队的文档。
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
        /** 从欢迎页或关于设置重新查看功能导览。 */
        onboarding: () => setOnboarding('manual'),
        /** 按当前状态调用搜索。 */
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
        /** 切换工作区全屏显示。 */
        toggleFullscreen: () => {
          if (!isDesktopWindow) return;
          fullscreenController.toggle().catch(console.error);
        },
        /** 请求关闭活动标签。 */
        closeTab: () => requestTabsClose([activeTabId]),
        /** 保留当前标签并关闭其他项。 */
        closeOtherTabs: () =>
          requestTabsClose(tabs.filter(({ id }) => id !== activeTabId).map(({ id }) => id)),
        /** 请求关闭所有打开的标签。 */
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
      if (document.querySelector('.editor-context-menu, dialog.moki-picker[open], .moki-setup')) return;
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
        // 捕获阶段已经执行保存，阻止同一次按键继续触发 Monaco 的保存命令。
        e.stopPropagation();
      }
    },
    [matchHotkey, runHotkeyAction],
  );

  useEffect(() => {
    /** 分派工作区快捷键。 */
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
    /** 接收菜单发来的操作命令。 */
    const onCommand = (event) => {
      const actionId = event?.detail?.actionId;
      if (actionId) runHotkeyAction(actionId);
    };
    window.addEventListener(HOTKEY_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(HOTKEY_COMMAND_EVENT, onCommand);
  }, [runHotkeyAction]);

  /** 应用恢复草稿处理决定。 */
  const handleResolveRecovery = useCallback(
    async (recoveryId, restore, editedContent) => {
      const draft = recoveryDrafts.find((item) => item.recoveryId === recoveryId);
      if (!draft) return;
      if (restore) {
        const id = useEditorStore.getState().restoreRecoveredTab({ ...draft, content: editedContent ?? draft.content });
        const tab = useEditorStore.getState().tabs.find((item) => item.id === id);
        if (tab?.path) {
          if (typeof draft.diskContent === 'string')
            rememberDiskBaseline(tab.path, draft.diskContent);
          if (!isAndroid && !isSafUri(tab.path))
            void startFileWatching(tab.path).catch(console.error);
        }
      }
      closeTabs([`${RECOVERY_TAB_PREFIX}${recoveryId}`]);
      await handleFinishRecovery([recoveryId]);
    },
    [closeTabs, handleFinishRecovery, isAndroid, recoveryDrafts],
  );

  /** 文件冲突时保留编辑缓冲。 */
  const handleKeepExternalEdit = useCallback(() => {
    const store = useEditorStore.getState();
    if (
      !externalConflict ||
      store.externalFileConflicts.get(externalConflict.path) !== externalConflict
    )
      return;
    if (typeof externalConflict.diskContent === 'string') {
      // 记住已确认的磁盘版本，避免重复的文件监听事件再次弹出同一冲突。
      // 用户下次主动保存时可以覆盖这个版本。
      rememberDiskBaseline(externalConflict.path, externalConflict.diskContent, externalConflict);
    }
    store.clearExternalFileConflict(externalConflict.path, externalConflict);
  }, [externalConflict]);

  /** 用外部磁盘版本替换编辑内容。 */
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

  /** 将冲突中的编辑版本另存。 */
  const handleSaveExternalAs = useCallback(async () => {
    if (!externalConflict) return;
    if (useEditorStore.getState().activeTabId === externalConflict.tabId) await saveAsDialog();
  }, [externalConflict, saveAsDialog]);

  /** 按指针坐标判断拖放区域。 */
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

  /** 显示当前拖放目标。 */
  const showDropRegion = useCallback((region) => {
    setFileDrop((previous) =>
      previous?.kind === region?.kind &&
      previous?.directory === region?.directory &&
      ['x', 'y', 'width', 'height'].every((key) => previous?.rect[key] === region?.rect[key])
        ? previous
        : region,
    );
  }, []);
  /** 等待用户选择重名文件处理方式。 */
  const resolveDropConflict = useCallback(
    (source, path) =>
      new Promise((resolve) => {
        setDropConflict({ source, path, resolve });
      }),
    [],
  );
  /** 收起冲突提示并返回选择。 */
  const finishDropConflict = (name) => {
    dropConflict?.resolve(name);
    setDropConflict(null);
  };
  /** 按目标区域接收外部文件。 */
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
      /** 随拖动坐标更新目标。 */
      onMove: (gesture) => {
        if (!internalDrag) lastDragPositionRef.current = null;
        internalDrag = true;
        showDropRegion(getDropRegion(gesture));
      },
      /** 释放指针时结束拖动。 */
      onRelease: (gesture) =>
        handleFileDrop([gesture.id], getDropRegion(gesture), gesture.ctrlKey ? 'copy' : null),
      /** 清理本次拖放状态。 */
      onEnd: () => {
        internalDrag = false;
        showDropRegion(null);
      },
      /** 处理拖放失败并撤销高亮。 */
      onError: (error) =>
        useNotificationStore.getState().notify('error', t('drag.failed'), String(error)),
    });
    /** 移除残留的投放提示。 */
    const clear = () => {
      lastDragPositionRef.current = null;
      if (!internalDrag) showDropRegion(null);
    };
    if (window.__TAURI_INTERNALS__) {
      /** 刷新拖入文件的落点。 */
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
    /** 允许在有效区域放下文件。 */
    const over = (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      const region = getDropRegion({ x: event.clientX, y: event.clientY });
      event.dataTransfer.dropEffect = region?.kind === 'editor' ? 'copy' : 'none';
      showDropRegion(region?.kind === 'editor' ? region : null);
    };
    /** 接收浏览器投放的文件。 */
    const drop = (event) => {
      clear();
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length) return;
      event.preventDefault();
      if (getDropRegion({ x: event.clientX, y: event.clientY })?.kind !== 'editor') return;
      void openDroppedBrowserFiles(files);
    };
    /** 离开目标时清除指示。 */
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
  /** 处理工作区全局鼠标按下事件。 */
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
                onTourReady={onboarding === 'preparing' ? startTour : undefined}
                onResolveRecovery={handleResolveRecovery}
              />
            </RuntimeErrorBoundary>
          </>
        }
        consolePanel={<OutputConsole />}
        footer={<Footer />}
        dragOverlay={fileDrop && (
          <Bounds
            className={`drag-overlay drag-overlay--${fileDrop.kind}`}
            aria-hidden="true"
            rect={fileDrop.rect}
          />
        )}
      />
      {(onboarding === 'setup' || onboarding === 'preparing') && (
        <Suspense fallback={null}>
          <InitialSetup onLaunch={launchEditor} />
        </Suspense>
      )}
      {onboarding && onboarding !== 'setup' && !crtBoot && (
        <Suspense fallback={null}>
          <Onboarding
            automatic={onboarding !== 'manual'}
            preparing={onboarding === 'preparing'}
            onClose={() => setOnboarding(null)}
          />
        </Suspense>
      )}
      <Suspense fallback={null}>
        {dropConflict && (
          <FileDropConflict
            key={dropConflict.path}
            {...dropConflict}
            resolve={finishDropConflict}
          />
        )}
        <ExtensionHost />

        {unsavedPrompt.open && <UnsavedChangesModal {...unsavedPrompt} />}
      </Suspense>
      <TaskList />
      <VersionList />
      {/* 更新后的入场动画盖在所有内容之上，播完自行卸载 */}
      {crtBoot && <CrtBoot onDone={finishWorkspaceEntry} />}
    </>
  );
}

export default App;
