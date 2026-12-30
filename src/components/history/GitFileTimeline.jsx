import { useCallback, useEffect, useRef, useState } from 'react';
import { Tooltip } from '@components/ui';
import { GithubOutlined, ReloadOutlined } from '@components/ui/icons';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import ChevronIcon from '@components/ui/ChevronIcon';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import useNotificationStore from '@store/useNotificationStore';
import { isImageAddress } from '@utils/imageFileTypes';
import { fileName, filePath, githubFileHistoryUrl } from '@utils/gitHistory';
import { formatHistoryTime } from '@utils/historyFormat';
import { isAndroidRuntime } from '@utils/platform';
import { openEditorLink } from '@utils/editorLinks';
import { isMarkdownPath, prepareComparisonRenderer } from '@utils/editorRendererBoot';
import HistoryTimeline from './HistoryTimeline';

/** 分页加载当前本地文件的 Git 历史。选中提交后并行读取该版本和工作区文件，切换标签页后丢弃过期对比。 */
export default function GitFileTimeline() {
  const { t } = useTranslation();
  const gitPath = useConfigStore((state) => state.gitExecutablePath);
  const tab = useEditorStore((state) => state.tabs.find((item) => item.id === state.activeTabId));
  const tabId = tab?.id;
  const file = tab?.path;
  const eligible = !!(
    window.__TAURI_INTERNALS__ &&
    !isAndroidRuntime() &&
    file &&
    !/^[a-z][a-z\d+.-]*:\/\//i.test(file)
  );
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const request = useRef(0);
  const comparisonRequest = useRef(0);
  const data = loaded?.file === file && loaded?.gitPath === gitPath ? loaded.data : null;
  const online = githubFileHistoryUrl(data?.githubRemote, data?.githubRef, data?.path);

  /** 展示历史查询失败原因。 */
  const notifyError = useCallback(
    (failure) => {
      const code = failure?.message || String(failure);
      useNotificationStore
        .getState()
        .notify(
          'error',
          t('workspaceDiff.fileHistory'),
          t(`workspaceDiff.errors.${code}`, { defaultValue: code }),
        );
    },
    [t],
  );

  /** 加载文件提交历史。 */
  const load = useCallback(
    async (offset = 0, interactive = false) => {
      if (!eligible) return;
      const id = ++request.current;
      setLoading(true);
      try {
        const next = await invoke('git_file_history', { file, gitPath, offset });
        if (request.current !== id) return;
        if (next && !Array.isArray(next.revisions)) return;
        setLoaded((previous) => {
          if (offset && next && previous?.data) {
            const seen = new Set(previous.data.revisions.map((item) => item.hash));
            const revisions = [
              ...previous.data.revisions,
              ...next.revisions.filter((item) => !seen.has(item.hash)),
            ];
            return {
              file,
              gitPath,
              data: { ...next, revisions },
              offset: offset + next.revisions.length,
            };
          }
          return { file, gitPath, data: next, offset: next?.revisions.length || 0 };
        });
      } catch (failure) {
        if (interactive && request.current === id) notifyError(failure);
      } finally {
        if (request.current === id) setLoading(false);
      }
    },
    [eligible, file, gitPath, notifyError],
  );

  /** 取消待完成的历史请求。 */
  const cancelPending = useCallback(() => {
    request.current++;
    comparisonRequest.current++;
  }, []);

  useEffect(() => {
    setLoading(false);
    const timer = setTimeout(() => void load(), 120);
    return () => {
      clearTimeout(timer);
      cancelPending();
    };
  }, [cancelPending, load]);

  /** 按选定修订打开对比。 */
  const openRevision = async (revision) => {
    const images = [revision.path, data.path].every(isImageAddress);
    if (!images) prepareComparisonRenderer([revision.path, data.path].every(isMarkdownPath));
    const id = ++comparisonRequest.current;
    setSelected({ file, hash: revision.hash });
    try {
      const [{ modified: reference }, local] = images ? [{ modified: '' }, ''] : await Promise.all([
        invoke('git_compare_revisions', {
          directory: data.root,
          gitPath,
          original: null,
          modified: revision.hash,
          originalPath: revision.path,
          modifiedPath: revision.path,
        }),
        invoke('git_workspace_read_worktree', { directory: data.root, path: data.path }),
      ]);
      if (id !== comparisonRequest.current || useEditorStore.getState().activeTabId !== tabId)
        return;
      useHistoryStore.getState().openFileComparison(
        tabId,
        reference,
        {
          modified: local ?? '',
          repository: data.root,
          gitReference: revision.hash,
          imageComparison: images ? {
            left: { git: true, path: revision.path, reference: revision.hash },
            right: { path: filePath(data.root, data.path) },
          } : undefined,
          gitEdit: { gitPath, path: data.path, layer: 'worktree', expectedMissing: local === null },
          originalPath: filePath(data.root, revision.path),
          modifiedPath: filePath(data.root, data.path),
          originalName: fileName(revision.path),
          modifiedName: fileName(data.path),
          originalLabel: revision.hash.slice(0, 8),
          modifiedLabel: t('workspaceDiff.worktree'),
        },
        revision.subject || t('workspaceDiff.fileHistory'),
      );
    } catch (failure) {
      if (id === comparisonRequest.current) notifyError(failure);
    }
  };

  const changingFile = loaded?.file !== file || loaded?.gitPath !== gitPath;
  if (!eligible || !(data || (changingFile && loaded?.data))) return null;
  return (
    <HistoryTimeline
      className="timeline--git"
      expanded={expanded}
      loading={loading}
      header={<>
        <button
          type="button"
          className="timeline__toggle"
          aria-expanded={expanded}
          aria-label={t('workspaceDiff.fileHistory')}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronIcon className="timeline__chevron" expanded={expanded} />
        </button>
        <span className="timeline__label">{t('workspaceDiff.fileHistory')}</span>
        {online && (
          <Tooltip title={t('workspaceDiff.githubHistory')} placement="top">
            <button
              type="button"
              className="timeline__refresh"
              aria-label={t('workspaceDiff.githubHistory')}
              onClick={() => {
                void openEditorLink(online, { browserFallback: true }).catch(notifyError);
              }}
            >
              <GithubOutlined />
            </button>
          </Tooltip>
        )}
        <span className="timeline__count">
          {data?.revisions.length ?? '…'}
          {data?.hasMore ? '+' : ''}
        </span>
        <Tooltip title={t('history.refresh')} placement="top">
          <button
            type="button"
            className="timeline__refresh"
            aria-label={t('history.refresh')}
            disabled={loading}
            onClick={() => void load(0, true)}
          >
            <ReloadOutlined spin={loading} />
          </button>
        </Tooltip>
      </>}
    >
      {data && (
        <ul className="timeline__list">
          {data.revisions.map((revision) => (
            <li key={revision.hash}>
              <Tooltip
                title={`${revision.subject}\n${revision.author} · ${formatHistoryTime(revision.time)} · ${revision.hash}`}
                placement="top"
              >
                <button
                  type="button"
                  className={`timeline__item${selected?.file === file && selected?.hash === revision.hash ? ' is-selected' : ''}`}
                  onClick={() => void openRevision(revision)}
                >
                  <span className="timeline__git-hash">{revision.hash.slice(0, 8)}</span>
                  <span className="timeline__git-subject">{revision.subject}</span>
                  <time dateTime={revision.time}>{formatHistoryTime(revision.time)}</time>
                </button>
              </Tooltip>
            </li>
          ))}
          {data.hasMore && (
            <li>
              <button
                type="button"
                className="timeline__item"
                disabled={loading}
                onClick={() => void load(loaded.offset, true)}
              >
                {t('workspaceDiff.moreHistory')}
              </button>
            </li>
          )}
          {!data.revisions.length && (
            <li className="timeline__placeholder">{t('workspaceDiff.noGitHistory')}</li>
          )}
        </ul>
      )}
    </HistoryTimeline>
  );
}
