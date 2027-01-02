import { useEffect, useMemo, useState } from 'react';
import useFileStore from '@store/useFileStore';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import { getBuffer, subscribe } from '@utils/editorBuffer';
import { cancelSearch, searchFiles, isWebPath } from '@utils/tauriApi';
import { isWebDemo } from '@utils/webDemo';
import usePluginPresentedFiles from './usePluginPresentedFiles';
import { contentSearchResults, fileSearchScore, isInSearchRoot, relativeSearchPath, searchPathKey } from '@utils/searchMatching';

const EMPTY_SEARCH = { results: [], loading: false, error: '', truncated: false, skippedFiles: 0 };
const PENDING_SEARCH = { ...EMPTY_SEARCH, loading: true };

/** 按当前搜索范围合并已打开文档和磁盘命中，再应用插件展示规则。缓冲区变化时刷新尚未落盘的匹配项。 */
export default function useWorkspaceSearch({ open, query, mode, scope, caseSensitive, includeExcluded, tabId }) {
  const currentDir = useFileStore((s) => s.currentDir);
  const firstDir = useFileStore((s) => s.dirHistory[0]);
  const recentFiles = useFileStore((s) => s.recentFiles);
  const workspace = useConfigStore((s) => s.workspacePath);
  const tabs = useEditorStore((s) => s.tabRenderList);
  const revision = useEditorStore((s) => s.tabsRevision);
  const filePresentations = usePluginContributions((s) => s.filePresentations);
  const presentationExtensions = useMemo(
    () => [...new Set(filePresentations.flatMap((provider) => provider.extensions || []))],
    [filePresentations],
  );
  const [bufferRevision, setBufferRevision] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const projectRoot = workspace || firstDir || currentDir;
  const root = scope === 'folder' ? currentDir : scope === 'open' ? '' : projectRoot;
  const effectiveScope = root || scope === 'open' ? scope : 'open';
  const trimmed = query.trim();
  const active = open && Boolean(trimmed);
  const searchContext = useMemo(
    () => active ? { query: trimmed, mode, caseSensitive, root, scope: effectiveScope, includeExcluded } : null,
    [active, trimmed, mode, caseSensitive, root, effectiveScope, includeExcluded],
  );
  useEffect(() => {
    if (!active || mode !== 'content') return undefined;
    return subscribe(() => setBufferRevision((version) => version + 1));
  }, [active, mode]);
  const candidates = useMemo(() => {
    if (!active) return null;
    const relevantTabs = tabs.filter((tab) => tabId ? tab.id === tabId : effectiveScope === 'open' || isInSearchRoot(tab.path, root));
    if (mode === 'content') return { relevantTabs };
    const suggestions = relevantTabs.map((tab) => ({ name: tab.name, path: tab.path, tabId: tab.id, source: 'open', modified: tab.modified }));
    if (effectiveScope !== 'open') {
      const known = new Set(relevantTabs.map((tab) => searchPathKey(tab.path) || tab.id));
      for (const file of recentFiles) {
        const key = searchPathKey(file.path);
        if (!key || known.has(key) || (root && !isInSearchRoot(file.path, root))) continue;
        known.add(key); suggestions.push({ name: file.name, path: file.path, source: 'recent' });
      }
    }
    return { relevantTabs, suggestions };
  }, [tabs, tabId, effectiveScope, root, recentFiles, active, mode]);

  useEffect(() => {
    if (!searchContext || !candidates) {
      setSnapshot(null);
      return undefined;
    }
    const { query: trimmed, mode, caseSensitive, root, scope: effectiveScope, includeExcluded } = searchContext;
    let disposed = false, taskId;
    const local = mode === 'content'
      ? candidates.relevantTabs.flatMap((tab) => contentSearchResults(tab, getBuffer(tab.id), trimmed, caseSensitive))
      : candidates.suggestions.flatMap((item) => {
        const score = fileSearchScore(item.name, relativeSearchPath(item.path, root), trimmed, caseSensitive);
        if (score !== null) return [{ ...item, score, matchedByName: true }];
        if (item.tabId && presentationExtensions.length) {
          const ext = item.name?.split('.').at(-1)?.toLowerCase();
          if (ext && presentationExtensions.includes(ext)) {
            const header = getBuffer(item.tabId).slice(0, 4096);
            const hit = caseSensitive
              ? header.includes(trimmed)
              : header.toLowerCase().includes(trimmed.toLowerCase());
            if (hit) return [{ ...item, score: 50000 + item.name.length, matchedByName: false }];
          }
        }
        return [];
      });
    /** 按当前策略对工作区搜索结果排序。 */
    const sort = (items) => mode === 'files' ? items.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)) : items;
    /** 结果与发起检索时的条件一起保存，防止上一轮的空结果在新请求中闪现。 */
    const publish = (state) => setSnapshot({ context: searchContext, state });
    const localResult = { ...EMPTY_SEARCH, results: sort(local).slice(0, 100), truncated: local.length > 100 };
    const scanDirectory = effectiveScope !== 'open' && (!isWebDemo() || isWebPath(root));
    publish({ ...localResult, loading: scanDirectory });
    if (!scanDirectory) return undefined;
    const timer = setTimeout(async () => {
      taskId = crypto.randomUUID();
      try {
        const searchOpts = mode === 'files' && presentationExtensions.length
          ? { caseSensitive, includeExcluded, extraExtensions: presentationExtensions }
          : { caseSensitive, includeExcluded };
        const response = await searchFiles(root, trimmed, mode === 'content', 100, taskId, searchOpts);
        if (disposed) return;
        const disk = Array.isArray(response) ? response : response.results;
        // 已打开文件的内容以编辑缓冲为准，移除磁盘旧内容的命中。
        const ownedPaths = new Set((mode === 'content' ? candidates.relevantTabs : local).map((item) => searchPathKey(item.path)));
        const combined = sort([...local, ...disk.filter((item) => !ownedPaths.has(searchPathKey(item.path))).map((item) => ({ ...item, source: 'disk' }))]);
        publish({ results: combined.slice(0, 100), loading: false, error: '', truncated: Boolean(response.truncated || combined.length > 100), skippedFiles: response.skippedFiles || 0 });
      } catch (error) {
        if (!disposed) publish({ ...localResult, error: String(error) });
      } finally { taskId = null; }
    }, 180);
    return () => { disposed = true; clearTimeout(timer); if (taskId) cancelSearch(taskId).catch(() => {}); };
  }, [searchContext, candidates, revision, bufferRevision, presentationExtensions]);
  // 清空输入的当帧就移除旧命中，避免回车选中上一轮结果或继续触发插件预览。
  const current = !active ? EMPTY_SEARCH : snapshot?.context === searchContext ? snapshot.state : PENDING_SEARCH;
  const presentation = usePluginPresentedFiles(current.results, active, searchContext);
  return { ...current, results: presentation.files, loading: current.loading || presentation.pending, root, projectRoot, currentDir, effectiveScope };
}
