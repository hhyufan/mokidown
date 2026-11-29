import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import useEditorStore from '@store/useEditorStore';
import { rasterImageType } from '@utils/imageFileTypes';
import { resolveMarkdownAssetPath } from '@utils/markdownAssets';
import { useFileManager } from './useFileManager';

const browserImage = /^(?:https?:|data:image\/|blob:|asset:|tauri:|\/\/)/i;
const fileImage = /^(?:[a-z]:[\\/]|[\\/]|content:|web:)/i;

export function useOpenImageTab() {
  const { t } = useTranslation();
  const { openFileFromPath } = useFileManager();

  return useCallback(async (address, description, documentPath) => {
    const source = address?.trim();
    if (!source || source.startsWith('#')) return false;
    const external = browserImage.test(source);
    const resolved = !external && documentPath?.startsWith('web://') && !fileImage.test(source)
      ? new URL(source, documentPath).href
      : resolveMarkdownAssetPath(source, documentPath);
    const file = !external && fileImage.test(resolved);
    if (!file && !external && /^[a-z][a-z\d+.-]*:/i.test(resolved)) return false;
    let name = '';
    if (!/^(?:data|blob):/i.test(resolved)) {
      try {
        name = decodeURIComponent(resolved.split(/[?#]/, 1)[0].split(/[\\/]/).at(-1));
      } catch {
        name = '';
      }
    }
    const svg = /\.svg$/i.test(name);
    if (file && (svg || rasterImageType(name))) {
      const opened = await openFileFromPath(resolved, name);
      if (opened && svg) useEditorStore.getState().setViewMode('preview');
      return opened;
    }
    // Browser-managed URLs are rendered by an image element. Keep data URLs
    // out of the tab id and session storage.
    useEditorStore.getState().openImageTab(resolved, name || description?.trim() || t('media.image'), { file });
    return true;
  }, [openFileFromPath, t]);
}
