import { layout } from '@components/ui/layout';
import { useEffect, useMemo, useState } from 'react';
import { Button, Input, Select, Tooltip } from '@components/ui';
import useNotificationStore from '@store/useNotificationStore';
import {
  ArrowLeftOutlined,
  CloudDownloadOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  FileTextOutlined,
  ImportOutlined,
  LinkOutlined,
} from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import useLspStore, { availablePlugins, selectLanguagePlugin } from '@store/useLspStore';
import useExtensionStore, { OFFICIAL_EXTENSIONS, pluginManagementEntries } from '@store/useExtensionStore';
import { openEditorLink } from '@utils/editorLinks';
import { getMaterialIcons, loadMaterialIcons } from '@utils/materialIcons';
import TaskRing from '@components/ui/TaskRing';
import PluginActions from './PluginActions';
import ExtensionIcon from './ExtensionIcon';
import ExtensionSettings from './ExtensionSettings';
import PluginDeveloperTools from './PluginDeveloperTools';
// JavaScript / TypeScript 使用网上获取的官方品牌图标（devicon，MIT License）：
// https://github.com/devicons/devicon
import javascriptLogo from '@/assets/devicon/javascript-original.svg';
import typescriptLogo from '@/assets/devicon/typescript-original.svg';
import { SettingFeature } from './SettingsFields';
import './language-services.scss';

const BUSY = new Set(['preparing', 'downloading', 'extracting', 'installing', 'uninstalling']);
/** 按界面语言解析服务文案。 */
const localize = (plugin, field, language) =>
  language.startsWith('zh') && plugin[`${field}Zh`] ? plugin[`${field}Zh`] : plugin[field];

// 语言标识 → react-material-vscode-icons 组件的映射。自定义插件声明的语言
// 命中映射时同样使用品牌图标；未命中则回退到原有的字母徽标。
const LANGUAGE_ICONS = {
  javascript: 'Javascript',
  typescript: 'Typescript',
  html: 'Html',
  css: 'Css',
  scss: 'Sass',
  less: 'Less',
  python: 'Python',
  csharp: 'Csharp',
  kotlin: 'Kotlin',
  java: 'Java',
  rust: 'Rust',
  go: 'Go',
  ruby: 'Ruby',
  php: 'Php',
  c: 'C',
  cpp: 'Cpp',
  swift: 'Swift',
  lua: 'Lua',
  json: 'Json',
  yaml: 'Yaml',
  xml: 'Xml',
  sql: 'Database',
  markdown: 'Markdown',
  vue: 'Vue',
  svelte: 'Svelte',
  zig: 'Zig',
  dart: 'Dart',
  scala: 'Scala',
  r: 'R',
  powershell: 'Powershell',
  shell: 'Console',
  ini: 'Settings',
  toml: 'Toml',
  dockerfile: 'Docker',
};
// JavaScript 与 TypeScript 没有单独的联合图标，采用官方品牌图标各占一半、
// 并排等大（JS 居左、TS 居右），共同代表二者。
const TS_JS = 'TS_JS';

/** 将服务状态映射为反馈等级。 */
function feedbackLevel(status, message) {
  if (status === 'warning' || status === 'busy') return 'warning';
  if (status !== 'error') return undefined;
  // 原生操作锁目前只返回消息文本。仅在操作或启动失败时将特定的忙碌提示降为警告。
  return message?.trim() === 'Plugin is busy' ? 'warning' : 'error';
}

/** 展示安装或启动结果。 */
function ServiceFeedback({ status, message, log = false }) {
  if (!message) return null;
  const level = feedbackLevel(status, message);
  if (!log && !level) return null;
  const Tag = log ? 'pre' : 'div';
  return (
    <Tag
      className={log ? 'language-services__log' : 'language-services__notice'}
      data-severity={level}
      role={level === 'error' ? 'alert' : 'status'}
    >
      {message}
    </Tag>
  );
}

/**
 * 解析插件应使用的图标组件名。
 *
 * @param {object} plugin 插件清单。
 * @returns {string|null} 图标组件名，或 TS_JS 联合图标标记；无匹配时返回 null。
 */
function iconName(plugin) {
  const languages = plugin.languages || [];
  if (
    plugin.id === 'mde.typescript' ||
    (languages.includes('javascript') && languages.includes('typescript'))
  ) {
    return TS_JS;
  }
  const mapped = languages.find((language) => LANGUAGE_ICONS[language]);
  return mapped ? LANGUAGE_ICONS[mapped] : null;
}

/** 合并可用的语言服务和扩展列表，按查询筛选并展示安装、启停和连接状态，向外层转交文档与配置请求。 */
export default function LanguageServices({ onOpenDocs, onOpenConfig }) {
  const { t, i18n } = useTranslation();
  const state = useLspStore();
  const extState = useExtensionStore();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedExtId, setSelectedExtId] = useState(null);
  const [developmentTarget, setDevelopmentTarget] = useState(null);
  const [showAccelerator, setShowAccelerator] = useState(false);
  const [error, setError] = useState('');
  const [iconModule, setIconModule] = useState(() => getMaterialIcons());
  const desktop = Boolean(window.__TAURI_INTERNALS__) && !window.AndroidBridge;
  const plugins = useMemo(() => availablePlugins(state), [state]);
  const installedIds = new Set(state.installed.map((plugin) => plugin.manifest.id));
  const filtered = plugins.filter((plugin) => {
    const text =
      `${plugin.name} ${plugin.publisher} ${plugin.languages.join(' ')} ${plugin.description} ${plugin.descriptionZh || ''}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  });
  const selected = plugins.find((plugin) => plugin.id === selectedId);
  const operation = state.operations[selectedId];
  const connection = state.statuses[selectedId];
  const officialIds = new Set(OFFICIAL_EXTENSIONS.map((entry) => entry.id));
  const managedEntries = pluginManagementEntries(extState);
  const extensionCards = [
    ...OFFICIAL_EXTENSIONS.map((descriptor) => ({
      descriptor,
      entry: managedEntries.find((entry) => entry.package.id === descriptor.id) || {
        package: descriptor,
        enabled: false,
        settings: {},
      },
      official: true,
    })),
    ...managedEntries
      .filter((entry) => !officialIds.has(entry.package.id))
      .map((entry) => ({ descriptor: entry.package, entry, official: false })),
    ...extState.catalog
      .filter(
        (item) =>
          !officialIds.has(item.id) &&
          !managedEntries.some((entry) => entry.package.id === item.id),
      )
      .map((item) => ({ descriptor: item, entry: null, official: false, catalogItem: true })),
  ].filter((card) => {
    const text =
      `${card.descriptor.name} ${card.descriptor.description || ''} ${card.descriptor.descriptionZh || ''}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  });
  const selectedExt = extensionCards.find((card) => card.descriptor.id === selectedExtId);
  /** 从详情返回列表并定位开发开关，同一插件多次点击也会重新展开。 */
  const manageDevelopment = (id) => {
    setSelectedExtId(null);
    setDevelopmentTarget({ id });
  };
  useEffect(() => {
    useLspStore.getState().refresh();
  }, []);
  useEffect(() => {
    // 品牌图标模块与文件树共用同一个缓存加载器，加载完成前回退字母徽标。
    if (getMaterialIcons()) return undefined;
    let active = true;
    loadMaterialIcons().then((module) => {
      if (active) setIconModule(module);
    });
    return () => {
      active = false;
    };
  }, []);
  /** 执行服务管理请求。 */
  async function act(action) {
    setError('');
    try {
      await action();
    } catch (error) {
      setError(String(error?.message || error));
    }
  }
  /** 构造当前可用的服务操作。 */
  function actions(plugin, detail = false) {
    const installed = state.installed.find((entry) => entry.manifest.id === plugin.id);
    const operation = state.operations[plugin.id];
    if (BUSY.has(operation?.phase))
      return (
        <div className="language-services__actions">
          <span className="language-services__working">
            <TaskRing progress={operation.percent ?? undefined} />
            {t(`languageServices.phase.${operation.phase}`)}
            {operation.percent != null && ` ${operation.percent}%`}
          </span>
          {operation.phase !== 'uninstalling' && (
            <Button
              size="small"
              type="text"
              onClick={() => act(() => state.cancelInstall(plugin.id))}
            >
              {t('languageServices.cancel')}
            </Button>
          )}
        </div>
      );
    if (!installed)
      return (
        <Button
          size="small"
          icon={<CloudDownloadOutlined />}
          disabled={!desktop}
          onClick={() => state.install(plugin)}
        >
          {t(operation?.phase === 'error' ? 'languageServices.retry' : 'languageServices.install')}
        </Button>
      );
    return (
      <div className="language-services__actions">
        <PluginActions
          enabled={installed.enabled}
          disabled={!desktop}
          onToggle={(value) => act(() => state.togglePlugin(plugin.id, value))}
          onUninstall={detail ? () => state.uninstall(plugin.id) : undefined}
        />
      </div>
    );
  }
  /** 选择服务操作图标。 */
  function icon(plugin, large = false) {
    const cls = `language-services__icon${large ? ' language-services__icon--large' : ''}`;
    const name = iconName(plugin);
    // JavaScript 与 TypeScript 各占一半、并排等大：JS 居左、TS 居右，使用
    // 网上获取的官方品牌图标，不依赖惰性图标模块，加载即显示。
    if (name === TS_JS) {
      return (
        <span className={`${cls} language-services__icon--combo`} aria-hidden="true">
          <img
            src={javascriptLogo}
            width={large ? 19 : 15}
            height={large ? 19 : 15}
            alt=""
            draggable={false}
          />
          <img
            src={typescriptLogo}
            width={large ? 19 : 15}
            height={large ? 19 : 15}
            alt=""
            draggable={false}
          />
        </span>
      );
    }
    if (iconModule && name) {
      const IconComponent = iconModule[name];
      return (
        <span className={`${cls} language-services__icon--brand`} aria-hidden="true">
          <IconComponent width={large ? 30 : 22} height={large ? 30 : 22} />
        </span>
      );
    }
    return (
      <span
        className={cls}
        {...layout.variable('--plugin-color', plugin.color || 'var(--accent)')}
        aria-hidden="true"
      >
        {plugin.icon || plugin.name.slice(0, 2)}
      </span>
    );
  }
  /** 显示服务的运行阶段。 */
  function status(plugin) {
    const installed = state.installed.find((entry) => entry.manifest.id === plugin.id);
    if (!installed) return null;
    const running = state.statuses[plugin.id];
    const enabled = state.enabled && installed.enabled;
    return (
      <span
        className={`language-services__status${enabled ? ' is-enabled' : ''}`}
        data-severity={enabled ? feedbackLevel(running?.status, running?.message) : undefined}
      >
        <i />
        {t(
          !enabled ? 'languageServices.disabled'
            : running?.status === 'starting' ? 'languageServices.starting'
            : running?.status === 'ready' ? 'languageServices.connected'
            : running?.status === 'error' ? 'languageServices.connectionError'
            : 'languageServices.installed',
        )}
      </span>
    );
  }
  return (
    <section className="language-services" aria-label={t('settings.nav.languages')}>
      {!selectedExt && (
        <SettingFeature
          title={t('languageServices.title')}
          description={t('languageServices.subtitle')}
          switchLabel={t('languageServices.enabled')}
          section="languages"
          checked={state.enabled}
          onChange={state.setEnabled}
        >
          {!selected && (
            <div className="language-services__search">
              <Input
                prefix={<SearchOutlined />}
                allowClear
                placeholder={t('languageServices.search')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('languageServices.search')}
              />
              {onOpenConfig && (
                <Tooltip
                  title={t('settings.documents.languagePlugins')}
                  placement="top"
                  mouseEnterDelay={0.3}
                >
                  <Button
                    icon={<PlusOutlined />}
                    aria-label={t('settings.documents.languagePlugins')}
                    onClick={() => onOpenConfig('languagePlugins')}
                  />
                </Tooltip>
              )}
              {onOpenConfig && (
                <Tooltip
                  title={t('settings.documents.servicePlugins')}
                  placement="top"
                  mouseEnterDelay={0.3}
                >
                  <Button
                    icon={<FileTextOutlined />}
                    aria-label={t('settings.documents.servicePlugins')}
                    onClick={() => onOpenConfig('servicePlugins')}
                  />
                </Tooltip>
              )}
              <Tooltip title={t('extensions.import')} placement="top" mouseEnterDelay={0.3}>
                <Button
                  icon={<ImportOutlined />}
                  aria-label={t('extensions.import')}
                  disabled={!desktop}
                  onClick={() =>
                    act(async () => {
                      const [{ open }, { readTextFile }] = await Promise.all([
                        import('@tauri-apps/plugin-dialog'),
                        import('@tauri-apps/plugin-fs'),
                      ]);
                      const path = await open({
                        multiple: false,
                        filters: [{ name: 'MokiDown plugin', extensions: ['json'] }],
                      });
                      if (typeof path === 'string') {
                        await extState.installPackage(await readTextFile(path));
                      }
                    })
                  }
                />
              </Tooltip>
              <Tooltip title={t('languageServices.refresh')} placement="top" mouseEnterDelay={0.3}>
                <Button
                  icon={<ReloadOutlined />}
                  aria-label={t('languageServices.refresh')}
                  loading={state.loading}
                  disabled={!desktop}
                  onClick={() =>
                    act(async () => {
                      for (const url of state.sources) await state.addCatalog(url);
                      if (extState.catalogUrl) await extState.refreshCatalog();
                      await state.refresh();
                    })
                  }
                />
              </Tooltip>
              <Tooltip title={t('extensions.checkUpdates')} placement="top" mouseEnterDelay={0.3}>
                <Button
                  icon={<CloudDownloadOutlined />}
                  aria-label={t('extensions.checkUpdates')}
                  disabled={!desktop}
                  onClick={async () => {
                    const updates = await extState.checkUpdates();
                    if (!updates.length)
                      useNotificationStore.getState().notify('success', t('extensions.upToDate'));
                  }}
                />
              </Tooltip>
              <Tooltip
                title={t('languageServices.accelerator')}
                placement="top"
                mouseEnterDelay={0.3}
              >
                <Button
                  icon={<LinkOutlined />}
                  aria-label={t('languageServices.accelerator')}
                  className={state.githubAccelerator ? 'is-active' : ''}
                  disabled={!desktop}
                  onClick={() => setShowAccelerator((visible) => !visible)}
                />
              </Tooltip>
            </div>
          )}
        </SettingFeature>
      )}
      {!desktop && (
        <div className="language-services__notice">{t('languageServices.desktopOnly')}</div>
      )}
      <ServiceFeedback status="error" message={error || state.loadError} />
      {selectedExt ? (
        <div className="language-services__detail">
          <Button
            type="text"
            size="small"
            icon={<ArrowLeftOutlined />}
            onClick={() => setSelectedExtId(null)}
          >
            {t('languageServices.back')}
          </Button>
          <div className="language-services__detail-heading">
            <span
              className="language-services__icon language-services__icon--large"
              aria-hidden="true"
            >
              <ExtensionIcon
                svg={selectedExt.entry?.package?.iconSvg ?? selectedExt.descriptor.iconSvg}
                size={32}
                fallback={(selectedExt.descriptor.name || '?').slice(0, 2)}
              />
            </span>
            <div>
              <h4>{selectedExt.descriptor.name}</h4>
              <p>
                {t('extensions.servicePluginLabel')} · v
                {selectedExt.entry?.package?.version || selectedExt.descriptor.version || '1.0.0'}
              </p>
            </div>
          </div>
          <p className="language-services__detail-description">
            {(() => {
              // 优先读取已安装插件包的描述，安装前再使用目录条目中的说明。
              const pkg = selectedExt.entry?.package || selectedExt.descriptor;
              return i18n.language.startsWith('zh')
                ? pkg.descriptionZh || pkg.description
                : pkg.description || pkg.descriptionZh;
            })()}
          </p>
          {selectedExt.catalogItem ? (
            <PluginActions
              disabled={!desktop}
              onInstall={() => act(() => extState.installFromCatalog(selectedExt.descriptor))}
            />
          ) : (
            <>
              <div className="language-services__detail-actions">
                <PluginActions
                  disabled={!desktop}
                  enabled={selectedExt.entry?.enabled}
                  onManageDevelopment={
                    selectedExt.entry?.developmentEntry
                      ? () => manageDevelopment(selectedExt.descriptor.id)
                      : undefined
                  }
                  onToggle={(value) =>
                    act(async () => {
                      if (value) await extState.ensureInstalled(selectedExt.descriptor.id);
                      extState.toggle(selectedExt.descriptor.id, value);
                    })
                  }
                  onUninstall={
                    selectedExt.official
                      ? undefined
                      : () => act(() => extState.uninstall(selectedExt.descriptor.id))
                  }
                />
              </div>
              <ExtensionSettings
                key={selectedExt.descriptor.id}
                entry={selectedExt.entry.developmentEntry || selectedExt.entry}
                act={act}
              />
              <ServiceFeedback
                status="error"
                message={extState.runtimeErrors[selectedExt.descriptor.id]}
              />
            </>
          )}
          <ServiceFeedback status="error" message={extState.error} />
        </div>
      ) : !selected ? (
        <>
          {showAccelerator && (
            <div className="language-services__accelerator">
              <Input
                allowClear
                value={state.githubAccelerator}
                placeholder={t('languageServices.acceleratorPlaceholder')}
                aria-label={t('languageServices.accelerator')}
                onChange={(event) => state.setGithubAccelerator(event.target.value)}
              />
              <p>{t('languageServices.acceleratorHint')}</p>
            </div>
          )}
          <PluginDeveloperTools
            desktop={desktop}
            onOpenDocs={onOpenDocs}
            focusRequest={developmentTarget}
          />
          <div className="language-services__list">
            {filtered.map((plugin) => (
              <article key={plugin.id} className="language-services__card">
                <button
                  className="language-services__summary"
                  type="button"
                  onClick={() => setSelectedId(plugin.id)}
                >
                  {icon(plugin)}
                  <span className="language-services__summary-content">
                    <strong>{plugin.name}</strong>
                    <span className="language-services__description">
                      {localize(plugin, 'description', i18n.language)}
                    </span>
                    <span className="language-services__meta">
                      {plugin.publisher}
                      {status(plugin)}
                    </span>
                  </span>
                </button>
                <div className="language-services__card-bottom">
                  <span className="language-services__languages">
                    {plugin.languages.join(' · ')}
                  </span>
                  {actions(plugin)}
                </div>
                <ServiceFeedback
                  status={state.operations[plugin.id]?.phase}
                  message={state.operations[plugin.id]?.text}
                />
              </article>
            ))}
            {extensionCards.map(({ descriptor, entry, catalogItem }) => (
              <article key={descriptor.id} className="language-services__card">
                <button
                  className="language-services__summary"
                  type="button"
                  onClick={() => {
                    setDevelopmentTarget(null);
                    setSelectedExtId(descriptor.id);
                  }}
                >
                  <span className="language-services__icon" aria-hidden="true">
                    <ExtensionIcon
                      svg={entry?.package?.iconSvg ?? descriptor.iconSvg}
                      fallback={(descriptor.name || '?').slice(0, 2)}
                    />
                  </span>
                  <span className="language-services__summary-content">
                    <strong>{descriptor.name}</strong>
                    <span className="language-services__description">
                      {i18n.language.startsWith('zh')
                        ? descriptor.descriptionZh || descriptor.description
                        : descriptor.description || descriptor.descriptionZh}
                    </span>
                    <span className="language-services__meta">
                      {t('extensions.servicePluginLabel')}
                      {entry?.package?.version ? ` · v${entry.package.version}` : ''}
                    </span>
                  </span>
                </button>
                <div className="language-services__card-bottom">
                  <span className="language-services__languages">
                    {catalogItem
                      ? t('extensions.notInstalled')
                      : t('extensions.servicePluginLabel')}
                  </span>
                  {catalogItem ? (
                    <PluginActions
                      disabled={!desktop}
                      onInstall={() => act(() => extState.installFromCatalog(descriptor))}
                    />
                  ) : (
                    <PluginActions
                      enabled={entry?.enabled}
                      onManageDevelopment={
                        entry?.developmentEntry ? () => manageDevelopment(descriptor.id) : undefined
                      }
                      disabled={!desktop}
                      onToggle={(value) =>
                        act(async () => {
                          if (value) await extState.ensureInstalled(descriptor.id);
                          extState.toggle(descriptor.id, value);
                        })
                      }
                    />
                  )}
                </div>
              </article>
            ))}
            {!filtered.length && !extensionCards.length && (
              <div className="language-services__empty">
                <SearchOutlined />
                <p>{t(query ? 'languageServices.noResults' : 'languageServices.noInstalled')}</p>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="language-services__detail">
          <Button
            type="text"
            size="small"
            icon={<ArrowLeftOutlined />}
            onClick={() => setSelectedId(null)}
          >
            {t('languageServices.back')}
          </Button>
          <div className="language-services__detail-heading">
            {icon(selected, true)}
            <div>
              <h4>{selected.name}</h4>
              <p>{selected.publisher}</p>
              {status(selected)}
            </div>
          </div>
          <div className="language-services__detail-actions">
            {actions(selected, true)}
            {installedIds.has(selected.id) && (
              <Button
                type="text"
                size="small"
                icon={<ReloadOutlined />}
                onClick={() => state.restart(selected.id)}
              >
                {t('languageServices.restart')}
              </Button>
            )}
          </div>
          <p className="language-services__detail-description">
            {localize(selected, 'description', i18n.language)}
          </p>
          <dl>
            <div>
              <dt>{t('languageServices.languages')}</dt>
              <dd>{selected.languages.join(', ')}</dd>
            </div>
            <div>
              <dt>{t('languageServices.version')}</dt>
              <dd>
                {state.installed.find((plugin) => plugin.manifest.id === selected.id)
                  ?.installedVersion || selected.version}
              </dd>
            </div>
            <div>
              <dt>{t('languageServices.requires')}</dt>
              <dd>{localize(selected, 'requirements', i18n.language) || '—'}</dd>
            </div>
          </dl>
          {selected.homepage && (
            <Button
              type="link"
              size="small"
              icon={<LinkOutlined />}
              onClick={() => act(() => openEditorLink(selected.homepage))}
            >
              {t('languageServices.homepage')}
            </Button>
          )}
          {state.installed.find((plugin) => plugin.manifest.id === selected.id)?.enabled &&
            selected.languages.map((language) => {
              const candidates = state.installed.filter(
                (plugin) => plugin.enabled && plugin.manifest.languages.includes(language),
              );
              if (candidates.length < 2) return null;
              return (
                <div className="language-services__provider" key={language}>
                  <label>{language}</label>
                  <Select
                    value={selectLanguagePlugin(state, language)?.manifest.id}
                    options={candidates.map((plugin) => ({
                      value: plugin.manifest.id,
                      label: plugin.manifest.name,
                    }))}
                    onChange={(id) => state.setPreferred(language, id)}
                    aria-label={t('languageServices.provider', { language })}
                  />
                </div>
              );
            })}
          <ServiceFeedback
            log
            status={operation?.text ? operation.phase : connection?.status}
            message={operation?.text || connection?.message}
          />
        </div>
      )}
    </section>
  );
}
