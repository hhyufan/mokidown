import { broadcastToPlugins } from '@utils/pluginBus';
import { saveImageSession } from '@/services/imageTabSessions';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { open, save } from '@/services/fileDialog';
import {
  readFileContent,
  saveFile,
  writeFileContent,
  checkFileExists,
  getFileInfo,
  locateDirectoryEntry,
  renameFile,
  startFileWatching,
  stopFileWatching,
  historyCapture,
  showInExplorer,
  getAppDocumentsDir,
  isSafUri,
  safDisplayName,
  registerWebFile,
  registerWebDirectory,
  isWebPath,
} from '@utils/tauriApi';
import {
  isAndroidSafAvailable,
  pickFolder as safPickFolder,
  pickFile as safPickFile,
  childExists as safChildExists,
  createFileUnder as safCreateFileUnder,
} from '@utils/androidSaf';
import useEditorStore from '@store/useEditorStore';
import useFileStore, { selectNewFileDirectory } from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import useNotificationStore from '@store/useNotificationStore';
import usePluginContributions from '@store/usePluginContributions';

import { getBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import { debounceByKey } from '@utils/debounce';
import { hideMovedExplorerEntry, loadWorkspaceFiles, runWorkspaceCreate } from '@/services/workspaceFiles';
import { presentPluginFiles } from '@/services/pluginFilePresentation';
import { isAndroidRuntime } from '@utils/platform';
import { rememberDiskBaseline, withFileMove, withFileOperation } from '@/services/localFileGuard';
import { applyWorkspaceMove, hasOpenDestination } from '@/services/workspaceMoves';
import { invoke } from '@utils/tauriInvoke';
import { reconcileFileChange, saveExistingFile } from '@/services/localFileOperations';
import i18n from '@/i18n';
import { untitledFileName } from '@utils/untitledFileName';
import { explorerPathKey, splitFileName } from '@utils/pathUtils';
import { DEFAULT_FILE_EXTENSION } from '@utils/newFileDefaults';
import { prepareWorkspaceRenderer } from '@utils/editorRendererBoot';
import { decodeTextBytes, MAX_TEXT_BYTES, TextFileError } from '@utils/textFilePolicy';
import { rasterImageType, rasterImageTypes } from '@utils/imageFileTypes';

// 站点体验版可通过浏览器的文件系统访问接口选取文件，桌面构建会移除这些分支。
const webDemo = typeof __MOKI_WEB_DEMO__ !== 'undefined' && __MOKI_WEB_DEMO__;
const webImageTypes = Object.entries({ ...rasterImageTypes, svg: 'image/svg+xml' })
  .reduce((types, [ext, mime]) => {
    (types[mime] ??= []).push(`.${ext}`);
    return types;
  }, {});

let newFileTabQueue = Promise.resolve();
let newFileIntent = 0;

/** 确定新建文件的激活方式。 */
function newFileActivation() {
  const intent = ++newFileIntent;
  if (useFileStore.getState().createdFileReveal) {
    useFileStore.setState({ createdFileReveal: null });
  }
  return () => intent === newFileIntent;
}

/** 向文件浏览器请求新建条目。 */
function requestExplorerNewFile() {
  window.dispatchEvent(new CustomEvent('explorer:newFileRequest', { detail: newFileActivation() }));
}

/**
 * 根据现有路径格式推断应使用的分隔符。
 *
 * @param {string} path 现有路径。
 * @returns {string} Windows 风格返回 `\`，否则返回 `/`。
 */
function getPathSeparator(path) {
  return path.includes('\\') ? '\\' : '/';
}

/**
 * 轻量路径拼接。
 *
 * 对普通本地路径按平台分隔符拼接；对 SAF URI 仅保留一个兜底字符串形式，
 * 真正需要创建子文档时仍应走下方 SAF 专用辅助逻辑。
 */
function joinPath(dirPath, fileName) {
  if (!dirPath) return fileName;
  // SAF tree URI 不能像普通路径那样直接用斜杠拼出真实子 URI；真正可写的
  // 子文档 URI 必须通过 DocumentsContract/Bridge 获取，因此需要创建子文件时
  // 应调用本文件中的 SAF 专用辅助逻辑，而不是只做字符串拼接。
  if (isSafUri(dirPath)) return `${dirPath}/${encodeURIComponent(fileName)}`;
  const sep = getPathSeparator(dirPath);
  return `${dirPath.replace(/[\\/]+$/, '')}${sep}${fileName}`;
}

/**
 * 从指定序号查找未被占用的默认文件名。本地文件分批并发检测，SAF 按顺序查询文档提供方。
 * 创建前调用方仍须检查文件是否刚被其他进程占用。
 */
export async function getNextNewFileName(directory, { stem, extension = DEFAULT_FILE_EXTENSION, startIndex = 1 }) {
  /** 构造下一个可用名称候选。 */
  const candidate = (index) => {
    const name = untitledFileName(index, extension, stem);
    return { index, name, stem: name.slice(0, -extension.length) };
  };
  if (isSafUri(directory)) {
    let next = candidate(startIndex);
    while (await safChildExists(directory, next.name)) next = candidate(next.index + 1);
    return next;
  }
  const first = candidate(startIndex);
  if (!await checkFileExists(joinPath(directory, first.name))) return first;
  const batchSize = 8;
  for (let index = startIndex + 1; ; index += batchSize) {
    const batch = Array.from({ length: batchSize }, (_, offset) => candidate(index + offset));
    const exists = await Promise.all(batch.map(({ name }) => checkFileExists(joinPath(directory, name))));
    const available = exists.findIndex((occupied) => !occupied);
    if (available >= 0) return batch[available];
  }
}

/**
 * 为未命名标签生成适合保存对话框使用的建议文件名。
 *
 * @param {object | null | undefined} tab 标签对象。
 * @returns {string} 带扩展名的建议文件名。
 */
function ensureSuggestedFileName(tab) {
  const rawName = (tab?.name || '').trim() || 'Untitled';
  if (rawName.includes('.')) return rawName;
  const ext = (tab?.ext || 'md').replace(/^\.+/, '');
  return ext ? `${rawName}.${ext}` : rawName;
}

/**
 * 从 store 中读取标签的最新快照，并以缓冲区内容覆盖落后的正文。
 *
 * @param {string} tabId 标签 id。
 * @returns {object | null} 含最新内容与修改状态的标签对象。
 */
function getLiveTabById(tabId) {
  if (!tabId) return null;
  const state = useEditorStore.getState();
  const tab = state.tabs.find((item) => item.id === tabId) || null;
  if (!tab) return null;
  const meta = state.tabRenderList.find((item) => item.id === tabId);
  return {
    ...tab,
    content: getBuffer(tab.id, tab.content),
    modified: meta?.modified ?? tab.modified,
  };
}

/**
 * 为一次自动保存跟踪原标签和内容版本。无论是定时写入还是关闭前补存，
 * 等待磁盘期间切换开关、关闭标签、重载或出现冲突都要让旧请求失效。
 * 调用方结束时也要 abort，以解除两个订阅。
 */
function watchAutoSave(path, tabId, revision) {
  const controller = new AbortController();
  const stopConfig = useConfigStore.subscribe(state => {
    if (!state.autoSave) controller.abort();
  });
  const stopEditor = useEditorStore.subscribe((state, previous) => {
    if (state.tabs === previous.tabs && state.externalFileConflicts === previous.externalFileConflicts) return;
    const tab = state.tabs.find(item => item.id === tabId);
    if (!tab?.modified || tab.path !== path || (tab.contentRevision ?? 0) !== revision ||
        state.externalFileConflicts.has(path)) controller.abort();
  });
  controller.signal.addEventListener('abort', () => {
    stopConfig();
    stopEditor();
  }, { once: true });
  return controller;
}

/**
 * 判断当前界面是否正处于已打开目录的资源管理器视图。
 *
 * @returns {boolean} 当前存在可直接保存的 Explorer 目录时返回 `true`。
 */
function hasOpenExplorerDirectory() {
  const { sidebarVisible, sidebarView } = useEditorStore.getState();
  const currentDir = useFileStore.getState().currentDir;
  return Boolean(currentDir && sidebarVisible && sidebarView === 'explorer');
}

/** 读取磁盘版本信息。 */
async function readFileMetadata(path) {
  try {
    return await getFileInfo(path);
  } catch {
    return null;
  }
}

/** 区分写入权限不足的失败。 */
function isWriteDenied(message) {
  return /\bos error (?:5|13)\b|access is denied|permission denied|拒绝访问/i.test(message);
}

/** 等待目标路径上已开始的移动，在持有写入队列时检查标签归属，防止覆盖刚刚迁入的文档。 */
function writeSaveAsTarget(tab, path, content) {
  return withFileOperation(path, () => {
    if (hasOpenDestination(path, tab.id)) {
      return { success: false, message: i18n.t('sidebar.explorer.fileExists') };
    }
    return saveFile(path, content, tab.encoding, { operationHeld: true });
  });
}

/**
 * 连接编辑器、文件树和系统文件接口，提供打开、保存、创建、改名及拖放处理。
 * 延迟保存绑定原始标签，触发时重新读取实时缓冲区，防止切换标签后写错文档。
 */
export function useFileManager() {
  const {
    openFile: openTab,

    markTabSaved,
    createUntitledTab,
    updateTabPath,
  } = useEditorStore.getState();
  const { addRecentFile } = useFileStore.getState();
  const notify = useNotificationStore.getState().notify;
  const t = useMemo(() => i18n.t.bind(i18n), []);
  const isAndroid = isAndroidRuntime();
  const pendingUntitledSaveRef = useRef(new Set());
  const dismissedAutoSavePromptRef = useRef(new Set());
  const androidDocsDirRef = useRef(null);
  const androidBootstrappedRef = useRef(false);

  // 解析并缓存应用专属 Documents 目录。Android 上它通常位于
  // `/data/data/com.mokidown.app/files/Documents`，是无需额外权限或 SAF
  // 即可稳定写入的位置；桌面端通常不走这里，因为用户可以通过对话框自由选路。
  /**
   * 解析并缓存应用私有 Documents 目录。
   *
   * @returns {Promise<string | null>} 可写目录路径；失败时返回 `null`。
   */
  const ensureAndroidDocsDir = useCallback(async () => {
    if (androidDocsDirRef.current) return androidDocsDirRef.current;
    try {
      const dir = await getAppDocumentsDir();
      androidDocsDirRef.current = dir;
      return dir;
    } catch (err) {
      notify('error', t('notification.error'), String(err));
      return null;
    }
  }, [notify, t]);

  /**
   * 创建新文件入口。
   *
   * 若当前已打开目录，则切换为 Explorer 内联新建流程；否则创建未命名标签。
   *
   * @returns {void}
   */
  const createNewFile = useCallback(() => {
    const { currentDir, explorerMode, projectRootCollapsed } = useFileStore.getState();
    if (explorerMode === 'project' && projectRootCollapsed) return;
    if (currentDir) {
      requestExplorerNewFile();
      return;
    }
    createUntitledTab();
  }, [createUntitledTab]);

  // Android 没有可直接复用的原生选目录对话框，而公共存储目录又依赖权限或 SAF。
  // 首次初始化时自动挂载应用私有 Documents 目录，让资源管理器和“保存”动作
  // 从一开始就拥有真实且可持久化的落点。
  useEffect(() => {
    if (!isAndroid || androidBootstrappedRef.current) return;
    androidBootstrappedRef.current = true;

    (async () => {
      const dir = await ensureAndroidDocsDir();
      if (!dir) return;
      const { currentDir } = useFileStore.getState();
      if (!currentDir) {
        try {
          await loadWorkspaceFiles(dir, { navigate: true });
        } catch (_) {
          // 这里只做尽力初始化。Rust 命令已保证目录存在；若仍失败，用户可以
          // 稍后通过资源管理器工具栏手动重试。
        }
      }
    })();
  }, [ensureAndroidDocsDir, isAndroid]);

  /**
   * 加载指定目录，并同步更新当前目录与文件列表。
   *
   * @param {string} dirPath 目标目录路径或 SAF tree URI。
   * @returns {Promise<void>}
   */
  const loadDirectory = useCallback(
    async (dirPath) => {
      if (webDemo && !window.__TAURI_INTERNALS__) {
        if (!isWebPath(dirPath)) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.openDirectory'));
          return;
        }
        if (/^web:(\/\/?)?$/.test(String(dirPath).replace(/\/+$/, ''))) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.rootDirectory'));
          return;
        }
      }
      try {
        await loadWorkspaceFiles(dirPath, { navigate: true });
      } catch (err) {
        notify('error', t('notification.error'), String(err));
      }
    },
    [notify, t],
  );

  /**
   * 仅刷新目录内容，不推进目录导航历史。
   *
   * 供回退/前进逻辑复用，避免在“回到上一级目录”时再写入一条新的历史项。
   */
  // 仅重载目标目录文件列表，不修改导航历史；回退/前进逻辑会自行维护历史指针。
  /**
   * 仅刷新目录文件列表，不修改当前目录导航状态。
   *
   * @param {string} dirPath 目标目录路径或 SAF tree URI。
   * @returns {Promise<void>}
   */
  const loadFilesOnly = useCallback(
    async (dirPath) => {
      if (webDemo && !window.__TAURI_INTERNALS__) {
        if (!isWebPath(dirPath)) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.openDirectory'));
          return;
        }
        if (/^web:(\/\/?)?$/.test(String(dirPath).replace(/\/+$/, ''))) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.rootDirectory'));
          return;
        }
      }
      try {
        await loadWorkspaceFiles(dirPath);
      } catch (err) {
        notify('error', t('notification.error'), String(err));
      }
    },
    [notify, t],
  );

  // 供 TabBar 的 “+” 和资源管理器工具栏的 “+” 复用：
  // 若当前已打开目录，则触发资源管理器内联新建文件；
  // 若尚未打开目录，则先加载目录，再展示资源管理器内联输入框。
  /**
   * 通过目录选择或现有 Explorer 目录触发“新建文件”流程。
   *
   * @returns {Promise<void>}
   */
  const createFileWithDialog = useCallback(async () => {
    const { currentDir, explorerMode, projectRootCollapsed } = useFileStore.getState();
    if (explorerMode === 'project' && projectRootCollapsed) return;
    if (currentDir) {
      requestExplorerNewFile();
      return;
    }

    if (isAndroid) {
      // 优先走 SAF 目录选择器，让用户可访问 Documents、Downloads、SD 卡

      // Documents 目录，保持旧行为而不是直接退回未命名标签。
      if (isAndroidSafAvailable()) {
        try {
          const treeUri = await safPickFolder();
          if (!treeUri) return;
          await loadDirectory(treeUri);
          requestAnimationFrame(requestExplorerNewFile);
          return;
        } catch (err) {
          notify('error', t('notification.error'), String(err));
          return;
        }
      }
      const dir = await ensureAndroidDocsDir();
      if (!dir) {
        createUntitledTab();
        return;
      }
      await loadDirectory(dir);
      requestAnimationFrame(requestExplorerNewFile);
      return;
    }

    try {
      const { open: openDialog } = await import('@/services/fileDialog');
      const dir = await openDialog({ directory: true });
      if (!dir) return;

      const dirPath = typeof dir === 'string' ? dir : dir.path;
      await loadDirectory(dirPath);
      // 等一帧让 React 根据新的 currentDir 完成渲染，再展示内联输入框。
      requestAnimationFrame(requestExplorerNewFile);
    } catch (err) {
      notify('error', t('notification.error'), String(err));
    }
  }, [createUntitledTab, ensureAndroidDocsDir, isAndroid, loadDirectory, notify, t]);

  /**
   * 在标签首次获得真实保存路径后，统一完成状态回写与同步登记。
   *
   * @param {object} tab 被保存的标签对象。
   * @param {string} path 新路径或 SAF URI。
   * @param {string} [source='manual-save'] 保存来源标识。
   * @returns {Promise<string>}
   */
  const finalizeSavedTab = useCallback(
    async (tab, path) => {
      const name = isSafUri(path)
        ? (await readFileMetadata(path))?.name || safDisplayName(path)
        : path.split(/[\\/]/).pop();
      const ext = name.split('.').pop() || '';
      const currentDir = useFileStore.getState().currentDir;

      updateTabPath(tab.id, path, name);
      markTabSaved(path, tab.content);
      addRecentFile({ name, path, ext });
      if (!isAndroid) startFileWatching(path).catch(() => {});

      if (currentDir && path.startsWith(currentDir.replace(/[\\/]+$/, ''))) {
        await loadDirectory(currentDir);
      }
      return name;
    },
    [addRecentFile, isAndroid, loadDirectory, markTabSaved, updateTabPath],
  );

  /**
   * 将未命名标签真正持久化到磁盘或 SAF 文档树。
   *
   * 桌面端优先走 Save As；Android 优先落到应用文档目录或当前 Explorer
   * 目录，从而保证首次保存始终能产生一个可同步、可再次打开的真实路径。
   */
  /**
   * 为未命名文件生成一个不会与现有条目冲突的目标路径。
   *
   * @param {string} dirPath 父目录路径或 SAF tree URI。
   * @param {string} fileName 建议文件名。
   * @returns {Promise<string>} 可直接用于保存的唯一路径或子文档 URI。
   */
  const buildUniqueUntitledPath = useCallback(async (dirPath, fileName) => {
    const { stem: base, extension: ext } = splitFileName(fileName);

    // SAF tree URI 不能像普通路径那样直接拼出子 URI。这里先用 `safChildExists`
    // 探测候选文件名，再创建一个空文档，拿到真正可写的 `content://...` 子 URI。
    if (isSafUri(dirPath)) {
      let candidate = fileName;
      let index = 1;
      while (await safChildExists(dirPath, candidate)) {
        index += 1;
        candidate = `${base} (${index})${ext}`;
      }
      try {
        const childUri = await safCreateFileUnder(dirPath, candidate);
        return childUri || joinPath(dirPath, candidate);
      } catch (_) {
        // 最差情况下，后续 `saveFile()` 会抛出真实错误；这里保留一个可继续执行
        // 的兜底路径，避免保存流程卡死在“无法生成目标路径”上。
        return joinPath(dirPath, candidate);
      }
    }

    let index = 1;
    let candidate = joinPath(dirPath, fileName);
    while (await checkFileExists(candidate)) {
      index += 1;
      candidate = joinPath(dirPath, `${base} (${index})${ext}`);
    }
    return candidate;
  }, []);

  /**
   * 触发“另存为”流程，为指定标签选择新的落点。
   *
   * @returns {Promise<object|void>} 成功时返回新标签标识，取消或失败时保留当前标签。
   */
  const saveTabAs = useCallback(async (tabId) => {
    flushEditorBuffer(tabId);
    const tab = getLiveTabById(tabId);
    if (!tab || tab.builtin) return;
    if (tab.image) return saveImageSession(tab.id, true);

    try {
      // Android 没有统一可用的原生另存为对话框，因此回退到应用私有 Documents
      // 目录，并对重名文件自动补上 “ (n)” 后缀，避免静默覆盖。
      let path;
      if (isAndroid) {
        const dir = await ensureAndroidDocsDir();
        if (!dir) return;
        path = await buildUniqueUntitledPath(dir, ensureSuggestedFileName(tab));
      } else {
        path = await save({
          defaultPath: ensureSuggestedFileName(tab),
          filters: [
            { name: 'Markdown', extensions: ['md'] },
            { name: 'Text', extensions: ['txt'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });
      }
      if (path) {
        const result = await writeSaveAsTarget(tab, path, tab.content);
        if (result.success) {
          const name = path.split(/[\\/]/).pop();
          const ext = name.split('.').pop() || '';

          updateTabPath(tab.id, path, name);
          markTabSaved(path, tab.content);
          if (!isAndroid) {
            if (tab.path && tab.path !== path) void stopFileWatching(tab.path).catch(() => {});
            void startFileWatching(path).catch(() => {});
          }
          addRecentFile({ name, path, ext });
          broadcastToPlugins({ type: 'event', name: 'didSave', payload: { path, name } });
          return { ok: true, tabId: path };
        } else {
          notify('error', t('notification.error'), result.message);
        }
      }
    } catch (err) {
      notify('error', t('notification.error'), String(err));
    }
  }, [
    addRecentFile,
    buildUniqueUntitledPath,
    ensureAndroidDocsDir,
    isAndroid,
    markTabSaved,
    notify,
    t,
    updateTabPath,
  ]);
  /** 打开另存位置选择器。 */
  const saveAsDialog = useCallback(
    () => saveTabAs(useEditorStore.getState().activeTabId),
    [saveTabAs],
  );

  /** 显示保存错误与可用的恢复操作。 */
  const notifySaveFailure = useCallback((tab, path, message) => {
    if (!isAndroid && isWriteDenied(message)) {
      notify('error', t('notification.error'), t('error.saveAccessDenied', { path }), 10000, {
        label: t('sync.conflict.saveAs'),
        /** 为当前标签改用另存流程。 */
        run: () => saveTabAs(tab.id),
      });
    } else {
      notify('error', t('notification.error'), message);
    }
  }, [isAndroid, notify, saveTabAs, t]);

  /**
   * 将未命名标签持久化为真实文件。
   *
   * @param {object} tab 待保存标签。
   * @param {{allowDialog?: boolean, source?: string}} [options={}] 保存选项。
   * @returns {Promise<string | null>} 保存成功后的路径；失败或取消时返回 `null`。
   */
  const persistUntitledTab = useCallback(
    async (tab, options = {}) => {
      if (!tab || tab.path) return null;
      if (pendingUntitledSaveRef.current.has(tab.id)) return null;

      pendingUntitledSaveRef.current.add(tab.id);
      const content = options.replacement ?? tab.content;
      try {
        const currentDir = useFileStore.getState().currentDir;
        const canSaveToExplorerDir = hasOpenExplorerDirectory();
        let targetPath = '';

        if (isAndroid && currentDir && canSaveToExplorerDir) {
          const suggestedName = ensureSuggestedFileName(tab);
          targetPath = await buildUniqueUntitledPath(currentDir, suggestedName);
        } else if (isAndroid) {
          // Android 没有可直接使用的原生保存对话框，因此回退到应用私有
          // Documents 目录，并自动为重名文件追加序号，确保首次保存一定能真正落盘。
          const dir = await ensureAndroidDocsDir();
          if (!dir) return null;
          const suggestedName = ensureSuggestedFileName(tab);
          targetPath = await buildUniqueUntitledPath(dir, suggestedName);
        } else if (webDemo && !window.__TAURI_INTERNALS__) {
          // 浏览器必须在用户手势中打开保存选择器，自动保存无法弹出时保留草稿。
          if (!options.allowDialog || !window.showSaveFilePicker) return null;
          const handle = await window.showSaveFilePicker({
            suggestedName: ensureSuggestedFileName(tab),
            types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }],
          });
          const file = await handle.getFile();
          targetPath = `web://${file.name}`;
          registerWebFile(targetPath, handle, content);
        } else if (options.allowDialog) {
          const selected = await save({
            defaultPath: ensureSuggestedFileName(tab),
            filters: [
              { name: 'Markdown', extensions: ['md'] },
              { name: 'Text', extensions: ['txt'] },
              { name: 'All Files', extensions: ['*'] },
            ],
          });
          if (!selected) {
            if (options.source === 'auto-save') {
              dismissedAutoSavePromptRef.current.add(tab.id);
            }
            return null;
          }
          targetPath = selected;
        } else {
          return null;
        }

        const result = await writeSaveAsTarget(tab, targetPath, content);
        if (!result.success) {
          notifySaveFailure(tab, targetPath, result.message);
          return null;
        }

        dismissedAutoSavePromptRef.current.delete(tab.id);
        const live = getLiveTabById(tab.id);
        if (
          options.replacement !== undefined &&
          live &&
          !live.path &&
          live.content === tab.content &&
          live.contentRevision === tab.contentRevision
        ) {
          useEditorStore.getState().replaceTabContent(tab.id, { content });
        }
        const name = await finalizeSavedTab(
          { ...tab, content },
          targetPath,
          options.source === 'auto-save' ? 'auto-save' : 'save-as',
        );
        // 另存为成功后也通知插件，便于同步新文件。
        broadcastToPlugins({
          type: 'event',
          name: 'didSave',
          payload: { path: targetPath, name },
        });
        return targetPath;
      } catch (err) {
        notify('error', t('notification.error'), String(err));
        return null;
      } finally {
        pendingUntitledSaveRef.current.delete(tab.id);
      }
    },
    [buildUniqueUntitledPath, ensureAndroidDocsDir, finalizeSavedTab, isAndroid, notify, notifySaveFailure, t],
  );

  // 普通输入仍在停顿一秒后保存。连续输入最多等五秒，各文档独立计时。
  const autoSaveQueue = useMemo(() => {
    const jobs = new Map();
    const save = debounceByKey(async (path, job) => {
      const { tabId, revision, controller: { signal } } = job;
      // 慢盘写入期间可能再次到期，只保留一次补存意图，不在文件队列里堆积整篇正文。
      if (job.saving) {
        job.retry = true;
        return;
      }
      const live = getLiveTabById(tabId);
      if (signal.aborted || !live?.modified || !useConfigStore.getState().autoSave) return;
      job.saving = true;
      try {
        const result = await saveExistingFile(path, live.content, undefined, tabId, revision, { signal });
        if (signal.aborted) return;
        // 截止时间恰逢输入法组词时，保留任务，下次再读取提交后的最新缓冲区。
        if (result.composing) job.retry = true;
        else if (!result.success && !isAndroid && isWriteDenied(result.message) && !job.denied) {
          job.denied = true;
          notifySaveFailure(live, path, result.message);
        }
      } catch {
        // 自动保存失败时保留未保存状态，用户仍可手动保存。
      } finally {
        job.saving = false;
        if (job.retry && !signal.aborted) {
          job.retry = false;
          save(path, job);
        }
      }
    }, 1000, 5000);

    /** 安排待处理文件操作。 */
    const schedule = (path, tabId, revision) => {
      if (useEditorStore.getState().externalFileConflicts.has(path)) return;
      if (!jobs.has(path)) {
        // 仅监听待保存文档。关闭后重开同一路径、手动保存或切换开关，
        // 都不能复用上一轮的截止时间或已排队的写入。
        const controller = watchAutoSave(path, tabId, revision);
        controller.signal.addEventListener('abort', () => {
          save.cancel(path);
          jobs.delete(path);
        }, { once: true });
        jobs.set(path, { tabId, revision, controller, saving: false, retry: false });
      }
      save(path, jobs.get(path));
    };
    return { schedule,
      /** 清理文件任务和监听。 */
      dispose: () => jobs.forEach(job => job.controller.abort()) };
  }, [isAndroid, notifySaveFailure]);
  useEffect(() => autoSaveQueue.dispose, [autoSaveQueue]);

  /**
   * 保存指定标签；不传 id 时保存当前活动标签。延迟任务必须携带原文档 id。
   *
   * @returns {void}
   */
  const triggerAutoSave = useCallback(
    (tabId) => {
      const autoSave = useConfigStore.getState().autoSave;
      if (!autoSave) return;
      const tab =
        typeof tabId === 'string'
          ? getLiveTabById(tabId)
          : useEditorStore.getState().getActiveTab();
      if (!tab?.modified || tab.image) return;

      if (!tab.path) {
        // 桌面端未命名草稿留在内存中，等用户主动保存或另存为。
        if (!isAndroid) return;
        const canSaveToExplorerDir = hasOpenExplorerDirectory();
        if (!canSaveToExplorerDir && dismissedAutoSavePromptRef.current.has(tab.id)) return;
        persistUntitledTab(tab, { allowDialog: !canSaveToExplorerDir, source: 'auto-save' });
        return;
      }
      autoSaveQueue.schedule(tab.path, tab.id, tab.contentRevision ?? 0);
    },
    [autoSaveQueue, isAndroid, persistUntitledTab],
  );

  /**
   * 按路径或 URI 打开文件，并根据来源选择本地或 external 标签模式。
   *
   * @param {string} filePath 本地路径、SAF URI 或云路径。
   * @param {string} fileName 展示文件名。
   * @returns {Promise<boolean | undefined>}
   */
  const openFileFromPath = useCallback(
    async (filePath, fileName, options) => {
      if (webDemo && !window.__TAURI_INTERNALS__ && !isWebPath(filePath)) {
        notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.openFile'));
        return;
      }
      if (rasterImageType(fileName)) {
        if (options?.isCurrent?.() === false) return false;
        const opened = openTab({ name: fileName, path: filePath, image: true }, options);
        if (opened === false) return false;
        addRecentFile({ name: fileName, path: filePath, ext: fileName.split('.').pop() });
        return true;
      }

      // external 标签打开；首次保存再走另存为并把本地路径登记到服务端。

      try {
        // 重新选中标签时必须对照上次确认的磁盘版本，否则会漏掉后台发生的外部修改。
        const existing = !options?.newlyCreated && useEditorStore.getState().getTabByPath(filePath);
        const ext = fileName.split('.').pop() || '';
        // 首次打开时让渲染器与磁盘读取并行。已打开的标签直接复用当前实例和缓冲区。
        if (!existing && !options?.activate) {
          const tab = { name: fileName, path: filePath, ext };
          void prepareWorkspaceRenderer(tab, useEditorStore.getState().viewMode).catch(() => {});
        }
        const result = options?.newlyCreated
          ? { success: true, content: '' }
          : existing
            ? { ...existing, success: true }
            : await readFileContent(filePath);
        if (result.success) {
          const alreadyOpen = useEditorStore.getState().getTabByPath(filePath);
          // 读盘时可能已从另一个入口打开同一文档。监听与版本核对必须沿用标签的真实路径。
          if (!options?.newlyCreated && alreadyOpen) filePath = alreadyOpen.path;
          if (options?.isCurrent?.() === false) return false;
          const opened = openTab({
            name: fileName,
            path: filePath,
            content: result.content || '',
            encoding: result.encoding || 'UTF-8',
            lineEnding: result.line_ending || 'LF',
          }, options);
          if (opened === false) return false;
          if (alreadyOpen && !options?.newlyCreated) {
            await reconcileFileChange(filePath, { isCurrent: options?.isCurrent });
            // 核对期间文档可能已经移动或关闭，过期回执不能重新注册旧路径。
            if (useEditorStore.getState().getTabByPath(filePath)?.id !== alreadyOpen.id) return false;
          } else {
            rememberDiskBaseline(filePath, result.content || '', result);
          }
          // 新打开的文件强制记录起始版本，即使与上次历史内容完全相同。
          // 已打开标签的重复选择不产生记录，定时/退出快照仍按内容去重。
          if (!isAndroid && (options?.newlyCreated || !alreadyOpen)) {
            historyCapture(filePath, result.content || '', { force: true }).catch(() => {});
          }
          addRecentFile({ name: fileName, path: filePath, ext });
          if (!isAndroid) startFileWatching(filePath).catch(() => {});
          broadcastToPlugins({
            type: 'event',
            name: 'didOpen',
            payload: { path: filePath, name: fileName },
          });
          return true;
        } else {
          notify(
            result.blockedReason ? 'warning' : 'error',
            t('notification.error'),
            result.message,
          );
          return false;
        }
      } catch (err) {
        notify('error', t('notification.error'), String(err));
        return false;
      }
    },
    [addRecentFile, isAndroid, notify, openTab, t],
  );

  /**
   * 在当前 Explorer 目录下创建新文件，并在成功后立即打开。
   *
   * @param {string} fileName 用户输入的目标文件名。
   * @returns {Promise<{ok: boolean, path?: string}>} 创建结果。
   */
  const createFileInCurrentDir = useCallback(
    async (fileName, directory = useFileStore.getState().currentDir, { retryName = false, activate, reveal = activate, projectDestination } = {}) => {
      const currentDir = directory;
      const trimmed = (fileName || '').trim();
      if (!currentDir) {
        notify('error', t('notification.error'), t('sidebar.explorer.openFolder'));
        return { ok: false };
      }
      if (!trimmed || /[\\/]/.test(trimmed)) {
        notify('error', t('notification.error'), t('sidebar.explorer.invalidFileName'));
        return { ok: false };
      }

      const previousIndexId = useFileStore.getState().directoryIndex?.id;
      /** 检查目标名称是否已占用。 */
      const nameTaken = () => {
        if (!retryName) notify('error', t('notification.error'), t('sidebar.explorer.fileExists'));
        return { ok: false, nameTaken: true };
      };
      /** 新建成功后衔接标签激活。 */
      const completeCreate = async (path) => {
        const modifiedMs = Date.now();
        const providers = usePluginContributions.getState().filePresentations;
        const [entry] = await presentPluginFiles([{
          path, name: trimmed, is_file: true, is_dir: false, size: 0,
          modified: Math.floor(modifiedMs / 1000), modified_ms: modifiedMs,
        }], providers);
        if (entry && !projectDestination) {
          const { directoryIndex } = useFileStore.getState();
          const position = directoryIndex?.path === currentDir && directoryIndex.id !== previousIndexId
            ? await locateDirectoryEntry(directoryIndex.id, path).catch(() => null) : null;
          if (position == null || position < 0) {
            useFileStore.setState((state) => state.currentDir === currentDir
              ? { createdFiles: [...state.createdFiles, { ...entry, presentationProviders: providers }] } : state);
          }
        }
        const workspaceDir = projectDestination?.root || currentDir;
        if (entry && useFileStore.getState().currentDir === workspaceDir) {
          if (projectDestination) {
            useFileStore.setState((state) => ({
              createdFiles: [...state.createdFiles, {
                ...entry, presentationProviders: providers, projectParent: projectDestination.parent,
              }],
            }));
          }
          if (reveal?.() !== false) useFileStore.setState({
            createdFileReveal: { directory: workspaceDir, entry, parent: projectDestination?.parent },
          });
        }
        return { ok: true, path, entry };
      };

      try {
        // SAF 场景下要通过 bridge 直接创建文档，拿到真实子 URI；同时让
        // DocumentsProvider 自己负责校验非法字符等命名规则，而不是拖到写入时再报错。
        if (isSafUri(currentDir)) {
          if (await safChildExists(currentDir, trimmed)) return nameTaken();
          const childUri = await safCreateFileUnder(currentDir, trimmed);
          if (!childUri) {
            if (await safChildExists(currentDir, trimmed)) return nameTaken();
            notify('error', t('notification.error'), t('sidebar.explorer.invalidFileName'));
            return { ok: false };
          }
          await withFileOperation(childUri, () =>
            openFileFromPath(childUri, trimmed, { activate, newlyCreated: true }));
          return await completeCreate(childUri);
        }

        const targetPath = joinPath(currentDir, trimmed);
        const created = await withFileOperation(targetPath, async () => {
          if (await checkFileExists(targetPath)) return false;
          try {
            await runWorkspaceCreate(targetPath, () => writeFileContent(targetPath, '', { createOnly: true }));
          } catch (error) {
            if (await checkFileExists(targetPath).catch(() => false)) return false;
            throw error;
          }
          await openFileFromPath(targetPath, trimmed, { activate, newlyCreated: true });
          return true;
        });
        if (!created) return nameTaken();
        return await completeCreate(targetPath);
      } catch (err) {
        notify('error', t('notification.error'), String(err));
        return { ok: false };
      }
    },
    [notify, openFileFromPath, t],
  );

  /** 按序号查找可用文件名并创建。 */
  const createNextFileInDirectory = useCallback((directory, defaults, options = {}) => {
    const task = newFileTabQueue.then(async () => {
      let startIndex = defaults.startIndex ?? 1;
      for (let attempt = 0; attempt < 10; attempt++) {
        const { name, index } = await getNextNewFileName(directory, { ...defaults, startIndex });
        const result = await createFileInCurrentDir(name, directory, { ...options, retryName: attempt < 9 });
        if (!result.nameTaken) return result;
        startIndex = index + 1;
      }
      return { ok: false };
    });
    newFileTabQueue = task.catch(() => {});
    return task.catch((error) => {
      notify('error', t('notification.error'), String(error));
      return { ok: false };
    });
  }, [createFileInCurrentDir, notify, t]);

  // 标签栏加号直接创建，文件树新建操作保留可编辑的名称输入框。
  /** 创建新的文档标签。 */
  const createNewTab = useCallback(() => {
    const state = useFileStore.getState();
    const directory = selectNewFileDirectory(state);
    const activate = newFileActivation();
    if (!directory) {
      createUntitledTab();
      return Promise.resolve({ ok: true });
    }
    const { stem, extension } = state.getFolderFileDefaults(directory);
    const projectDestination = directory === state.currentDir
      ? undefined : { root: state.currentDir, parent: state.projectCreationFolder };
    return createNextFileInDirectory(directory, { stem, extension: extension || DEFAULT_FILE_EXTENSION }, { activate, projectDestination });
  }, [createNextFileInDirectory, createUntitledTab]);

  /**
   * 打开文件选择对话框，并将选中的文件载入编辑器。
   *
   * @returns {Promise<void>}
   */
  const openFileDialog = useCallback(async () => {
    try {
      // Android 上 Tauri 的打开文件对话框虽然可用，但过滤能力有限；直接用
      // SAF 选择器可带来更完整的 Files/Drive/Recents 体验，并拿到可持久化 URI
      // 授权，后续再次打开同一文件无需重复授权。
      if (isAndroid && isAndroidSafAvailable()) {
        const uri = await safPickFile([
          'text/markdown',
          'text/plain',
          'application/json',
          'text/*',
          'image/*',
          'application/octet-stream',
          '*/*',
        ]);
        if (!uri) return;
        const info = await readFileMetadata(uri);
        await openFileFromPath(uri, info?.name || safDisplayName(uri));
        return;
      }

      if (webDemo && !window.__TAURI_INTERNALS__) {
        if (!window.showOpenFilePicker) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.filePicker'));
          return;
        }
        try {
          const handles = await window.showOpenFilePicker({
            multiple: true,
            types: [
              {
                description: 'Markdown',
                accept: { 'text/markdown': ['.md', '.markdown', '.mdown', '.txt'] },
              },
              {
                description: t('media.imageFiles'),
                accept: webImageTypes,
              },
            ],
          });
          for (const handle of handles) {
            const file = await handle.getFile();
            const webPath = `web://${file.name}`;
            registerWebFile(webPath, handle);
            await openFileFromPath(webPath, file.name);
          }
        } catch (err) {
          if (err?.name !== 'AbortError') notify('error', t('notification.error'), String(err));
        }
        return;
      }

      const selected = await open({
        multiple: false,
        filters: [
          { name: 'Markdown', extensions: ['md'] },
          { name: 'Text', extensions: ['txt'] },
          { name: 'JSON', extensions: ['json'] },
          { name: t('media.imageFiles'), extensions: [...Object.keys(rasterImageTypes), 'svg'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (selected) {
        const path = typeof selected === 'string' ? selected : selected.path;
        const name = path.split(/[\\/]/).pop();
        await openFileFromPath(path, name);
      }
    } catch (err) {
      notify('error', t('notification.error'), String(err));
    }
  }, [isAndroid, notify, openFileFromPath, t]);

  /**
   * 保存指定标签或当前活动标签。首次另存会改变标签标识，关闭前还要按新标识复核修改状态。
   *
   * @param {string} [tabId] 目标标签 id；省略时保存当前活动标签。
   * @param {{replacement?: string, automatic?: boolean}} [options] 差异替换正文，或在关闭前立即执行一次有路径的自动保存。
   * @returns {Promise<{ok: boolean, tabId?: string, cancelled?: boolean, conflict?: boolean, externalReloaded?: boolean}>} 是否完成保存及需要调用方处理的中止原因。
   */
  const saveTab = useCallback(
    async (tabId, { replacement, automatic = false, closing = false } = {}) => {
      // tab.content 是上一次持久化的快照，保存前先收回编辑器中尚未发布的输入。
      const activeId = useEditorStore.getState().activeTabId;
      flushEditorBuffer(tabId || activeId);
      const tab = getLiveTabById(tabId || activeId);
      if (!tab || tab.builtin) return { ok: false };
      if (tab.image) return automatic ? { ok: false } : saveImageSession(tab.id);

      if (automatic) {
        if (!tab.path || !useConfigStore.getState().autoSave) return { ok: false };
        if (useEditorStore.getState().externalFileConflicts.has(tab.path)) return { ok: false, conflict: true };
        if (!tab.modified) return { ok: true, tabId: tab.id };
      }

      if (!tab.path) {
        // 只有用户主动保存时才允许打开文件选择器。关闭前补存不能替草稿决定路径。
        dismissedAutoSavePromptRef.current.delete(tab.id);
        const targetPath = await persistUntitledTab(tab, {
          allowDialog: true,
          source: 'manual-save',
          replacement,
        });
        return targetPath
          ? {
              ok: true,
              tabId: targetPath,
              path: targetPath,
              savedContent: replacement ?? tab.content,
              previousContent: tab.content,
            }
          : { ok: false, cancelled: true };
      }

      const controller = automatic ? watchAutoSave(tab.path, tab.id, tab.contentRevision ?? 0) : null;
      try {
        const result = await saveExistingFile(
          tab.path,
          tab.content,
          undefined, // 普通保存沿用刚核对的磁盘编码，避免用旧标签的编码覆盖外部转码。
          tab.id,
          tab.contentRevision ?? 0,
          { replacement, signal: controller?.signal },
        );
        // 另一个实例的定时保存可能排在本次补存前面，成功后会取消重复请求。
        if (automatic && result.superseded) {
          const current = getLiveTabById(tab.id);
          return {
            ok: !!current && !current.modified && current.path === tab.path &&
              current.contentRevision === tab.contentRevision &&
              !useEditorStore.getState().externalFileConflicts.has(tab.path),
            tabId: tab.id,
          };
        }
        if (result.success) {
          if (automatic) return { ok: true, tabId: tab.id };
          // 手动保存成功后通知订阅保存事件的插件。
          try {
            broadcastToPlugins({
              type: 'event',
              name: 'didSave',
              payload: { path: tab.path, name: tab.path.split(/[\\\\/]/).pop() },
            });
          } catch (error) {
            console.warn('[files] save notification failed:', error);
          }
          return {
            ok: true,
            tabId: tab.id,
            path: tab.path,
            savedContent: result.savedContent,
            previousContent: result.previousContent,
          };
        } else if (!result.conflict && !result.externalReloaded && !result.superseded) {
          if (!closing) notifySaveFailure(tab, tab.path, result.message);
          const message = closing && isWriteDenied(result.message)
            ? t('unsaved.writeDenied')
            : result.message;
          return { ok: false, writeFailed: true, message };
        } else {
          return {
            ok: false,
            conflict: !!result.conflict,
            externalReloaded: !!result.externalReloaded,
          };
        }
      } catch (err) {
        if (!closing) notify('error', t('notification.error'), String(err));
        return { ok: false, writeFailed: true, message: err?.message || String(err) };
      } finally {
        controller?.abort();
      }
    },
    [notify, notifySaveFailure, persistUntitledTab, t],
  );

  /**
   * 保存当前活动标签。
   *
   * @returns {Promise<void>}
   */
  const saveCurrentFile = useCallback(async () => {
    await saveTab();
  }, [saveTab]);

  /**
   * 在系统文件管理器中定位目标路径。
   *
   * @param {string} path 本地路径或 SAF URI。
   * @returns {Promise<void>}
   */
  const openInExplorer = useCallback(
    async (path) => {
      // Android 仅能对 SAF URI 交给系统 DocumentsUI 打开；私有 `/data/data`
      // 目录既不能被 DocumentsUI 浏览，也没有合适的系统 Intent 可以跳转。
      if (isAndroid) {
        if (isSafUri(path)) {
          try {
            await showInExplorer(path);
          } catch (err) {
            notify('error', t('notification.error'), String(err));
          }
          return;
        }
        notify('info', t('notification.info', 'Info'), t('sidebar.explorer.openInExplorer'));
        return;
      }

      try {
        await showInExplorer(path);
      } catch (err) {
        notify('error', t('notification.error'), String(err));
      }
    },
    [isAndroid, notify, t],
  );

  /**
   * 打开目录选择对话框，并将所选目录加载到 Explorer。
   *
   * @returns {Promise<void>}
   */
  const openFolderDialog = useCallback(async () => {
    if (isAndroid) {
      // SAF 目录选择器会返回可持久化的 `content://` tree URI，并直接作为
      // currentDir 使用；Kotlin 侧已申请持久权限，因此重启应用后仍可访问。
      if (isAndroidSafAvailable()) {
        try {
          const treeUri = await safPickFolder();
          if (!treeUri) return;
          await loadDirectory(treeUri);
          return;
        } catch (err) {
          notify('error', t('notification.error'), String(err));
          return;
        }
      }
      // 若 bridge 不可用，例如旧版构建环境，则退回应用私有目录。
      const dir = await ensureAndroidDocsDir();
      if (dir) await loadDirectory(dir);
      return;
    }

    try {
      if (webDemo && !window.__TAURI_INTERNALS__) {
        if (!window.showDirectoryPicker) {
          notify('info', i18n.t('webDemo.title'), i18n.t('webDemo.folderPicker'));
          return;
        }
        const dirHandle = await window.showDirectoryPicker();
        const root = `web://${dirHandle.name}`;
        /** 递归处理拖入的文件项。 */
        const walk = async (handle, dirPath) => {
          const entries = [];
          for await (const [name, child] of handle.entries()) {
            if (name.startsWith('.')) continue;
            const childPath = `${dirPath}/${name}`;
            if (child.kind === 'directory') {
              entries.push({ name, path: childPath, is_dir: true });
              registerWebDirectory(childPath, await walk(child, childPath));
            } else {
              entries.push({ name, path: childPath, is_dir: false });
              registerWebFile(childPath, child, null);
            }
          }
          return entries;
        };
        registerWebDirectory(root, await walk(dirHandle, root));
        await loadDirectory(root);
        return;
      }
      const { open: openDialog } = await import('@/services/fileDialog');
      const dir = await openDialog({ directory: true });
      if (dir) {
        const dirPath = typeof dir === 'string' ? dir : dir.path;
        await loadDirectory(dirPath);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') notify('error', t('notification.error'), String(err));
    }
  }, [ensureAndroidDocsDir, isAndroid, loadDirectory, notify, t]);

  /**
   * 将拖入的文件路径逐个在编辑器中打开。
   *
   * @param {string[]} [paths=[]] 拖入路径列表。
   * @returns {Promise<void>}
   */
  const openDroppedPathsInEditor = useCallback(
    async (paths = []) => {
      for (const filePath of paths) {
        try {
          const info = await getFileInfo(filePath);
          if (info?.is_file) {
            await openFileFromPath(info.path, info.name);
          }
        } catch (err) {
          notify('error', t('notification.error'), String(err));
        }
      }
    },
    [notify, openFileFromPath, t],
  );

  /** 打开浏览器拖入的文件集合。 */
  const openDroppedBrowserFiles = useCallback(
    async (files) => {
      for (const file of files) {
        try {
          if (file.size > MAX_TEXT_BYTES) throw new TextFileError('too-large');
          const { content, encoding } = decodeTextBytes(new Uint8Array(await file.arrayBuffer()));
          const newline = /\r\n|\n|\r/.exec(content)?.[0];
          useEditorStore.getState().createUntitledTab({
            name: file.name,
            content,
            encoding,
            lineEnding: newline === '\r\n' ? 'CRLF' : newline === '\r' ? 'CR' : 'LF',
          });
        } catch (error) {
          notify('error', t('drag.failed'), String(error));
        }
      }
    },
    [notify, t],
  );

  /**
   * 将拖入路径移动到当前 Explorer 目录，并更新相关标签与书签引用。
   *
   * @param {string[]} [paths=[]] 拖入路径列表。
   * @returns {Promise<void>}
   */
  const moveDroppedPathsToExplorer = useCallback(
    async (paths, { directory, effect = null, resolveConflict } = {}) => {
      if (!directory) {
        notify('error', t('notification.error'), t('sidebar.explorer.openFolder'));
        return;
      }

      for (const sourcePath of paths || []) {
        try {
          let name = null;
          let result;
          do {
            const target = joinPath(directory, name || sourcePath.split(/[\\/]/).pop());
            result = await withFileMove([sourcePath, target], async () => {
              const samePath = explorerPathKey(sourcePath) === explorerPathKey(target);
              if ((!samePath || effect === 'copy') && hasOpenDestination(target, sourcePath, true)) {
                return { status: 'conflict', path: target };
              }
              const transfer = await invoke('transfer_dropped_entry', {
                source: sourcePath,
                directory,
                name,
                effect,
              });
              if (transfer.status === 'finished' && transfer.moved) {
                hideMovedExplorerEntry(sourcePath);
                applyWorkspaceMove(sourcePath, transfer.path);
              }
              return transfer;
            });
            if (result.status !== 'conflict') break;
            // 等待用户选择时释放读写队列，重试再使用新的目标路径。
            name = await resolveConflict?.(sourcePath, result.path);
          } while (name);
        } catch (err) {
          notify('error', t('notification.error'), String(err));
        }
      }

      const currentDir = useFileStore.getState().currentDir;
      if (currentDir) await loadFilesOnly(currentDir);
    },
    [loadFilesOnly, notify, t],
  );

  /**
   * 重命名文件或目录，并同步所有引用。
   *
   * 改名远不止改磁盘上的名字：已打开的标签要跟着换路径、文件监听要重启、
   * 最近文件与书签里的旧路径也要替换，否则重命名后这些地方会指向不存在的文件。
   * Explorer 的行内重命名和拖入移动共用这一段逻辑。
   *
   * @param {string} sourcePath 原路径。
   * @param {string} newName 新名字（仅名字，不含目录）。
   * @returns {Promise<{ok: boolean, path?: string, message?: string}>} 结果。
   */
  const renameEntry = useCallback(
    async (sourcePath, newName) => {
      const currentDir = useFileStore.getState().currentDir;
      const trimmed = (newName || '').trim();
      if (!trimmed || /[\\/]/.test(trimmed)) {
        notify('error', t('notification.error'), t('sidebar.explorer.invalidFileName'));
        return { ok: false };
      }

      const saf = isSafUri(sourcePath);
      const sourceName = saf ? safDisplayName(sourcePath) : sourcePath.split(/[\\/]/).pop();
      if (trimmed === sourceName) return { ok: true, path: sourcePath };

      // 文件树所在目录与正被重命名的标签可能毫无关系。改名始终保留原父目录。
      const parent = sourcePath.slice(0, -sourceName.length);
      const targetPath = saf ? trimmed : parent + trimmed;
      try {
        const result = await withFileMove(saf ? [sourcePath] : [sourcePath, targetPath], async () => {
          if (!saf && (hasOpenDestination(targetPath, sourcePath, true) || await checkFileExists(targetPath))) {
            return { ok: false, message: t('sidebar.explorer.fileExists') };
          }
          const renamed = await renameFile(sourcePath, targetPath);
          if (!renamed?.success) return { ok: false, message: renamed?.message };
          const path = renamed.file_path || (saf ? sourcePath : targetPath);
          applyWorkspaceMove(sourcePath, path, trimmed);
          return { ok: true, path };
        });
        if (!result.ok) notify('error', t('notification.renameFailed'), result.message || '');
        else if (currentDir) {
          // 项目根目录改名后工作区已切到新路径，不能再读取旧目录。
          const nextDir = explorerPathKey(currentDir) === explorerPathKey(sourcePath) ? result.path : currentDir;
          if (nextDir === useFileStore.getState().currentDir) await loadFilesOnly(nextDir);
        }
        return result;
      } catch (error) {
        notify('error', t('notification.renameFailed'), String(error));
        return { ok: false };
      }
    },
    [loadFilesOnly, notify, t],
  );

  return {
    loadDirectory,
    loadFilesOnly,
    openFileFromPath,
    openFileDialog,
    openFolderDialog,
    saveCurrentFile,
    saveAsDialog,
    openInExplorer,
    createNewFile,
    createNewTab,
    createFileWithDialog,
    createFileInCurrentDir,
    createNextFileInDirectory,
    renameEntry,
    openDroppedPathsInEditor,
    moveDroppedPathsToExplorer,
    openDroppedBrowserFiles,
    triggerAutoSave,
    saveTab,
    saveTabAs,
  };
}
