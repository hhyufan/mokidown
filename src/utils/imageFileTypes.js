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

export function rasterImageType(fileName) {
  const ext = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  return Object.hasOwn(rasterImageTypes, ext) ? rasterImageTypes[ext] : null;
}

export function isImageAddress(address) {
  if (!address) return false;
  if (/^data:image\//i.test(address)) return true;
  const path = address.split(/[?#]/, 1)[0];
  return /\.svg$/i.test(path) || Boolean(rasterImageType(path));
}
