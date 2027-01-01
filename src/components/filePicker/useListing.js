import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { explorerPathKey } from '@utils/explorerPaths';
import { maskMatches } from './paths';

/** 保留当前层快速查找，按回车后由系统文件枚举递归查找名称。 */
export function useListing(directory, entries, hidden, setError) {
  const [query, setQuery] = useState('');
  const [mask, setMask] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const ticket = useRef(0);
  const active = useRef(false);
  /** 丢弃迟到的结果并停止本窗口的后台扫描。 */
  const stop = useCallback(() => {
    ticket.current++;
    if (active.current) void invoke('picker_stop_search').catch(() => {});
    active.current = false;
  }, []);
  useEffect(() => stop, [stop]);
  /** 切换位置或修改搜索内容时清空上一轮结果和文件名掩码。 */
  const reset = useCallback((value = '') => {
    stop();
    setResults(null);
    setSearching(false);
    setQuery(value);
    setMask('');
  }, [stop]);
  /** 仅明确按下回车时搜索子目录，避免每次输入都扫描整盘。 */
  async function search() {
    if (!directory || !query.trim()) return;
    stop();
    const id = ticket.current;
    active.current = true;
    setSearching(true);
    setError('');
    try {
      const response = await invoke('picker_list', { directory, query, hidden });
      if (id !== ticket.current) return;
      setResults(response.entries);
      if (response.truncated) setError('truncated');
    } catch {
      if (id === ticket.current) setError('inaccessible');
    } finally {
      if (id === ticket.current) { active.current = false; setSearching(false); }
    }
  }
  const files = useMemo(() => {
    if (results) return results;
    if (mask) return entries.filter((item) => item.is_dir || maskMatches(item.name, mask));
    const term = query.trim().toLowerCase();
    if (!term) return entries;
    return entries.filter((item) => /[*?]/.test(term) ? maskMatches(item.name, term) : item.name.toLowerCase().includes(term));
  }, [results, entries, query, mask]);
  return { query, mask, setMask, search, searching, reset, files, recursive: results !== null };
}

/** 当窗口位于前台时检查目录时间戳，外部新建、删除和移动后保留仍存在的选择。 */
export function useDirectoryRefresh(directory, hidden, paused, setEntries, setSelected) {
  useEffect(() => {
    if (paused || !directory) return;
    let active = true;
    let stamp;
    let timer;
    /** 单次请求结束后才安排下一次，避免离线网络盘上堆积请求。 */
    async function check() {
      try {
        if (document.hidden) return;
        const info = await invoke('get_file_info', { path: directory });
        if (!active || !info?.is_dir) return;
        if (stamp != null && stamp !== info.modified_ms) {
          const { entries } = await invoke('picker_list', { directory, hidden, query: '' });
          if (!active) return;
          const keys = new Set(entries.map((item) => explorerPathKey(item.path)));
          setEntries(entries);
          setSelected((old) => new Set([...old].filter((path) => keys.has(explorerPathKey(path)))));
        }
        stamp = info.modified_ms;
      } catch {
        // 设备离线时保留当前列表，显式刷新会显示访问错误。
      } finally {
        if (active) timer = setTimeout(check, 1500);
      }
    }
    void check();
    return () => { active = false; clearTimeout(timer); };
  }, [directory, hidden, paused, setEntries, setSelected]);
}
