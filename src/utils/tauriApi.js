/**
 * Tauri 与 Android SAF 的统一文件能力适配层。
 *
 * 本文件对上层暴露稳定的“按路径工作”接口，并在内部根据普通文件路径与
 * `content://` SAF URI 自动分流到 Rust 命令或 Android Bridge，屏蔽平台差异。
 */
import i18n from '@/i18n';
import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { rememberDiskBaseline, withFileOperation } from '@/services/localFileGuard';
import { settingsDocumentKind } from '@/services/settingsDocumentPaths';
import { contentSearchResults, fileSearchScore } from '@utils/searchMatching';
import { decodeTextBytes, encodeTextBytes, MAX_TEXT_BYTES, TextFileError } from './textFilePolicy';
import { isAndroidRuntime } from './platform';
import {
  isSafUri,
  listFolder as safListFolder,
  statUri as safStatUri,
  readFileBytes as safReadFileBytes,
  readFileText as safReadFileText,
  writeFileText as safWriteFileText,
  writeFileBytes as safWriteFileBytes,
  deleteUri as safDeleteUri,
  renameUriTo as safRenameUriTo,
  openInFileManager as safOpenInFileManager,
  openExternalOnAndroid,
  safDisplayName,
} from '@utils/androidSaf';

/**
 * Tauri/Android SAF 统一适配层。
 *
 * 对上层暴露一组“按路径工作”的文件 API；内部再根据普通文件路径还是
 * `content://` SAF URI，分别路由到 Rust 命令或 Android Bridge。
 */
// 延迟解析当前窗口对象。某些 Android/WebView 启动阶段 `__TAURI_INTERNALS__`
// 还未注入完成，如果模块顶层立即调用 `getCurrentWindow()` 会同步抛错并导致
// 整棵 React 树初始化失败；通过 Proxy 把读取时机推迟到真正访问属性时，可把
// 错误局限在调用点，而不是在模块加载期直接白屏。
let _appWindow = null;

/**
 * 延迟解析当前 Tauri 窗口对象，避免模块加载阶段因环境未就绪而直接抛错。
 *
 * @returns {import('@tauri-apps/api/window').Window | null} 当前窗口对象；不可用时返回 `null`
 */
function resolveAppWindow() {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return null;
  if (_appWindow) return _appWindow;
  try {
    _appWindow = getCurrentWindow();
  } catch (err) {
    if (typeof console !== 'undefined') {
      console.warn('[tauriApi] getCurrentWindow() failed:', err);
    }
    _appWindow = null;
  }
  return _appWindow;
}

/**
 * 惰性代理后的当前应用窗口对象。
 *
 * 调用方可以像直接使用 Tauri `Window` 实例一样访问其属性；当窗口对象暂不可用时，
 * 代理会返回安全的空实现，避免在启动早期打断 React 初始化。
 */
export const appWindow = new Proxy(
  {},
  {
    /** 访问窗口属性时动态绑定到当前桌面窗口。 */
    get(_, prop) {
      const win = resolveAppWindow();
      if (!win) {
        if (prop === 'then') return undefined;
        if (typeof prop === 'string' && /^on[A-Z]/.test(prop))
          return () => Promise.resolve(() => {});
        return () => Promise.resolve();
      }
      const value = win[prop];
      return typeof value === 'function' ? value.bind(win) : value;
    },
  },
);

// 透出 URI 辅助方法，避免调用方为了兼容移动端同时依赖两个模块。
export { isSafUri, safDisplayName };

// ---------------------------------------------------------------------
// 浏览器体验版的文件系统
//
// 站点体验版通过文件系统访问接口注册用户选择的句柄。桌面构建会移除相关分支。
// ---------------------------------------------------------------------
const webDemo = typeof __MOKI_WEB_DEMO__ !== 'undefined' && __MOKI_WEB_DEMO__;
const webFiles = new Map(); // path -> { handle, content }
const webDirs = new Map(); // path -> entries[]

/** 判断路径是否属于浏览器演示的虚拟文件系统。 */
export function isWebPath(path) {
  return typeof path === 'string' && path.startsWith('web:');
}

/**
 * 统一 web: 路径的分隔符，保证面包屑按单斜杠重组路径后仍能找到原句柄。
 */
function normalizeWebPath(path) {
  return String(path)
    .replace(/^web:[\\/]*/, 'web://')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
}

/** 登记浏览器里选中的文件句柄，内容可延迟读取。 */
export function registerWebFile(path, handle, content = null) {
  webFiles.set(path, { handle, content });
}

/** 登记浏览器里选中的目录内容。 */
export function registerWebDirectory(path, entries) {
  webDirs.set(path, entries);
}

/**
 * 根据文本内容推断换行符风格，供保存结果回传统一元信息。
 */
function detectLineEnding(content) {
  if (typeof content !== 'string' || content.length === 0) return 'LF';
  const crlf = (content.match(/\r\n/g) || []).length;
  const lf = (content.match(/\n/g) || []).length - crlf;
  const cr = (content.match(/\r/g) || []).length - crlf;
  if (crlf > 0 && crlf >= lf && crlf >= cr) return 'CRLF';
  if (cr > 0 && cr >= lf) return 'CR';
  return 'LF';
}

// ---------------------------------------------------------------------
// 基于路径类型分流的文件 API。
//
// Android 上通过 SAF 选择器拿到的是 `content://` URI，并不是真实文件系统
// 路径，Rust 侧命令无法直接对其执行 stat/read/write。这里集中识别并改走
// Kotlin SAF Bridge，让其余业务层继续以“路径式 API”思维工作即可。
// ---------------------------------------------------------------------

/**
 * 按路径读取文本文件内容。
 */
const blockedTextFiles = new Set();

/** 把原生读取异常转换为包含路径和错误类型的结果。 */
function textReadFailure(error, path) {
  const kind = error?.kind || 'unreadable';
  const key =
    kind === 'binary'
      ? 'notification.binaryFileMessage'
      : kind === 'too-large'
        ? 'notification.tooLargeMessage'
        : kind === 'invalid-encoding'
          ? 'notification.invalidEncodingMessage'
          : 'notification.unreadableFileMessage';
  return {
    success: false,
    blockedReason: kind,
    message: i18n.t(key, { name: path.split(/[\\/]/).pop() }),
  };
}

/** 按路径类型读取文本并统一错误结构。记录被大小或格式限制拒绝的路径，避免后续将其当作空文档覆盖。 */
export async function readFileContent(path) {
  let result;
  try {
    result = await readTextFile(path);
  } catch (error) {
    result = textReadFailure(error, path);
  }
  if (!result) result = textReadFailure(new TextFileError('unreadable'), path);
  if (result.success) blockedTextFiles.delete(path);
  else if (result.blockedReason) blockedTextFiles.add(path);
  return result;
}

/** 将浏览器文件、SAF 字节或原生返回的 Base64 解码成 Blob，显式指定的 MIME 类型优先。 */
export async function readImageFile(path, mimeType) {
  const maxBytes = 32 * 1024 * 1024;
  if (webDemo && isWebPath(path)) {
    const file = await webFiles.get(normalizeWebPath(path))?.handle?.getFile();
    if (!file) throw new Error('File is no longer available');
    if (file.size > maxBytes) throw new TextFileError('too-large');
    // 保存后文件句柄上的旧 File 不再可读。保留独立快照供矢量撤销和冲突比较使用。
    return new Blob([await file.arrayBuffer()], { type: mimeType || file.type });
  }
  if (isSafUri(path)) {
    return new Blob([await safReadFileBytes(path)], { type: mimeType || '' });
  }
  const { content_base64: content, mime_type: detectedType } = await invoke('read_binary_file', { path, maxBytes });
  const bytes = Uint8Array.from(atob(content), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: mimeType || detectedType || '' });
}

/** 按运行平台从演示存储或本地磁盘读取文本。 */
async function readTextFile(path) {
  if (webDemo && isWebPath(path)) {
    const record = webFiles.get(normalizeWebPath(path));
    if (!record) throw new Error('File is no longer available');
    let text;
    if (record.handle) {
      const file = await record.handle.getFile();
      if (file.size > MAX_TEXT_BYTES) throw new TextFileError('too-large');
      text = decodeTextBytes(new Uint8Array(await file.slice(0, MAX_TEXT_BYTES + 1).arrayBuffer()));
    } else text = decodeTextBytes(new TextEncoder().encode(record.content || ''));
    const { content, encoding } = text;
    record.content = content;
    return {
      success: true,
      message: 'File read successfully',
      content,
      file_path: path,
      file_name: path.split('/').pop(),
      encoding,
      line_ending: detectLineEnding(content),
      size: content.length,
    };
  }
  if (isSafUri(path)) {
    try {
      const { content, encoding, lineEnding, size } = await safReadFileText(path);
      const fileName = safDisplayName(path);
      return {
        success: true,
        message: 'File read successfully',
        content,
        file_path: path,
        file_name: fileName,
        encoding,
        line_ending: lineEnding,
        size,
      };
    } catch (e) {
      return textReadFailure(e, path);
    }
  }
  return invoke('read_file_content', { path });
}

/** 原生二进制写入使用 Base64 传输。 */
export async function writeBinaryFile(path, contentBase64) {
  if (!window.__TAURI_INTERNALS__) throw new Error('Binary write is unavailable');
  return invoke('write_binary_file', { path, contentBase64 });
}

/** 只通过已打开的文件句柄或原路径写回图片，禁止回退到文本写入。 */
export async function writeImageFile(path, blob) {
  if (webDemo && isWebPath(path)) {
    const handle = webFiles.get(normalizeWebPath(path))?.handle;
    if (!handle) throw new Error('File is no longer available');
    const stream = await handle.createWritable();
    try {
      await stream.write(blob);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  } else if (isSafUri(path)) {
    await safWriteFileBytes(path, new Uint8Array(await blob.arrayBuffer()));
  } else {
    const { blobToBase64 } = await import('./imageExport');
    await writeBinaryFile(path, await blobToBase64(blob));
  }
}

/** 直接写入文本，适用于创建文件。桌面端 createOnly 要求目标不存在，编辑器保存已有文档应走版本核对流程。 */
export async function writeFileContent(path, content, { createOnly = false } = {}) {
  if (isSafUri(path)) {
    await safWriteFileText(path, content);
    return;
  }
  return invoke('write_file_content', { path, content, ...(createOnly && { createOnly }) });
}

/**
 * 保存文件并返回统一格式的保存结果。
 */
export function saveFile(filePath, content, encoding, { operationHeld = false } = {}) {
  /** 在文件操作队列中执行编码写入并处理结果。 */
  const write = async () => {
    const result = await writeEncodedFile(filePath, content, encoding);
    // 释放队列前登记实际写入的正文。稍后查询的元数据可能属于另一写入者，不能与本次正文配对。
    if (result?.success) {
      rememberDiskBaseline(filePath, content);
      blockedTextFiles.delete(filePath);
    }
    return result;
  };
  return operationHeld ? write() : withFileOperation(filePath, write);
}

/** 将正文按指定编码交给原生文件写入接口。 */
async function writeEncodedFile(filePath, content, encoding) {
  if (webDemo && isWebPath(filePath)) {
    const record = webFiles.get(normalizeWebPath(filePath));
    if (record?.handle) {
      const writable = await record.handle.createWritable();
      await writable.write(encodeTextBytes(content, encoding));
      await writable.close();
      record.content = content;
    }
    return {
      success: true,
      message: 'File saved successfully',
      file_path: filePath,
      file_name: filePath.split('/').pop(),
      encoding: encoding || 'UTF-8',
      line_ending: detectLineEnding(content),
      size: content.length,
    };
  }
  if (isSafUri(filePath)) {
    try {
      const result = await safWriteFileText(filePath, content, encoding);
      return {
        success: true,
        message: 'File saved successfully',
        file_path: filePath,
        file_name: safDisplayName(filePath),
        encoding: encoding || 'UTF-8',
        line_ending: detectLineEnding(content),
        size: result?.size,
      };
    } catch (e) {
      return {
        success: false,
        message: i18n.t('error.saveFailed', { detail: e?.message || e }),
      };
    }
  }
  return invoke('save_file', { filePath, content, encoding });
}

/** 列出本地文件的历史快照（时间戳 + 字节数，新→旧）。 */
export async function historyList(filePath) {
  if (webDemo && isWebPath(filePath)) return [];
  return invoke('history_list', { filePath });
}

/** 读取某个历史快照的完整文本。 */
export async function historyRead(filePath, timestamp) {
  if (webDemo && isWebPath(filePath)) return '';
  return invoke('history_read', { filePath, timestamp });
}

/** 记录快照；打开/回滚传 force，回滚附带 restoredFrom，普通记录仍去重。 */
export async function historyCapture(filePath, content, { force = false, restoredFrom } = {}) {
  if (settingsDocumentKind(filePath)) return false;
  if (webDemo && isWebPath(filePath)) return true;
  if (blockedTextFiles.has(filePath)) return false;
  return invoke('history_capture', {
    filePath,
    content,
    force,
    ...(restoredFrom != null ? { restoredFrom } : {}),
  });
}

/** 清空某个文件的全部历史快照。 */
export async function historyClear(filePath) {
  if (webDemo && isWebPath(filePath)) return true;
  return invoke('history_clear', { filePath });
}

/** 保存由应用管理的崩溃恢复快照。 */
export async function writeRecoverySnapshot(snapshot) {
  return invoke('write_recovery_snapshot', { snapshot });
}

/** 读取最近一次恢复快照及已校验的草稿正文。 */
export async function readRecoverySnapshot() {
  return invoke('read_recovery_snapshot');
}

/** 同时清理恢复清单及其引用的草稿文件。 */
export async function clearRecoverySnapshot() {
  return invoke('clear_recovery_snapshot');
}

/** 只在原生环境记录指定类别的耗时，时间单位为毫秒。 */
export async function recordDiagnostic(category, durationMs) {
  if (!window.__TAURI_INTERNALS__) return;
  return invoke('record_diagnostic', { category, durationMs });
}

/** 让原生端将诊断报告导出到用户选定的位置。 */
export async function exportDiagnostics(destination) {
  return invoke('export_diagnostics', { destination });
}

/**
 * 判断指定路径是否存在。
 */
export async function checkFileExists(path) {
  if (webDemo && isWebPath(path))
    return webFiles.has(normalizeWebPath(path)) || webDirs.has(normalizeWebPath(path));
  if (isSafUri(path)) {
    // 对 `content://` 做纯存在性判断时，最稳妥的方式是直接 `stat` 一次；
    // 当前调用点传入的都是完整子 URI，因此无需额外父目录上下文。
    try {
      const info = await safStatUri(path);
      return !!info;
    } catch (_) {
      return false;
    }
  }
  return invoke('check_file_exists', { path });
}

/**
 * 读取文件开头的若干字节，供二进制嗅探使用（不整文件读入）。
 * @param {string} path 文件路径。
 * @param {number} [limit] 最多读取的字节数。
 * @returns {Promise<Uint8Array>} 头部字节；读取失败时抛出错误。
 */
export async function readFileHead(path, limit = 8192) {
  if (webDemo && isWebPath(path)) {
    const record = webFiles.get(normalizeWebPath(path));
    if (!record) throw new TextFileError('missing');
    if (record.handle)
      return new Uint8Array(await (await record.handle.getFile()).slice(0, limit).arrayBuffer());
    return new TextEncoder().encode(record.content || '').slice(0, limit);
  }
  const bytes = await invoke('read_file_head', { path, limit });
  if (bytes == null) throw new TextFileError('unreadable');
  return bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
}

/** 让桌面端检查文件开头能否作为文本读取，避免探测时载入整份正文。 */
export function checkFileTextHead(path) {
  return invoke('check_file_text_head', { path });
}

/** 从浏览器句柄、SAF 或本地文件系统读取文件名、大小与修改时间等元数据。 */
export async function getFileInfo(path) {
  if (webDemo && isWebPath(path)) {
    const record = webFiles.get(normalizeWebPath(path));
    if (!record) throw new Error('File is no longer available');
    const file = record.handle
      ? await record.handle.getFile()
      : {
          name: path.split('/').pop(),
          size: new TextEncoder().encode(record.content || '').length,
          lastModified: 0,
        };
    return {
      path,
      name: file.name,
      is_file: true,
      is_dir: false,
      size: file.size,
      modified: file.lastModified,
    };
  }
  if (isSafUri(path)) {
    const info = await safStatUri(path);
    if (!info) throw new Error('Stat failed');
    return info;
  }
  return invoke('get_file_info', { path });
}

/**
 * 列出目录内容。
 */
export async function getDirectoryContents(dirPath) {
  if (webDemo && isWebPath(dirPath)) return webDirs.get(normalizeWebPath(dirPath)) || [];
  if (isSafUri(dirPath)) {
    return safListFolder(dirPath);
  }
  return invoke('get_directory_contents', { dirPath });
}

/** 按排序规则建立目录快照。索引标识末尾的生成序号用于淘汰晚到的旧请求，scope 区分独立视图。 */
export function openDirectoryIndex(id, dirPath, sortBy, sortOrder, scope) {
  return invoke('open_directory_index', {
    id,
    dirPath,
    sortBy,
    sortOrder,
    generation: Number(id.slice('directory-'.length)),
    ...(scope ? { scope } : {}),
  });
}

/** 在指定快照中从零起算的 offset 开始读取至多 limit 条记录，调用时保持与打开索引相同的 scope。 */
export function readDirectoryPage(id, offset, limit, scope) {
  return invoke('read_directory_page', { id, offset, limit, ...(scope ? { scope } : {}) });
}

/** 按快照标识和生成序号释放目录索引，取消尚未完成的构建。 */
export function closeDirectoryIndex(id, scope) {
  return invoke('close_directory_index', {
    id,
    generation: Number(id.slice('directory-'.length)),
    ...(scope ? { scope } : {}),
  });
}

/**
 * 重命名文件；对 SAF 仅支持同目录改名，不支持跨目录移动。
 */
export async function renameFile(oldPath, newPath) {
  if (isSafUri(oldPath)) {
    // `newPath` 可能是同级子 URI，也可能只是新文件名；SAF 只支持原地改名，
    // 不支持像本地文件系统那样跨目录 move。
    try {
      // 若调用方传入的是完整路径，只提取最终展示名交给 SAF。
      const newName = isSafUri(newPath)
        ? safDisplayName(newPath)
        : newPath.split(/[\\/]/).pop() || newPath;
      const resultUri = await safRenameUriTo(oldPath, newName);
      return {
        success: true,
        message: 'File renamed successfully',
        file_path: resultUri || oldPath,
        file_name: newName,
      };
    } catch (e) {
      return {
        success: false,
        message: `Failed to rename file: ${e?.message || e}`,
      };
    }
  }
  return invoke('rename_file', { oldPath, newPath });
}

/**
 * 删除文件或 URI。
 */
export async function deleteFile(path) {
  if (isSafUri(path)) {
    const ok = await safDeleteUri(path);
    return {
      success: ok,
      message: ok ? 'Deleted successfully' : 'Failed to delete',
      file_path: ok ? path : undefined,
    };
  }
  return invoke('delete_file', { path });
}

/**
 * 启动文件变更监听。
 */
export async function startFileWatching(filePath) {
  // SAF 文档没有可直接接入 inotify 的真实路径；若改用轮询 `statUri` 成本较高，
  // 且 Android 上文件在编辑器外部被同时修改的场景较少，因此直接跳过监听。
  if (isSafUri(filePath) || (webDemo && isWebPath(filePath))) return false;
  return invoke('start_file_watching', { filePath });
}

/**
 * 停止文件变更监听。
 */
export async function stopFileWatching(filePath) {
  if (isSafUri(filePath) || (webDemo && isWebPath(filePath))) return false;
  return invoke('stop_file_watching', { filePath });
}

/**
 * 在目录内搜索文件。
 *
 * 搜索本地目录或 SAF 树；文本搜索不限定扩展名。
 */
const safSearchTasks = new Map();
/** 在指定目录索引中定位条目的排序位置，供虚拟列表跳转到尚未加载的页面。 */
export async function locateDirectoryEntry(id, path, scope) {
  return invoke('locate_directory_entry', { id, path, ...(scope ? { scope } : {}) });
}

/**
 * 按名称或正文搜索目录，返回结果、截断标记和跳过的数量。
 * SAF 由前端分步遍历，桌面端交由原生任务执行。调用方可用同一个 taskId 取消本轮搜索。
 */
export async function searchFiles(
  dirPath,
  query,
  searchContent = false,
  maxResults = 100,
  taskId,
  options = {},
) {
  if (webDemo && isWebPath(dirPath)) {
    return { results: [], truncated: false, skippedFiles: 0 };
  }
  if (isSafUri(dirPath)) {
    const state = { cancelled: false };
    safSearchTasks.set(taskId, state);
    const response = { results: [], truncated: false, skippedFiles: 0 };
    try {
      const q = (query || '').trim();
      if (!q) return response;
      const pending = [{ path: dirPath, relative: '' }],
        seen = new Set();
      while (pending.length && !state.cancelled) {
        const folder = pending.pop();
        if (seen.has(folder.path)) continue;
        seen.add(folder.path);
        let children;
        try {
          children = await safListFolder(folder.path);
        } catch (error) {
          if (folder.path === dirPath) throw error;
          response.skippedFiles++;
          continue;
        }
        for (const child of children) {
          if (state.cancelled) break;
          const relative = folder.relative + child.name;
          if (child.is_dir) {
            if (
              options.includeExcluded ||
              !(
                child.name.startsWith('.') ||
                ['node_modules', 'target', 'dist', 'build', 'vendor', '__pycache__'].includes(
                  child.name.toLowerCase(),
                )
              )
            ) {
              pending.push({ path: child.path, relative: relative + '/' });
            }
          } else if (searchContent) {
            try {
              if ((await safStatUri(child.path))?.size > 5 * 1024 * 1024) {
                response.skippedFiles++;
                continue;
              }
              const { content: text } = await safReadFileText(child.path);
              if (text.includes('\0')) {
                response.skippedFiles++;
                continue;
              }
              response.results.push(
                ...contentSearchResults(
                  { id: child.path, ...child },
                  text,
                  q,
                  options.caseSensitive,
                  maxResults + 1 - response.results.length,
                ),
              );
              if (response.results.length > maxResults) {
                response.results.length = maxResults;
                response.truncated = true;
                return response;
              }
            } catch (_) {
              response.skippedFiles++;
            }
          } else {
            const nameScore = fileSearchScore(child.name, relative, q, options.caseSensitive);
            let matchedByName = nameScore !== null;
            let score = nameScore;
            if (score === null && Array.isArray(options.extraExtensions) && options.extraExtensions.length && child.name?.includes('.')) {
              const ext = child.name.split('.').at(-1).toLowerCase();
              const allowed = options.extraExtensions.some((item) => String(item).replace(/^\./, '').toLowerCase() === ext);
              if (allowed) {
                try {
                  const bytes = await readFileHead(child.path, 4096);
                  const header = new TextDecoder().decode(bytes);
                  const hit = options.caseSensitive
                    ? header.includes(q)
                    : header.toLowerCase().includes(q.toLowerCase());
                  if (hit) {
                    score = 50000 + Math.min([...child.name].length, 9999);
                    matchedByName = false;
                  }
                } catch (_) {
                  // SAF 元数据搜索遇到无法读取的文件头时跳过该项。
                }
              }
            }
            if (score === null) continue;
            response.results.push({ name: child.name, path: child.path, is_dir: false, score, matchedByName });
            response.results.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
            if (response.results.length > maxResults) {
              response.results.pop();
              response.truncated = true;
            }
          }
        }
      }
      return response;
    } finally {
      safSearchTasks.delete(taskId);
    }
  }
  return invoke('search_files', { dirPath, query, searchContent, maxResults, taskId, options });
}

/** 标记对应 SAF 任务停止或通知原生端取消。没有可取消的原生任务标识时返回 false。 */
export async function cancelSearch(taskId) {
  const safTask = safSearchTasks.get(taskId);
  if (safTask) {
    safTask.cancelled = true;
    return true;
  }
  if (!taskId || !window.__TAURI_INTERNALS__) return false;
  return invoke('cancel_search', { taskId });
}

/**
 * 在系统文件管理器中显示目标路径。
 */
export async function showInExplorer(path) {
  if (webDemo && isWebPath(path)) return 'Not available in the browser preview';
  if (isSafUri(path)) {
    const ok = await safOpenInFileManager(path);
    if (!ok) {
      throw new Error('Failed to open in system file manager');
    }
    return 'Opened in file manager';
  }
  return invoke('show_in_explorer', { path });
}

/**
 * 在系统默认浏览器中打开外部链接。
 *
 * @param {string} url 需要打开的 http(s) 或 mailto 链接
 * @returns {Promise<void>} 打开完成的 Promise
 */
export async function openExternal(url) {
  // 浏览器体验版没有原生外壳，在新标签中打开链接。
  if (webDemo && typeof window !== 'undefined' && !window.__TAURI_INTERNALS__) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (isAndroidRuntime() && window.__TAURI_INTERNALS__) return openExternalOnAndroid(url);
  return invoke('open_external', { url });
}

/**
 * 请求原生侧显示主窗口。
 *
 * @returns {Promise<unknown>} 原生命令返回结果
 */
export async function showMainWindow() {
  return invoke('show_main_window');
}

/**
 * 获取应用使用的文档目录。
 *
 * @returns {Promise<string>} 文档目录路径
 */
export async function getAppDocumentsDir() {
  return invoke('get_app_documents_dir');
}

/**
 * 本次启动是不是刚更新完（由 React 安装器带 --moki-after-update 拉起）。
 *
 * 原生侧会据此跳过启动动画，前端据此播电视开机效果。
 *
 * @returns {Promise<boolean>} 是则返回 true
 */
export async function startupAfterUpdate() {
  return invoke('startup_after_update');
}

/**
 * 获取应用启动时携带的命令行参数。
 *
 * @returns {Promise<unknown>} 命令行参数列表
 */
export async function getCliArgs() {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return [];
  return invoke('get_cli_args');
}

/**
 * 订阅原生侧发出的文件变更事件。
 */
export function onFileChanged(callback) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return Promise.resolve(() => {});
  }
  return listen('file-changed', (event) => callback(event.payload));
}

/** 监听一个目录的直接子项变化（新增/删除/重命名）。 */
export async function startDirectoryWatching(dirPath) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return false;
  return invoke('start_directory_watching', { dirPath });
}

/** 停止监听某个目录。 */
export async function stopDirectoryWatching(dirPath) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return false;
  return invoke('stop_directory_watching', { dirPath });
}

/** 订阅目录内容变化事件（payload 为 { dir }）。 */
export function onDirectoryChanged(callback) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return Promise.resolve(() => {});
  }
  return listen('directory-changed', (event) => callback(event.payload));
}

/** 订阅历史快照新增事件（payload 为 { path }）。 */
export function onHistoryChanged(callback) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return Promise.resolve(() => {});
  }
  return listen('history-changed', (event) => callback(event.payload));
}

/**
 * 订阅单实例转发 / macOS odoc 打开事件。
 *
 * 应用已运行时双击关联文件、或 macOS 系统投递“打开文件”请求时，
 * 原生侧会把过滤后的 Markdown 路径列表通过 `open-paths` 事件发到这里。
 *
 * @param {(paths: string[]) => void} callback 收到待打开路径列表时的回调。
 * @returns {Promise<() => void>} 取消订阅函数。
 */
export function onOpenPaths(callback) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return Promise.resolve(() => {});
  }
  return listen('open-paths', (event) => {
    const payload = Array.isArray(event.payload) ? event.payload : [];
    callback(payload);
  });
}

/**
 * 询问原生侧某个全局热键是否已被别的程序占用。
 *
 * 浏览器 / WebView 拿不到操作系统的热键注册表，只有原生侧能真正回答这个问题。
 * 探测失败（非 Tauri 环境）时返回 `unsupported`，调用方必须把它当作"不知道"，
 * 而不是"可用"。
 *
 * @param {string} keybinding 归一化键位，形如 `Ctrl+Shift+Slash`。
 * @returns {Promise<{status: string, reason?: string, platform?: string}>} 探测结果。
 */
export function checkHotkeyAvailable(keybinding) {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return Promise.resolve({ status: 'unsupported', platform: 'web' });
  }
  return invoke('check_hotkey_available', { keybinding }).catch((error) => {
    console.warn('[tauriApi] check_hotkey_available failed:', error);
    return { status: 'unsupported', platform: 'unknown' };
  });
}
