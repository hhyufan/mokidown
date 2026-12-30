import { listen } from '@tauri-apps/api/event';
import { invoke } from '@utils/tauriInvoke';

/**
 * 先订阅阅读器文档切换，再查询初始文档。查询期间若收到新事件，丢弃可能过期的查询结果。
 * @param {Function} onDocument 接收宿主准备好的文档快照。
 * @param {AbortSignal} signal 用于解除监听并忽略迟到的查询结果，初始化完成后订阅仍然有效。
 */
export async function subscribeReaderDocuments(onDocument, signal) {
  let revision = 0;
  const stop = await listen('reader:prepare', (event) => {
    revision += 1;
    if (!signal.aborted && event.payload) onDocument(event.payload);
  });
  if (signal.aborted) { stop(); return; }
  signal.addEventListener('abort', stop, { once: true });
  const initialRevision = revision;
  try {
    const document = await invoke('reader_current_document');
    if (!signal.aborted && revision === initialRevision && document) onDocument(document);
  } catch (error) {
    if (!signal.aborted) console.error('[reader] Could not reconcile prepared document:', error);
  }
}
