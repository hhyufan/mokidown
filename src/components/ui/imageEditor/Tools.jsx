import { useTranslation } from 'react-i18next';
import { Tooltip } from '../Popups';

const tools = ['crop', 'shape', 'arrow', 'brush', 'text', 'mosaic'];
const paths = {
  crop: 'M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14',
  shape:
    'M14 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3M21.5 15.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  arrow: 'M4 20 20 4M7 4h13v13',
  doubleArrow: 'M4 20 20 4M10 4h10v10M4 10v10h10',
  brush: 'm3 17 13-13a2.8 2.8 0 0 1 4 4L7 21l-5 1zM13 7l4 4M11 21h10',
  text: 'M3 21 11 3h2l8 18M6.5 14h11',
  undo: 'M8 4 2.5 9.5 8 15M3 9.5h11a6 6 0 1 1 0 12H9',
  redo: 'm16 4 5.5 5.5L16 15m5-5.5H10a6 6 0 1 0 0 12h5',
  rect: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z',
  ellipse: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  line: 'M4 20 20 4',
  outline: 'M5 5h14v14H5z',
  bold: 'M6 3h7a4.5 4.5 0 0 1 0 9H6zm0 9h9a4.5 4.5 0 0 1 0 9H6z',
  copy: 'M7 16H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2M10 8.5h9.5a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H10a1.5 1.5 0 0 1-1.5-1.5V10A1.5 1.5 0 0 1 10 8.5Z',
  overwrite: 'M4 3h12l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a1 1 0 0 1 1-1ZM7 3v6h9V3M7 21v-8h10v8',
  save: 'M12 2v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  confirm: 'm4 12 5 5L20 6',
  cancel: 'm5 5 14 14M5 19 19 5',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3',
  fit: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5M8 9h8v6H8z',
  zoomOut: 'M5 12h14',
  zoomIn: 'M5 12h14M12 5v14',
  back: 'M10 5l-7 7 7 7M3 12h18',
  remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  backdrop: 'm4 11 8-8 8 8-8 8H9l-5-5Zm3-9 6 6M3 22h18M20 15v3',
};

/** 按工具名称绘制使用当前文字颜色的矢量图标。 */
export function ToolIcon({ name }) {
  return (
    <svg
      aria-hidden="true"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'bold' ? 2.8 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === 'mosaic' ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="4" />
          <path fill="currentColor" stroke="none" d="M3 12V7q0-4 4-4h5v9zm9 0h9v5q0 4-4 4h-5z" />
        </>
      ) : name === 'fill' ? (
        <rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" />
      ) : (
        <path d={paths[name]} />
      )}
    </svg>
  );
}

/** 为图片工具按钮提供本地化提示、无障碍名称及选中状态。 */
export function ToolButton({ name, label, active, ...props }) {
  const { t } = useTranslation();
  const title = label || t('imageEditor.' + name);
  return (
    <Tooltip title={title} mouseEnterDelay={0.35}>
      <button
        type="button"
        className="image-tools__button"
        data-tool={name}
        aria-label={title}
        aria-pressed={active}
        {...props}
      >
        <ToolIcon name={name} />
      </button>
    </Tooltip>
  );
}

/** 按裁剪、标注到马赛克的顺序渲染工具组，向工作区报告工具切换。 */
export function ToolStrip({ tool, select, disabled }) {
  const { t } = useTranslation();
  return (
    <div className="image-tools__group" role="group" aria-label={t('imageEditor.title')}>
      {tools.map((name) => (
        <ToolButton
          key={name}
          name={name}
          active={name === tool}
          disabled={disabled}
          onClick={() => select(name)}
        />
      ))}
    </div>
  );
}
