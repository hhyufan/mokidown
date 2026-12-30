import { useTranslation } from 'react-i18next';
import { useEditorContextMenu } from './useEditorContextMenu';
import { isSafUri, showInExplorer } from '@utils/tauriApi';
import { isAndroidRuntime } from '@utils/platform';
import { isWebDemo } from '@utils/webDemo';

/** 为文件路径生成复制、系统定位及调用方追加的菜单操作。在不支持系统定位的平台禁用对应项。 */
export default function usePathContextMenu(resetKey) {
  const { t } = useTranslation();
  const { menu, openMenu, closeMenu } = useEditorContextMenu(resetKey);
  return {
    menu, closeMenu,
    onPathMenu(event, path, extraItems = []) {
      if (!path) return;
      openMenu(event, [
        { key: 'reveal', label: t('sidebar.explorer.openInExplorer'),
          disabled: isAndroidRuntime() || isSafUri(path) || isWebDemo(), run: () => showInExplorer(path) },
        { key: 'copyPath', label: t('editor.menu.copyPath'), run: () => navigator.clipboard.writeText(path) },
        ...extraItems,
      ], 'path');
    },
  };
}
