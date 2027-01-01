import { useLayoutEffect, useRef } from 'react';
import {
  CopyOutlined, DeleteOutlined, EditOutlined, ExportOutlined, FileAddOutlined, FolderOpenOutlined,
  ImportOutlined, InfoCircleOutlined, LinkOutlined, ReloadOutlined, SwapOutlined,
} from '@components/ui/icons';
import { layout } from '@components/ui/layout';
import { parentDirectory } from '@utils/explorerPaths';
import { PickerIcon } from './PickerIcons';

const icons = { copyFiles: CopyOutlined, cut: SwapOutlined, paste: ImportOutlined, remove: DeleteOutlined,
  rename: EditOutlined, reveal: ExportOutlined, properties: InfoCircleOutlined, open: FolderOpenOutlined,
  copy: LinkOutlined, newFile: FileAddOutlined, refresh: ReloadOutlined };
const keys = { newFolder: 'Ctrl+Shift+N', copyFiles: 'Ctrl+C', cut: 'Ctrl+X', paste: 'Ctrl+V', remove: 'Del',
  rename: 'F2', refresh: 'F5', open: 'Enter', properties: 'Alt+Enter', selectAll: 'Ctrl+A' };

/** 右键菜单约束在对话框可见区，支持方向键、Enter、Esc 和键盘菜单键。 */
export default function PickerMenu({ context, picker, pickerText, onClose, tiles, setTiles, sortBy }) {
  const root = useRef(null);
  const { files, x, y } = context;
  const single = files.length === 1;
  const { directory, multiple, accept, action, selectAll, navigate } = picker;
  const canModify = directory && !context.place;
  useLayoutEffect(() => {
    const el = root.current;
    const bounds = el.parentElement.getBoundingClientRect();
    el.style.left = Math.max(3, Math.min(x, bounds.width - el.offsetWidth - 6)) + 'px';
    el.style.top = Math.max(3, Math.min(y, bounds.height - el.offsetHeight - 6)) + 'px';
    el.querySelector('button')?.focus({ preventScroll: true });
  }, [x, y]);
  /** 添加可执行的菜单项，按操作对象分组。 */
  function item(type, run = () => action(type, files)) {
    const Icon = icons[type];
    return <button type="button" role="menuitem" aria-label={pickerText(type)} onClick={() => { onClose(); run(); }}>
      {Icon ? <Icon aria-hidden="true" /> : <PickerIcon name={['icons', 'newFolder', 'thumbnails'].includes(type) ? type : 'details'} />}
      {pickerText(type)}<small>{keys[type]}</small>
    </button>;
  }
  return <div className="wp-context wp-dropdown" ref={root} role="menu" aria-label={pickerText('context')}
    {...layout.position(x, y)} onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const buttons = Array.from(root.current.querySelectorAll('button'));
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      buttons[(buttons.indexOf(document.activeElement) + delta + buttons.length) % buttons.length].focus();
    }}>
    {files.length ? <>
      {item('open', () => accept(files[0]))}
      {canModify && <>{item('cut')}{item('copyFiles')}</>}
      {item('copy')}
      {canModify && single && item('rename')}
      {canModify && item('remove')}
      {picker.listing.recursive && single && item('containing', () => navigate(parentDirectory(files[0].path)))}
      <hr />
      {single && item('reveal')}
      {single && item('properties')}
    </> : <>
      {directory && <>{item('newFolder')}{item('newFile')}{item('paste')}<hr /></>}
      {item('refresh', picker.refresh)}
      {item(tiles ? 'details' : 'icons', () => setTiles(tiles ? false : 'icons'))}
      {tiles !== 'thumbnails' && item('thumbnails', () => setTiles('thumbnails'))}
      {item('byName', () => sortBy('name'))}
      {item('byTime', () => sortBy('modified'))}
      {multiple && item('selectAll', () => selectAll())}
      {directory && <><hr />{item('copy')}{item('reveal')}</>}
    </>}
    {(directory || files.length > 0) && <><hr />{item('more')}</>}
  </div>;
}
