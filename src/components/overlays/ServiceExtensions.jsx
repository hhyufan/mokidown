import { useState } from 'react';
import { ImportOutlined, ReloadOutlined, SettingOutlined } from '@components/ui/icons';
import { Button, Input, Space } from '@components/ui';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { useTranslation } from 'react-i18next';
import ExtensionIcon from './ExtensionIcon';
import ExtensionSettings from './ExtensionSettings';
import PluginDeveloperTools from './PluginDeveloperTools';
import PluginActions from './PluginActions';
import useExtensionStore, { OFFICIAL_EXTENSIONS, pluginManagementEntries } from '@store/useExtensionStore';


/** 合并官方目录和已安装的第三方服务扩展，提供配置、启停和安装入口，只有第三方扩展提供卸载操作。 */
export default function ServiceExtensions() {
  const { t, i18n } = useTranslation();
  const state = useExtensionStore();
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [developmentTarget, setDevelopmentTarget] = useState(null);
  const desktop = Boolean(window.__TAURI_INTERNALS__) && !window.AndroidBridge;
  /** 执行服务扩展的管理操作。 */
  const act = async (action) => { setError(''); try { await action(); } catch (error) { setError(String(error?.message || error)); } };
  const officialIds = new Set(OFFICIAL_EXTENSIONS.map((entry) => entry.id));
  const managedEntries = pluginManagementEntries(state);
  const cards = [
    ...OFFICIAL_EXTENSIONS.map((descriptor) => ({ descriptor, entry: managedEntries.find((entry) => entry.package.id === descriptor.id) || { package: descriptor, enabled: false, settings: {} }, official: true })),
    ...managedEntries.filter((entry) => !officialIds.has(entry.package.id)).map((entry) => ({ descriptor: entry.package, entry, official: false })),
  ];
  return <section className="service-extensions">
    <h3>{t('extensions.title')}</h3><p>{t('extensions.description')}</p>
    <PluginDeveloperTools desktop={desktop} focusRequest={developmentTarget} />
    {error && <p role="alert">{error}</p>}
    {cards.map(({ descriptor, entry, official }) => <article key={descriptor.id} className="service-extensions__card">
      <div className="service-extensions__row">
        <div className="service-extensions__identity">
          <ExtensionIcon svg={entry.package.iconSvg ?? descriptor.iconSvg} size={20} />
          <strong>{descriptor.name}</strong>
          {official && <span className="service-extensions__badge">{t('extensions.builtin')}</span>}
          <span className="service-extensions__version">v{entry.package.version}</span>
        </div>
        <Space wrap>
          <PluginActions
            disabled={!desktop}
            loading={busyId === descriptor.id}
            enabled={entry.enabled}
            onManageDevelopment={entry.developmentEntry ? () => setDevelopmentTarget({ id: descriptor.id }) : undefined}
            onToggle={(value) => act(async () => {
              setBusyId(descriptor.id);
              try { if (value) await state.ensureInstalled(descriptor.id); state.toggle(descriptor.id, value); }
              finally { setBusyId(null); }
            })}
            onUninstall={official ? undefined : () => act(() => state.uninstall(descriptor.id))}
          />
          <Button size="small" icon={<SettingOutlined aria-hidden="true" />} disabled={!desktop} onClick={() => setExpandedId(expandedId === descriptor.id ? null : descriptor.id)}>{t('extensions.configure')}</Button>
        </Space>
      </div>
      {(descriptor.description || descriptor.descriptionZh) && <p>{i18n.language.startsWith('zh') ? descriptor.descriptionZh || descriptor.description : descriptor.description || descriptor.descriptionZh}</p>}
      {state.runtimeErrors[descriptor.id] && <p role="alert">{state.runtimeErrors[descriptor.id]}</p>}
      {expandedId === descriptor.id && <div className="service-extensions__settings"><ExtensionSettings key={entry.developmentEntry ? "development" : "installed"} entry={entry.developmentEntry || entry} act={act} /></div>}
    </article>)}
    <details className="service-extensions__advanced">
      <summary>{t('extensions.thirdParty')}</summary>
      <p>{t('extensions.thirdPartyDescription')}</p>
      <Input aria-label={t('extensions.catalog')} placeholder={t('extensions.catalog')} value={state.catalogUrl} onChange={(event) => state.setCatalogUrl(event.target.value)} />
      <Space wrap className="moki-ui-space-block">
        <Button size="small" icon={<ReloadOutlined aria-hidden="true" />} disabled={!desktop || !state.catalogUrl.trim()} onClick={() => act(state.refreshCatalog)}>{t('extensions.refresh')}</Button>
        <Button size="small" icon={<ImportOutlined aria-hidden="true" />} disabled={!desktop} onClick={() => act(async () => {
          const path = await open({ multiple: false, filters: [{ name: 'MokiDown plugin', extensions: ['json'] }] });
          if (typeof path === 'string') await state.installPackage(await readTextFile(path));
        })}>{t('extensions.import')}</Button>
      </Space>
      {state.error && <p role="alert">{state.error}</p>}
      {state.catalog.filter((item) => !officialIds.has(item.id) && !managedEntries.some((entry) => entry.package.id === item.id)).map((item) => <article key={item.id}>
        <strong>{item.name}</strong> <PluginActions disabled={!desktop} onInstall={() => act(() => state.installFromCatalog(item))} />
      </article>)}
    </details>
  </section>;
}
