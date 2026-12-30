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
