import { CheckOutlined, CloudDownloadOutlined, DeleteOutlined, StopOutlined } from '@components/ui/icons';
import { Button } from '@components/ui';
import { useTranslation } from 'react-i18next';

/** 按调用方提供的回调显示安装、启停和卸载操作。切换时向 onToggle 传递目标启用状态。 */
export default function PluginActions({ enabled, disabled, loading, onInstall, onToggle, onUninstall }) {
  const { t } = useTranslation();
  return (
    <>
      {onInstall && (
        <Button size="small" icon={<CloudDownloadOutlined aria-hidden="true" />} disabled={disabled} onClick={onInstall}>
          {t('extensions.install')}
        </Button>
      )}
      {onToggle && (
        <Button
          size="small"
          icon={enabled ? <StopOutlined aria-hidden="true" /> : <CheckOutlined aria-hidden="true" />}
          disabled={disabled}
          loading={loading}
          onClick={() => onToggle(!enabled)}
        >
          {t(enabled ? 'languageServices.disable' : 'languageServices.enable')}
        </Button>
      )}
      {onUninstall && (
        <Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />} disabled={disabled} onClick={onUninstall}>
          {t('languageServices.uninstall')}
        </Button>
      )}
    </>
  );
}
