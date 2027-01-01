import { Tooltip } from '@components/ui/Popups';
import { CloseOutlined, ReloadOutlined, SearchOutlined } from '@components/ui/icons';
import ChevronIcon from '@components/ui/ChevronIcon';

const icons = { close: CloseOutlined, refresh: ReloadOutlined, search: SearchOutlined };
const paths = {
  computer: 'M3 4h18v13H3zM9 20h6m-3-3v3',
  home: 'M3 11l9-8 9 8v9h-7v-6h-4v6H3z',
  desktop: 'M3 4h18v14H3zM8 21h8M3 14h18',
  downloads: 'M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3',
  documents: 'M5 3h10l4 4v14H5zM9 11h6m-6 4h6M14 3v5h5',
  music: 'M9 17V6l11-3v12M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0m11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  pictures: 'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.5',
  videos: 'M3 5h18v14H3zM10 9l5 3-5 3z',
  drive: 'M3 13l2-8h14l2 8v6H3zM3 13h18m-4 3h.2',
  workspace: 'M3 6h7l2 2h9v12H3zM6 12h12',
  newFolder: 'M3 6h7l2 2h9v12H3zM12 11v6m-3-3h6',
  details: 'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12',
  icons: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  thumbnails: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zm-2 14 5-5 3 3 5-6 5 6M9 8h.2',
  preview: 'M3 4h18v16H3zM14 4v16',
  pin: 'M10 4h8v2l-1 1v6l3 3H8l3-3V7l-1-1zM14 16v5',
};

/** 复用应用导航图标，系统位置按同一线宽绘制。 */
export function PickerIcon({ name }) {
  if (['back', 'forward', 'down', 'up'].includes(name)) return <ChevronIcon className={'wp-chevron wp-' + name} />;
  const Icon = icons[name];
  if (Icon) return <Icon />;
  return <svg className={'wp-icon wp-icon-' + name} viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

/** 工具栏图标按钮的悬停提示和读屏名称始终一致。 */
export function IconButton({ label, icon, ...props }) {
  return <Tooltip title={label}><button type="button" className="wp-action" aria-label={label} {...props}><PickerIcon name={icon} /></button></Tooltip>;
}
