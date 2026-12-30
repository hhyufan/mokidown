// 先确定窗口用途，再加载编辑器、会话或扩展模块。
import '@utils/prismGlobal';
import '@utils/storageMigration';
import { invoke } from '@utils/tauriInvoke';
import useConfigStore from '@store/useConfigStore';

if (window.__TAURI_INTERNALS__) {
  const unsubscribe = useConfigStore.subscribe((state, previous) => {
    if (state.associatedOpenMode !== previous.associatedOpenMode) {
      void invoke('set_associated_open_mode', {
        mode: state.associatedOpenMode === 'reader' ? 'reader' : 'editor',
      }).catch((error) => console.error('[reader] Could not save open mode:', error));
    }
  });
  if (import.meta.hot) import.meta.hot.dispose(unsubscribe);
}

/** 初始化应用入口并加载目标界面。 */
async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.has('drag-preview')) {
    const { mountDragPreview } = await import('./dragPreview');
    await mountDragPreview();
    return;
  }
  let document = null;
  if (window.__TAURI_INTERNALS__) {
    try {
      document = await invoke('reader_bootstrap', {
        mode: useConfigStore.getState().associatedOpenMode === 'reader' ? 'reader' : 'editor',
        editor: params.has('editor'),
      });
    } catch (error) {
      console.warn('[startup] Could not restore the reader window. Opening the editor.', error);
    }
  } else if (params.has('reader')) {
    // 浏览器测试从地址栏读取指定正文，跳过工作区恢复。
    document = { id: 'reader-preview', name: params.get('name') || 'Markdown.md',
      path: '', content: params.get('content') || '', modified: false };
  }
  if (document) {
    const [{ createRoot }, { ReaderApp }] = await Promise.all([
      import('react-dom/client'),
      import('./readerMain'),
    ]);
    createRoot(window.document.getElementById('root')).render(<ReaderApp document={document} />);
  } else {
    if (
      window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'main' &&
      !params.has('editor') &&
      useConfigStore.getState().startupAnimation !== false
    ) {
      void invoke('request_startup_splash').catch((error) =>
        console.warn('[startup] Could not prepare the startup animation:', error),
      );
    }
    const { mountEditor } = await import('./mainEditor');
    await mountEditor();
  }
}

void boot().catch((error) => {
  console.error('[startup] Could not select window runtime:', error);
  const message = typeof error === 'string' ? error : error?.message || String(error);
  window.dispatchEvent(new ErrorEvent('error', { message, error }));
});
