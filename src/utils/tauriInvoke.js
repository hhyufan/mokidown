import { invoke as nativeInvoke } from '@tauri-apps/api/core';
import { reportTauriFailure } from '@/services/runtimeLogs';

/**
 * 调用 Tauri 原生命令，失败时保留原始拒绝。有本地回退或独立连接状态的后台读取
 * 可以自行处理短暂离线。证书、权限、请求配置和所有写操作的失败仍然写入日志。
 */
export async function invoke(command, args, { backgroundRead = false } = {}) {
  try {
    // 只传两个参数：调用方从未使用 options，多传会让测试里的调用参数对不上。
    return await nativeInvoke(command, args);
  } catch (error) {
    const offline = backgroundRead && command === 'extension_http_request'
      && args?.method === 'GET' && !args.credentialId && !args.localAccess
      && /^SERVICE_(?:CONNECT|DNS|TIMEOUT) \[/.test(error?.message || String(error));
    if (!offline) reportTauriFailure(command, error, args);
    throw error;
  }
}
