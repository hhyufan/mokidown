import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';
import { createDragPreviewElement } from './services/dragPreviewElement';
import { installTauriEventCleanupGuard } from '@utils/tauriEventCleanup';
import './dragPreview.scss';

export { createDragPreviewElement };

/** 在独立拖拽预览窗口挂载卡片，用本轮手势标识忽略重复内容。 */
export async function mountDragPreview() {
  installTauriEventCleanupGuard();
  let currentToken = null;
  /** 重绘拖出窗口的标签预览。 */
  const render = async (preview) => {
    if (!preview || preview.token === currentToken) return;
    currentToken = preview.token;
    const card = createDragPreviewElement(preview);
    document.getElementById('root').replaceChildren(card);
    // 隐藏窗口可能等到显示后才开始解码图片和加载字体。
    await invoke('drag_preview_ready', { token: preview.token });
  };
  // 在初始化之前订阅更新，防止预热期间丢失第一次拖拽。
  const stop = await listen('reader:preview-update', (event) => { void render(event.payload).catch(console.error); });
  if (import.meta.hot) import.meta.hot.dispose(stop);
  void Promise.all([
    document.fonts?.load('12px Poppins'),
    document.fonts?.load('12px Source-HanSan'),
  ]).catch(() => {});
  const initial = await invoke('drag_preview_bootstrap');
  if (currentToken === null) await render(initial);
}
