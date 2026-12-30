import FileTypeIcon from '@components/ui/FileTypeIcon';
import { matchPluginFileIcon } from '@utils/pluginFileIcons';
import { getFolderIconUrl } from '@utils/folderIcons';
import { getFileIconUrl } from '@utils/fileIcons';
import usePluginContributions from '@store/usePluginContributions';
import folderDefault from '../../../../assets/file-icons/folder-default.svg?url';
import folderOpen from '../../../../assets/file-icons/folder-default-open.svg?url';
import fileDefault from '../../../../assets/file-icons/file-default.svg?url';

/** 滚动期间使用轻量图标，保留插件定义的文件图标、目录颜色和展开状态。 */
export default function ExplorerEntryIcon({ file, expanded = false, defer = false }) {
  if (!defer) return <FileTypeIcon fileName={file.name} filePath={file.path} isFolder={file.is_dir} isExpanded={expanded} />;
  if (!file.is_dir) {
    const pluginIcon = matchPluginFileIcon(usePluginContributions.getState().fileIcons, { fileName: file.name, filePath: file.path });
    if (pluginIcon) {
      return <span className="moki-plugin-file-icon moki-ui-icon-size"  aria-hidden="true" dangerouslySetInnerHTML={{ __html: pluginIcon.svg }} />;
    }
  }
  const url = file.is_dir ? getFolderIconUrl(file.name, expanded) : getFileIconUrl(file.name);
  return <img src={url || (file.is_dir ? expanded ? folderOpen : folderDefault : fileDefault)} width={16} height={16} alt="" aria-hidden="true" draggable={false} />;
}
