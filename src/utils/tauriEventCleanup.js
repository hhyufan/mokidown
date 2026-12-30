const cleanupGuard = Symbol.for('mokidown.tauriEventCleanup');

/** 只为同一 Tauri 事件桥安装一次清理保护。忽略旧监听器缺少 handlerId 的特定异常，其他错误照常抛出。 */
export function installTauriEventCleanupGuard(bridge = window.__TAURI_EVENT_PLUGIN_INTERNALS__) {
  const unregister = bridge?.unregisterListener;
  if (typeof unregister !== 'function' || bridge[cleanupGuard]) return;
  /** 释放事件监听时兼容已被原生侧移除的订阅。 */
  bridge.unregisterListener = function unregisterListener(event, id) {
    try {
      unregister.call(this, event, id);
    } catch (error) {
      // Tauri 2.10 可能查找旧 WebView 的监听器。即使脚本记录已消失，仍需继续清理原生监听。
      if (!(error instanceof TypeError && /\bhandlerId\b/.test(error.message))) throw error;
    }
  };
  bridge[cleanupGuard] = true;
}
