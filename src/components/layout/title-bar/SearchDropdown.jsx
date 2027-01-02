import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented, Select, Tooltip } from '@components/ui';
import {
  SearchOutlined,
  CloseOutlined,
  LoadingOutlined,
  FontSizeOutlined,
  EnterOutlined,
} from '@components/ui/icons';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import { FileTrailing } from '@components/ui/PluginStrip';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import searchIdleLight from '@/assets/characters/search-idle-light.png';
import searchIdleDark from '@/assets/characters/search-idle-dark.png';
import searchLight from '@/assets/characters/search-empty-light.png';
import searchDark from '@/assets/characters/search-empty-dark.png';
import ChevronIcon from '@components/ui/ChevronIcon';
import useWorkspaceSearch from '@hooks/useWorkspaceSearch';
import { useFileManager } from '@hooks/useFileManager';
import useEditorStore from '@store/useEditorStore';
import { useSearchPreview } from '@store/useSearchPreview';
import { useDisplayTheme } from '@store/useAppearancePreview';
import { jumpToProblem } from '@/services/problemNavigation';
import { isImeComposing } from '@utils/keyboard';
import { useHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import { relativeSearchPath, searchPathKey, textSearchRange } from '@utils/searchMatching';
import './search-dropdown.scss';

/** 等待输入时只给一条与模式对应的建议，搜索结束后才展示空文件夹。 */
function SearchEmpty({ idleMode, placeholder, shortcut }) {
  const { t } = useTranslation();
  const dark = useDisplayTheme() === 'dark';
  if (idleMode) {
    const content = idleMode === 'content';
    return (
      <MokiStatusEmpty
        compact
        illustration={dark ? searchIdleDark : searchIdleLight}
        title={content ? t('empty.searchIdle.content') : t('empty.searchIdle.files')}
        hint={content ? t('empty.searchIdle.contentHint') : t('empty.searchIdle.filesHint')}
      >
        <span className="search-dropdown__miniature">
          <SearchOutlined />
          <span>{placeholder}</span>
          {shortcut && <kbd className="search-dropdown__shortcut">{shortcut}</kbd>}
        </span>
      </MokiStatusEmpty>
    );
  }
  return (
    <MokiStatusEmpty
      compact
      illustration={dark ? searchDark : searchLight}
      title={t('empty.search.title')}
      hint={t('empty.search.hint')}
    />
  );
}

/** 标出搜索结果中的命中内容。 */
function Highlight({ text = '', query, caseSensitive }) {
  const match = textSearchRange(text, query.trim(), caseSensitive);
  return match ? (
    <>
      {text.slice(0, match.start)}
      <mark>{text.slice(match.start, match.start + match.length)}</mark>
      {text.slice(match.start + match.length)}
    </>
  ) : (
    text
  );
}

/** 在标题栏提供文件和正文搜索。文件结果优先复用已有标签页，正文结果将行列号转换为编辑器范围后跳转。 */
export default function SearchDropdown({ open: userOpen, onOpen, onClose }) {
  const { t } = useTranslation();
  const { matchAction, keybindingOf } = useHotkeys();
  const [userQuery, setQuery] = useState('');
  const [userMode, setMode] = useState('files');
  const [userScope, setScope] = useState('project');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const inputRef = useRef(null),
    rootRef = useRef(null),
    listRef = useRef(null),
    previousFocus = useRef(null);
  const alive = useRef(true);
  const listId = useId();
  const { openFileFromPath } = useFileManager();
  const preview = useSearchPreview((s) => s.preview);
  const open = userOpen || !!preview;
  const query = preview?.query ?? userQuery;
  const mode = preview?.mode ?? userMode;
  const scope = preview ? 'open' : userScope;
  const search = useWorkspaceSearch({
    open, query, mode, scope, caseSensitive, includeExcluded, tabId: preview?.tabId,
  });
  /** 只有用户主动操作搜索时才接管示例查询，导览本身不会写入常用搜索条件。 */
  const interact = () => {
    if (preview) {
      setQuery(query);
      setMode(mode);
      setScope(scope);
      preview.interact();
    }
    onOpen();
  };
  const showResults = open && Boolean(query.trim());
  const placeholder =
    mode === 'content' ? t('search.contentPlaceholder') : t('topbar.search.placeholder');
  const shortcut = keybindingOf('search') && formatKeybinding(keybindingOf('search'));
  const results = search.results;
  const selected = Math.min(selectedIndex, Math.max(0, results.length - 1));

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!userOpen) return undefined;
    previousFocus.current = document.activeElement;
    inputRef.current?.focus();
    inputRef.current?.select();
    /** 点击外部时收起搜索。 */
    const outside = (event) => {
      if (rootRef.current?.contains(event.target) || event.target.closest?.('.moki-tour[data-step="search"]')) return;
      // MokiDown UI 弹层 portal 到 body：点击其中的选项属于面板内交互，不应关闭搜索。
      if (
        event.target instanceof Element &&
        event.target.closest(
          '.moki-ui-select-dropdown, .moki-ui-dropdown, .moki-ui-picker-dropdown',
        )
      )
        return;
      onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [userOpen, onClose]);
  useEffect(() => {
    setSelectedIndex(0);
    setOpenError('');
  }, [query, mode, scope, caseSensitive, includeExcluded]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${selected}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  /** 收起列表并还原焦点。 */
  const closeWithFocus = () => {
    onClose();
    inputRef.current?.blur();
    previousFocus.current?.focus?.();
  };
  /** 打开选中的搜索结果。 */
  const select = async (item) => {
    if (!item || opening) return;
    setOpening(true);
    setOpenError('');
    try {
      if (item.line_number != null) {
        const line = item.line_number - 1,
          character = (item.column_number || 1) - 1;
        const ok = await jumpToProblem(
          {
            tabId: item.tabId,
            filePath: item.path,
            fileName: item.name,
            range: {
              start: { line, character },
              end: { line, character: character + (item.match_length || 0) },
            },
          },
          openFileFromPath,
        );
        if (!ok) throw new Error(t('search.openFailed'));
      } else {
        const existing = useEditorStore
          .getState()
          .tabs.find(
            (tab) =>
              tab.id === item.tabId ||
              Boolean(item.path && searchPathKey(tab.path) === searchPathKey(item.path)),
          );
        if (existing) useEditorStore.getState().setActiveTab(existing.id);
        else {
          await openFileFromPath(item.path, item.name);
          if (!useEditorStore.getState().getTabByPath(item.path))
            throw new Error(t('search.openFailed'));
        }
      }
      if (alive.current) onClose();
    } catch (error) {
      if (alive.current) setOpenError(String(error));
    } finally {
      if (alive.current) setOpening(false);
    }
  };
  /** 处理结果选择与确认按键。 */
  const keyDown = (event) => {
    if (isImeComposing(event)) return;
    const action = matchAction(event, 'search')?.id;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeWithFocus();
    } else if (action === 'searchFiles' || action === 'searchContent') {
      event.preventDefault();
      setMode(action === 'searchFiles' ? 'files' : 'content');
    } else if (action === 'searchOpen' && open) {
      event.preventDefault();
      select(results[selected]);
    } else if (action && action !== 'searchOpen') {
      event.preventDefault();
      if (!open) {
        onOpen();
        return;
      }
      if (!results.length) return;
      setSelectedIndex(
        action === 'searchFirstResult'
          ? 0
          : action === 'searchLastResult'
            ? results.length - 1
            : (selected + (action === 'searchNextResult' ? 1 : -1) + results.length) %
              results.length,
      );
    }
  };

  return (
    <div
      className={`titlebar__search search-dropdown${open ? ' search-dropdown--open' : ''}`}
      ref={rootRef}
      onPointerDownCapture={preview ? interact : undefined}
    >
      <SearchOutlined aria-hidden />
      <input
        ref={inputRef}
        role="combobox"
        aria-label={t('search.title')}
        aria-expanded={showResults}
        aria-controls={showResults ? listId : undefined}
        aria-describedby={open && !showResults ? `${listId}-guide` : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && results.length ? `${listId}-${selected}` : undefined}
        placeholder={placeholder}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          onOpen();
        }}
        onFocus={interact}
        onKeyDown={keyDown}
      />
      {query ? (
        <Tooltip title={t('search.clear')}>
          <button
            className="search-dropdown__clear"
            type="button"
            aria-label={t('search.clear')}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <CloseOutlined />
          </button>
        </Tooltip>
      ) : shortcut ? (
        <kbd className="search-dropdown__shortcut">{shortcut}</kbd>
      ) : null}
      {open && (
        <div
          className="search-dropdown__panel"
          data-tour-search={!!preview || undefined}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              closeWithFocus();
            }
          }}
        >
          <div className="search-dropdown__toolbar">
            <Segmented
              className="search-dropdown__modes"
              aria-label={t('search.mode')}
              value={mode}
              options={[
                { value: 'files', label: t('search.fileTab') },
                { value: 'content', label: t('search.contentTab') },
              ]}
              onChange={setMode}
              onClick={() => inputRef.current?.focus()}
            />
            <Select
              className="search-dropdown__scope"
              popupClassName="search-dropdown__scope-menu"
              size="small"
              aria-label={t('search.scope')}
              value={search.effectiveScope}
              onSelect={(value) => {
                setScope(value);
                // rc-select 会在鼠标按下后异步回焦。等它处理完成，再把焦点交还搜索框。
                setTimeout(() => {
                  if (rootRef.current?.querySelector('.search-dropdown__scope:focus-within')) {
                    inputRef.current?.focus();
                  }
                }, 0);
              }}
              popupMatchSelectWidth={false}
              // 与面包屑、历史折叠按钮共用同款箭头（默认朝右，样式里旋转 90° 朝下）。
              suffixIcon={<ChevronIcon className="search-dropdown__scope-arrow" />}
              options={[
                {
                  value: 'project',
                  label: <span>{t('search.project')}</span>,
                  disabled: !search.projectRoot,
                },
                {
                  value: 'folder',
                  label: <span>{t('search.folder')}</span>,
                  disabled: !search.currentDir,
                },
                { value: 'open', label: <span>{t('search.openFiles')}</span> },
              ]}
            />
            <Tooltip title={t('search.caseSensitive')}>
              <button
                type="button"
                aria-label={t('search.caseSensitive')}
                aria-pressed={caseSensitive}
                onClick={() => setCaseSensitive((value) => !value)}
              >
                <FontSizeOutlined />
              </button>
            </Tooltip>
            <Tooltip title={t('search.includeExcluded')}>
              <button
                type="button"
                aria-label={t('search.includeExcluded')}
                aria-pressed={includeExcluded}
                disabled={search.effectiveScope === 'open'}
                onClick={() => setIncludeExcluded((value) => !value)}
              >
                <FolderOpenIcon />
              </button>
            </Tooltip>
          </div>
          {!showResults ? (
            <div
              id={`${listId}-guide`}
              className="search-dropdown__idle"
              onClick={() => inputRef.current?.focus()}
            >
              <SearchEmpty idleMode={mode} placeholder={placeholder} shortcut={shortcut} />
            </div>
          ) : (
            <>
              <div className="search-dropdown__context">
                <span>{t('search.resultsCount', { count: results.length })}</span>
                <Tooltip title={search.root || t('search.openFiles')}>
                  <span className="search-dropdown__root">
                    {search.root || t('search.openFiles')}
                  </span>
                </Tooltip>
                {search.loading && <LoadingOutlined aria-label={t('search.searching')} />}
              </div>
              {(search.error || openError) && (
                <div className="search-dropdown__error" role="alert">
                  {t('search.failed', { error: openError || search.error })}
                </div>
              )}
              <div
                className="search-dropdown__results"
                role="listbox"
                aria-label={t('search.results')}
                id={listId}
                ref={listRef}
                aria-busy={search.loading}
              >
                {!results.length &&
                  !search.error &&
                  !openError &&
                  (search.loading ? (
                    <div className="search-dropdown__empty" role="status">
                      {t('search.searching')}
                    </div>
                  ) : (
                    <SearchEmpty />
                  ))}
                {results.map((item, index) => (
                  <div
                    key={`${item.tabId || item.path}:${item.line_number || 0}`}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={selected === index}
                    data-index={index}
                    className="search-dropdown__item"
                    onMouseEnter={() => setSelectedIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(item)}
                  >
                    <FileTypeIcon fileName={item.name} extension={item.name.split('.').pop()} />
                    <div className="search-dropdown__info">
                      <div className="search-dropdown__name">
                        <span className="search-dropdown__filename">
                          <Highlight text={item.name} query={query} caseSensitive={caseSensitive} />
                        </span>
                        <FileTrailing file={item} variant="tag" />
                        {item.modified && (
                          <span
                            className="search-dropdown__dirty"
                            aria-label={t('search.unsaved')}
                          />
                        )}
                        {item.line_number != null && (
                          <span className="search-dropdown__line">
                            {item.line_number}:{item.column_number || 1}
                          </span>
                        )}
                        {item.source === 'open' && (
                          <span className="search-dropdown__tag">{t('search.opened')}</span>
                        )}
                      </div>
                      <div className="search-dropdown__path">
                        {relativeSearchPath(item.path, search.root) || item.name}
                      </div>
                      {item.matched_line != null && (
                        <div className="search-dropdown__preview">
                          <Highlight
                            text={item.matched_line}
                            query={query}
                            caseSensitive={caseSensitive}
                          />
                        </div>
                      )}
                    </div>
                    <EnterOutlined className="search-dropdown__enter" aria-hidden />
                  </div>
                ))}
              </div>
              {search.truncated && (
                <div className="search-dropdown__notice">{t('search.truncated')}</div>
              )}
              {search.skippedFiles > 0 && (
                <div className="search-dropdown__notice">
                  {t('search.skipped', { count: search.skippedFiles })}
                </div>
              )}
              <div className="search-dropdown__footer">
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> {t('search.navigate')}
                </span>
                <span>
                  <kbd>Enter</kbd> {opening ? t('search.opening') : t('search.open')}
                </span>
                <span>
                  <kbd>Esc</kbd> {t('search.close')}
                </span>
                <span>
                  <kbd>Alt 1 / 2</kbd> {t('search.mode')}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
