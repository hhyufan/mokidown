import { preloadMonacoEditor } from '@utils/monacoRuntimeBoot';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { FileAddOutlined, FileTextOutlined, ArrowRightOutlined } from '@components/ui/icons';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import useFileStore, { getScopedRecentFiles } from '@store/useFileStore';

import { GUEST_USER_SCOPE } from '@store/userScope';
import { useFileManager } from '@hooks/useFileManager';
import MokiSprite from './MokiSprite';
import MokiAmbient from './MokiAmbient';

/** 准备欢迎页中新建的文档。 */
function prepareNewDocument() {
  void preloadMonacoEditor().catch(() => {});
}

/** 提供新建、打开文件和打开文件夹的入口，并列出当前访客最近使用的四个文件。 */
export default function WelcomeScreen() {
  const { t } = useTranslation();
  const display = useConfigStore((state) => state.mokiDisplay);
  // 中文名随主题变（浅色晴笺 / 深色夜读），与 MokiSprite 取同一份主题状态。
  const theme = useThemeStore((state) => state.theme);
  const recentEntries = useFileStore((state) => state.recentFiles);
  const userId = GUEST_USER_SCOPE;
  const { openFileDialog, openFolderDialog, openFileFromPath } = useFileManager();
  const recent = useMemo(
    () => getScopedRecentFiles(recentEntries, userId).slice(0, 4),
    [recentEntries, userId],
  );
  return (
    <section
      className={`moki-welcome ${display === 'hidden' ? 'moki-welcome--plain' : ''}`}
      aria-label={t('moki.welcomeLabel')}
    >
      <div className="moki-welcome__content">
        <span className="moki-eyebrow">{t('moki.tagline')}</span>
        <h1>{t('moki.welcomeTitle')}</h1>
        <h2 className="moki-welcome__task-heading">{t('moki.startTask')}</h2>
        <div className="moki-welcome__actions">
          <button
            type="button"
            className="moki-action moki-action--primary"
            onPointerEnter={prepareNewDocument}
            onFocus={prepareNewDocument}
            onClick={() => useEditorStore.getState().createUntitledTab()}
          >
            <FileAddOutlined />
            <span className="moki-action__copy">
              <strong>{t('moki.newDocument')}</strong>
              <small>{t('moki.newDocumentDesc')}</small>
            </span>
            <ArrowRightOutlined />
          </button>
          <button type="button" className="moki-action" onClick={openFileDialog}>
            <FileTextOutlined />
            <span className="moki-action__copy">
              <strong>{t('moki.openFile')}</strong>
              <small>{t('moki.openFileDesc')}</small>
            </span>
            <kbd>Ctrl + O</kbd>
          </button>
          <button type="button" className="moki-action" onClick={openFolderDialog}>
            <FolderOpenIcon />
            <span className="moki-action__copy">
              <strong>{t('moki.openFolder')}</strong>
              <small>{t('moki.openFolderDesc')}</small>
            </span>
            <ArrowRightOutlined />
          </button>
        </div>
        <div className="moki-recent">
          <h2>{t('moki.recent')}</h2>
          {recent.length ? (
            recent.map((file) => (
              <Tooltip key={file.path} title={file.path} placement="top" mouseEnterDelay={0.3}>
                <button type="button" onClick={() => openFileFromPath(file.path, file.name)}>
                  <FileTextOutlined />
                  <span>{file.name}</span>
                  <ArrowRightOutlined />
                </button>
              </Tooltip>
            ))
          ) : (
            <p>{t('moki.noRecent')}</p>
          )}
        </div>
      </div>
      {display !== 'hidden' && (
        <div className="moki-welcome__visual">
          <div className="moki-welcome__orbit" aria-hidden="true" />
          <MokiAmbient />
          <MokiSprite />
          <div className="moki-welcome__caption">
            <strong>{t(theme === 'dark' ? 'moki.nameDark' : 'moki.nameLight')}</strong>
          </div>
        </div>
      )}
    </section>
  );
}
