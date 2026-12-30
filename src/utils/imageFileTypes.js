export const rasterImageTypes = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jfif: 'image/jpeg',
  jpe: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** 仅按文件名末尾的扩展名查找位图 MIME 类型，不支持的扩展名返回 null。 */
export function rasterImageType(fileName) {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  return Object.hasOwn(rasterImageTypes, ext) ? rasterImageTypes[ext] : null;
}

/** 识别图片数据地址，或去掉查询参数和片段后带有 SVG 或受支持位图后缀的地址。 */
export function isImageAddress(address) {
  if (!address) return false;
  if (/^data:image\//i.test(address)) return true;
  const path = address.split(/[?#]/, 1)[0];
  return /\.svg$/i.test(path) || Boolean(rasterImageType(path));
}

// 只允许覆盖能保持原格式的静态图片。PNG 的动画控制块一定在第一块 IDAT 之前。
/** 判断当前图片格式是否支持原图写回。 */
export function writableImageType(type, bytes) {
  const header = bytes.subarray(0, 21);
  /** 从图像文件头取出指定位置的格式标识。 */
  const tag = (start, length) => String.fromCharCode(...header.slice(start, start + length));
  if (type === 'image/jpeg' && header[0] === 255 && header[1] === 216) return type;
  if (type === 'image/bmp' && tag(0, 2) === 'BM') return type;
  if (type === 'image/webp') {
    if (tag(0, 4) !== 'RIFF' || tag(8, 4) !== 'WEBP') return null;
    return tag(12, 4) === 'VP8X' && (header[20] & 2) !== 0 ? null : type;
  }
  if (type === 'image/png' && tag(1, 3) === 'PNG') {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let pos = 8; pos + 12 <= data.byteLength;) {
      const chunk = data.getUint32(pos + 4);
      if (chunk === 0x6163544c) return null; // acTL
      if (chunk === 0x49444154) return type; // IDAT
      pos += 12 + data.getUint32(pos);
    }
  }
  return null;
}
