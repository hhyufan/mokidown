import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createPreferenceStorage } from './preferenceStorage';

const OUTPUT_LIMIT = 256 * 1024;
const useScriptStore = create(persist((set, get) => ({
  open: false,
  toolTab: 'terminal',
  height: 240,
  runtimePaths: { javascript: '', python: '', csharp: '', java: '', kotlin: '', rust: '' },
  runId: null,
  fileName: '',
  language: '',
  status: 'idle',
  logs: [],
  truncated: false,
  exitCode: null,
  elapsedMs: 0,
  /** 显示或收起工具面板，保留正在执行的任务及输出。 */
  setOpen: (open) => set((state) => state.open === open ? state : { open }),
  /** 切换底部工具页并展开面板。 */
  setToolTab: (toolTab) => set((state) => state.toolTab === toolTab && state.open
    ? state : { toolTab, open: true }),
  /** 忽略非有限数值，面板高度限制在 140 到 600 像素之间。 */
  setHeight: (height) => {
    if (!Number.isFinite(height)) return;
    const next = Math.max(140, Math.min(600, height));
    set((state) => state.height === next ? state : { height: next });
  },
  /** 保存指定语言的运行时路径，其他语言沿用原值。 */
  setRuntimePath: (language, path) => set((state) => ({
    runtimePaths: { ...state.runtimePaths, [language]: path },
  })),
  /** 仅清空输出与截断标记，保留当前任务和退出状态。 */
  clear: () => set({ logs: [], truncated: false }),
  /** 登记新运行标识，展开输出页并重置日志、耗时和退出码。 */
  prepare: ({ runId, fileName, language }) => set({
    runId, fileName, language, open: true, toolTab: 'output', status: 'preparing',
    logs: [], truncated: false, exitCode: null, elapsedMs: 0,
  }),
  /** 将非空输出按类型追加，超过条数或文本长度上限时优先保留新内容。 */
  append: (kind, text) => {
    if (!text) return;
    set((state) => {
      const logs = [...state.logs, { kind, text }];
      let size = logs.reduce((sum, entry) => sum + entry.text.length, 0);
      let truncated = state.truncated;
      while (logs.length > 1 && (size > OUTPUT_LIMIT || logs.length > 2000)) {
        size -= logs.shift().text.length;
        truncated = true;
      }
      if (size > OUTPUT_LIMIT) {
        logs[0] = { ...logs[0], text: logs[0].text.slice(-OUTPUT_LIMIT) };
        truncated = true;
      }
      return { logs, truncated };
    });
  },
  /** 只处理当前任务的事件。已请求停止时，迟到的启动回执不能恢复运行状态。 */
  receive: (event) => {
    if (event.runId !== get().runId) return;
    if (event.kind === 'exit') {
      set({
        status: event.cancelled ? 'stopped' : event.exitCode === 0 ? 'success' : 'error',
        exitCode: event.exitCode, elapsedMs: event.elapsedMs || 0,
      });
    } else if (event.kind === 'status' && event.text === 'started') {
      if (get().status !== 'stopping') set({ status: 'running' });
    } else get().append(event.kind, event.text);
  },
}), {
  name: 'mokidown-script-console',
  storage: createPreferenceStorage(),
  
  /** 提取可持久化的脚本运行偏好。 */
  partialize: (state) => ({ height: state.height, runtimePaths: state.runtimePaths }),
}));

/** 判断脚本实例是否仍在准备、运行或停止中。进程退出前均视为占用，防止重复启动。 */
export const isScriptRunning = (status) => ['preparing', 'running', 'stopping'].includes(status);
export default useScriptStore;
