import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';
import { createDragPreviewElement } from './services/dragPreviewElement';
import { installTauriEventCleanupGuard } from '@utils/tauriEventCleanup';
import './dragPreview.scss';

export { createDragPreviewElement };

export async function mountDragPreview() {
  installTauriEventCleanupGuard();
  let currentToken = null;
  const render = async (preview) => {
    if (!preview || preview.token === currentToken) return;
    currentToken = preview.token;
    const card = createDragPreviewElement(preview);
    document.getElementById('root').replaceChildren(card);
    // A hidden WebView can defer image and font work until the window is shown.
    await invoke('drag_preview_ready', { token: preview.token });
  };
  // Subscribe before bootstrap so a first gesture during warm-up cannot be lost.
  const stop = await listen('reader:preview-update', (event) => { void render(event.payload).catch(console.error); });
  if (import.meta.hot) import.meta.hot.dispose(stop);
  void Promise.all([
    document.fonts?.load('12px Poppins'),
    document.fonts?.load('12px Source-HanSan'),
  ]).catch(() => {});
  const initial = await invoke('drag_preview_bootstrap');
  if (currentToken === null) await render(initial);
}
