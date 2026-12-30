/** @file 编辑器缓冲区入口。各操作的参数、订阅和清理约定见 editorBufferCore.js。 */
import * as operations from './editorBufferCore';

// Vite 的新模块无法替换已挂载组件持有的函数引用。开发模式把这些调用转发到最新实现，
// 原来的缓冲区和订阅由实现模块保留。生产环境直接导出原函数，不经过转发。
/** 保留热更新前的缓冲区引用并把操作转发给最新实现。 */
function liveOperations(data) {
  data.current = operations;
  return Object.fromEntries(
    Object.keys(operations).map((name) => [name, (...args) => data.current[name](...args)]),
  );
}

const hotData = import.meta.hot?.data;
if (hotData) import.meta.hot.accept();

export const {
  registerEditorBufferFlusher,
  flushEditorBuffer,
  flushEditorBuffers,
  setBuffer,
  getBuffer,
  hasBuffer,
  clearBuffer,
  renameBuffer,
  subscribe,
} = hotData ? liveOperations(hotData) : operations;
