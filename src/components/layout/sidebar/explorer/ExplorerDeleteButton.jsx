import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { deleteIconPath } from '@utils/deleteIconPath';

/** 按文件或目录显示相应的删除入口，滚动期间可省去悬停提示，同时保留无障碍名称。 */
export default function ExplorerDeleteButton({ file, onClick, defer }) {
  const { t } = useTranslation();
  const label = t(file.is_dir ? 'sidebar.explorer.deleteFolder' : 'sidebar.explorer.deleteFile');
  const button = <button type="button" className="file-tree__item-del" aria-label={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d={deleteIconPath} />
      </svg>
    </button>;
  return defer ? button : <Tooltip title={label} placement="top" mouseEnterDelay={0.3}>{button}</Tooltip>;
}
