/** @file 管理文件面板的目录导航、项目树、新建文件默认值、最近文件和书签。 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';
import { explorerPathKey } from '@utils/pathUtils';
import { normalizeFileExtension, normalizeNewFileStem } from '@utils/newFileDefaults';
import {
  getCurrentUserScopeId,
  isOwnedByUser,
  normalizeOwnerUserId,
} from './userScope';

/** 兼容旧版字符串书签与包含 path 的对象，缺少路径时返回空字符串。 */
function bookmarkPathOf(entry) {
  return typeof entry === 'string' ? entry : entry?.path || '';
}

/**
 * 按作用域筛选书签并提取非空路径，旧版字符串书签归入访客作用域。
 * @param {Array<string|{path:string,ownerUserId?:string}>} bookmarkedPaths 原始书签列表。
 * @param {string} userId 要查询的作用域标识。
 * @returns {string[]} 保持原有顺序的路径。
 */
export function getScopedBookmarkedPaths(bookmarkedPaths, userId) {
  return (bookmarkedPaths || [])
    .filter((entry) =>
      isOwnedByUser(typeof entry === 'string' ? null : entry?.ownerUserId, userId)
    )
    .map((entry) => bookmarkPathOf(entry))
    .filter(Boolean);
}

/**
 * 提取指定作用域的最近文件，保留原顺序和记录对象。
 * @param {Array} recentFiles 所有作用域的最近文件。
 * @param {string} userId 要查询的作用域标识。
 * @returns {Array} 归属匹配的记录。
 */
export function getScopedRecentFiles(recentFiles, userId) {
  return (recentFiles || []).filter((entry) =>
    isOwnedByUser(entry?.ownerUserId, userId)
  );
}

/**
 * 选择新文件的目标目录。项目模式优先使用选中的创建目录，否则使用当前目录。
 * @param {Object} state 文件面板状态快照。
 * @returns {string} 目标目录路径，尚未打开目录时返回空字符串。
 */
export function selectNewFileDirectory(state) {
  if (!state.currentDir) return '';
  return (state.explorerMode === 'project' && state.projectCreationFolder?.path) || state.currentDir;
}

/**
 * 保存目录浏览状态和用户偏好。文件内容、目录索引及导航历史只在当前会话中保留。
 * 最近文件和书签包含旧版归属信息，界面应按当前作用域筛选后展示。
 */
const useFileStore = create(
  persist(
    (set, get) => ({
      currentDir: '',
      dirHistory: [],
      historyIndex: -1,
      files: [],
      createdFiles: [],
      createdFileReveal: null,
      directoryIndex: null,
      directoryLoading: false,
      directoryError: '',
      recentFiles: [],
      bookmarkedPaths: [],
      sortBy: 'name',
      sortOrder: 'asc',
      explorerMode: 'files',
      // 项目树根节点收起时，界面禁用新建文件入口。
      projectRootCollapsed: false,
      projectCreationFolder: null,
      /**
       * 指定项目树中新建文件的父目录。
       * @param {{path:string}|null} folder 目录节点，传 null 清除选择。
       */
      setProjectCreationFolder: (folder) => set({ projectCreationFolder: folder }),
      /**
       * 切换文件面板模式。
       * @param {'files'|'project'} mode project 表示项目树，其余值回退到文件列表。
       */
      setExplorerMode: (mode) => set({ explorerMode: mode === 'project' ? 'project' : 'files' }),
      folderFileDefaults: {},
      /**
       * 按归一化路径读取目录的新文件默认值。
       * @param {string} directory 目标目录路径。
       * @returns {{stem:string,extension:string}} 默认主文件名和带点扩展名，缺失或无效的字段返回空字符串。
       */
      getFolderFileDefaults: (directory) => {
        const defaults = directory && get().folderFileDefaults[explorerPathKey(directory)];
        return {
          stem: normalizeNewFileStem(defaults?.stem ?? '') || '',
          extension: normalizeFileExtension(defaults?.extension ?? '') || '',
        };
      },
      /**
       * 先校验默认文件名和扩展名，再按目录保存。两项均为空时删除该目录的设置。
       * @param {string} directory 目标目录路径。
       * @param {{stem:string,extension:string}} values 主文件名与扩展名，扩展名可省略开头的点。
       * @returns {boolean} 目录和字段有效时返回 true，值未变化也视为成功。
       */
      setFolderFileDefaults: (directory, values) => {
        const stem = normalizeNewFileStem(values.stem);
        const extension = normalizeFileExtension(values.extension);
        if (!directory || stem === null || extension === null) return false;
        const key = explorerPathKey(directory);
        const existing = get().folderFileDefaults[key];
        if ((existing?.stem ?? '') === stem && (existing?.extension ?? '') === extension)
          return true;
        set((state) => {
          const folderFileDefaults = { ...state.folderFileDefaults };
          if (stem || extension) folderFileDefaults[key] = { stem, extension };
          else delete folderFileDefaults[key];
          return { folderFileDefaults };
        });
        return true;
      },

      /**
       * 切换目录并追加一条导航历史，截断当前位置之后的前进记录。
       * 仅刷新当前目录内容时应使用文件管理器的 loadFilesOnly，避免重复追加同一路径。
       * @param {string} dir 目标目录路径。
       */
      setCurrentDir: (dir) =>
        set((state) => {
          const newHistory = [...state.dirHistory.slice(0, state.historyIndex + 1), dir];
          return {
            currentDir: dir,
            createdFiles: state.currentDir === dir ? state.createdFiles : [],
            createdFileReveal: state.currentDir === dir ? state.createdFileReveal : null,
            dirHistory: newHistory,
            historyIndex: newHistory.length - 1,
          };
        }),

      /** 回到上一条目录记录并清除新建文件的临时状态，到达起点后不再移动。 */
      goBack: () =>
        set((state) => {
          if (state.historyIndex <= 0) return state;
          const newIndex = state.historyIndex - 1;
          return {
            historyIndex: newIndex,
            currentDir: state.dirHistory[newIndex],
            createdFiles: [],
            createdFileReveal: null,
          };
        }),

      /** 前往下一条目录记录并清除新建文件的临时状态，到达终点后不再移动。 */
      goForward: () =>
        set((state) => {
          if (state.historyIndex >= state.dirHistory.length - 1) return state;
          const newIndex = state.historyIndex + 1;
          return {
            historyIndex: newIndex,
            currentDir: state.dirHistory[newIndex],
            createdFiles: [],
            createdFileReveal: null,
          };
        }),

      /**
       * 查询后退目标，不移动历史游标。
       * @param {Object} state 含 dirHistory 和 historyIndex 的状态快照。
       * @returns {string|null} 上一个目录路径，没有记录时返回 null。
       */
      peekBack: (state) =>
        state.historyIndex > 0
          ? state.dirHistory[state.historyIndex - 1]
          : null,

      /**
       * 查询前进目标，不移动历史游标。
       * @param {Object} state 含 dirHistory 和 historyIndex 的状态快照。
       * @returns {string|null} 下一个目录路径，没有记录时返回 null。
       */
      peekForward: (state) =>
        state.historyIndex < state.dirHistory.length - 1
          ? state.dirHistory[state.historyIndex + 1]
          : null,

      /** 清空当前目录、文件列表、加载状态和导航历史，保留最近文件、书签及目录偏好。 */
      clearDirectory: () =>
        set({
          currentDir: '',
          files: [],
          createdFiles: [],
          createdFileReveal: null,
          directoryIndex: null,
          directoryLoading: false,
          directoryError: '',
          dirHistory: [],
          historyIndex: -1,
        }),

      /**
       * 替换目录文件列表，清空临时创建列表、目录索引和上次加载错误。
       * @param {Array} files 最新的文件记录。
       */
      setFiles: (files) => set({ files, createdFiles: [], directoryIndex: null, directoryLoading: false, directoryError: '' }),

      /**
       * 将文件移到当前作用域最近列表的首位，按路径去重并为该作用域保留最多 20 条记录。
       * @param {{path:string,name:string,ext?:string}} file 文件记录，归属由当前作用域决定。
       */
      addRecentFile: (file) =>
        set((state) => {
          const ownerUserId = getCurrentUserScopeId();
          const nextFile = { ...file, ownerUserId };
          const keptOtherUsers = state.recentFiles.filter(
            (f) => !isOwnedByUser(f?.ownerUserId, ownerUserId)
          );
          const currentUserFiles = getScopedRecentFiles(state.recentFiles, ownerUserId)
            .filter((f) => f.path !== file.path);
          return {
            recentFiles: [...keptOtherUsers, nextFile, ...currentUserFiles].slice(0, keptOtherUsers.length + 20),
          };
        }),

      /** 只清空当前作用域的最近文件，保留其他作用域的记录。 */
      clearRecentFiles: () =>
        set((state) => {
          const ownerUserId = getCurrentUserScopeId();
          return {
            recentFiles: state.recentFiles.filter(
              (f) => !isOwnedByUser(f?.ownerUserId, ownerUserId)
            ),
          };
        }),

      /**
       * 从当前作用域的最近列表移除记录，不删除磁盘文件。
       * @param {string} path 要精确匹配的文件路径。
       */
      removeRecentFile: (path) =>
        set((state) => ({
          recentFiles: state.recentFiles.filter((f) => {
            if (!isOwnedByUser(f?.ownerUserId, getCurrentUserScopeId())) return true;
            return f.path !== path;
          }),
        })),

      /**
       * 在当前作用域的最近列表中更新已移动或重命名的文件。
       * @param {string} oldPath 原路径。
       * @param {string} newPath 新路径。
       * @param {string} [name=''] 新文件名，省略时沿用原名并据此更新扩展名。
       */
      replaceRecentFilePath: (oldPath, newPath, name = '') =>
        set((state) => ({
          recentFiles: state.recentFiles.map((f) =>
            isOwnedByUser(f?.ownerUserId, getCurrentUserScopeId()) && f.path === oldPath
              ? {
                  ...f,
                  path: newPath,
                  name: name || f.name,
                  ext: (name || f.name || '').split('.').pop() || f.ext,
                }
              : f
          ),
        })),

      /**
       * 切换当前作用域的书签。已有同路径记录时全部移除，否则添加带归属的书签。
       * @param {string} path 文件路径。
       */
      toggleBookmark: (path) =>
        set((state) => {
          const ownerUserId = getCurrentUserScopeId();
          const currentUserPaths = getScopedBookmarkedPaths(state.bookmarkedPaths, ownerUserId);
          const exists = currentUserPaths.includes(path);
          return {
            bookmarkedPaths: exists
              ? state.bookmarkedPaths.filter((entry) => !(
                isOwnedByUser(
                  typeof entry === 'string' ? null : entry?.ownerUserId,
                  ownerUserId,
                ) && bookmarkPathOf(entry) === path
              ))
              : [...state.bookmarkedPaths, { path, ownerUserId }],
          };
        }),

      /**
       * 查询当前作用域中的书签状态。
       * @param {string} path 文件路径。
       * @returns {boolean} 是否存在完全匹配该路径的书签。
       */
      isBookmarked: (path) => {
        return getScopedBookmarkedPaths(
          useFileStore.getState().bookmarkedPaths,
          getCurrentUserScopeId(),
        ).includes(path);
      },

      /**
       * 文件移动或重命名后更新当前作用域的书签，旧版字符串书签会转为对象。
       * @param {string} oldPath 原路径。
       * @param {string} newPath 新路径。
       */
      replaceBookmarkPath: (oldPath, newPath) =>
        set((state) => ({
          bookmarkedPaths: state.bookmarkedPaths.map((entry) =>
            isOwnedByUser(
              typeof entry === 'string' ? null : entry?.ownerUserId,
              getCurrentUserScopeId(),
            ) && bookmarkPathOf(entry) === oldPath
              ? { path: newPath, ownerUserId: normalizeOwnerUserId(
                typeof entry === 'string' ? null : entry?.ownerUserId
              ) }
              : entry
          ),
        })),

      /**
       * 更改排序字段，实际排序由列表执行。
       * @param {'name'|'time'|'size'} sortBy 按文件名、时间或大小排序。
       */
      setSortBy: (sortBy) => set({ sortBy }),
      /**
       * 更改排序方向。
       * @param {'asc'|'desc'} order 升序或降序。
       */
      setSortOrder: (order) => set({ sortOrder: order }),
    }),
    {
      name: 'mokidown-files',
      storage: createPreferenceStorage(),
      // 不持久化运行时目录内容和导航栈，只保留需要跨重启延续的用户数据。
      /** 提取下次启动需要恢复的文件状态。 */
      partialize: (state) => ({
        recentFiles: state.recentFiles,
        bookmarkedPaths: state.bookmarkedPaths,
        currentDir: state.currentDir,
        sortBy: state.sortBy,
        sortOrder: state.sortOrder,
        explorerMode: state.explorerMode,
        folderFileDefaults: state.folderFileDefaults,
      }),
    }
  )
);

export default useFileStore;
