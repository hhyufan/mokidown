import { fileTrailing } from './pluginSlots';
import { executePluginCommand } from '@utils/pluginBus';
import { readFileHead } from '@utils/tauriApi';
import { getBuffer } from '@utils/editorBuffer';
import { normalizePluginBadge } from '@utils/pluginBadge';
import useEditorStore from '@store/useEditorStore';
import { explorerPathKey } from '@utils/explorerPaths';

const HEADER_BYTES = 4096;
const BATCH_SIZE = 48;
const headers = new Map();
const decodeUtf8 = new TextDecoder();
const encodeUtf8 = new TextEncoder();

/** 读取文件头供插件识别类型。 */
async function readHeader(file, tab) {
  if (tab) {
    const target = new Uint8Array(HEADER_BYTES);
    const { written } = encodeUtf8.encodeInto(getBuffer(tab.id, tab.content || '').slice(0, HEADER_BYTES), target);
    return decodeUtf8.decode(target.subarray(0, written));
  }
  const modified = file.modified_ms;
  const cached = headers.get(file.path);
  if (modified && cached?.modified === modified && cached.size === file.size) return cached.header;
  const bytes = await readFileHead(file.path, HEADER_BYTES);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const header = new TextDecoder(encoding).decode(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
  if (modified) {
    headers.set(file.path, { modified, size: file.size, header });
    if (headers.size > 1024) headers.delete(headers.keys().next().value);
  }
  return header;
}

/**
 * 按扩展名选取首个匹配的插件，分批请求文件徽标及隐藏决定。打开的文件优先从编辑缓冲读取文件头。
 * @param {object[]} files 文件树或搜索结果中的条目。
 * @param {object[]} providers 文件展示提供器，顺序决定相同扩展名的优先级。
 * @param {Function} [isCurrent] 批次之间检查请求是否仍有效。调用方应丢弃已过期的结果。
 * @param {object} [searchContext] 搜索条件，存在查询词时随文件头发送匹配方式和行信息。
 * @returns {Promise<object[]>} 保持原顺序的可见条目。某个提供器失败或返回数量不符时，隐藏该批及其后续待处理条目。
 */
export async function presentPluginFiles(files, providers, isCurrent = () => true, searchContext = null) {
  if (!providers.length) return files;
  const results = [...files];
  const tabs = useEditorStore.getState().tabs;
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const byPath = new Map(tabs.filter((tab) => tab.path).map((tab) => [explorerPathKey(tab.path), tab]));
  const currentHeaders = new Map();
  /** 复用同一文件的头部读取结果。 */
  const getHeader = (file) => {
    const path = explorerPathKey(file.path || '');
    const key = path || file.tabId;
    if (!key) return '';
    if (!currentHeaders.has(key)) currentHeaders.set(key, readHeader(file, byId.get(file.tabId) || byPath.get(path)).catch(() => ''));
    return currentHeaders.get(key);
  };
  const providerByExtension = new Map();
  const groups = new Map();
  for (const provider of providers) {
    for (const ext of provider.extensions) {
      if (!providerByExtension.has(ext)) providerByExtension.set(ext, provider);
    }
  }
  files.forEach((file, index) => {
    if (file.is_dir || file.is_file === false || typeof file.name !== 'string' || !file.name.includes('.')) return;
    const provider = providerByExtension.get(file.name.split('.').at(-1).toLowerCase());
    if (!provider) return;
    if (!groups.has(provider)) groups.set(provider, []);
    groups.get(provider).push({ file, index });
  });
  if (!groups.size) return files;
  for (const [provider, entries] of groups) {
    for (let start = 0; start < entries.length && isCurrent(); start += BATCH_SIZE) {
      const batch = entries.slice(start, start + BATCH_SIZE);
      const queries = [];
      // 每次最多并行读取 6 个文件头，避免消息批次大小直接决定磁盘并发量。
      for (let i = 0; i < batch.length && isCurrent(); i += 6) {
        queries.push(...await Promise.all(batch.slice(i, i + 6).map(async ({ file }) => {
          const entry = {
            name: file.name,
            header: await getHeader(file),
          };
          if (searchContext?.query) {
            entry.search = {
              query: searchContext.query,
              mode: searchContext.mode || 'files',
              caseSensitive: Boolean(searchContext.caseSensitive),
              matchedByName: file.matchedByName !== undefined ? Boolean(file.matchedByName) : searchContext.mode !== 'content',
              ...(file.matched_line != null ? { matchedLine: file.matched_line } : {}),
              ...(file.line_number != null ? { lineNumber: file.line_number } : {}),
            };
          }
          return entry;
        })));
      }
      if (!isCurrent()) return files;
      const decisions = await executePluginCommand(provider.pluginId, `filePresentation:${provider.id}`, queries, 5000)
        .catch(() => null);
      if (!Array.isArray(decisions) || decisions.length !== batch.length) {
        for (const { index } of entries.slice(start)) results[index] = null;
        break;
      }
      for (const [i, { index, file }] of batch.entries()) {
        const decision = decisions[i];
        if (decision?.hidden === true) results[index] = null;
        else {
          const badge = normalizePluginBadge(decision?.badge);
          // 文件仍可访问，校验失败只丢弃本行的自定义控件。
          let trailing = [];
          try {
            provider.checkTrailing?.(decision?.trailing);
            trailing = fileTrailing(decision?.trailing);
          } catch (error) {
            console.warn('[filePresentation]', provider.pluginId, error.message);
          }
          if (trailing.length) results[index] = { ...file, pluginTrailing: trailing };
          else if (badge) results[index] = { ...file, pluginBadge: badge };
        }
      }
    }
  }
  return results.filter(Boolean);
}
