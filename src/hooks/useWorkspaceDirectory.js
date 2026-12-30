import { useEffect, useRef } from 'react';
import useFileStore from '@store/useFileStore';
import useNotificationStore from '@store/useNotificationStore';
import { getDirectoryContents, isSafUri, onDirectoryChanged, startDirectoryWatching, stopDirectoryWatching } from '@utils/tauriApi';
import { sortDirectoryContents } from '@utils/directoryContents';
import i18n from '@/i18n';
import { isLocalWorkspaceCreate, loadWorkspaceFiles, usesDirectoryIndex } from '@/services/workspaceFiles';

// 在应用根节点挂载一次，统一管理当前目录的原生监听，避免各文件操作组件重复订阅。
/** 管理当前工作区目录的读取和刷新。 */
export function useWorkspaceDirectory(isAndroid) {
  const currentDir = useFileStore((state) => state.currentDir);
  const transitions = useRef(Promise.resolve());

  useEffect(() => {
    if (isAndroid || !currentDir || isSafUri(currentDir)) return undefined;
    let disposed = false;
    let started = false;
    let timer;
    let revision = 0;
    let refreshing = false;
    let refreshAgain = false;
    /** 向调用方反馈目录状态。 */
    const report = (error) => {
      if (!disposed) useNotificationStore.getState().notify('error', i18n.t('notification.error'), String(error));
    };

    /** 重新请求当前目录内容。 */
    const refresh = async () => {
      if (disposed) return;
      if (refreshing) { refreshAgain = true; return; }
      refreshing = true;
      const requestRevision = revision;
      try {
        if (usesDirectoryIndex(currentDir)) {
          await loadWorkspaceFiles(currentDir, {
            /** 排除目录切换前的旧请求。 */
            isCurrent: () => !disposed && revision === requestRevision,
          });
          return;
        }
        const contents = await getDirectoryContents(currentDir);
        const state = useFileStore.getState();
        if (!disposed && state.currentDir === currentDir && revision === requestRevision) {
          state.setFiles(sortDirectoryContents(contents, state));
        }
      } catch (error) { report(error); }
      finally {
        refreshing = false;
        if (refreshAgain) { refreshAgain = false; void refresh(); }
      }
    };

    const unlisten = onDirectoryChanged((change) => {
      if (disposed || change.dir !== currentDir || isLocalWorkspaceCreate(change)) return;
      revision += 1;
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    }).catch((error) => { report(error); return null; });

    // 快速切换目录和严格模式重挂载时，按顺序停止和启动监听。
    // 旧的异步停止操作只能清理原监听器，避免误删同一路径上新建的监听器。
    transitions.current = transitions.current.then(async () => {
      if (disposed) return;
      const stopListening = await unlisten;
      if (disposed || !stopListening) return;
      started = await startDirectoryWatching(currentDir);
    }).catch(report);

    return () => {
      disposed = true;
      clearTimeout(timer);
      void unlisten.then((stopListening) => stopListening?.())
        .catch((error) => console.warn('[workspace] Failed to unsubscribe directory events:', error));
      transitions.current = transitions.current.then(() => {
        if (started) return stopDirectoryWatching(currentDir);
      }).catch((error) => console.warn('[workspace] Failed to stop directory watcher:', error));
    };
  }, [currentDir, isAndroid]);
}
