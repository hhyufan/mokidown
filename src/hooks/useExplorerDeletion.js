import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useFileStore from '@store/useFileStore';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import { flushEditorBuffer } from '@utils/editorBuffer';
import { explorerPathKey } from '@utils/explorerPaths';
import { deleteFile } from '@utils/tauriApi';

/** 管理文件树待删除项、确认状态和删除请求，成功后通知调用方同步当前列表。 */
export default function useExplorerDeletion(onDeleted) {
  const { t } = useTranslation();
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const pending = useRef(false);
  return {
    /** 请求删除资源并等待确认。 */
    request(target, event) {
      event?.stopPropagation();
      if (!pending.current) setFile(target);
    },
    dialog: {
      file, loading,
      /** 取消待处理删除。 */
      onCancel: () => { if (!pending.current) setFile(null); },
      /** 确认后提交删除操作。 */
      onConfirm: async () => {
        if (!file || pending.current) return;
        pending.current = true;
        setLoading(true);
        try {
          const result = await deleteFile(file.path);
          if (!result?.success) throw new Error(result?.message || result?.error || file.path);
          setFile(null);
          if (!file.is_dir) {
            const editor = useEditorStore.getState();
            const path = explorerPathKey(file.path);
            const ids = editor.tabs.filter((tab) => tab.path && explorerPathKey(tab.path) === path).map((tab) => tab.id);
            ids.forEach(flushEditorBuffer);
            editor.closeTabs(ids);
          }
          const store = useFileStore.getState();
          if (store.isBookmarked(file.path)) store.toggleBookmark(file.path);
          store.removeRecentFile(file.path);
          await onDeleted(file);
        } catch (error) {
          useNotificationStore.getState().notify('error', t('notification.error'), String(error));
        } finally {
          pending.current = false;
          setLoading(false);
        }
      },
    },
  };
}
