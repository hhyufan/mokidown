import { useEffect, useState } from 'react';
import { getMaterialIcons, loadMaterialIcons } from '@utils/materialIcons';
import { getFileIconUrl } from '@utils/fileIcons';
import usePluginContributions from '@store/usePluginContributions';
import { matchPluginFileIcon } from '@utils/pluginFileIcons';
import { cn } from '@utils/classNames';
import FolderTypeIcon from './FolderTypeIcon';

const EXTENSION_ALIASES = {
  markdown: 'md',
  mdown: 'md',
  yml: 'yaml',
  htm: 'html',
  jpeg: 'jpg',
  text: 'txt',
};

/**
 * 归一化扩展名，兼容别名与文件名回退推断。
 */
function normalizeExtension(extension = '', fileName = '') {
  const fromExtension = String(extension || '').trim();
  const raw =
    fromExtension ||
    String(fileName || '')
      .split('.')
      .pop() ||
    '';
  const normalized = raw.replace(/^\./, '').toLowerCase();
  return EXTENSION_ALIASES[normalized] || normalized;
}

const COLORS = {
  md: '#519aba', mdx: '#519aba', mgtree: '#3fae7a', js: '#f1e05a', jsx: '#61dafb', ts: '#3178c6',
  tsx: '#61dafb', json: '#cbcb41', html: '#e34c26', css: '#563d7c', scss: '#c6538c',
  yaml: '#cb171e', toml: '#9c4221', rs: '#dea584', py: '#3572a5', java: '#b07219', kt: '#a97bff', kts: '#a97bff', cs: '#178600', txt: '#8b949e',
};

/**
 * 文件类型图标封装。
 *
 * 使用少量本地 SVG 和常用扩展名颜色映射作为无闪烁占位。
 */
function LightweightFallback({
  extension = '',
  fileName = '',
  size = 16,
  className = '',
  isFolder = false,
  isExpanded = false,
  pending = false,
}) {
  const ext = normalizeExtension(extension, fileName);
  if (isFolder) {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
        data-startup-pending={pending ? '' : undefined}>
        <path fill="#c69c5d" d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9l2 2h8.5A1.5 1.5 0 0 1 21 7.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
        {isExpanded && <path fill="#dcb67a" d="M5 9h16.5a1 1 0 0 1 .97 1.25l-2 7.5A1.7 1.7 0 0 1 18.8 19H4.5a1.5 1.5 0 0 1-1.45-1.88l1-7.2A1 1 0 0 1 5 9Z" />}
      </svg>
    );
  }
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      data-startup-pending={pending ? '' : undefined}>
      <path fill={COLORS[ext] || '#8b949e'} d="M6 2h8l4 4v16H6z" opacity=".9" />
      <path fill="rgba(255,255,255,.75)" d="M14 2v5h5z" />
      {size >= 16 && <text x="12" y="17" textAnchor="middle" fontSize="5.2" fontWeight="700" fill="#fff">{ext.slice(0, 3).toUpperCase()}</text>}
    </svg>
  );
}

function MaterialFileTypeIcon(props) {
  const { extension = '', fileName = '', size = 16, className = '', isFolder = false, isExpanded = false } = props;
  const [icons, setIcons] = useState(getMaterialIcons);
  // .mgtree 是本应用自定义的树格式：用图标集里的多色树形图标，而不是通用文档图标。
  const normalizedFileName = String(fileName || '').trim();
  const ext = normalizeExtension(extension, fileName);
  const resolvedFileName = normalizedFileName || (ext ? `file.${ext}` : 'file.txt');
  const tree = !isFolder && ext === 'mgtree';
  const [TreeIcon, setTreeIcon] = useState(() => getMaterialIcons()?.Tree);
  const [treeReady, setTreeReady] = useState(() => Boolean(getMaterialIcons()?.Tree));

  useEffect(() => {
    let active = true;
    loadMaterialIcons().then(
      (module) => { if (active) setIcons(module); },
      () => { if (active) setIcons({}); },
    );
    // 单个图标组件位于包的 ./icons 子路径；根入口不一定导出它们，
    // 所以额外单独取一次树图标（取不到就继续用下面的通用图标，不影响其它扩展名）。
    if (tree) {
      import('react-material-vscode-icons/icons')
        .then((module) => { if (active) setTreeIcon(() => module.Tree); })
        .catch(() => {})
        .finally(() => { if (active) setTreeReady(true); });
    }

    return () => {
      active = false;
    };
  }, [tree]);

  // 树文件优先用多色树形图标；图标模块尚未加载时回落到下面带颜色的占位图。
  const ResolvedTreeIcon = TreeIcon || icons?.Tree;
  if (tree && ResolvedTreeIcon) {
    return <ResolvedTreeIcon width={size} height={size} className={className} aria-hidden="true" />;
  }

  const FullIcon = icons?.FileIcon;
  if (!FullIcon || (tree && !treeReady)) {
    return <LightweightFallback {...props} pending={!icons || (tree && !treeReady)} />;
  }

  return (
    <FullIcon
      fileName={resolvedFileName}
      size={size}
      className={className}
      isFolder={isFolder}
      isExpanded={isExpanded}
    />
  );
}

function FileTypeIcon(props) {
  const pluginFileIcons = usePluginContributions((state) => state.fileIcons);
  if (props.isFolder) {
    return <FolderTypeIcon {...props} fallback={<MaterialFileTypeIcon {...props} />} />;
  }

  const pluginIcon = matchPluginFileIcon(pluginFileIcons, props);
  if (pluginIcon) {
    const size = props.size || 16;
    return (
      <span
        className={cn('moki-plugin-file-icon', props.className)}
        style={{ width: size, height: size }}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: pluginIcon.svg }}
      />
    );
  }

  // 官方完整映射（fileNames + fileExtensions）优先，覆盖第三方包里的裁剪表。
  const iconUrl = getFileIconUrl(props.fileName, props.extension);
  if (iconUrl) {
    const size = props.size || 16;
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
