import { CheckOutlined, CloudDownloadOutlined, CodeOutlined, DeleteOutlined, StopOutlined } from '@components/ui/icons';
import { Button } from '@components/ui/Controls';
import { useTranslation } from 'react-i18next';

/** 开发会话独占同名插件的启停操作，普通卡片只保留跳转到该会话的入口。 */
export default function PluginActions({ enabled, disabled, loading, onInstall, onToggle, onUninstall, onManageDevelopment }) {
  const { t } = useTranslation();
  if (onManageDevelopment) {
    return (
      <Button
        className="plugin-dev__manage"
        size="small"
        icon={<CodeOutlined aria-hidden="true" />}
        onClick={onManageDevelopment}
      >
        {t('extensions.inDevelopment')}
      </Button>
    );
  }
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
