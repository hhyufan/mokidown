import { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { HistoryOutlined, ReloadOutlined } from '@components/ui/icons';
import ChevronIcon from '@components/ui/ChevronIcon';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore, { isMarkdownComparison } from '@store/useHistoryStore';
import { prepareComparisonRenderer } from '@utils/editorRendererBoot';
import { reportRuntimeLog } from '@/services/runtimeLogs';
import { historyList, historyRead, onHistoryChanged } from '@utils/tauriApi';
import { formatHistoryTime, formatHistoryBytes } from '@utils/historyFormat';
import HistoryTimeline from './HistoryTimeline';

/**
 * 左侧资源管理器底部的本地历史时间线（VS Code Timeline 同款位置）。
 *
 * 随当前活动文件联动；点击某个版本把 diff 写入 useHistoryStore，
 * 由主编辑区渲染对比视图。仅对落在真实磁盘的文件展示。
 */
export default function Timeline() {
  const { t } = useTranslation();
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const tabs = useEditorStore((s) => s.tabs);
  const diff = useHistoryStore((s) => s.diff);
  const setDiff = useHistoryStore((s) => s.setDiff);

  // 默认收起：本地历史是资源管理器左下角的一个可展开面板，
  // 不展开时只占标题那一行，把纵向空间让给文件树。
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const requestRef = useRef(0);

  const tab = tabs.find((item) => item.id === activeTabId) || null;
  const eligible =
    tab &&
    typeof tab.path === 'string' &&
    tab.path &&
    !/^[a-z][a-z\d+.-]*:\/\//i.test(tab.path) &&
    !tab.path.startsWith('content://');

  /** 加载当前文档的版本列表。 */
  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!eligible || !tab.path) {
      setEntries([]);
      return;
    }
    setLoading(true);
    try {
      const next = (await historyList(tab.path)) || [];
      if (request === requestRef.current) setEntries(next);
    } catch (error) {
      // 刷新失败时保留上次成功加载的列表，并记录运行时日志，便于排查 invoke 调用失败的原因。
      reportRuntimeLog({
        source: 'WebView',
        level: 'warning',
        message: `history_list failed: ${error?.message || error}`,
      });
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [eligible, tab?.path]);

  /** 使正在加载的版本请求失效。 */
  const cancelLoad = useCallback(() => {
    requestRef.current++;
  }, []);

  useEffect(() => {
    const { diff, comparisons } = useHistoryStore.getState();
    if (diff && diff.tabId !== activeTabId && !comparisons[diff.tabId]) setDiff(null);
    setEntries([]);
    setLoaded(false);
    load();
    return cancelLoad;
  }, [activeTabId, load, setDiff, cancelLoad]);

  // 保存后原生侧会发出 history-changed；匹配当前文件时刷新时间线，
  // 让新快照即时出现，而不是等到切换标签或手动刷新。
  useEffect(() => {
    if (!eligible || !tab?.path) return undefined;
    let frame = 0;
    /** 重新获取时间轴数据。 */
    const refresh = ({ path }) => {
      if (path !== tab.path || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        void load();
      });
    };
    const unlisten = onHistoryChanged(refresh);
    const unsubscribe = useHistoryStore.subscribe((state, previous) => {
      if (state.historyWrite && state.historyWrite !== previous.historyWrite)
        refresh(state.historyWrite);
    });
    return () => {
      unsubscribe();
      if (frame) cancelAnimationFrame(frame);
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, [eligible, tab?.path, load]);

  /** 为选中版本打开对比。 */
  const openDiff = async ({ timestamp, originalPath }) => {
    if (!tab?.path) return;
    const version = { tabId: activeTabId, timestamp, originalPath: originalPath || tab.path };
    prepareComparisonRenderer(isMarkdownComparison(tab, version));
    try {
      const content = await historyRead(tab.path, timestamp);
      const editor = useEditorStore.getState();
      if (editor.activeTabId !== activeTabId || editor.tabs.find((item) => item.id === activeTabId)?.path !== tab.path) return;
      setDiff({ ...version, content });
    } catch {
      /* 版本可能已被清理，忽略。 */
    }
  };

  if (!eligible) return null;

  return (
    <HistoryTimeline
      expanded={expanded}
      loading={loading}
      header={<>
        <Tooltip title={t(expanded ? 'tree.collapseAll' : 'tree.expandAll')}>
          <button
            type="button"
            className="timeline__toggle"
            aria-expanded={expanded}
            aria-label={t('history.title')}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronIcon className="timeline__chevron" expanded={expanded} />
          </button>
        </Tooltip>
        <span className="timeline__label">{t('history.title')}</span>
        <span className="timeline__count">{entries.length}</span>
        <Tooltip title={t('history.refresh')} placement="top" mouseEnterDelay={0.3}>
          <button
            type="button"
            className="timeline__refresh"
            aria-label={t('history.refresh')}
            onClick={load}
            disabled={loading}
          >
            <ReloadOutlined spin={loading} />
          </button>
        </Tooltip>
      </>}
    >
        {entries.length === 0 ? (
          loading && !loaded ? null : (
            /*
             * 没有任何历史版本时，用与文件树 / 大纲同一套空状态文案。
             * 这里刻意不出人物：抽屉上限是 6 行（162px），而 4:3 的立绘要放进这个高度
             * 只能缩到 168px 宽（8.6 倍缩放，实测明显发糊），整块还会超出 44px 被裁。
             * 立绘留给空间充足的对比视图（见 history.scss 的 .history-diff__empty）。
             */
            <MokiStatusEmpty
              compact
              art={null}
              title={t('empty.history.title')}
              hint={t('empty.history.hint')}
            />
          )
        ) : (
          <ul className="timeline__list">
            {entries.map((entry) => (
              <li key={entry.timestamp}>
                <button
                  type="button"
                  className={
                    'timeline__item' +
                    (diff && diff.timestamp === entry.timestamp ? ' is-selected' : '')
                  }
                  onClick={() => openDiff(entry)}
                >
                  {entry.restoredFrom != null && (
                    <Tooltip
                      title={t('history.rollbackFrom', {
                        time: new Date(entry.restoredFrom).toLocaleString(),
                      })}
                      placement="top"
                      mouseEnterDelay={0.3}
                    >
                      <span
                        className="timeline__rollback"
                        role="img"
                        aria-label={t('history.rollback')}
                      >
                        <HistoryOutlined aria-hidden="true" />
                      </span>
                    </Tooltip>
                  )}
                  <span className="timeline__time">{formatHistoryTime(entry.timestamp)}</span>
                  <span className="timeline__size">{formatHistoryBytes(entry.bytes)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </HistoryTimeline>
  );
}
