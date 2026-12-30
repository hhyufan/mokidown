import { useId, useState } from 'react';
import {
  ApiOutlined,
  CodeOutlined,
  DisconnectOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  ImportOutlined,
  InfoCircleOutlined,
  LinkOutlined,
} from '@components/ui/icons';
import { Button, Input, Tooltip } from '@components/ui';
import { open as openFileDialog } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { Trans, useTranslation } from 'react-i18next';
import ChevronIcon from '@components/ui/ChevronIcon';
import useExtensionStore from '@store/useExtensionStore';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import './service-extensions.scss';

/** 管理插件开发源连接、本地插件包导入和文档入口。连接与导入仅在桌面环境开放。 */
export default function PluginDeveloperTools({ desktop, onOpenDocs }) {
  const { t } = useTranslation();
  const sources = useExtensionStore((state) => state.developmentSources);
  const installed = useExtensionStore((state) => state.installed);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('http://127.0.0.1:3141/package');
  const [error, setError] = useState('');
  const [importError, setImportError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  /** 选择并导入本地插件包。 */
  const importLocalPackage = async () => {
    setImporting(true);
    setImportError('');
    try {
      const path = await openFileDialog({
        multiple: false,
        filters: [{ name: 'MokiDown plugin', extensions: ['json'] }],
      });
      if (typeof path === 'string' && path) {
        const content = await readTextFile(path);
        await useExtensionStore.getState().installPackage(content);
        useNotificationStore
          .getState()
          .notify('success', t('extensions.import'), t('extensions.installed'));
      }
    } catch (err) {
      setImportError(String(err?.message || err));
    } finally {
      setImporting(false);
    }
  };

  /** 连接本机开发服务。 */
  const connect = async (event) => {
    event.preventDefault();
    if (!desktop || busy || !url.trim()) return;
    setBusy(true);
    setError('');
    try {
      await useExtensionStore.getState().connectDevelopment(url.trim());
    } catch (err) {
      setError(String(err?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const sessions = sources.map((source) => {
    const paused = installed.find((item) => item.package.id === source.id)?.enabled === false;
    const state = paused ? 'paused' : source.error ? 'failed' : 'connected';
    return { source, state };
  });
  const active = sessions.filter(({ state }) => state === 'connected').length;
  let status = sessions.length ? 'paused' : 'idle';
  if (active) status = 'connected';
  if (error || sessions.some(({ state }) => state === 'failed')) status = 'failed';
  if (busy) status = 'connecting';

  return (
    <section className={`service-extensions__developer${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="service-extensions__developer-toggle"
        aria-label={t('extensions.developer')}
        aria-controls={panelId}
        aria-describedby={desktop ? `${panelId}-status` : undefined}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <CodeOutlined className="plugin-dev__terminal" aria-hidden="true" />
        <span>{t('extensions.developer')}</span>
        {desktop && (
          <span
            className="plugin-dev__status"
            id={`${panelId}-status`}
            data-state={status}
            role="status"
          >
            {t(`extensions.developmentState.${status}`, { total: active })}
          </span>
        )}
        <ChevronIcon className="service-extensions__developer-chevron" expanded={open} />
      </button>
      <div
        id={panelId}
        className="service-extensions__developer-body"
        aria-hidden={!open}
        inert={open ? undefined : ''}
      >
        <div className="service-extensions__developer-inner">
          {desktop && (
            <form className="plugin-dev__connect" onSubmit={connect}>
              <Input
                prefix={<LinkOutlined aria-hidden="true" />}
                aria-label={t('extensions.developmentUrl')}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${panelId}-error` : undefined}
                status={error ? 'error' : undefined}
                spellCheck={false}
                autoComplete="off"
                readOnly={busy}
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError('');
                }}
              />
              <Button
                type="primary"
                htmlType="submit"
                icon={<ApiOutlined aria-hidden="true" />}
                disabled={!url.trim()}
                loading={busy}
              >
                {t('extensions.connectDevelopment')}
              </Button>
            </form>
          )}
          {error && (
            <p id={`${panelId}-error`} role="alert">
              <ExclamationCircleOutlined aria-hidden="true" />
              {error}
            </p>
          )}
          <div className="plugin-dev__footer">
            <div className="plugin-dev__hint">
              {desktop ? (
                <>
                  <span>
                    <Trans
                      i18nKey="extensions.developmentStart"
                      components={{ command: <code /> }}
                    />
                  </span>
                  <Tooltip title={t('extensions.developerHint')}>
                    <Button
                      type="text"
                      size="small"
                      icon={<InfoCircleOutlined aria-hidden="true" />}
                      aria-label={t('extensions.developmentHelp')}
                    />
                  </Tooltip>
                </>
              ) : (
                t('extensions.developmentDesktop')
              )}
            </div>
            <div className="plugin-dev__actions">
              {desktop && (
                <Button
                  type="text"
                  size="small"
                  icon={<ImportOutlined aria-hidden="true" />}
                  loading={importing}
                  onClick={importLocalPackage}
                >
                  {t('extensions.import')}
                </Button>
              )}
              <Button
                type="text"
                size="small"
                icon={<FileTextOutlined aria-hidden="true" />}
                onClick={() => {
                  useEditorStore.getState().openPluginDocs(t('extensions.developerDocs'));
                  onOpenDocs?.();
                }}
              >
                {t('extensions.developerDocs')}
              </Button>
            </div>
          </div>
          {importError && (
            <p role="alert">
              <ExclamationCircleOutlined aria-hidden="true" />
              {importError}
            </p>
          )}
          {sessions.map(({ source, state }) => (
            <div className="service-extensions__development-source" key={source.token}>
              <div>
                <strong>{source.id}</strong>
                <span className="plugin-dev__status" data-state={state}>
                  {state === 'connected'
                    ? t('extensions.developmentLive')
                    : t(`extensions.developmentState.${state}`)}
                </span>
              </div>
              <small>{source.url}</small>
              <Button
                type="text"
                size="small"
                icon={<DisconnectOutlined aria-hidden="true" />}
                onClick={() => useExtensionStore.getState().disconnectDevelopment(source.id)}
              >
                {t('extensions.disconnectDevelopment')}
              </Button>
              {state === 'failed' && (
                <p role="alert">
                  <ExclamationCircleOutlined aria-hidden="true" />
                  {source.error}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
