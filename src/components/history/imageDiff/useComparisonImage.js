import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { rasterImageType } from '@utils/imageFileTypes';
import { readImageFile } from '@utils/tauriApi';
import { watchGitReference } from '@/services/resourceWatch';
import { identical, rememberImageBaseline, watchImageFile } from '@/services/imageFileEvents';

/** 异步解码待比较的图片。 */
async function loadImage(side, external) {
  if (side.file) return side.file;
  const type = rasterImageType(side.path) || 'image/svg+xml';
  if (!side.git) {
    try {
      return await readImageFile(side.path, type);
    } catch (error) {
      if (
        external.gitEdit?.expectedMissing ||
        /os error [23]\)|no such file|not found/i.test(String(error))
      )
        return null;
      throw error;
    }
  }
  const data = await invoke('git_image_blob', {
    directory: external.repository,
    gitPath: external.gitEdit.gitPath,
    path: side.path,
    reference: side.reference,
  });
  if (data == null) return null;
  return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
}

const missing = { missing: true, size: 0 };
const pending = { pending: true };

/** 对比记录只保留版本描述。视图负责解码和回收 URL，暂存区与工作区各自刷新。 */
export function useComparisonImage(external, key, active) {
  const side = external.imageComparison[key];
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!side || !active) {
      setState(null);
      return;
    }
    let version = 0;
    let previous;
    let url;
    /** 释放旧图片并切换当前资源。 */
    const replace = (value) => {
      if (url) URL.revokeObjectURL(url);
      url = value.url;
      previous = value.blob;
      setState({ ...value, side });
    };
    /** 加载选中版本的图片数据。 */
    const load = async (incoming) => {
      const id = ++version;
      let next;
      try {
        const blob = incoming === undefined ? await loadImage(side, external) : incoming;
        if (version !== id) return;
        if (!blob) return replace(missing);
        if (!side.file && !side.git) rememberImageBaseline(side.path, blob);
        if (blob.size > 32 * 1024 * 1024) throw new Error('comparisonTooLarge');
        if (previous && (await identical(previous, blob))) return;
        if (version !== id) return;
        const image = new Image();
        next = URL.createObjectURL(blob);
        image.src = next;
        await image.decode();
        if (version !== id) return;
        const { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height) throw new Error('invalid');
        replace({ image, blob, url: next, width, height, size: blob.size });
        next = null;
      } catch (error) {
        if (version === id)
          replace({
            error: /too-large|comparisonTooLarge/.test(String(error))
              ? 'workspaceDiff.errors.comparisonTooLarge'
              : 'media.imageLoadFailed',
          });
      } finally {
        if (next) URL.revokeObjectURL(next);
      }
    };
    const stop = side.git
      ? watchGitReference(external.repository, side.reference, () => load())
      : !side.file
        ? watchImageFile(side.path, (blob) => load(blob))
        : null;
    void load();
    return () => {
      version++;
      stop?.();
      if (url) URL.revokeObjectURL(url);
    };
  }, [side, external, active]);
  return !side ? missing : state?.side === side ? state : pending;
}
