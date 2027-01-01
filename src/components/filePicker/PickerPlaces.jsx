import { Tooltip } from '@components/ui/Popups';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import ChevronIcon from '@components/ui/ChevronIcon';
import { explorerPathKey } from '@utils/explorerPaths';
import { PickerIcon } from './PickerIcons';

/** 左侧文件夹树按需读取展开层，不因仅展开节点而改变右侧列表或浏览历史。 */
function Branch({ picker, pickerText, path, label, icon, pinned, onContextMenu }) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState(null);
  const { directory, hidden, navigate } = picker;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    invoke('picker_list', { directory: path, hidden, query: '' }).then(({ entries }) => {
      if (alive) setChildren(entries.filter((file) => file.is_dir).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    }).catch(() => { if (alive) setChildren([]); });
    return () => { alive = false; };
  }, [path, hidden, open, directory]);
  return <>
    <div className="wp-branch" onContextMenu={(e) => onContextMenu(e, { name: label, path, is_dir: true })}>
      <button type="button" className="wp-branch-arrow" aria-expanded={open} aria-label={label}
        onClick={() => setOpen(!open)}><ChevronIcon className="wp-chevron" /></button>
      <Tooltip title={path}><button type="button" className="wp-place"
        aria-current={explorerPathKey(directory) === explorerPathKey(path) ? 'location' : undefined}
        onClick={() => navigate(path)}>
        <PickerIcon name={icon} /><span>{label}</span>
      </button></Tooltip>
      {pinned && <Tooltip title={pickerText('pinned')}><span className="wp-pin"><PickerIcon name="pin" /></span></Tooltip>}
    </div>
    {open && <div className="wp-subtree">
      {children === null ? <small>{pickerText('loading')}</small> : !children.length ? <small>{pickerText('empty')}</small> :
        children.map((child) => <Branch key={child.path} {...{ picker, pickerText, onContextMenu }} path={child.path}
          label={child.name} icon="workspace" />)}
    </div>}
  </>;
}

/** 快速访问、用户固定目录和此电脑共用一棵懒加载目录树。 */
export default function PickerPlaces({ picker, pickerText, onContextMenu }) {
  const [open, setOpen] = useState(true);
  const [system, setSystem] = useState(null);
  const { locations, directory, navigate, revision } = picker;
  useEffect(() => {
    let serial = 0;
    /** 每次打开、手动刷新或从资源管理器返回时同步，保持系统顺序，不写入固定状态。 */
    async function sync() {
      const ticket = ++serial;
      try {
        const places = await invoke('picker_quick_access');
        if (ticket === serial && Array.isArray(places)) setSystem(places);
      } catch { /* Shell 不可用时保留上次结果或已知文件夹。 */ }
    }
    void sync();
    window.addEventListener('focus', sync);
    return () => { serial++; window.removeEventListener('focus', sync); };
  }, [revision]);
  const common = { picker, pickerText, onContextMenu };
  const known = new Map(locations.folders.map(([key, path]) => [explorerPathKey(path), key]));
  const locationsOnly = locations.folders.filter(([key]) => key === 'home' || key === 'workspace');
  const defaults = locations.folders.filter(([key]) => key !== 'home' && key !== 'workspace');
  const places = system ?? defaults.map(([key, path]) => ({ name: pickerText(key), path, pinned: false }));
  return <aside>
    {locationsOnly.map(([key, path]) => <Branch key={key} {...common} path={path} label={pickerText(key)} icon={key} />)}
    {places.length > 0 && <div className="wp-quick-access" role="group" aria-label={pickerText('quickAccess')}>
      {places.map(({ name, path, pinned }) => {
        const key = known.get(explorerPathKey(path));
        return <Branch key={path} {...common} path={path} pinned={pinned} label={name} icon={key || 'workspace'} />;
      })}
    </div>}
    <div className="wp-computer">
      <button type="button" aria-label={pickerText('computer')} aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronIcon className="wp-chevron" />
      </button>
      <button type="button" className="wp-place" aria-current={!directory ? 'location' : undefined} onClick={() => navigate('')}>
        <PickerIcon name="computer" /><span>{pickerText('computer')}</span>
      </button>
    </div>
    {open && locations.drives.map((path) => <Branch key={path} {...common} path={path}
      label={pickerText('drive') + ' (' + path.slice(0, 2) + ')'} icon="drive" />)}
  </aside>;
}
