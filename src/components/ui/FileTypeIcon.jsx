import { layout } from './layout';
import MaterialFileTypeIcon from './MaterialFileTypeIcon';
import { getFileIconUrl } from '@utils/fileIcons';
import usePluginContributions from '@store/usePluginContributions';
import { matchPluginFileIcon } from '@utils/pluginFileIcons';
import { cn } from '@utils/classNames';
import FolderTypeIcon from './FolderTypeIcon';

/**
 * 显示资源管理器中的文件或目录图标。文件优先匹配插件贡献，再查内置映射和按需加载的图标库。
 * 目录使用独立的图标映射。图标只负责装饰，名称由相邻文字提供。
 * @param {Object} props 文件信息与图标选项。
 * @param {string} [props.fileName] 文件或文件夹名称，用于精确匹配及推断后缀。
 * @param {string} [props.filePath] 供插件路径规则匹配的完整路径。
 * @param {string} [props.extension] 显式文件扩展名，允许带前导点。
 * @param {boolean} [props.isFolder=false] 使用文件夹图标。
 * @param {boolean} [props.isExpanded=false] 文件夹展开状态。
 * @param {number} [props.size=16] 图标像素边长。
 * @param {boolean} [props.monochrome=false] 以当前文字颜色绘制内置文件图标轮廓。
 * @param {string} [props.className] 图标附加类名。
 * @returns {JSX.Element} 文件或目录图标，订阅插件图标注册表的变化。
 */
function FileTypeIcon(props) {
  const pluginFileIcons = usePluginContributions((state) => state.fileIcons);
  if (props.isFolder) {
    return <FolderTypeIcon {...props} fallback={<MaterialFileTypeIcon {...props} />} />;
  }

  const pluginIcon = matchPluginFileIcon(pluginFileIcons, props);
  if (pluginIcon && !props.monochrome) {
    const size = props.size || 16;
    return (
      <span
        className={cn('moki-plugin-file-icon', props.className)}
        {...layout.size(size)}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: pluginIcon.svg }}
      />
    );
  }

  // 官方完整映射（fileNames + fileExtensions）优先，覆盖第三方包里的裁剪表。
  const iconUrl = getFileIconUrl(props.fileName, props.extension);
  if (iconUrl) {
    const size = props.size || 16;
    if (props.monochrome) {
      return (
        <span className={props.className} aria-hidden="true" {...layout.iconMask(iconUrl, size)} />
      );
    }
    return (
      <img
        src={iconUrl}
        width={size}
        height={size}
        className={props.className}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    );
  }

  return <MaterialFileTypeIcon {...props} />;
}

export default FileTypeIcon;
