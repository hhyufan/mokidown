import { getFolderIconUrl } from '@utils/folderIcons';

/**
 * 根据文件夹名和展开状态选择内置图标。
 * @param {Object} props 目录信息和显示选项。
 * @param {string} [props.fileName=''] 文件夹名称。
 * @param {boolean} [props.isExpanded=false] 是否展示展开状态。
 * @param {number} [props.size=16] 图片边长，单位为像素。
 * @param {string} [props.className] 图片附加类名。
 * @param {import('react').ReactNode} [props.fallback=null] 没有匹配图标时使用的后备内容。
 * @returns {import('react').ReactNode} 装饰性图片或 fallback。
 */
export default function FolderTypeIcon({
  fileName = '',
  isExpanded = false,
  size = 16,
  className = '',
  fallback = null,
}) {
  const src = getFolderIconUrl(fileName, isExpanded);
  if (!src) return fallback;

  return (
    <img
      src={src}
      width={size}
      height={size}
      className={className}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
