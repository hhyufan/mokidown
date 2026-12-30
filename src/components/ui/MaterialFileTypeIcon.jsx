/** @file 按扩展名显示预设图标，供安装演示和未命中文件名映射的编辑器行复用。 */
import { useEffect, useState } from 'react';
import { getMaterialIcons, loadMaterialIcons } from '@utils/materialIcons';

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
  md: '#519aba',
  mdx: '#519aba',
  mgtree: '#3fae7a',
  js: '#f1e05a',
  jsx: '#61dafb',
  ts: '#3178c6',
  tsx: '#61dafb',
  json: '#cbcb41',
  html: '#e34c26',
  css: '#563d7c',
  scss: '#c6538c',
  yaml: '#cb171e',
  toml: '#9c4221',
  rs: '#dea584',
  py: '#3572a5',
  java: '#b07219',
  kt: '#a97bff',
  kts: '#a97bff',
  cs: '#178600',
  txt: '#8b949e',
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
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        data-startup-pending={pending ? '' : undefined}
      >
        <path
          fill="#c69c5d"
          d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9l2 2h8.5A1.5 1.5 0 0 1 21 7.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"
        />
        {isExpanded && (
          <path
            fill="#dcb67a"
            d="M5 9h16.5a1 1 0 0 1 .97 1.25l-2 7.5A1.7 1.7 0 0 1 18.8 19H4.5a1.5 1.5 0 0 1-1.45-1.88l1-7.2A1 1 0 0 1 5 9Z"
          />
        )}
      </svg>
    );
  }
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-startup-pending={pending ? '' : undefined}
    >
      <path fill={COLORS[ext] || '#8b949e'} d="M6 2h8l4 4v16H6z" opacity=".9" />
      <path fill="rgba(255,255,255,.75)" d="M14 2v5h5z" />
      {size >= 16 && (
        <text x="12" y="17" textAnchor="middle" fontSize="5.2" fontWeight="700" fill="#fff">
          {ext.slice(0, 3).toUpperCase()}
        </text>
      )}
    </svg>
  );
}

/** 按需加载图标库，加载期间或失败时用本地 SVG 占位。卸载后忽略异步结果。 */
export default function MaterialFileTypeIcon(props) {
  const {
    extension = '',
    fileName = '',
    size = 16,
    className = '',
    isFolder = false,
    isExpanded = false,
  } = props;
  const [icons, setIcons] = useState(getMaterialIcons);
  const normalizedFileName = String(fileName || '').trim();
  const ext = normalizeExtension(extension, fileName);
  const resolvedFileName = normalizedFileName || (ext ? `file.${ext}` : 'file.txt');
  const tree = !isFolder && ext === 'mgtree';

  useEffect(() => {
    if (tree) return undefined;
    let active = true;
    loadMaterialIcons().then(
      (module) => {
        if (active) setIcons(module);
      },
      () => {
        if (active) setIcons({});
      },
    );
    return () => {
      active = false;
    };
  }, [tree]);

  // 侧栏会提前挂载隐藏的知识树标签。直接使用 material-icon-theme/icons/tree.svg
  // 的路径，与原组件保持相同的 DOM 和主题着色，避免为了一个图标加载完整映射。
  if (tree) {
    return (
      <svg
        width={size}
        height={size}
        className="@Tree"
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 32 32"
      >
        <path
          fill="#7cb342"
          d="M4 4h10v6H4zm16 10h10v6H20zm0 8h10v6H20zm-4-4v-2h-6v-4H8v14h8v-2h-6v-6z"
        />
      </svg>
    );
  }

  const FullIcon = icons?.FileIcon;
  if (!FullIcon) {
    return <LightweightFallback {...props} pending={!icons} />;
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
