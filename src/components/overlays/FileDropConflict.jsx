import { useState } from 'react';
import { Button, Input } from '@components/ui';
import { useTranslation } from 'react-i18next';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import AppDialog from './AppDialog';
import './file-drop-conflict.scss';

/** 拖入同名文件时生成保留扩展名的新名称。确认后向 resolve 传入校验过的文件名，跳过时传入 null。 */
export default function FileDropConflict({ source, path, resolve }) {
  const { t } = useTranslation();
  const [name, setName] = useState(() => {
    const original = path.split(/[\\/]/).pop();
    const dot = original.lastIndexOf('.');
    return dot > 0 ? `${original.slice(0, dot)} (2)${original.slice(dot)}` : `${original} (2)`;
  });
  const sourceName = source.split(/[\\/]/).pop();
  const iconName = name.trim() || sourceName;
  const dot = iconName.lastIndexOf('.');
  const extension = dot > 0 ? iconName.slice(dot + 1) : '';
  const valid = name.trim() && !/[\\/:*?"<>|]/.test(name) && !/[. ]$/.test(name)
    && Array.from(name).every((character) => character.charCodeAt(0) >= 32);
  /** 提交重名文件处理选择。 */
  const submit = () => { if (valid) resolve(name.trim()); };
  /** 跳过当前冲突文件。 */
  const skip = () => resolve(null);
  return <AppDialog open title={t('drag.conflictTitle')} width={420}
    rootClassName="file-drop-conflict" onCancel={skip}
    footer={[
      <Button key="skip" onClick={skip}>{t('drag.skip')}</Button>,
      <Button key="keep" type="primary" onClick={submit} disabled={!valid}>{t('drag.keepBoth')}</Button>,
    ]}>
    <p className="file-drop-conflict__hint">{t('drag.conflictDetails')}</p>
    <div className="file-drop-conflict__row">
      <FileTypeIcon fileName={iconName} extension={extension} size={18} />
      <Input className="file-drop-conflict__input" autoFocus value={name} aria-label={t('drag.newName')}
        onChange={(event) => setName(event.target.value)}
        onPressEnter={(event) => { if (!event.nativeEvent.isComposing) submit(); }} />
    </div>
  </AppDialog>;
}
