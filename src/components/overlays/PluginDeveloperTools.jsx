import { useState } from 'react';
import { FileTextOutlined, ImportOutlined, LinkOutlined, StopOutlined } from '@components/ui/icons';
import { Button, Input, Space } from '@components/ui';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { useTranslation } from 'react-i18next';
import ChevronIcon from '@components/ui/ChevronIcon';
import useExtensionStore from '@store/useExtensionStore';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import './service-extensions.scss';

/** 管理插件开发源连接、本地插件包导入和文档入口。连接与导入仅在桌面环境开放。 */
export default function PluginDeveloperTools({ desktop, onOpenDocs }) {
  const { t } = useTranslation();
  const sources = useExtensionStore((state) => state.developmentSources);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('http://127.0.0.1:3141/package');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  const importLocalPackage = async () => {
    setImporting(true);
    setError('');
    try {
      const path = await openFileDialog({
        multiple: false,
        filters: [{ name: 'MokiDown plugin', extensions: ['json'] }],
      });
      if (typeof path === 'string' && path) {
        const content = await readTextFile(path);
        await useExtensionStore.getState().installPackage(content);
        useNotificationStore.getState().notify('success', t('extensions.import'), t('extensions.installed'));
      }
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className={`service-extensions__developer${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="service-extensions__developer-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronIcon className="service-extensions__developer-chevron" expanded={open} />
        <span>{t('extensions.developer')}</span>
      </button>
      <div className="service-extensions__developer-body" inert={open ? undefined : ''}>
        <div className="service-extensions__developer-inner">
          <p>{t('extensions.developerHint')}</p>
          <Space.Compact size="small" className="moki-ui-fill">
            <Input aria-label={t('extensions.developmentUrl')} value={url} onChange={(event) => setUrl(event.target.value)} />
            <Button icon={<LinkOutlined aria-hidden="true" />} disabled={!desktop} loading={busy} onClick={async () => {
              setBusy(true); setError('');
              try { await useExtensionStore.getState().connectDevelopment(url); }
              catch (error) { setError(String(error?.message || error)); }
              finally { setBusy(false); }
            }}>{t('extensions.connectDevelopment')}</Button>
          </Space.Compact>
          {error && <p role="alert">{error}</p>}
          {sources.map((source) => <div className="service-extensions__development-source" key={source.token}>
            <span><strong>{source.id}</strong><small>{source.url}</small>{source.error && <small role="alert">{source.error}</small>}</span>
            <Button size="small" icon={<StopOutlined aria-hidden="true" />} onClick={() => useExtensionStore.getState().disconnectDevelopment(source.id)}>{t('extensions.disconnectDevelopment')}</Button>
          </div>)}
          <Space wrap className="moki-ui-space-before-sm">
            <Button size="small" icon={<ImportOutlined aria-hidden="true" />} disabled={!desktop} loading={importing} onClick={importLocalPackage}>{t('extensions.import')}</Button>
            <Button size="small" icon={<FileTextOutlined aria-hidden="true" />} onClick={() => {
              useEditorStore.getState().openPluginDocs(t('extensions.developerDocs'));
              onOpenDocs?.();
            }}>{t('extensions.developerDocs')}</Button>
          </Space>
        </div>
      </div>
    </section>
  );
}
