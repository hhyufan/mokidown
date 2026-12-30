import { useCallback, useEffect, useRef, useState } from 'react';
import { searchExplorerNames } from '@/services/explorerSearch';
import { presentPluginFiles } from '@/services/pluginFilePresentation';

const NO_FILE_PROVIDERS = [];

/** 管理文件树搜索的查询、大小写匹配与当前命中位置，并向调用方返回截断或加载状态。 */
export default function useExplorerSearch({ root, recursive, onMatch, version, providers = NO_FILE_PROVIDERS }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [state, setState] = useState({ results: [], index: 0, loading: false, error: '', truncated: false });
  const reveal = useRef(onMatch);
  reveal.current = onMatch;
  const operation = useRef(0);
  /** 清除已失效的搜索选中项。 */
  const invalidateSelection = useCallback(() => { operation.current++; }, []);
  /** 定位到指定的文件命中项。 */
  const select = useCallback(async (item) => {
    const request = ++operation.current;
    try { await reveal.current?.(item, () => request === operation.current); }
    catch (error) { if (request === operation.current) setState((old) => ({ ...old, error: String(error) })); }
  }, []);
  useEffect(() => {
    operation.current++;
    if (!open || !root || !query.trim()) {
      setState({ results: [], index: 0, loading: false, error: '', truncated: false });
      return undefined;
    }
    let active = true, task;
    setState({ results: [], index: 0, loading: true, error: '', truncated: false });
    const timer = setTimeout(() => {
      const extraExtensions = [...new Set(providers.flatMap((provider) => provider.extensions || []))];
      task = searchExplorerNames(root, query.trim(), { caseSensitive, recursive, extraExtensions });
      void task.promise.then(async (result) => {
        if (!active) return;
        const results = await presentPluginFiles(result.results, providers, () => active, {
          query: query.trim(),
          mode: 'files',
          caseSensitive,
        });
        if (!active) return;
        setState({ ...result, results, index: 0, loading: false, error: '' });
        if (results[0]) void select(results[0]);
      }).catch((error) => { if (active) setState({ results: [], index: 0, loading: false, error: String(error) }); });
    }, 180);
    return () => { active = false; invalidateSelection(); clearTimeout(timer); task?.cancel(); };
  }, [root, query, open, caseSensitive, recursive, version, providers, select, invalidateSelection]);
  /** 切换相邻匹配结果。 */
  const move = (delta) => {
    if (!state.results.length) return;
    const index = (state.index + delta + state.results.length) % state.results.length;
    setState((old) => ({ ...old, index }));
    void select(state.results[index]);
  };
  return {
    ...state,
    open,
    query,
    setQuery,
    caseSensitive,
    setCaseSensitive,
    /** 展开或收起文件查找。 */
    toggle: () => setOpen((value) => !value),
    move,
  };
}
