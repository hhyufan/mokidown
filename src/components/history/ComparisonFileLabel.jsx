import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import './comparison-file.scss';

/** 用各侧的实际文件名和路径匹配标签页同款图标，在窄栏内优先显示扩展名。 */
export default function ComparisonFileLabel({ file, className }) {
  const { t } = useTranslation();
  const { name = '', parent, path, relation } = file;
  return (
    <>
      <FileTypeIcon className="comparison-file__icon" fileName={name} filePath={path} size={16} />
      <Tooltip title={path || name} placement="top">
        <span className={`comparison-file__name ${className}`}>
          {parent && <span className="comparison-file__parent">{parent}</span>}
          <span className="comparison-file__basename"><bdi>{name}</bdi></span>
        </span>
      </Tooltip>
      {relation && <span className="comparison-file__relation">{t(relation)}</span>}
    </>
  );
}
