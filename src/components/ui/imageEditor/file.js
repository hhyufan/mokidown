import { imageSession } from '@/services/imageTabSessions';
import { withFileOperation } from '@/services/localFileGuard';
import { identical, notifyImageWritten } from '@/services/imageFileEvents';
import { rasterImageType, writableImageType } from '@utils/imageFileTypes';
import { readImageFile, writeImageFile } from '@utils/tauriApi';
import { canvasToImageBlob } from '@utils/imageExport';
import { newDocument } from './geometry';
import { renderDocument } from './paint';

export async function openImageSession(
  { id, path, name, imageSource, imageSourceIsFile },
  incoming,
) {
  const filePath = path || (imageSourceIsFile ? imageSource : null);
  const previous = imageSession(id);
  if (previous?.dirty || previous?.writing) {
    previous.path = filePath;
    return previous;
  }
  const mime = rasterImageType(filePath) || rasterImageType(name);
  const blob = incoming ?? (filePath ? await readImageFile(filePath, mime) : null);
  if (
    previous &&
    previous.path === filePath &&
    (!blob || (await identical(blob, previous.baseline)))
  )
    return previous;
  const header = blob?.type === 'image/png' ? blob : blob?.slice(0, 21);
  const type = header
    ? writableImageType(blob.type, new Uint8Array(await header.arrayBuffer()))
    : null;
  return { id, path: filePath, blob, baseline: blob, type };
}

export async function overwriteImage(file, canvas) {
  const { path, type } = file;
  if (!path || !type || (rasterImageType(path) && rasterImageType(path) !== type))
    throw new Error('Unsupported image');
  const blob = await canvasToImageBlob(canvas, file.type);
  if (blob.size > 32 * 1024 * 1024) throw new Error('Image too large to reopen');
  return withFileOperation(path, async () => {
    const disk = await readImageFile(path, type);
    if (!(await identical(disk, file.baseline)) || file.path !== path) return false;
    await writeImageFile(path, blob);
    file.baseline = blob;
    notifyImageWritten(path, blob);
    return true;
  });
}

/** 预览模式也可直接保存旋转和翻转，保持图片的原始像素尺寸。 */
export async function overwriteTransformedImage(file, image, transform) {
  const canvas = document.createElement('canvas');
  try {
    const doc = newDocument(image.naturalWidth, image.naturalHeight, transform.rotate);
    renderDocument(canvas, image, transform, doc);
    return await overwriteImage(file, canvas);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
