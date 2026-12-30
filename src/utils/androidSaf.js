/**
 * Android SAF（Storage Access Framework）桥接模块。
 *
 * Kotlin 侧通过 WebView 消息接口为主编辑器提供 SAF 文件操作和系统选择器。
 */

import i18n from '@/i18n';
import { decodeTextBytes, encodeTextBytes, MAX_TEXT_BYTES, TextFileError } from './textFilePolicy';

const SAF_SCHEME = 'content://';

const hotData = import.meta.hot?.data;
const connections = hotData?.connections ?? new WeakMap();
if (hotData) hotData.connections = connections;

/**
 * 读取原生注入的 Android SAF 桥对象。
 *
 * @returns {object | null} 原生注入的桥对象；当前环境不可用时返回 `null`。
 */
function getBridge() {
  if (typeof window === 'undefined') return null;
  return typeof window.AndroidSaf?.postMessage === 'function' ? window.AndroidSaf : null;
}

/**
 * 判断当前运行环境是否已注入 Android SAF 原生桥。
 *
 * @returns {boolean} 可用时返回 `true`。
 */
export function isAndroidSafAvailable() {
  return !!getBridge();
}

/**
 * 判断给定值是否为 SAF `content://` URI。
 *
 * @param {unknown} value 待检测的值。
 * @returns {boolean} 命中 SAF URI 时返回 `true`。
 */
export function isSafUri(value) {
  return typeof value === 'string' && value.startsWith(SAF_SCHEME);
}

/** 向 Android 文件桥发送带标识的请求。 */
function request(method, ...args) {
  const bridge = getBridge();
  if (!bridge) return Promise.reject(new Error('AndroidSaf bridge unavailable'));
  let connection = connections.get(bridge);
  if (!connection) {
    connection = { id: 0, pending: new Map() };
    connections.set(bridge, connection);
    /** 用响应标识结算对应文件操作。 */
    bridge.onmessage = ({ data }) => {
      const response = parseJson(data);
      const entry = connection.pending.get(response?.id);
      if (!entry) return;
      connection.pending.delete(response.id);
      if (response.error) entry.reject(new Error(response.error));
      else entry.resolve(response.result);
    };
  }
  const id = ++connection.id;
  return new Promise((resolve, reject) => {
    connection.pending.set(id, { resolve, reject });
    try {
      bridge.postMessage(JSON.stringify({ id, method, args }));
    } catch (error) {
      connection.pending.delete(id);
      reject(error);
    }
  });
}

// ---------------------------------------------------------------------
// 选择器
// ---------------------------------------------------------------------

/**
 * 打开目录选择器，并返回用户选中的 tree URI。
 *
 * @param {string | null} [initialUri=null] 可选的初始目录 URI。
 * @returns {Promise<string | null>} 选中的目录 URI；用户取消时为 `null`。
 */
export async function pickFolder(initialUri = null) {
  return request('pickFolder', initialUri);
}

/**
 * 打开文件选择器，并返回用户选中的文档 URI。
 *
 * @param {string[]} [mimeTypes] 允许选择的 MIME 类型列表，默认值为任意类型。
 * @returns {Promise<string | null>} 选中的文件 URI；用户取消时为 `null`。
 */
export async function pickFile(mimeTypes = ['*/*']) {
  return request('pickFile', JSON.stringify(mimeTypes));
}

/**
 * 打开“另存为”选择器，并返回新建文档的 URI。
 *
 * @param {string} [suggestedName='untitled.md'] 建议文件名。
 * @param {string} [mimeType='text/markdown'] 新文件的 MIME 类型。
 * @returns {Promise<string | null>} 新文件 URI；用户取消时为 `null`。
 */
export async function pickSaveFile(suggestedName = 'untitled.md', mimeType = 'text/markdown') {
  return request('pickSaveFile', suggestedName, mimeType);
}

// ---------------------------------------------------------------------
// 已持久化授权
// ---------------------------------------------------------------------

/**
 * 列出当前应用已持久化授权的 URI。
 *
 * @returns {Promise<string[]>} 已持久化的 URI 列表；解析失败时返回空数组。
 */
export async function listPersistedUris() {
  try {
    return JSON.parse(await request('listPersistedUris') || '[]');
  } catch (_) {
    return [];
  }
}

/**
 * 释放某个已持久化的 URI 授权。
 *
 * @param {string} uri 待释放的 URI。
 * @returns {Promise<boolean>} 释放成功时返回 `true`。
 */
export async function releaseUri(uri) {
  return getBridge() ? Boolean(await request('releaseUri', uri)) : false;
}

// ---------------------------------------------------------------------
// 目录读取与状态查询
// ---------------------------------------------------------------------

/**
 * 解析原生桥返回的 JSON 字符串。
 *
 * @param {string} str 原生桥返回的 JSON 文本。
 * @returns {any | null} 解析后的值；格式不合法时返回 `null`。
 */
function parseJson(str) {
  try {
    return JSON.parse(str);
  } catch (_) {
    return null;
  }
}

/**
 * 将原生桥返回的标准错误对象转换为带错误码的异常。
 *
 * @param {any} payload 原生桥返回的对象。
 * @throws {Error} 当 `payload.ok === false` 时抛出异常，并附加 `code` 字段。
 */
function throwIfError(payload) {
  if (payload && typeof payload === 'object' && payload.ok === false) {
    const err = new Error(payload.message || 'SAF call failed');
    err.code = payload.code;
    throw err;
  }
}

/**
 * 读取 SAF 目录内容。
 *
 * @param {string} treeUri 目录对应的 tree URI。
 * @returns {Promise<any[]>} 目录项数组。
 */
export async function listFolder(treeUri) {
  const raw = await request('listFolder', treeUri);
  const data = parseJson(raw);
  // 成功时返回 JSON 数组；失败时返回形如 { ok:false, message } 的对象。
  if (Array.isArray(data)) return data;
  throwIfError(data);
  return [];
}

/**
 * 查询 URI 对应文档或目录的元信息。
 *
 * @param {string} uri 待查询的 URI。
 * @returns {Promise<any>} 原生桥返回的状态对象。
 */
export async function statUri(uri) {
  const data = parseJson(await request('statUri', uri));
  throwIfError(data);
  return data;
}

/**
 * 判断目录下是否已存在给定名称的直接子项。
 *
 * @param {string} treeUri 父目录 tree URI。
 * @param {string} name 子项名称。
 * @returns {Promise<boolean>} 存在时返回 `true`。
 */
export async function childExists(treeUri, name) {
  try {
    return Boolean(await request('childExists', treeUri, name));
  } catch (_) {
    return false;
  }
}

/**
 * 解析目录下某个直接子项的真实 URI。
 *
 * @param {string} treeUri 父目录 tree URI。
 * @param {string} name 子项名称。
 * @returns {Promise<string | null>} 子项 URI；不存在或失败时返回 `null`。
 */
export async function resolveChild(treeUri, name) {
  try {
    return await request('resolveChild', treeUri, name);
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------
// 文件读写
//
// Kotlin 侧通过原生桥传递的是原始字节的 base64 编码结果。
// 这里使用 TextDecoder 还原，确保 UTF-8 多字节内容（中文、emoji、BOM 等）
// 在读写往返时保持正确。
// 理论上桥层也可以直接传字符串，但 JNI 的 MUTF-8 转换会破坏增补平面字符，
// 使用 base64 可以完全绕开这个问题。
// ---------------------------------------------------------------------

/**
 * 将 base64 字符串解码为字节数组。
 *
 * @param {string} b64 原生桥返回的 base64 文本。
 * @returns {Uint8Array} 解码后的字节数组。
 */
function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * 将字节数组编码为 base64 文本。
 *
 * @param {Uint8Array} bytes 待编码的字节数组。
 * @returns {string} 编码后的 base64 字符串。
 */
function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunk)
    );
  }
  return btoa(binary);
}

/**
 * 统计文本内容所使用的换行风格。
 *
 * @param {string} content 文本内容。
 * @returns {'CRLF' | 'CR' | 'LF'} 推断出的换行类型。
 */
function detectLineEnding(content) {
  const crlf = (content.match(/\r\n/g) || []).length;
  const lf = (content.match(/\n/g) || []).length - crlf;
  const cr = (content.match(/\r/g) || []).length - crlf;
  if (crlf > 0 && crlf >= lf && crlf >= cr) return 'CRLF';
  if (cr > 0 && cr >= lf) return 'CR';
  return 'LF';
}

/**
 * 读取 Android SAF 文件的二进制内容。
 *
 * @param {string} uri 待读取文件的 URI。
 * @returns {Promise<Uint8Array>} 文件字节。
 */
export async function readFileBytes(uri) {
  const info = await statUri(uri);
  if (!info.is_file) throw new TextFileError('not-file');
  if (info.size > MAX_TEXT_BYTES) throw new TextFileError('too-large');
  const data = parseJson(await request('readFile', uri));
  if (!data || data.ok === false) {
    if (data?.kind) throw new TextFileError(data.kind, data.message);
    throwIfError(data);
    throw new Error(i18n.t('error.safRead'));
  }
  return base64ToBytes(data.content_base64 || '');
}

/**
 * 按文本文件策略读取 Android 授权的文档，返回正文、编码、换行风格和原始字节数。
 * 文件过大或无法解码时抛出对应的文本文件错误，供调用方提示用户。
 */
export async function readFileText(uri) {
  const bytes = await readFileBytes(uri);
  const { content, encoding } = decodeTextBytes(bytes);
  return {
    content,
    encoding,
    lineEnding: detectLineEnding(content),
    size: bytes.length,
  };
}

/**
 * 按原文本编码写入 SAF 文件（UTF-8 或带 BOM 的 UTF-16）。
 *
 * @param {string} uri 目标文件 URI。
 * @param {string} content 待写入的文本内容。
 * @returns {Promise<{size: number}>} 写入后的文件大小信息。
 */
export async function writeFileText(uri, content, encoding = 'UTF-8') {
  return writeFileBytes(uri, encodeTextBytes(content ?? '', encoding));
}

/** 将二进制数据写入已获授权的 Android 文档并返回实际文件大小。 */
export async function writeFileBytes(uri, bytes) {
  const data = parseJson(await request('writeFile', uri, bytesToBase64(bytes)));
  if (!data || data.ok === false) {
    throwIfError(data);
    throw new Error(i18n.t('error.safWrite'));
  }
  return { size: data.size };
}

// ---------------------------------------------------------------------
// 修改操作：创建 / 删除 / 重命名
// ---------------------------------------------------------------------

/**
 * 在目标目录下创建一个新文件。
 *
 * @param {string} treeUri 父目录 tree URI。
 * @param {string} displayName 新文件显示名。
 * @param {string | null} [mimeType=null] 新文件 MIME 类型。
 * @returns {Promise<string | null>} 新文件 URI。
 */
export async function createFileUnder(treeUri, displayName, mimeType = null) {
  const data = parseJson(await request('createFile', treeUri, displayName, mimeType));
  throwIfError(data);
  return data?.uri || null;
}

/**
 * 在目标目录下创建一个子目录。
 *
 * @param {string} treeUri 父目录 tree URI。
 * @param {string} displayName 子目录显示名。
 * @returns {Promise<string | null>} 新目录 URI。
 */
export async function createSubdirectory(treeUri, displayName) {
  const data = parseJson(await request('createSubdir', treeUri, displayName));
  throwIfError(data);
  return data?.uri || null;
}

/**
 * 删除给定 URI 对应的文档或目录。
 *
 * @param {string} uri 目标 URI。
 * @returns {Promise<boolean>} 删除成功时返回 `true`。
 */
export async function deleteUri(uri) {
  return getBridge() ? Boolean(await request('deleteUri', uri)) : false;
}

/**
 * 重命名给定 URI 对应的文档或目录。
 *
 * @param {string} uri 目标 URI。
 * @param {string} newName 新名称。
 * @returns {Promise<string | null>} 重命名后的 URI。
 */
export async function renameUriTo(uri, newName) {
  const data = parseJson(await request('renameUri', uri, newName));
  throwIfError(data);
  return data?.uri || null;
}

// ---------------------------------------------------------------------
// 在系统文件管理器中打开
// ---------------------------------------------------------------------

/**
 * 请求系统文件管理器定位并打开指定 URI。
 *
 * @param {string} uri 目标 URI。
 * @returns {Promise<boolean>} 成功拉起系统文件管理器时返回 `true`。
 */
export async function openInFileManager(uri) {
  return Boolean(await request('openInFileManager', uri));
}

/** 请求 Android 使用外部应用打开链接，系统没有接受请求时抛出错误。 */
export async function openExternalOnAndroid(url) {
  if (!await request('openExternal', url)) throw new Error('Could not open the external link');
}

// ---------------------------------------------------------------------
// 从 tree URI 中提取展示名称（用于面包屑与标题）
// ---------------------------------------------------------------------

/**
 * 从 SAF tree/document URI 中提取可展示名称。
 *
 * @param {string} uri 原始 SAF URI。
 * @returns {string} 适合展示在标题、面包屑中的名称。
 */
export function safDisplayName(uri) {
  if (!isSafUri(uri)) return uri;
  try {
    const decoded = decodeURIComponent(uri);
    // Tree URI 形如：
    //   content://com.android.externalstorage.documents/tree/primary%3ADocuments
    //   content://com.android.externalstorage.documents/tree/primary%3ADocuments/document/primary%3ADocuments
    // 可展示名称通常位于最后一个 `:` 之后。
    const treeIdx = decoded.indexOf('/tree/');
    const subject = treeIdx >= 0 ? decoded.slice(treeIdx + 6) : decoded;
    // 如果是子文档 URI，则先取出 document id 对应片段。
    const docIdx = subject.indexOf('/document/');
    const tail = docIdx >= 0 ? subject.slice(docIdx + 10) : subject;
    const colon = tail.lastIndexOf(':');
    const name = colon >= 0 ? tail.slice(colon + 1) : tail;
    return name.split('/').filter(Boolean).at(-1) || tail || uri;
  } catch (_) {
    return uri;
  }
}
