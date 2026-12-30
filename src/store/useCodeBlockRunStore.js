import { create } from 'zustand';

export const EMPTY_BLOCK_RUN = Object.freeze({ status: 'idle', logs: [], runId: null });
/** 判断代码块运行实例是否仍占用执行槽。准备和停止阶段也视为运行中，避免重复启动或提前淘汰记录。 */
export const isBlockRunning = (status) => ['preparing', 'running', 'stopping'].includes(status);
const LIMIT = 128 * 1024;
export default create((set) => ({
  blocks: {},
  /** 为代码块登记新任务并清空旧输出。记录过多时仅淘汰已结束的任务。 */
  prepare: (key, run) => set((state) => {
    const blocks = { ...state.blocks };
    // 优先淘汰已结束的记录，限制大文档或已关闭文档残留的执行结果数量。
    const completed = Object.keys(blocks).filter((id) => !isBlockRunning(blocks[id].status));
    while (Object.keys(blocks).length >= 128 && completed.length) delete blocks[completed.shift()];
    blocks[key] = { ...run, status: 'preparing', logs: [], truncated: false, exitCode: null, elapsedMs: 0 };
    return { blocks };
  }),
  /** 接收当前运行的输出、启动或退出事件，忽略旧任务的迟到消息。输出超过上限时保留末尾。 */
  receive: (key, event) => set((state) => {
    const current = state.blocks[key];
    if (!current || current.runId !== event.runId) return state;
    let next;
    if (event.kind === 'exit') next = { ...current,
      status: event.cancelled ? 'stopped' : event.exitCode === 0 ? 'success' : 'error',
      exitCode: event.exitCode, elapsedMs: event.elapsedMs || 0 };
    else if (event.kind === 'status' && event.text === 'started') next = {
      ...current, status: current.status === 'stopping' ? 'stopping' : 'running' };
    else {
      const logs = [...current.logs, { kind: event.kind, text: event.text }];
      let size = logs.reduce((total, log) => total + log.text.length, 0);
      let truncated = current.truncated;
      while (logs.length > 1 && (size > LIMIT || logs.length > 1000)) {
        size -= logs.shift().text.length; truncated = true;
      }
      if (size > LIMIT) { logs[0] = { ...logs[0], text: logs[0].text.slice(-LIMIT) }; truncated = true; }
      next = { ...current, logs, truncated };
    }
    return { blocks: { ...state.blocks, [key]: next } };
  }),
  /** 仅当运行标识仍匹配时修改状态，避免取消旧任务时影响新运行。 */
  setStatus: (key, runId, status) => set((state) => {
    const current = state.blocks[key];
    return current?.runId === runId ? { blocks: { ...state.blocks, [key]: { ...current, status } } } : state;
  }),
  /** 清除已完成的记录。运行中的任务仅隐藏并清空日志，不在这里终止进程。 */
  clear: (key) => set((state) => {
    const current = state.blocks[key];
    if (!current) return state;
    const blocks = { ...state.blocks };
    if (isBlockRunning(current.status)) blocks[key] = { ...current, dismissed: true, logs: [], truncated: false };
    else delete blocks[key];
    return { blocks };
  }),
}));
