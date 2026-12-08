import { getDirectoryContents, readFileHead, searchFiles, cancelSearch } from '@utils/tauriApi';
import { usesDirectoryIndex } from './workspaceFiles';

let sequence = 0;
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
              // Ignore unreadable headers during explorer search fallback.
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
  return { promise, cancel: () => { cancelled = true; if (native) void cancelSearch(id).catch(() => {}); } };
}
