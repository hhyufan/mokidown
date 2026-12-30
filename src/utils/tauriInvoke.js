import { invoke as nativeInvoke } from '@tauri-apps/api/core';
import { reportTauriFailure } from '@/services/runtimeLogs';

/** 调用 Tauri 原生命令，失败时记录命令、错误和调用参数，再将原错误交还调用方。 */
export async function invoke(command, args) {
  try {
    // 只传两个参数：调用方从未使用 options，多传会让测试里的调用参数对不上。
    return await nativeInvoke(command, args);
  } catch (error) {
    reportTauriFailure(command, error, args);
    throw error;
  }
}
