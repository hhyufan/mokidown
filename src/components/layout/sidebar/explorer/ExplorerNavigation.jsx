import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import { useEffect, useRef } from 'react';
import { Tooltip } from '@components/ui';
import { FontSizeOutlined } from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import useFileStore from '@store/useFileStore';
import { useFileManager } from '@hooks/useFileManager';
import { parentDirectory } from '@utils/explorerPaths';
import { useHotkeys } from '@hooks/useHotkeys';
import { isCapturingShortcut } from '@/configs/hotkeys';
import TreeExpansionIcon from '@components/ui/TreeExpansionIcon';
import { ExplorerIcon } from './ExplorerIcon';
import './explorer-navigation.scss';

export { ExplorerIcon };

/** 为目录和项目视图提供搜索及导航工具。快捷键仅触发当前模式下可用的按钮，输入或组词期间保留原生行为。 */
export default function ExplorerNavigation({
  search,
  preview,
  project = false,
  busy = false,
  onParent,
  onOpenSelected,
  canOpenSelected,
  onExpandSelected,
  onCollapseAll,
  canExpandSelected,
  canCollapseAll = true,
}) {
  const { t } = useTranslation();
  const { matchAction, keybindingOf } = useHotkeys();
  const currentDir = useFileStore((state) => state.currentDir);
  const historyIndex = useFileStore((state) => state.historyIndex);
  const history = useFileStore((state) => state.dirHistory);
  const { loadDirectory, loadFilesOnly, openInExplorer } = useFileManager();
  /** 在浏览记录中前进或后退。 */
  const navigateHistory = (direction) => {
    if (preview) return preview.change({ inside: direction > 0 });
    const target = history[historyIndex + direction];
    if (!target) return;
    const store = useFileStore.getState();
    if (direction < 0) store.goBack();
    else store.goForward();
    void loadFilesOnly(target);
  };
  const parent = parentDirectory(currentDir);
  const input = useRef(null);
  const navigation = useRef(null);
  useEffect(() => {
    const toolbar = navigation.current;
    const explorer = toolbar?.closest('.file-tree');
    if (!explorer) return;
    /** 处理目录导航快捷键。 */
    const handleShortcut = (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        isCapturingShortcut() ||
        event.target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      const action = matchAction(event, project ? 'project' : 'explorer');
      if (!action) return;
      const button = toolbar.querySelector(`button[data-hotkey="${action.id}"]:enabled`);
      if (!button) return;
      event.preventDefault();
      button.click();
    };
    explorer.addEventListener('keydown', handleShortcut);
    return () => explorer.removeEventListener('keydown', handleShortcut);
  }, [matchAction, project]);
  useEffect(() => {
    if (search.open) input.current?.focus();
  }, [search.open]);
  /** 构造可用状态与提示一致的导航按钮。 */
  const button = (label, icon, onClick, disabled = false, extra = {}) => (
    <Tooltip title={label} placement="bottom" mouseEnterDelay={0.3}>
      <button
        type="button"
        className={`file-tree__nav-btn${extra.className || ''}`}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        aria-pressed={extra.pressed}
        aria-expanded={extra.expanded}
        data-hotkey={extra.hotkey}
        aria-keyshortcuts={
          keybindingOf(extra.hotkey)
            .replace('Ctrl+', 'Control+')
            .replace(/(Key|Digit)([A-Z0-9])$/, '$2') || undefined
        }
      >
        {icon}
      </button>
    </Tooltip>
  );
  return (
    <>
      <div
        ref={navigation}
        className={`file-tree__nav${project ? ' file-tree__nav--project' : ''}`}
      >
        {!project && (
          <>
            {button(
              t('sidebar.explorer.back'),
              <ExplorerIcon name="back" />,
              () => navigateHistory(-1),
              preview ? !preview.inside : historyIndex <= 0,
              { hotkey: 'explorerBack' },
            )}
            {button(
              t('sidebar.explorer.forward'),
              <ExplorerIcon name="forward" />,
              () => navigateHistory(1),
              preview ? preview.inside || !preview.visited : historyIndex >= history.length - 1,
              { hotkey: 'explorerForward' },
            )}
          </>
        )}
        {button(
          t('sidebar.explorer.up'),
          <ExplorerIcon name="up" />,
          () => (onParent ? onParent(parent) : loadDirectory(parent)),
          preview ? !preview.inside : !parent || busy,
          { hotkey: project ? 'projectParent' : 'explorerParent' },
        )}
        {project &&
          button(
            t('sidebar.project.openSelected'),
            <ExplorerIcon name="next" />,
            onOpenSelected,
            !canOpenSelected,
            { hotkey: 'projectOpenSelected' },
          )}
        {(project || search.hasProviders || search.open) &&
          button(
            t('sidebar.project.search'),
            <ExplorerIcon name="search" />,
            search.toggle,
            !!preview,
            { pressed: search.open, expanded: search.open },
          )}
        <div className="file-tree__nav-sep" />
        {button(t('sidebar.explorer.refresh'), <ExplorerIcon name="refresh" />, () =>
          loadDirectory(currentDir), !!preview)}
        {button(t('sidebar.explorer.openInExplorer'), <FolderOpenIcon />, () =>
          openInExplorer(currentDir), !!preview)}
        <div className="file-tree__nav-sep" />
        {onExpandSelected && (
          <>
            {button(
              t('sidebar.project.expandSelected'),
              <TreeExpansionIcon />,
              onExpandSelected,
              !canExpandSelected,
            )}
            {button(
              t('sidebar.project.collapseAll'),
              <TreeExpansionIcon collapse />,
              onCollapseAll,
              !canCollapseAll,
            )}
          </>
        )}
        {button(
          t('sidebar.explorer.closeFolder'),
          <ExplorerIcon name="close" />,
          () => useFileStore.getState().clearDirectory(),
          !!preview,
          { className: ' file-tree__nav-btn--close' },
        )}
      </div>
      <div
        className={`explorer-search${search.open ? ' explorer-search--open' : ''}`}
        inert={!search.open ? '' : undefined}
        aria-hidden={!search.open}
      >
        <div className="explorer-search__clip">
          <div className="explorer-search__bar">
            <ExplorerIcon name="search" />
            <input
              ref={input}
              aria-label={t('sidebar.project.search')}
              placeholder={search.hasProviders
                ? t('sidebar.project.searchPluginPlaceholder')
                : t('sidebar.project.searchPlaceholder')}
              value={search.query}
              onChange={(event) => search.setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                const action = matchAction(event, 'explorerSearch');
                if (
                  action &&
                  (event.key === 'Enter' || (search.results.length && !search.loading))
                ) {
                  event.preventDefault();
                  search.move(action.id === 'explorerMatchPrevious' ? -1 : 1);
                }
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  search.toggle();
                }
              }}
            />
            <span className="explorer-search__count" role="status" aria-live="polite">
              {search.loading
                ? '…'
                : `${search.results.length ? search.index + 1 : 0}/${search.results.length}${search.truncated ? '+' : ''}`}
            </span>
            {button(
              t('sidebar.project.previousMatch'),
              <ExplorerIcon name="previous" />,
              () => search.move(-1),
              !search.results.length || search.loading,
            )}
            {button(
              t('sidebar.project.nextMatch'),
              <ExplorerIcon name="next" />,
              () => search.move(1),
              !search.results.length || search.loading,
            )}
            {button(
              t('search.caseSensitive'),
              <FontSizeOutlined />,
              () => search.setCaseSensitive(!search.caseSensitive),
              false,
              { pressed: search.caseSensitive },
            )}
          </div>
          {search.error && (
            <div className="file-tree__status" role="alert">
              {search.error}
            </div>
          )}
          {search.skippedFiles > 0 && (
            <div className="explorer-search__notice">
              {t('search.skipped', { count: search.skippedFiles })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
