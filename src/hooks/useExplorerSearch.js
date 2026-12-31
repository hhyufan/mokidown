import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { searchExplorerNames } from '@/services/explorerSearch';
import { presentPluginFiles } from '@/services/pluginFilePresentation';

const EMPTY = [];
const initial = { results: EMPTY, pluginMatches: EMPTY, index: 0, loading: false, error: '', truncated: false };

/** 只把已通过本次插件判定的文件作为临时行。目录和普通文件仍由原列表定位。 */
function pluginRows(files, extensions) {
  if (!extensions.size) return EMPTY;
  return files.filter((file) => !file.is_dir && file.name.includes('.') &&
    extensions.has(file.name.split('.').at(-1).toLowerCase()));
}

/** 管理文件树搜索，查询条件失效时立即撤下临时行，避免将上一轮命中带到新目录。 */
export default function useExplorerSearch({ root, recursive, onMatch, version, providers = EMPTY }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [state, setState] = useState(initial);
  const reveal = useRef(onMatch);
  reveal.current = onMatch;
  const operation = useRef(null);
  const term = query.trim();
  const request = useMemo(() => open && root && term
    ? { root, term, version, recursive, caseSensitive, providers } : null,
  [open, root, term, version, recursive, caseSensitive, providers]);
  const current = request && state.request === request ? state : initial;

  /** 定位前等待本轮临时行挂载，定位过程中切换查询则取消旧的滚动操作。 */
  const select = useCallback(async (item) => {
    const id = Symbol();
    operation.current = id;
    try { await reveal.current?.(item, () => id === operation.current); }
    catch (error) { if (id === operation.current) setState((old) => ({ ...old, error: String(error) })); }
  }, []);
  useEffect(() => {
    if (!request) {
      setState(initial);
      return;
    }
    let active = true, task;
    setState({ ...initial, request, loading: true });
    const timer = setTimeout(async () => {
      const { root, term, caseSensitive, recursive, providers } = request;
      const extensions = new Set(providers.flatMap((provider) => provider.extensions || []));
      try {
        task = searchExplorerNames(root, term, { caseSensitive, recursive, extraExtensions: [...extensions] });
        const response = await task.promise;
        if (!active) return;
        const results = await presentPluginFiles(response.results, providers, () => active, {
          query: term, mode: 'files', caseSensitive,
        });
        if (active) setState({ ...initial, ...response, request, results, pluginMatches: pluginRows(results, extensions) });
      } catch (error) {
        if (active) setState({ ...initial, request, error: String(error) });
      }
    }, 180);
    return () => { active = false; operation.current = null; clearTimeout(timer); task?.cancel(); };
  }, [request]);
  useEffect(() => {
    if (current.results[0]) void select(current.results[0]);
  }, [current.results, select]);

  /** 切换相邻匹配结果。 */
  const move = (delta) => {
    if (!current.results.length) return;
    const index = (current.index + delta + current.results.length) % current.results.length;
    setState((old) => ({ ...old, index }));
    void select(current.results[index]);
  };
  return {
    ...current,
    open,
    query,
    setQuery,
    caseSensitive,
    setCaseSensitive,
    hasProviders: providers.length > 0,
    /** 展开或收起文件查找。 */
    toggle: () => setOpen((value) => !value),
    move,
  };
}
