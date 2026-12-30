import { PercentWidth } from '@components/ui/Primitives';
import { useEffect } from 'react';
import { Tooltip } from '@components/ui';
import { useTranslation } from 'react-i18next';
import useUpdateStore from '@store/useUpdateStore';
import useLspStore from '@store/useLspStore';
import useExtensionStore from '@store/useExtensionStore';
import useEditorStore from '@store/useEditorStore';
import useTasks from '@hooks/useTasks';
import useNotificationStore from '@store/useNotificationStore';
import { sendToPlugin } from '@utils/pluginBus';
import { exportRuntimeLogs, useRuntimeLogStore } from '@/services/runtimeLogs';
import './task-list.scss';

// 关闭一条任务：进行中的安装是真取消，失败的只是把记录去掉，
// 更新则回到空闲并释放已拿到的更新资源。
/** 移除已完成的任务项。 */
function closeTask(task) {
  if (task.close === 'discard-logs') useRuntimeLogStore.getState().clear();
  else if (task.close === 'cancel') void useLspStore.getState().cancelInstall(task.id);
  else if (task.close === 'dismiss') { if (task.kind === 'extension') useExtensionStore.getState().clearUpdateState(); else useLspStore.getState().dismissOperation(task.id); }
  else if (task.close === 'reset') void useUpdateStore.getState().reset();
}

/** 从状态栏打开非模态任务面板，汇总安装、更新与运行日志。最后一条任务移除后自动收起。 */
export default function TaskList() {
  const { t } = useTranslation();
  const update = useUpdateStore();
  const { tasks } = useTasks();
  const logCount = useRuntimeLogStore((state) => state.entries.length);
  const logEntries = useRuntimeLogStore((state) => state.entries);
  const showLogs = useRuntimeLogStore((state) => state.show);
  const hasUnsaved = useEditorStore((s) => s.tabRenderList.some((tab) => tab.modified));
  // 最后一条任务被关掉（或被取消）后面板自己收起，不留一个"没有进行中的任务"的空壳。
  // 必须放在下面的提前 return 之前，否则 Hooks 调用顺序会随 open 变化。
  const { open, dismiss } = update;
  useEffect(() => {
    if (open && tasks.length === 0 && !logCount && useExtensionStore.getState().pendingUpdates.length === 0) dismiss();
  }, [open, tasks.length, logCount, dismiss]);

  // 点击状态栏或插件显式设置 reveal 时会调用 showTasks，普通进度更新不改变面板开关。
  if (!update.open) return null;

  return (
    <section className="task-panel" aria-label={t('tasks.title')}>
      <div className="task-header">
        <h3>{tasks.length ? t('tasks.title') : t('tasks.empty')}</h3>
        <button type="button" className="task-log-entry" onClick={() => {
          showLogs();
          dismiss();
        }}>{t('runtimeLogs.title')}{logCount > 0 && ` (${logCount})`}</button>
        <Tooltip title={t('tasks.hide')}>
        <button type="button" aria-label={t('tasks.hide')} onClick={update.dismiss}>
          &times;
        </button>
        </Tooltip>
      </div>
      <div className="task-list">
        {tasks.map((task) => {
          // 进度行左侧只放 task.meta；版本对比行已按设计移除。
          const metaLeft = task.meta || '';
          return (
            <div className={`task-item${task.leaving ? ' is-leaving' : ''}`} key={`${task.kind}-${task.id}`}>
              <div className="ti-row">
                <span className="ti-name">{task.name}</span>
                {task.kind === 'runtime-logs' && (
                  <>
                    <Tooltip title={t('runtimeLogs.preview')}>
                      <button type="button" className="task-action" aria-label={t('runtimeLogs.preview')}
                        onClick={() => { showLogs(); dismiss(); }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      </button>
                    </Tooltip>
                    <Tooltip title={t('runtimeLogs.accept')}>
                      <button type="button" className="task-action" aria-label={t('runtimeLogs.accept')}
                        onClick={() => {
                          void (async () => {
                            try {
                              if (await exportRuntimeLogs(logEntries)) {
                                useRuntimeLogStore.getState().clear();
                                useNotificationStore.getState().notify('success', t('runtimeLogs.exported'));
                              }
                            } catch (error) {
                              useNotificationStore.getState().notify('error', t('runtimeLogs.exportFailed'), String(error?.message || error));
                            }
                          })();
                        }}>
                        ✓
                      </button>
                    </Tooltip>
                  </>
                )}
                {task.action === 'plugin-command' && (
                  <button
                    type="button"
                    className="task-action"
                    onClick={() => sendToPlugin(task.pluginId, { type: 'command', id: task.command, args: task.args })}
                  >
                    {t('tasks.run')}
                  </button>
                )}
                {task.action === 'update-extension' && (
                  <button
                    type="button"
                    className="task-action"
                    aria-label={t('extensions.updateNow')}
                    onClick={() => {
                      for (const entry of task.entries || []) {
                        void useExtensionStore.getState().updatePlugin(entry).catch(() => {});
                      }
                    }}
                  >
                    {t('extensions.updateNow')}
                  </button>
                )}
                {task.close && (
                  <Tooltip title={t('tasks.closeNamedTask', { name: task.name })}>
                  <button
                    type="button"
                    className="task-close"
                    aria-label={t('tasks.closeNamedTask', { name: task.name })}
                    onClick={() => closeTask(task)}
                  >
                    &times;
                  </button>
                  </Tooltip>
                )}
              </div>
            <p
              className={task.tone === 'error' || task.tone === 'warning' ? `task-status task-${task.tone}` : 'task-status'}
              role={task.tone === 'error' ? 'alert' : 'status'}
            >
              {task.status}
            </p>
            {task.showBar && (
              <div
                className={`task-bar${task.percent === undefined ? ' is-indeterminate' : ''}`}
                role="progressbar"
                aria-label={task.name}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={task.percent}
              >
                <PercentWidth className="fill" percent={task.percent ?? 35} />
              </div>
            )}
            {(metaLeft || task.percent !== undefined) && (
              // 百分比与下载量同一行：数字在左，百分比贴右。
              <div className="task-meta-row">
                <span className="task-meta">{metaLeft}</span>
                {task.percent !== undefined && <span className="ti-pct">{task.percent}%</span>}
              </div>
            )}

            {task.kind === 'update' && update.stage === 'available' && (
              <>
                <p className="task-hint">{t('update.consent')}</p>
                {hasUnsaved && (
                  <p className="task-warning" role="status">
                    {t('update.saveFirst')}
                  </p>
                )}
                <div className="task-actions">
                  <button
                    type="button"
                    className="task-primary"
                    disabled={hasUnsaved}
                    onClick={update.install}
                  >
                    {t('update.install')}
                  </button>
                </div>
              </>
            )}

            {task.error && (
              <p className="task-error" role="alert">
                {task.error}
              </p>
            )}

            {task.kind === 'update' && update.stage === 'error' && (
              <div className="task-actions">
                <button type="button" className="task-primary" onClick={() => update.check()}>
                  {t('update.retry')}
                </button>
              </div>
            )}
          </div>
          );
        })}
      </div>
    </section>
  );
}
