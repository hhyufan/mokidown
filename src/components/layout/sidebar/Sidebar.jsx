import { layout } from '@components/ui/layout';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
/**
 * @file 主侧边栏模块。
 *
 * 该文件组织 Explorer、Outline、Recent 三种侧边栏视图，以及底部主题、
 * 用户和设置等全局入口，是编辑器左侧工作流的主装配层。
 */
import { Suspense, useState, useRef, useCallback, useMemo, useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Dropdown, Tooltip, Button, Tag } from '@components/ui';
import useEditorStore from '@store/useEditorStore';

import useThemeStore from '@store/useThemeStore';
import { startThemeTransition } from '@utils/themeTransition';
import useFileStore, { getScopedRecentFiles, selectNewFileDirectory } from '@store/useFileStore';

import { GUEST_USER_SCOPE } from '@store/userScope';
import { useFileManager } from '@hooks/useFileManager';
import PluginSlot from '../PluginSlot';
import ExplorerModes from './explorer/ExplorerModes';
import PreviewExplorer from './explorer/PreviewExplorer';
import { useSidebarPreview } from './useSidebarPreview';
import OutlineView from './outline/OutlineView';
import SidebarResizer from './SidebarResizer';
import SidebarTabs from './SidebarTabs';
import SidebarFileTooltips from './SidebarFileTooltips';
import { lazyWithRetry } from '@utils/lazyWithRetry';
import { useKnowledgeTreesState } from '@hooks/useKnowledgeTrees';
import { useOpenTreeEditor } from '@hooks/useOpenTreeEditor';
import { useEditorBufferSnapshot } from '@hooks/useEditorBufferContent';
import { isMarkdownTab } from '@utils/editorRendererBoot';
import Timeline from '@components/history/Timeline';
import GitFileTimeline from '@components/history/GitFileTimeline';
import PluginPanel from './PluginPanel';
import ManualFileCompare from './ManualFileCompare';

import FileTypeIcon from '@components/ui/FileTypeIcon';
import FolderFileDefaultsPopover from '@components/ui/FolderFileDefaultsPopover';
import { FileTrailing } from '@components/ui/PluginStrip';
import usePluginPresentedFiles from '@hooks/usePluginPresentedFiles';
import TreeExpansionIcon from '@components/ui/TreeExpansionIcon';
import AppMark from '@components/ui/AppMark';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import { openEditorLink } from '@utils/editorLinks';
import { canCheckUpdates } from '@utils/appUpdater';
import useUpdateStore from '@store/useUpdateStore';
import { getVersion } from '@tauri-apps/api/app';
import { REPO_URL } from '@/configs/repository';
import { cn } from '@utils/classNames';
import { BranchesOutlined } from '@components/ui/icons';
import { invoke } from '@tauri-apps/api/core';
import { isAndroidRuntime } from '@utils/platform';
import useConfigStore from '@store/useConfigStore';
import './sidebar.scss';

const KnowledgeTree = lazyWithRetry(() => import('@components/editor/KnowledgeTree'));
const WorkspaceChanges = lazyWithRetry(() => import('./WorkspaceChanges'));

/**
 * 侧边栏工具按钮。
 *
 * 统一封装浮层提示与视觉样式，减少 Explorer / Outline / Recent
 * 三组工具条里重复的按钮模板代码。
 *
 * @param {object} props 组件属性。
 * @param {string} props.title 按钮提示文案。
 * @param {Function} [props.onClick] 点击回调。
 * @param {import('react').ReactNode} props.children 按钮图标或内容。
 * @returns {JSX.Element} 统一样式的工具栏按钮。
 */
function ToolbarButton({ title, onClick, children, disabled = false }) {
  return (
    <Tooltip title={title} placement="bottom" mouseEnterDelay={0.3}>
      <button
        type="button"
        className="stb"
        aria-label={title}
        onClick={onClick}
        disabled={disabled}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * Explorer 排序菜单内容生成器。
 *
 * 用工厂函数而不是内联 JSX，是为了让 MokiDown UI `popupRender` 在每次打开时
 * 都拿到最新排序状态，同时保持主组件结构可读。
 *
 * @param {object} options 排序菜单所需的状态与动作。
 * @returns {Function} 供 `Dropdown.popupRender` 调用的渲染函数。
 */
function renderSortDropdown({ sortBy, sortOrder, setSortBy, setSortOrder, t, close }) {
  return () => (
    <div className="sort-dropdown" onClick={(e) => e.stopPropagation()}>
      <div
        className={cn('sort-item', sortOrder === 'asc' && 'sort-item--active')}
        onClick={() => {
          setSortOrder('asc');
          close();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 6l4 4 4-4" />
          <path d="M7 10V2" />
          <path d="M21 12H11" />
          <path d="M21 6H11" />
          <path d="M21 18H11" />
        </svg>
        {t('sort.ascending')}
      </div>
      <div
        className={cn('sort-item', sortOrder === 'desc' && 'sort-item--active')}
        onClick={() => {
          setSortOrder('desc');
          close();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 14l4 4 4-4" />
          <path d="M7 18V2" />
          <path d="M21 12H11" />
          <path d="M21 6H11" />
          <path d="M21 18H11" />
        </svg>
        {t('sort.descending')}
      </div>
      <div className="sort-divider" />
      <div
        className={cn('sort-item', sortBy === 'name' && 'sort-item--active')}
        onClick={() => {
          setSortBy('name');
          close();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 7V4h16v3" />
          <path d="M9 20h6" />
          <path d="M12 4v16" />
        </svg>
        {t('sort.byName')}
      </div>
      <div
        className={cn('sort-item', sortBy === 'time' && 'sort-item--active')}
        onClick={() => {
          setSortBy('time');
          close();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
        {t('sort.byTime')}
      </div>
      <div
        className={cn('sort-item', sortBy === 'size' && 'sort-item--active')}
        onClick={() => {
          setSortBy('size');
          close();
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M9 9h6v6H9z" />
        </svg>
        {t('sort.bySize')}
      </div>
    </div>
  );
}

/**
 * 资源管理器工具栏：排序、新建、保存、打开目录。
 */
function ExplorerToolbar({ preview }) {
  const { t } = useTranslation();
  const sortBy = useFileStore((state) => state.sortBy);
  const sortOrder = useFileStore((state) => state.sortOrder);
  const setSortBy = useFileStore((state) => state.setSortBy);
  const setSortOrder = useFileStore((state) => state.setSortOrder);
  const explorerMode = useFileStore((state) => preview?.mode ?? state.explorerMode);
  const setExplorerMode = useFileStore((state) => state.setExplorerMode);
  const projectRootCollapsed = useFileStore((state) => state.projectRootCollapsed);
  const newFileDirectory = useFileStore(selectNewFileDirectory);
  const newFileDisabled = explorerMode === 'project' && projectRootCollapsed;
  const { saveCurrentFile, openFolderDialog, createFileWithDialog, createNewTab } = useFileManager();
  /** 请求在当前目录创建文件。 */
  const createFile = () => {
    const state = useFileStore.getState();
    const { stem } = state.getFolderFileDefaults(selectNewFileDirectory(state));
    return stem ? createNewTab() : createFileWithDialog();
  };

  const [sortOpen, setSortOpen] = useState(false);
  /** 收起排序菜单。 */
  const closeSort = useCallback(() => setSortOpen(false), []);

  return (
    <div className="sidebar__toolbar">
      <span className="sidebar__toolbar-label sidebar__explorer-heading">
        {t(explorerMode === 'project' ? 'sidebar.project.title' : 'sidebar.explorer.title')}
        <Tooltip
          title={t(
            explorerMode === 'project'
              ? 'sidebar.project.switchToFiles'
              : 'sidebar.project.switchToProject',
          )}
          placement="bottom"
        >
          <button
            type="button"
            className="sidebar__mode-toggle"
            aria-label={t(
              explorerMode === 'project'
                ? 'sidebar.project.switchToFiles'
                : 'sidebar.project.switchToProject',
            )}
            aria-pressed={explorerMode === 'project'}
            onClick={() => {
              const mode = explorerMode === 'project' ? 'files' : 'project';
              if (preview) preview.change({ mode, inside: false });
              else setExplorerMode(mode);
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 7H5m4-4L5 7l4 4M5 17h14m-4-4 4 4-4 4" />
            </svg>
          </button>
        </Tooltip>
      </span>
      <div className="sidebar__explorer-actions" inert={preview ? '' : undefined}>
        <div className="moki-ui-relative">
          <Dropdown
            open={sortOpen}
            onOpenChange={setSortOpen}
            trigger={['click']}
            placement="bottomRight"
            arrow={false}
            popupRender={renderSortDropdown({
              sortBy,
              sortOrder,
              setSortBy,
              setSortOrder,
              t,
              close: closeSort,
            })}
          >
            <span>
              <ToolbarButton title={t('sidebar.explorer.sort')}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 6h18M3 12h12M3 18h6" />
                </svg>
              </ToolbarButton>
            </span>
          </Dropdown>
        </div>
        <FolderFileDefaultsPopover key={newFileDirectory} directory={newFileDisabled ? '' : newFileDirectory}>
          <ToolbarButton
            title={t('sidebar.explorer.newFile')}
            onClick={createFile}
            disabled={newFileDisabled}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </ToolbarButton>
        </FolderFileDefaultsPopover>
        <ToolbarButton title={t('sidebar.explorer.save')} onClick={saveCurrentFile}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
            <polyline points="17 21 17 13 7 13 7 21" />
            <polyline points="7 3 7 8 15 8" />
          </svg>
        </ToolbarButton>
        <ManualFileCompare />
        <div className="stb-sep" />
        <ToolbarButton title={t('sidebar.explorer.openFolder')} onClick={openFolderDialog}>
          <FolderOpenIcon />
        </ToolbarButton>
      </div>
    </div>
  );
}

/**
 * 大纲工具栏：向 `OutlineView` 广播全局展开/折叠事件。
 */
function OutlineToolbar() {
  const { t } = useTranslation();
  return (
    <div className="sidebar__toolbar">
      <span className="sidebar__toolbar-label">{t('sidebar.outline.title')}</span>
      <ToolbarButton
        title={t('sidebar.outline.collapseAll')}
        onClick={() => window.dispatchEvent(new CustomEvent('outline:collapseAll'))}
      >
        <TreeExpansionIcon collapse />
      </ToolbarButton>
      <ToolbarButton
        title={t('sidebar.outline.expandAll')}
        onClick={() => window.dispatchEvent(new CustomEvent('outline:expandAll'))}
      >
        <TreeExpansionIcon />
      </ToolbarButton>
    </div>
  );
}

/**
 * 最近文件工具栏与清空列表操作。
 * @returns {JSX.Element} 最近文件视图工具栏。
 */
function RecentToolbar({ preview }) {
  const { t } = useTranslation();
  const { clearRecentFiles } = useFileStore();
  return (
    <div className="sidebar__toolbar">
      <span className="sidebar__toolbar-label">{t('sidebar.recent.title')}</span>
      <ToolbarButton title={t('sidebar.recent.deleteAll')} onClick={clearRecentFiles} disabled={!!preview}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
      </ToolbarButton>
    </div>
  );
}

/** 显示最近打开的文档。 */
function RecentList() {
  const { t } = useTranslation();
  const listRef = useRef(null);
  const userId = GUEST_USER_SCOPE;
  const recentEntries = useFileStore((s) => s.recentFiles);

  const { openFileFromPath } = useFileManager();
  const recentFiles = useMemo(
    () => getScopedRecentFiles(recentEntries, userId),
    [recentEntries, userId],
  );

  // 移除最近文件时只更新列表记录，保留设备上的原文件。

  /** 从最近列表移除记录。 */
  const handleRemove = useCallback(async (e, f) => {
    e.stopPropagation();
    useFileStore.getState().removeRecentFile(f.path);
  }, []);

  const { files: sortedFiles, pending } = usePluginPresentedFiles(recentFiles);

  return (
    <div className="sidebar__view">
      <RecentToolbar />
      {sortedFiles.length === 0 ? (
        pending ? null : <MokiStatusEmpty title={t('empty.recent.title')} hint={t('empty.recent.hint')} compact />
      ) : (
        <div className="sidebar__recent-list" ref={listRef}>
          {sortedFiles.map((f) => {
            const isBookmarked = useFileStore.getState().isBookmarked(f.path);

            return (
              <div
                key={f.path}
                className={cn(
                  'sidebar__recent-item',
                  isBookmarked && 'sidebar__recent-item--bookmarked',
                )}
                data-moki-tooltip={f.path}
                data-reader-path={f.path}
                data-reader-name={f.name}
                onClick={() => openFileFromPath(f.path, f.name)}
              >
                <span className="sidebar__recent-icon">
                  <FileTypeIcon extension={f.ext} fileName={f.name} />
                </span>
                <span className="sidebar__recent-name">{f.name}</span>
                <FileTrailing file={f} />
                {isBookmarked && (
                  <Tooltip title={t('tabbar.bookmark')} placement="top" mouseEnterDelay={0.3}>
                    <span className="sidebar__recent-bookmark">
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        stroke="currentColor"
                        strokeWidth="2"
                        width="12"
                        height="12"
                      >
                        <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                      </svg>
                    </span>
                  </Tooltip>
                )}
                <Tooltip title={t('sidebar.recent.remove')} placement="top" mouseEnterDelay={0.3}>
                  <span className="sidebar__recent-del" onClick={(e) => handleRemove(e, f)}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </span>
                </Tooltip>
              </div>
            );
          })}
          <SidebarFileTooltips listRef={listRef} />
        </div>
      )}
    </div>
  );
}

/**
 * 根据侧边栏页签类型返回对应图标。
 *
 * @param {object} props 组件属性。
 * @param {string} props.id 侧边栏页签标识。
 * @returns {JSX.Element} 对应页签图标。
 */
function SidebarTabIcon({ id }) {
  if (id === 'changes') return <BranchesOutlined />;
  if (id === 'knowledge')
    return (
      <span className="sidebar__knowledge-icon">
        <FileTypeIcon extension="mgtree" size={14} />
      </span>
    );
  if (id === 'explorer') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </svg>
    );
  }
  if (id === 'outline') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M4 6h16" />
        <path d="M4 12h10" />
        <path d="M4 18h7" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 3v6h6" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/**
 * 侧边栏主体。
 *
 * 承载 Explorer / Outline / Recent 三个核心工作流，同时在底部集中提供
 * 用户、主题、更新检查和设置入口。
 */
function Sidebar({ onOpenSettings }) {
  const { t } = useTranslation();
  const sidebarVisible = useEditorStore((s) => s.sidebarVisible);
  const sidebarView = useEditorStore((s) => s.sidebarView);
  const directory = useFileStore((s) => s.currentDir);
  const gitPath = useConfigStore((s) => s.gitExecutablePath);
  const canProbeGit = Boolean(directory && window.__TAURI_INTERNALS__ && !isAndroidRuntime());
  const [gitWorkspace, setGitWorkspace] = useState(null);
  useEffect(() => {
    if (!canProbeGit) {
      setGitWorkspace(null);
      return undefined;
    }
    let request = 0;
    /** 探测更新状态。 */
    const probe = () => {
      const current = ++request;
      /** 结束更新检查并清除等待。 */
      const settle = (available) => {
        if (
          current !== request ||
          useFileStore.getState().currentDir !== directory ||
          useConfigStore.getState().gitExecutablePath !== gitPath
        ) return;
        setGitWorkspace((previous) => ({
          directory,
          gitPath,
          available: typeof available === 'boolean' ? available : previous?.available === true,
        }));
      };
      invoke('git_workspace_available', { directory, gitPath }).then(settle, () => settle());
    };
    probe();
    window.addEventListener('focus', probe);
    return () => {
      request++;
      window.removeEventListener('focus', probe);
    };
  }, [canProbeGit, directory, gitPath]);
  // 检查新目录的 Git 状态期间，沿用上次确认的标签可见性。
  const gitVisible = canProbeGit && gitWorkspace?.available === true;
  const gitPending = canProbeGit &&
    (gitWorkspace?.directory !== directory || gitWorkspace?.gitPath !== gitPath);
  const setSidebarView = useEditorStore((s) => s.setSidebarView);
  const activeTab = useEditorStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId));
  const preview = useSidebarPreview((s) => s.preview?.tabId === activeTab?.id ? s.preview : null);
  const displayed = sidebarVisible || !!preview;
  const sidebarWidth = useEditorStore((s) => s.sidebarWidth);
  const sidebarMinWidth = useEditorStore((s) => s.sidebarMinWidth);
  const setSidebarMinWidth = useEditorStore((s) => s.setSidebarMinWidth);
  const isMarkdown = isMarkdownTab(activeTab);
  // 普通源码和图片无需大纲或知识树，输入时也不必让整个侧栏接收正文快照。
  const { content: source, refresh: refreshOutline } = useEditorBufferSnapshot(
    isMarkdown ? activeTab.id : null, isMarkdown ? activeTab.content : '',
  );
  const { trees, pending } = useKnowledgeTreesState(activeTab?.path || '', source, isMarkdown);
  const lastKnowledgeVisible = useRef(false);
  const knowledgeVisible =
    isMarkdown && (trees.length > 0 || (pending && lastKnowledgeVisible.current));
  useLayoutEffect(() => {
    lastKnowledgeVisible.current = knowledgeVisible;
  }, [knowledgeVisible]);
  const openTreeEditor = useOpenTreeEditor();
  const effectiveView =
    sidebarView === 'knowledge' && !knowledgeVisible
      ? isMarkdown
        ? 'outline'
        : 'explorer'
      : (sidebarView === 'outline' && !isMarkdown) || (sidebarView === 'changes' && !gitVisible)
        ? 'explorer'
        : sidebarView;
  const { toggleTheme } = useThemeStore();

  const themeButtonRef = useRef(null);
  const checkingUpdate = useUpdateStore((s) =>
    ['checking', 'downloading', 'installing'].includes(s.stage),
  );
  /** 手动检查新版本。 */
  const handleCheckUpdates = () => useUpdateStore.getState().check();
  const [appVersion, setAppVersion] = useState(import.meta.env.VITE_APP_VERSION);
  const [versionReady, setVersionReady] = useState(() => !canCheckUpdates());
  const [animateViewChange, setAnimateViewChange] = useState(false);

  // 在线预览使用构建版本，桌面端优先显示宿主返回的实际版本。
  useEffect(() => {
    if (!canCheckUpdates()) return undefined;
    let cancelled = false;
    getVersion()
      .then((version) => {
        if (!cancelled) setAppVersion(version);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setVersionReady(true); });
    return () => {
      cancelled = true;
    };
  }, []);

  const tabs = [
    { id: 'explorer', label: t('sidebar.tab.explorer'), visible: true },
    { id: 'outline', label: t('sidebar.tab.outline'), visible: isMarkdown },
    { id: 'knowledge', label: t('knowledgeTree.title'), visible: knowledgeVisible },
    { id: 'recent', label: t('sidebar.tab.recent'), visible: true },
    { id: 'changes', label: t('workspaceDiff.tab'), visible: gitVisible },
  ];

  /** 从侧栏主题按钮向外切换全局配色。 */
  function handleThemeSwitch() {
    startThemeTransition(themeButtonRef.current, toggleTheme);
  }

  return (
    <aside
      className={cn('sidebar', !displayed && 'sidebar--hidden')}
      onPointerDownCapture={preview?.interact}
      onKeyDownCapture={preview?.interact}
      inert={!displayed ? '' : undefined}
      data-startup-pending={sidebarVisible && (pending || gitPending || !versionReady) ? '' : undefined}
      {...layout.sidebar(sidebarWidth, sidebarMinWidth)}
    >
      <SidebarResizer />
      <div className="sidebar__header">
        {/* 品牌区：应用图标 + 产品字标（蓝边白字「MokiDown」）。
            两者的尺寸都走组件参数——AppMark 会把 --app-mark-size 内联下发，
            在样式表里改同名变量不会生效。间距由 .sidebar__header 的 gap 控制。 */}
        <AppMark size={28} variant="app" className="sidebar__brand-icon" />
        <AppMark size={20} variant="wordmark" className="sidebar__wordmark" />
      </div>

      <SidebarTabs
        items={preview ? tabs.filter(({ id }) => ['explorer', 'outline', 'recent'].includes(id)) : tabs}
        activeId={preview?.view ?? effectiveView}
        onChange={(view) => {
          if (preview) return preview.change({ view });
          setAnimateViewChange(true);
          setSidebarView(view);
        }}
        onMinWidthChange={setSidebarMinWidth}
        renderIcon={SidebarTabIcon}
      />

      {preview && (
        <div className="sidebar__content">
          <div key={preview.view} className="sidebar__view sidebar__content--enter" data-tour-panel={preview.step}>
            {preview.view === 'outline' ? (
              <>
                <OutlineToolbar />
                <OutlineView tourHeading={preview.heading} activeTabId={activeTab.id} content={source} refresh={refreshOutline} />
              </>
            ) : (
              <>
                {preview.view === 'recent' ? <RecentToolbar preview /> : <ExplorerToolbar preview={preview} />}
                <PreviewExplorer preview={preview} />
              </>
            )}
          </div>
        </div>
      )}
      {/* 临时面板保留原视图的挂载和滚动位置，不重建用户的目录树。 */}
      <div key={effectiveView} hidden={!!preview} className={cn('sidebar__content', animateViewChange && 'sidebar__content--enter')}>
        {effectiveView === 'knowledge' && (
          <Suspense fallback={null}>
            <div className="knowledge-tree__list">
              {trees.map((tree) => (
                <KnowledgeTree
                  key={`${activeTab?.id}:${tree.key}`}
                  source={tree.source}
                  onOpen={tree.path ? () => openTreeEditor(tree.path) : undefined}
                  title={tree.path?.split(/[\\/]/).pop()}
                  onJump={(language, index) =>
                    useEditorStore.getState().requestKnowledgeJump(language, index)
                  }
                />
              ))}
            </div>
          </Suspense>
        )}
        {effectiveView === 'explorer' && (
          <div className="sidebar__view">
            <ExplorerToolbar />
            <PluginSlot position="explorer.top" />
            <ExplorerModes />
            <GitFileTimeline />
            <Timeline />
            <PluginPanel />
          </div>
        )}
        {effectiveView === 'outline' && (
          <div className="sidebar__view">
            <OutlineToolbar />
            <OutlineView key={activeTab.id} activeTabId={activeTab.id} content={source} refresh={refreshOutline} />
          </div>
        )}
        {effectiveView === 'recent' && <RecentList />}
        {effectiveView === 'changes' && (
          <Suspense fallback={null}>
            <WorkspaceChanges key={directory} directory={directory} />
          </Suspense>
        )}
      </div>

      <footer className="sidebar__footer">
        <Tooltip title="GitHub" placement="top">
          <Button type="text" onClick={() => openEditorLink(REPO_URL)} aria-label="GitHub">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 .5A12 12 0 0 0 8.2 23.9c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.5-1.4-1.3-1.7-1.3-1.7-1.1-.8.1-.8.1-.8 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.4 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.4-5.5-6A4.7 4.7 0 0 1 5.5 8.5c-.1-.3-.5-1.6.1-3.2 0 0 1-.3 3.3 1.2a11.3 11.3 0 0 1 6 0C17.2 5 18.2 5.3 18.2 5.3c.6 1.6.2 2.9.1 3.2a4.7 4.7 0 0 1 1.2 3.3c0 4.6-2.8 5.7-5.5 6 .4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5z" />
            </svg>
          </Button>
        </Tooltip>
        {}

        <Tag className="sidebar__version" bordered={false}>
          {appVersion ? `v${appVersion}` : ''}
        </Tag>
        <div className="moki-ui-trailing-actions">
          <Tooltip title={t('sidebar.footer.themeSwitch')} placement="top" mouseEnterDelay={0.3}>
            <Button
              ref={themeButtonRef}
              data-tour="theme"
              type="text"
              className="sidebar__footer-btn"
              onClick={handleThemeSwitch}
              onMouseUp={(event) => event.currentTarget.blur()}
              icon={
                <span className="theme-switch-icons" aria-hidden="true">
                  <svg
                    className="theme-icon theme-icon--sun"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="12" cy="12" r="5" />
                    <line x1="12" y1="1" x2="12" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="23" />
                    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                    <line x1="1" y1="12" x2="3" y2="12" />
                    <line x1="21" y1="12" x2="23" y2="12" />
                    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                  </svg>
                  <svg
                    className="theme-icon theme-icon--moon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                </span>
              }
            />
          </Tooltip>
          <Tooltip title={t('sidebar.footer.checkUpdates')} placement="top" mouseEnterDelay={0.3}>
            <Button
              type="text"
              className="sidebar__footer-btn"
              loading={checkingUpdate}
              onClick={handleCheckUpdates}
              onMouseUp={(event) => event.currentTarget.blur()}
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="23 4 23 10 17 10" />
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                </svg>
              }
            />
          </Tooltip>
          <Tooltip title={t('sidebar.footer.settings')} placement="top" mouseEnterDelay={0.3}>
            <Button
              type="text"
              className="sidebar__footer-btn"
              data-tour="settings"
              onClick={() => onOpenSettings?.()}
              onMouseUp={(event) => event.currentTarget.blur()}
              icon={
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              }
            />
          </Tooltip>
        </div>
      </footer>
    </aside>
  );
}

export default Sidebar;
