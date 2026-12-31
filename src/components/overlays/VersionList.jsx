import { useTranslation } from 'react-i18next';
import { Modal } from '@components/ui';
import { HistoryOutlined } from '@components/ui/icons';
import { formatHistoryTime, formatHistoryBytes } from '@utils/historyFormat';
import useVersionListStore from '@store/useVersionListStore';
import useHistoryStore from '@store/useHistoryStore';
import { sendToPlugin } from '@utils/pluginBus';

/**
 * 展示插件提供的版本列表。选中版本后向插件发送 versionSelected 事件，
 * 若版本包含正文且已绑定标签页，同时打开编辑器的历史对比视图。
 */
export default function VersionList() {
  const { t } = useTranslation();
  const state = useVersionListStore();
  if (!state.open) return null;
  /** 选择要查看的历史版本。 */
  const pick = (item) => {
    sendToPlugin(state.pluginId, {
      type: 'event',
      name: 'versionSelected',
      payload: { id: item.id, rev: item.rev, timestamp: item.timestamp },
    });
    if (item.content != null && state.tabId) {
      useHistoryStore.getState().setDiff({
        tabId: state.tabId,
        // 关闭通知和插件停用清理都依赖归属。版本回退仍走宿主历史记录的保存流程。
        pluginId: state.pluginId,
        fromVersionList: true,
        originalName: item.originalName,
        timestamp: Date.now(),
        content: item.content,
        label: item.label || state.title,
        actionLabel: item.actionLabel || '',
        applyIcon: item.applyIcon || '',
      });
    }
    state.close();
  };
  return (
    <Modal open title={state.title} footer={null} onCancel={state.close} width={520}>
      <div className="version-list">
        {state.items.length === 0 && (
          <p className="version-list__empty">{t('extensions.noVersions')}</p>
        )}
        {state.items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="version-list__item"
            onClick={() => pick(item)}
          >
            {item.restored && (
              <span
                className="version-list__rollback"
                role="img"
                aria-label={t('history.rollback')}
              >
                <HistoryOutlined aria-hidden="true" />
              </span>
            )}
            <span className="version-list__label">
              {Number.isFinite(item.timestamp)
                ? formatHistoryTime(item.timestamp)
                : item.label || item.id}
            </span>
            {(item.bytes != null || item.meta) && (
              <span className="version-list__meta">
                {item.bytes != null ? formatHistoryBytes(item.bytes) : item.meta}
              </span>
            )}
          </button>
        ))}
      </div>
    </Modal>
  );
}
