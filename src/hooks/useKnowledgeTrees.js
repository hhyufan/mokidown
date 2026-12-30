import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import useEditorStore from '@store/useEditorStore';
import { getBuffer, subscribe } from '@utils/editorBuffer';
import { readFileContent } from '@utils/tauriApi';
import { resolveMarkdownAssetPath } from '@utils/markdownAssets';
import { companionTreePaths, knowledgeTreeFences, treeReference } from '@utils/knowledgeTree';

const EMPTY_TREES = [];
const MAX_CACHED_DOCUMENTS = 16;

/** 合并文档内联树和引用的树文件，按文档缓存解析结果。已打开树的缓冲区变化或窗口重新聚焦时刷新。 */
export function useKnowledgeTreesState(
  documentPath,
  source,
  enabled = true,
  includeCompanion = true,
) {
  // 普通标签的编辑和保存不改变树文件的来源，避免重新向磁盘探测同一批路径。
  const tabs = useEditorStore(
    useShallow((state) =>
      enabled ? state.tabs.filter((tab) => /\.mgtree$/i.test(tab.path || '')) : EMPTY_TREES,
    ),
  );
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(() => new Map());
  useEffect(() => {
    if (!enabled) return undefined;
    /** 刷新可选知识树。 */
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [enabled]);
  useEffect(() => {
    if (!tabs.length) return undefined;
    return subscribe((ids) => {
      if (tabs.some((tab) => ids.has(tab.id))) setRevision((n) => n + 1);
    });
  }, [tabs]);
  const descriptors = useMemo(() => {
    if (!enabled) return [];
    const inline = knowledgeTreeFences(source).map((block) => {
      const ref = treeReference(block.source);
      return ref
        ? {
            key: `ref-${block.line}`,
            path: resolveMarkdownAssetPath(ref, documentPath),
            explicit: true,
          }
        : { key: `inline-${block.line}`, source: block.source };
    });
    return [
      ...inline,
      ...(includeCompanion
        ? companionTreePaths(documentPath, source).map((path) => ({ key: path, path }))
        : []),
    ];
  }, [documentPath, source, enabled, includeCompanion]);
  const key = useMemo(() => JSON.stringify(descriptors), [descriptors]);
  const request = useMemo(() => JSON.parse(key), [key]);
  useEffect(() => {
    if (!request.length) return undefined;
    let cancelled = false;
    /** 加载当前知识树内容。 */
    async function load() {
      const trees = [];
      const seen = new Set();
      let companionFound = false;
      for (const entry of request) {
        if (cancelled) return;
        if (entry.path && (seen.has(entry.path) || (!entry.explicit && companionFound))) continue;
        try {
          let actualPath = entry.path;
          const tab = tabs.find((item) => item.path === entry.path);
          let result = entry.path && !tab ? await readFileContent(entry.path) : null;
          if (cancelled) return;
          // 兼容旧版 @tree(name) 写法，同时查找文档旁边的 trees 目录。
          if (entry.explicit && !tab && !result?.success && !/[\\/]trees[\\/]/i.test(entry.path)) {
            const fallback = entry.path.replace(/([^\\/]+)$/, 'trees/$1');
            const fallbackTab = tabs.find(
              (item) => item.path.replace(/\\/g, '/') === fallback.replace(/\\/g, '/'),
            );
            result = fallbackTab
              ? { success: true, content: getBuffer(fallbackTab.id, fallbackTab.content || '') }
              : await readFileContent(fallback);
            if (result?.success) actualPath = fallback;
          }
          if (cancelled) return;
          const content = entry.path
            ? tab
              ? getBuffer(tab.id, tab.content || '')
              : result?.success
                ? result.content
                : ''
            : entry.source;
          if (!content?.trim()) continue;
          if (actualPath && seen.has(actualPath)) continue;
          trees.push({ ...entry, path: actualPath, source: content });
          if (actualPath) seen.add(actualPath);
          if (entry.path && !entry.explicit) companionFound = true;
        } catch {
          /* 伴随文件可以不存在，继续尝试下一个候选路径。 */
        }
      }
      if (!cancelled)
        setLoaded((previous) => {
          const cached = previous.get(key);
          if (
            cached?.length === trees.length &&
            cached.every(
              (tree, index) =>
                tree.key === trees[index].key &&
                tree.path === trees[index].path &&
                tree.source === trees[index].source,
            )
          )
            return previous;
          const next = new Map(previous);
          next.delete(key);
          next.set(key, trees);
          if (next.size > MAX_CACHED_DOCUMENTS) next.delete(next.keys().next().value);
          return next;
        });
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [request, key, tabs, revision]);
  return { trees: loaded.get(key) ?? EMPTY_TREES, pending: request.length > 0 && !loaded.has(key) };
}

/** 返回当前文档关联的树列表。需要区分空列表和异步加载时使用 useKnowledgeTreesState。 */
export function useKnowledgeTrees(documentPath, source, enabled, includeCompanion) {
  return useKnowledgeTreesState(documentPath, source, enabled, includeCompanion).trees;
}
