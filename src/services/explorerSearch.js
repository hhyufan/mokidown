import { getDirectoryContents, readFileHead, searchFiles, cancelSearch } from '@utils/tauriApi';
import { usesDirectoryIndex } from './workspaceFiles';

let sequence = 0;
/**
 * 按文件名和目录名搜索，最多返回 1000 条。支持索引的根目录走原生搜索，否则逐层枚举。
 * @param {string} root 搜索起点。回退枚举时根目录不可读会使任务失败，子目录不可读则计入跳过数。
 * @param {string} query 待匹配的文本。
 * @param {object} [options] 控制大小写、递归和允许额外匹配文件头的扩展名。
 * @returns {{promise: Promise, cancel: Function}} 结果任务及其取消入口。取消枚举可能保留已收集的结果。
 */
export function searchExplorerNames(root, query, { caseSensitive = false, recursive = true, extraExtensions = [] } = {}) {
  const id = `explorer-search-${Date.now()}-${++sequence}`;
  let cancelled = false;
  const native = usesDirectoryIndex(root);
  const promise = native ? searchFiles(root, query, false, 1000, id, {
    caseSensitive, includeExcluded: true, filenameOnly: true, includeFolders: true, recursive,
    ...(extraExtensions.length ? { extraExtensions } : {}),
  }) : (async () => {
    const results = [], pending = [{ path: root, ancestors: [] }], seen = new Set();
    const needle = caseSensitive ? query : query.toLowerCase();
    const extSet = new Set(extraExtensions.map((ext) => String(ext).replace(/^\./, '').toLowerCase()).filter(Boolean));
    let skippedFiles = 0;
    while (pending.length && !cancelled) {
      const { path, ancestors } = pending.pop();
      if (seen.has(path)) continue;
      seen.add(path);
      let entries;
      try { entries = await getDirectoryContents(path); }
      catch (error) { if (path === root) throw error; skippedFiles++; continue; }
      for (const file of entries) {
        if (cancelled) break;
        const nameHit = (caseSensitive ? file.name : file.name.toLowerCase()).includes(needle);
        let headerHit = false;
        if (!nameHit && !file.is_dir && extSet.size && file.name?.includes('.')) {
          const ext = file.name.split('.').at(-1).toLowerCase();
          if (extSet.has(ext)) {
            try {
              const bytes = await readFileHead(file.path, 4096);
              const header = new TextDecoder().decode(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
              headerHit = (caseSensitive ? header : header.toLowerCase()).includes(needle);
            } catch {
              // 文件头不可读时跳过该项的内容匹配，继续枚举。
            }
          }
        }
        if (nameHit || headerHit) {
          if (results.length === 1000) return { results, truncated: true, skippedFiles };
          results.push({ ...file, ancestors, matchedByName: nameHit });
        }
        if (recursive && file.is_dir) pending.push({ path: file.path, ancestors: [...ancestors, file.path] });
      }
    }
    return { results, truncated: false, skippedFiles };
  })();
  return {
    promise,
    /** 中止本轮文件检索。 */
    cancel: () => {
      cancelled = true;
      if (native) void cancelSearch(id).catch(() => {});
    },
  };
}
