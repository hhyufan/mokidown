// 浏览器、Android SAF 和文件头检测共用此策略。桌面端在 text_file.rs 中执行相同检查后再返回内容。
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
export const HEAD_BYTES = 8 * 1024;

/** 文本文件读取错误。kind 用于区分不可读、体积超限、二进制内容和编码错误。 */
export class TextFileError extends Error {
  /** 将失败类别保存在 kind 中，供调用方选择提示。未传入具体错误说明时以类别作为消息。 */
  constructor(kind, message = kind) {
    super(message);
    this.name = 'TextFileError';
    this.kind = kind;
  }
}

const utf8Bom = [0xef, 0xbb, 0xbf];

/**
 * 按字节序标记识别 UTF-16 大小端与带标记的 UTF-8，其余按 UTF-8 严格解码。
 * 拒绝超限、无效编码和疑似二进制的内容。partial 只用于文件头采样，允许末尾字符不完整。
 */
export function decodeTextBytes(bytes, { partial = false } = {}) {
  if (bytes == null) throw new TextFileError('unreadable');
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (data.byteLength > MAX_TEXT_BYTES) throw new TextFileError('too-large');
  if ((data[0] === 0xff && data[1] === 0xfe && data[2] === 0 && data[3] === 0)
    || (data[0] === 0 && data[1] === 0 && data[2] === 0xfe && data[3] === 0xff)) {
    throw new TextFileError('invalid-encoding');
  }
  const hasUtf8Bom = utf8Bom.every((byte, index) => data[index] === byte);
  const encoding = data[0] === 0xff && data[1] === 0xfe ? 'UTF-16LE'
    : data[0] === 0xfe && data[1] === 0xff ? 'UTF-16BE' : 'UTF-8';
  if (encoding === 'UTF-8' && data.includes(0)) throw new TextFileError('binary');
  let content;
  try {
    // 文件头可能恰好截在多字节字符中间，完整读取时则必须拒绝残缺字符。
    content = new TextDecoder(encoding, { fatal: true }).decode(data, { stream: partial });
  } catch {
    throw new TextFileError('invalid-encoding');
  }
  // 大文件逐字符迭代会创建大量单字符字符串。直接读取码元，保持与 Rust 按码点计数一致。
  // 上一步已严格解码，每个低代理项都属于一个有效的代理对。
  let controls = 0;
  let length = content.length;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code > 127) {
      if (code >= 0xdc00 && code <= 0xdfff) length--;
      continue;
    }
    if (code === 0) throw new TextFileError('binary');
    if (code < 9 || (code > 13 && code < 32) || code === 127) controls++;
  }
  if (length && controls / length > .3) throw new TextFileError('binary');
  return { content, encoding: hasUtf8Bom ? 'UTF-8-BOM' : encoding };
}

/** 按指定编码生成写盘字节。UTF-16 保留字节序标记，UTF-8 仅在显式指定 UTF-8-BOM 时添加标记。 */
export function encodeTextBytes(content, encoding = 'UTF-8') {
  if (/^UTF-8-BOM$/i.test(encoding)) {
    const body = new TextEncoder().encode(content);
    const bytes = new Uint8Array(utf8Bom.length + body.length);
    bytes.set(utf8Bom);
    bytes.set(body, utf8Bom.length);
    return bytes;
  }
  if (!/^UTF-16(?:LE|BE)$/i.test(encoding)) return new TextEncoder().encode(content);
  const littleEndian = encoding.toUpperCase() === 'UTF-16LE';
  const bytes = new Uint8Array(2 + content.length * 2), view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, littleEndian);
  for (let index = 0; index < content.length; index++) view.setUint16(2 + index * 2, content.charCodeAt(index), littleEndian);
  return bytes;
}
