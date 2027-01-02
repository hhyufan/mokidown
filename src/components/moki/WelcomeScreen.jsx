import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import {
  FileAddOutlined,
  FileTextOutlined,
  InfoCircleOutlined,
  SearchOutlined,
  SettingOutlined,
} from '@components/ui/icons';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import { useFileManager } from '@hooks/useFileManager';
import { useHotkeys } from '@hooks/useHotkeys';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useFileStore, { getScopedRecentFiles } from '@store/useFileStore';
import { GUEST_USER_SCOPE } from '@store/userScope';
import { isSafUri, safDisplayName } from '@utils/androidSaf';
import { parentDirectory } from '@utils/explorerPaths';
import { dispatchHotkeyCommand } from '@utils/hotkeyCommands';
import { formatKeybinding } from '@utils/keybinding';
import { preloadMonacoEditor } from '@utils/monacoRuntimeBoot';
import { explorerPathKey, getFileName } from '@utils/pathUtils';
import MokiAmbient from './MokiAmbient';
import MokiSprite from './MokiSprite';

const RECENT_LIMIT = 5;

/** 只在用户准备新建文档时预载编辑器。 */
function prepareNewDocument() {
  void preloadMonacoEditor().catch(() => {});
}

/** 工作区内显示相对目录，其他文件保留完整父目录，避免同名条目难以区分。 */
function recentDirectory(path, workspace) {
  if (isSafUri(path)) return '';
  const parent = parentDirectory(path);
  if (!workspace || !parent) return parent;
  const root = explorerPathKey(workspace);
  const key = explorerPathKey(parent);
  if (key === root) return '.';
  return key.startsWith(root + '/') ? parent.slice(root.length + 1) : parent;
}

/** 展开侧栏中已有的完整最近列表。 */
function showRecentFiles() {
  const editor = useEditorStore.getState();
  editor.setSidebarView('recent');
  editor.setSidebarVisible(true);
}

/** 焦点在操作行内时用方向键选行、换栏，保留 Tab 顺序和按钮原生的回车行为。 */
function navigateRows(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
  const row = event.target.closest('.moki-welcome__row');
  if (!row || !event.key.startsWith('Arrow')) return;
  const groups = Array.from(event.currentTarget.querySelectorAll('.moki-welcome__rows'));
  const column = groups.indexOf(row.closest('.moki-welcome__rows'));
  const rows = Array.from(groups[column].querySelectorAll('.moki-welcome__row'));
  const index = rows.indexOf(row);
  const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
  const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
  const adjacent = groups[column + step]?.querySelectorAll('.moki-welcome__row');
  let next = vertical ? rows[index + step] : adjacent?.[Math.min(index, adjacent.length - 1)];
  if (
    vertical &&
    !next &&
    adjacent &&
    groups[column].offsetLeft === groups[column + step].offsetLeft
  ) {
    next = adjacent[step > 0 ? 0 : adjacent.length - 1];
  }
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

/** 在空编辑区直接提供工作区操作和当前作用域的最近文件。 */
export default function WelcomeScreen() {
  const { t } = useTranslation();
  const { keybindingOf } = useHotkeys();
  const showMoki = useConfigStore((state) => state.mokiDisplay !== 'hidden');
  const createUntitledTab = useEditorStore((state) => state.createUntitledTab);
  const currentDir = useFileStore((state) => state.currentDir);
  const entries = useFileStore((state) => state.recentFiles);
  const recent = useMemo(() => getScopedRecentFiles(entries, GUEST_USER_SCOPE), [entries]);
  const { openFileDialog, openFolderDialog, openFileFromPath } = useFileManager();
  const path = isSafUri(currentDir) ? '' : currentDir;
  const workspace = path
    ? getFileName(path.replace(/[\\/]+$/, '')) || path
    : safDisplayName(currentDir);
  const mac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
  /** 网页示例只创建未命名缓冲区，避免修改已授权的本地文件。 */
  function openSample() {
    useEditorStore.getState().setViewMode(window.innerWidth < 820 ? 'preview' : 'split');
    createUntitledTab({ name: t('webDemo.sampleName'), content: t('webDemo.sampleText') });
  }
  const actions = [
    {
      label: 'moki.newDocument',
      icon: FileAddOutlined,
      run: createUntitledTab,
      prepare: prepareNewDocument,
    },
    ...(typeof __MOKI_WEB_DEMO__ !== 'undefined' && __MOKI_WEB_DEMO__
      ? [{ label: 'webDemo.openSample', icon: FileTextOutlined, run: openSample }]
      : []),
    { label: 'moki.openFile', icon: FileTextOutlined, id: 'openFile', run: openFileDialog },
    { label: 'moki.openFolder', icon: FolderOpenIcon, run: openFolderDialog },
    { label: 'settings.shortcuts.action.search', icon: SearchOutlined, id: 'search' },
    { label: 'onboarding.title', icon: InfoCircleOutlined, id: 'onboarding' },
    { label: 'settings.shortcuts.action.openSettings', icon: SettingOutlined, id: 'openSettings' },
  ];

  return (
    <section
      className={showMoki ? 'moki-welcome' : 'moki-welcome moki-welcome--plain'}
      aria-label={t('moki.welcomeLabel')}
      data-single={!recent.length || undefined}
      onKeyDown={navigateRows}
    >
      <header className="moki-welcome__header">
        <div className="moki-welcome__workspace">
          <h1>
            {workspace && <span aria-hidden="true">#</span>}
            {workspace || 'MokiDown'}
          </h1>
          {path ? (
            <Tooltip title={path} mouseEnterDelay={0.4}>
              <div className="moki-welcome__path">
                <bdi>{path}</bdi>
              </div>
            </Tooltip>
          ) : (
            !workspace && <span>{t('moki.noFolder')}</span>
          )}
        </div>
        {showMoki && (
          <div className="moki-welcome__visual" aria-hidden="true">
            <div className="moki-welcome__orbit" />
            <MokiAmbient />
            <MokiSprite />
          </div>
        )}
      </header>
      <div className="moki-welcome__columns">
        <section>
          <h2>{t('moki.startTask')}</h2>
          <div className="moki-welcome__rows">
            {actions.map(({ label, icon: Icon, id, run, prepare }) => {
              const shortcut = id && formatKeybinding(keybindingOf(id), mac);
              return (
                <button
                  key={label}
                  type="button"
                  data-tour-start={id === 'onboarding' || undefined}
                  className={
                    prepare ? 'moki-welcome__row moki-action--primary' : 'moki-welcome__row'
                  }
                  onPointerEnter={prepare}
                  onFocus={prepare}
                  onClick={() => (run ? run() : dispatchHotkeyCommand(id))}
                >
                  <Icon />
                  <span className="moki-welcome__label">{t(label)}</span>
                  {shortcut && <kbd>{shortcut}</kbd>}
                </button>
              );
            })}
          </div>
        </section>
        {recent.length > 0 && (
          <section className="moki-recent">
            <div className="moki-welcome__heading">
              <h2>{t('moki.recent')}</h2>
              {recent.length > RECENT_LIMIT && (
                <button type="button" onClick={showRecentFiles}>
                  {t('moki.allRecent')}
                </button>
              )}
            </div>
            <div className="moki-welcome__rows">
              {recent.slice(0, RECENT_LIMIT).map((file) => {
                const directory = recentDirectory(file.path, path);
                return (
                  <Tooltip key={file.path} title={file.path} placement="top" mouseEnterDelay={0.3}>
                    <button
                      type="button"
                      className="moki-welcome__row"
                      onClick={() => openFileFromPath(file.path, file.name)}
                    >
                      <FileTypeIcon
                        fileName={file.name}
                        filePath={file.path}
                        extension={file.ext}
                        size={16}
                      />
                      <span className="moki-welcome__label">
                        <span>{file.name}</span>
                      </span>
                      {directory && (
                        <span className="moki-welcome__path">
                          <bdi>{directory}</bdi>
                        </span>
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
