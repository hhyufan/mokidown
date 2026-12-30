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
    /** 为目标路径构建上下文菜单。 */
    onPathMenu(event, path, extraItems = []) {
      if (!path) return;
      openMenu(
        event,
        [
          {
            key: 'reveal',
            label: t('sidebar.explorer.openInExplorer'),
            disabled: isAndroidRuntime() || isSafUri(path) || isWebDemo(),
            /** 在系统文件管理器中定位目标。 */
            run: () => showInExplorer(path),
          },
          {
            key: 'copyPath',
            label: t('editor.menu.copyPath'),
            /** 复制目标完整路径。 */
            run: () => navigator.clipboard.writeText(path),
          },
          ...extraItems,
        ],
        'path',
      );
    },
  };
}
