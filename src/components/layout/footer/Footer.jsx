import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useHorizontalDragScroll } from '@hooks/useHorizontalDragScroll';
import { useTranslation } from 'react-i18next';
import { Dropdown, Tooltip } from '@components/ui';
import useEditorStore, { useEditorViewMode } from '@store/useEditorStore';
import { isMarkdownTab } from '@utils/editorRendererBoot';
import useHistoryStore, { comparisonForTab, isMarkdownComparison } from '@store/useHistoryStore';
import useUpdateStore from '@store/useUpdateStore';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';
import PluginSlot from '../PluginSlot';
import { sendToPlugin } from '@utils/pluginBus';
import { useFileManager } from '@hooks/useFileManager';
import useTasks from '@hooks/useTasks';
import { useRuntimeLogStore } from '@/services/runtimeLogs';
import { getDirectoryContents, isSafUri, openExternal, safDisplayName } from '@utils/tauriApi';
import { isWebDemo, notifyWebDemo } from '@utils/webDemo';
import { splitPath, buildFullPath } from '@utils/pathUtils';
import { beginWindowDrag, isWindowDragExcluded } from '@utils/windowDrag';

import FileTypeIcon from '@components/ui/FileTypeIcon';
import TaskStatusIndicator from '@components/ui/TaskStatusIndicator';
import PluginStatusPill from './PluginStatusPill';
import usePathContextMenu from '@hooks/usePathContextMenu';
import EditorContextMenu from '@components/editor/EditorContextMenu';
import './footer.scss';

const PREVIEW_EXT = /^(mgtree|html?|xhtml|svg)$/i;

/** 绘制预览模式图标。 */
function EyeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      width="14"
      height="14"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** 绘制源码模式图标。 */
function CodeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      width="14"
      height="14"
    >
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

/** 绘制路径分隔箭头。 */
function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 1024 1024"
      xmlns="http://www.w3.org/2000/svg"
      width="12"
      height="12"
      className="moki-ui-trail-next"
    >
      <path
        d="M704 514.368a52.864 52.864 0 0 1-15.808 37.888L415.872 819.2a55.296 55.296 0 0 1-73.984-2.752 52.608 52.608 0 0 1-2.816-72.512l233.6-228.928-233.6-228.992a52.736 52.736 0 0 1-17.536-53.056 53.952 53.952 0 0 1 40.192-39.424c19.904-4.672 40.832 1.92 54.144 17.216l272.32 266.88c9.92 9.792 15.616 23.04 15.808 36.8z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * 底部状态栏。
 *
 * 汇总当前文件路径、光标位置、字符数、编码、换行符与同步状态，并提供
 * 侧边栏切换和 Markdown 编辑/预览模式快捷切换。
 */
function Footer() {
  const { t } = useTranslation();
  const {
    toggleSidebar,
    toggleEditPreview,
    setSidebarVisible,
    setSidebarView,
  } = useEditorStore();
  const viewMode = useEditorViewMode();
  const pluginStatus = usePluginContributions((s) => s.statusBar);
  const pluginCustomEditors = usePluginContributions((s) => s.customEditors);
  const tabs = useEditorStore((s) => s.tabRenderList);
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const historyDiff = useHistoryStore((s) => comparisonForTab(s, activeTabId));
  const historyMode = useHistoryStore((s) => s.comparisonModes[activeTabId] ?? s.viewMode);
  const cursorPosition = useEditorStore((s) => s.cursorPosition);
  const characterCount = useEditorStore((s) => s.characterCount);

  const tasksOpen = useUpdateStore((s) => s.open);
  const hasLogs = useRuntimeLogStore((s) => s.entries.length > 0);
  // 当前该在状态栏露出的任务（更新或语言服务安装），以及它的确定进度（没有则为 undefined）。
  const { active: activeTask } = useTasks();
  const { openFileFromPath, loadDirectory } = useFileManager();
  const activeTab = useMemo(
    () => tabs.find((item) => item.id === activeTabId) || null,
    [tabs, activeTabId],
  );
  const pathContext = usePathContextMenu(activeTab?.path);
  const webUrl = activeTab?.builtin === 'web' ? activeTab.webLocation || activeTab.url : '';

  const comparing = Boolean(historyDiff);
  const hasCustomPreview = Boolean(findCustomEditorForTab(activeTab, pluginCustomEditors));
  const showModeToggle = comparing
    ? isMarkdownComparison(activeTab, historyDiff)
    : activeTab && !activeTab.builtin && !activeTab.image &&
      (isMarkdownTab(activeTab) || PREVIEW_EXT.test(activeTab.ext) || hasCustomPreview) && viewMode !== 'split';
  const editing = (comparing ? historyMode : viewMode) === 'edit';
  const modeLabel = t(editing ? 'footer.switchToPreview' : 'footer.switchToCode');

  const [pathSegments, setPathSegments] = useState([]);
  const [directoryContents, setDirectoryContents] = useState({});
  const [openDropdown, setOpenDropdown] = useState(null);
  const bcScrollRef = useRef(null);
  const bcThumbRef = useRef(null);
  const bcOverflowRef = useRef(false);

  // 底部路径面包屑的横向滚动与自定义滚动条同步。
  /** 更新路径栏横向滚动状态。 */
  const updateBcScrollbar = useCallback(() => {
    const el = bcScrollRef.current;
    const thumb = bcThumbRef.current;
    if (!el || !thumb) return;
    // 空间足够时居中；溢出时退到 flex-start，并回到最左侧，保证盘符可见。
    const overflow = el.scrollWidth > el.clientWidth + 1;
    el.classList.toggle('footer__breadcrumb-path--overflow', overflow);
    if (overflow && !bcOverflowRef.current) el.scrollLeft = 0;
    bcOverflowRef.current = overflow;
    el.classList.toggle('is-clipped-end', el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    const ratio = el.clientWidth / el.scrollWidth;
    if (ratio >= 1) {
      thumb.style.display = 'none';
    } else {
      thumb.style.display = 'block';
      thumb.style.width = `${ratio * 100}%`;
      thumb.style.left = `${(el.scrollLeft / el.scrollWidth) * 100}%`;
    }
  }, []);

  const { onThumbMouseDown: bcOnThumbMouseDown } = useHorizontalDragScroll(
    bcScrollRef,
    updateBcScrollbar,
  );

  useEffect(() => {
    const el = bcScrollRef.current;
    if (!el) return;
    el.addEventListener('scroll', updateBcScrollbar, { passive: true });
    // React 合成事件中的 `onWheel` 默认是被动监听，无法安全阻止默认滚动；
    // 这里改用原生非被动监听，把纵向滚轮转为面包屑横向滚动。
    /** 将滚轮位移应用到路径栏。 */
    const onWheel = (e) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
      updateBcScrollbar();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(updateBcScrollbar);
    ro.observe(el);
    updateBcScrollbar();
    return () => {
      el.removeEventListener('scroll', updateBcScrollbar);
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
    };
  }, [updateBcScrollbar, pathSegments, webUrl]);

  useEffect(() => {
    const el = bcScrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollLeft = webUrl ? 0 : el.scrollWidth;
      updateBcScrollbar();
    });
  }, [pathSegments, updateBcScrollbar, webUrl]);

  useEffect(() => {
    if (activeTab?.path) {
      setPathSegments(
        isSafUri(activeTab.path) ? [safDisplayName(activeTab.path)] : splitPath(activeTab.path),
      );
      setDirectoryContents({});
    } else {
      setPathSegments([]);
    }
  }, [activeTab?.path]);

  /** 打开路径分段对应的菜单。 */
  const handleSegmentClick = useCallback(
    async (index) => {
      if (isWebDemo()) {
        notifyWebDemo(t('webDemo.browseFolder'));
        return;
      }
      if (openDropdown === index) {
        setOpenDropdown(null);
        return;
      }
      if (activeTab?.path && isSafUri(activeTab.path)) return;
      const dirPath = buildFullPath(pathSegments, index);
      if (!dirPath) return;
      // 最后一段是当前文件名而不是目录，列目录会被 Tauri 拒绝。
      // 最后一个路径段是当前文件名，不是目录；列目录会被 Tauri 拒绝。
      if (index === pathSegments.length - 1) {
        setOpenDropdown(null);
        return;
      }
      try {
        const contents = await getDirectoryContents(dirPath);
        const sorted = [...(Array.isArray(contents) ? contents : [])].sort((a, b) => {
          if (a.is_dir && !b.is_dir) return -1;
          if (!a.is_dir && b.is_dir) return 1;
          return a.name.localeCompare(b.name);
        });
        setDirectoryContents((prev) => ({ ...prev, [index]: sorted }));
        setOpenDropdown(index);
      } catch (_) {
        setOpenDropdown(null);
      }
    },
    [pathSegments, openDropdown, activeTab?.path, t],
  );

  /** 打开所选文件。 */
  const handleFileItemClick = useCallback(
    async (item) => {
      setOpenDropdown(null);
      if (!item.is_dir) {
        await openFileFromPath(item.path, item.name);
      }
    },
    [openFileFromPath],
  );

  /** 定位面包屑对应的目录。 */
  const handleOpenBreadcrumbFolder = useCallback(
    (path) => {
      if (!path || isSafUri(path) || isWebDemo() || path.startsWith('web:')) return;
      setSidebarVisible(true);
      setSidebarView('explorer');
      void loadDirectory(path);
    },
    [loadDirectory, setSidebarView, setSidebarVisible],
  );

  // 网页标签的底部面包屑：右键复制链接或交给浏览器打开。
  const webLinkMenuItems = useMemo(
    () => [
      { key: 'copy', label: t('web.copyLink') },
      { key: 'browser', label: t('web.openInBrowser') },
    ],
    [t],
  );
  /** 显示当前网页链接操作。 */
  const handleWebLinkMenu = useCallback(
    ({ key }) => {
      if (!webUrl) return;
      if (key === 'copy') void navigator.clipboard?.writeText(webUrl).catch(() => {});
      else void openExternal(webUrl).catch(() => {});
    },
    [webUrl],
  );

  /** 绘制路径选择列表。 */
  const renderDropdown = useCallback(
    (index) => () => {
      const items = directoryContents[index];
      return (
        <div className="footer__dropdown">
          {items?.length === 0 ? (
            <div className="footer__dropdown-empty">{t('footer.emptyDir')}</div>
          ) : (
            items?.map((item) => (
              <div
                key={item.path}
                className="footer__dropdown-item"
                onClick={() => handleFileItemClick(item)}
              >
                <span className="footer__dropdown-icon">
                  {item.is_dir ? (
                    <FileTypeIcon fileName={item.name} isFolder />
                  ) : (
                    <FileTypeIcon extension={item.ext} fileName={item.name} />
                  )}
                </span>
                <span className="footer__dropdown-name">{item.name}</span>
              </div>
            ))
          )}
        </div>
      );
    },
    [directoryContents, handleFileItemClick, t],
  );

  return (
    <footer
      className="footer footer--workspace"
      onMouseDown={(event) => {
        if (!isWindowDragExcluded(event.target)) beginWindowDrag(event);
      }}
    >
      <div className="footer__left">
        <Tooltip title={t('topbar.toggleSidebar')} placement="top" mouseEnterDelay={0.3}>
          <button
            type="button"
            className="footer__toggle-sidebar"
            aria-label={t('topbar.toggleSidebar')}
            onClick={toggleSidebar}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="9" y1="3" x2="9" y2="21" />
            </svg>
          </button>
        </Tooltip>
        {showModeToggle && (
          <>
            <span className="footer__sep" />
            <Tooltip title={modeLabel} placement="top" mouseEnterDelay={0.3}>
              <button
                className="footer__mode-toggle"
                aria-label={modeLabel}
                onClick={toggleEditPreview}
                type="button"
              >
                {editing ? <EyeIcon /> : <CodeIcon />}
              </button>
            </Tooltip>
          </>
        )}
      </div>

      <PluginSlot position="status.left" />
      <div className="footer__breadcrumb">
        {webUrl || pathSegments.length > 0 ? (
          <>
            <div className="footer__breadcrumb-path" ref={bcScrollRef}>
              {webUrl ? (
                <span className="footer__breadcrumb-item">
                  <Dropdown
                    trigger={['contextMenu']}
                    placement="topLeft"
                    menu={{ items: webLinkMenuItems, onClick: handleWebLinkMenu }}
                  >
                    <span
                      className="footer__breadcrumb-segment footer__breadcrumb-segment--web"

                      onClick={() => {
                        void navigator.clipboard?.writeText(webUrl).catch(() => {});
                      }}
                    >
                      {webUrl}
                    </span>
                  </Dropdown>
                </span>
              ) : (
                pathSegments.map((segment, index) => {
                  const isOpen = openDropdown === index && !!directoryContents[index];
                  return (
                    <span key={index} className="footer__breadcrumb-item">
                      {index > 0 && <ChevronIcon />}
                      <Tooltip
                        title={buildFullPath(pathSegments, index)}
                        placement="top"
                        mouseEnterDelay={0.5}
                      >
                        {/* Tooltip 和 Dropdown 分别绑定原生节点，避免对 Dropdown 调用 findDOMNode。 */}
                        <span>
                          <Dropdown
                            open={isOpen}
                            trigger={['click']}
                            placement="topLeft"
                            arrow={false}
                            popupRender={renderDropdown(index)}
                            onOpenChange={(open) => {
                              if (!open) setOpenDropdown(null);
                            }}
                          >
                            <span
                              className="footer__breadcrumb-segment"
                              onClick={() => handleSegmentClick(index)}
                              onContextMenu={(event) => {
                                setOpenDropdown(null);
                                const isFileSegment = index === pathSegments.length - 1;
                                const path = isFileSegment
                                  ? activeTab?.path
                                  : buildFullPath(pathSegments, index);
                                const extraItems = [];
                                if (!isFileSegment) {
                                  const canOpenFolder =
                                    Boolean(path) &&
                                    !isSafUri(path) &&
                                    !isWebDemo() &&
                                    !path.startsWith('web:');
                                  extraItems.push({
                                    key: 'openFolder',
                                    label: t('sidebar.explorer.openFolder'),
                                    disabled: !canOpenFolder,
                                    /** 执行当前底栏命令。 */
                                    run: () => handleOpenBreadcrumbFolder(path),
                                  });
                                }
                                pathContext.onPathMenu(event, path, extraItems);
                              }}
                            >
                              {/^[A-Z]:\\$/i.test(segment) ? segment.substring(0, 2) : segment}
                            </span>
                          </Dropdown>
                        </span>
                      </Tooltip>
                    </span>
                  );
                })
              )}
            </div>
            <div className="footer__breadcrumb-scrollbar">
              <div
                className="footer__breadcrumb-scrollbar-thumb"
                ref={bcThumbRef}
                onMouseDown={bcOnThumbMouseDown}
              />
            </div>
          </>
        ) : activeTab ? (
          <span>{activeTab.name}</span>
        ) : (
          <span>{t('footer.ready')}</span>
        )}
      </div>
      <EditorContextMenu menu={pathContext.menu} onClose={pathContext.closeMenu} />

      <PluginSlot position="status.right" />
      <div className="footer__right">
        {(activeTask || hasLogs) && (
          <TaskStatusIndicator
            stage={activeTask?.stage}
            leaving={activeTask?.leaving}
            label={
              activeTask
                ? `${activeTask.status}${Number.isFinite(activeTask.percent) ? ` ${activeTask.percent}%` : ''}`
                : t('tasks.title')
            }
            progress={activeTask?.percent}
            expanded={tasksOpen}
            onClick={() =>
              tasksOpen
                ? useUpdateStore.getState().dismiss()
                : useUpdateStore.getState().showTasks()
            }
          />
        )}
        {activeTab && !activeTab.image && (
          <>
            <span>
              {t('footer.line')} {cursorPosition.lineNumber}, {t('footer.column')}{' '}
              {cursorPosition.column}
            </span>
            <span className="footer__sep" />
            <span>
              {characterCount} {t('footer.chars')}
            </span>
            <span className="footer__sep" />
          </>
        )}
        {!activeTab?.image && (
          <>
            <span>{activeTab?.encoding || 'UTF-8'}</span>
            <span className="footer__sep" />
            <span>{activeTab?.lineEnding || 'LF'}</span>
          </>
        )}
        {pluginStatus.some((item) => !item.documentId || item.documentId === activeTabId) && (
          <span className="footer__sep" />
        )}
        {pluginStatus
          .filter((item) => !item.documentId || item.documentId === activeTabId)
          .map((item) => (
            <PluginStatusPill
              key={`${item.pluginId}:${item.id}`}
              item={item}
              onActivate={(action) => {
                // 菜单展开后，原文档、状态项和命令都可能已被替换或移除。
                const { commands, statusBar } = usePluginContributions.getState();
                if (!statusBar.includes(item) || action?.disabled) return;
                if (item.documentId && item.documentId !== useEditorStore.getState().activeTabId) return;
                const { command, args } = action ?? item;
                if (typeof command !== 'string' || !commands[`${item.pluginId}:${command}`]) return;
                sendToPlugin(item.pluginId, { type: 'command', id: command, args });
              }}
            />
          ))}
      </div>
    </footer>
  );
}

export default Footer;
