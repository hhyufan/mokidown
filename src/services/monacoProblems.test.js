import { beforeEach, expect, it, vi } from 'vitest';
import useProblemsStore, { collectProblems } from '@store/useProblemsStore';
import { watchMonacoProblems } from './monacoProblems';
beforeEach(() => useProblemsStore.setState({ documents: {}, batches: {}, pendingJump: null }));
it('collects built-in Monaco markers, skips mirrored LSP markers and keeps disposed model results', () => {
  const uri = {
    /** 为诊断模型返回统一的测试文件地址。 */
    toString: () => 'file:///test.js',
  };
  const model = {
    id: 'model',
    uri,
    /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
    getVersionId: () => 1,
    /** 模拟调用方检查文档模型是否已释放。 */
    isDisposed: () => false,
  };
  const marker = { owner: 'javascript', severity: 4, message: 'warning', startLineNumber: 3, startColumn: 2, endLineNumber: 3, endColumn: 4 };
  let publish, edit;
  const dispose = vi.fn();
  const monaco = {
    editor: {
      /** 记录问题标记更新的订阅回调。 */
      onDidChangeMarkers: (callback) => {
        publish = callback;
        return { dispose };
      },
      getModel: vi.fn(() => model),
      /** 按资源返回用于测试的问题标记。 */
      getModelMarkers: () => [marker, { ...marker, owner: 'lsp' }],
    },
  };
  const editor = {
    /** 返回当前绑定的测试文档模型。 */
    getModel: () => model,
    /** 登记编辑器正文变化时的诊断刷新回调。 */
    onDidChangeModelContent: (callback) => {
      edit = callback;
      return { dispose };
    },
  };
  useProblemsStore.getState().registerDocument({ tabId: 'test', filePath: '/test.js', modelUri: uri.toString() });
  const watcher = watchMonacoProblems(monaco, editor);
  publish([uri]);
  expect(collectProblems(useProblemsStore.getState())).toMatchObject([{ severity: 2, line: 3, column: 2 }]);
  monaco.editor.getModel.mockReturnValue(null);
  publish([uri]);
  expect(collectProblems(useProblemsStore.getState())).toHaveLength(1);
  edit();
  expect(collectProblems(useProblemsStore.getState())).toEqual([]);
  watcher.dispose();
  expect(dispose).toHaveBeenCalledTimes(2);
});
