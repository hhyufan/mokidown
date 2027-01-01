import { Trans, useTranslation } from 'react-i18next';
import {
  SettingFeature,
  SettingGroup,
  SettingRow,
} from '../../src/components/overlays/SettingsFields';
import PluginActions from '../../src/components/overlays/PluginActions';
import { Button } from '../../src/components/ui/Controls';
import { Input } from '../../src/components/ui/Fields';
import '../../src/components/ui/components.scss';
import ChevronIcon from '../../src/components/ui/ChevronIcon';
import '../../src/components/overlays/service-extensions.scss';
import {
  ApiOutlined,
  CodeOutlined,
  InfoCircleOutlined,
  CloudDownloadOutlined,
  FileTextOutlined,
  ImportOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import TaskRing from '../../src/components/ui/TaskRing';
import services from '../../src/configs/service-plugins.json';
import languages from '../../src/configs/language-plugins.json';
import '../../src/components/overlays/language-services.scss';
import '../../src/components/overlays/shortcuts-settings.scss';
import '../../src/components/overlays/shortcut-input.scss';
import { label } from './posterLabels';

const marksman = languages.find((item) => item.id === 'mde.marksman');
const sync = services.find((item) => item.id === 'mokidown.incremental-sync');
/** 静态演示由时钟控制，按钮不会调用安装和设置接口。 */
const previewOnly = () => {};

/** 渲染插件页的真实操作控件，服务插件只展示安装、停用和启用。 */
function Actions({ ecosystem, step, elapsed }) {
  const { t } = useTranslation();
  if (ecosystem)
    return step === 0 ? (
      <PluginActions onInstall={previewOnly} />
    ) : (
      <PluginActions enabled onToggle={previewOnly} />
    );
  if (!step)
    return (
      <Button size="small" icon={<CloudDownloadOutlined />}>
        {t('languageServices.install')}
      </Button>
    );
  const progress = Math.floor((elapsed - 2000) / 20);
  return (
    <div className="language-services__actions">
      {step === 1 ? (
        <>
          <span className="language-services__working">
            <TaskRing progress={progress} />
            {t('languageServices.phase.downloading')} {progress}%
          </span>
          <Button size="small" type="text">
            {t('languageServices.cancel')}
          </Button>
        </>
      ) : (
        <PluginActions enabled onToggle={previewOnly} />
      )}
    </div>
  );
}

/** 演示同一个插件页的开发面板，不实际连接本地开发端口。 */
function DeveloperEntry({ open }) {
  const { t } = useTranslation();
  return (
    <section className={'service-extensions__developer' + (open ? ' is-open' : '')}>
      <button type="button" className="service-extensions__developer-toggle">
        <CodeOutlined className="plugin-dev__terminal" />
        <span>{t('extensions.developer')}</span>
        <ChevronIcon className="service-extensions__developer-chevron" expanded={open} />
      </button>
      <div className="service-extensions__developer-body">
        <div className="service-extensions__developer-inner">
          <div className="plugin-dev__connect">
            <Input readOnly value="http://127.0.0.1:3141/package" />
            <Button type="primary" icon={<ApiOutlined />}>
              {t('extensions.connectDevelopment')}
            </Button>
          </div>
          <div className="plugin-dev__footer">
            <div className="plugin-dev__hint">
              <span>
                <Trans i18nKey="extensions.developmentStart" components={{ command: <code /> }} />
              </span>
              <Button type="text" size="small" icon={<InfoCircleOutlined />} />
            </div>
            <div className="plugin-dev__actions">
              <Button type="text" size="small" icon={<ImportOutlined />}>
                {t('extensions.import')}
              </Button>
              <Button type="text" size="small" icon={<FileTextOutlined />}>
                {t('extensions.developerDocs')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** 从应用内置清单取名称、发布者和介绍。两类插件沿用同一设置页和不同的状态。 */
export function PluginDemo({ step, elapsed, scene }) {
  const { t, i18n } = useTranslation();
  const ecosystem = scene.id === 'ecosystem';
  const entry = ecosystem ? sync : marksman;
  const zh = i18n.language.startsWith('zh');
  const query = ecosystem ? 'MokiDown' : 'Marksman';
  const installed = ecosystem ? step > 0 : step === 2;
  return (
    <div className="wf-preferences" inert="">
      <section className="language-services" data-ecosystem={ecosystem}>
        <SettingFeature
          section="languages"
          title={t('languageServices.title')}
          description={t('languageServices.subtitle')}
          checked
          switchLabel={t('languageServices.enabled')}
          onChange={previewOnly}
        >
          <div className="language-services__search">
            <Input
              prefix={<SearchOutlined />}
              allowClear
              readOnly
              placeholder={t('languageServices.search')}
              value={query.slice(0, Math.floor(elapsed / 135))}
            />
            {[
              PlusOutlined,
              FileTextOutlined,
              ImportOutlined,
              ReloadOutlined,
              CloudDownloadOutlined,
              LinkOutlined,
            ].map((Icon, i) => (
              <Button key={i} icon={<Icon />} />
            ))}
          </div>
        </SettingFeature>
        {ecosystem && <DeveloperEntry open={step === 2} />}
        <div className="language-services__list">
          <article className="language-services__card">
            <button type="button" className="language-services__summary">
              <span className="language-services__icon">
                {ecosystem ? entry.name.slice(0, 2) : <FileIcon extension="md" size={26} />}
              </span>
              <span className="language-services__summary-content">
                <strong>{entry.name}</strong>
                <span className="language-services__description">
                  {zh ? entry.descriptionZh : entry.description}
                </span>
                <span className="language-services__meta">
                  {ecosystem
                    ? t('extensions.servicePluginLabel') + (installed ? ' · v' + entry.version : '')
                    : entry.publisher}
                  {!ecosystem && installed && (
                    <span className="language-services__status is-enabled">
                      <i />
                      {t('languageServices.connected')}
                    </span>
                  )}
                </span>
              </span>
            </button>
            <div className="language-services__card-bottom">
              <span className="language-services__languages">
                {ecosystem
                  ? t(installed ? 'extensions.servicePluginLabel' : 'extensions.notInstalled')
                  : entry.languages.join(' · ')}
              </span>
              <Actions ecosystem={ecosystem} step={step} elapsed={elapsed} />
            </div>
          </article>
        </div>
      </section>
    </div>
  );
}

/** 使用设置页的分组、检索框和按键字段，录入后只更新按键值。 */
export function Shortcut({ step, elapsed }) {
  const { t } = useTranslation();
  const query = label('toggle').slice(0, Math.max(0, Math.floor((elapsed - 400) / 170)));
  return (
    <div className="wf-preferences" inert="">
      <section className="settings-section shortcuts-settings">
        <SettingFeature section="shortcuts" description={t('settings.shortcuts.intro')}>
          <div className="shortcuts-settings__header">
            <Input
              className="shortcuts-settings__search"
              prefix={<SearchOutlined />}
              allowClear
              readOnly
              value={query}
              placeholder={t('settings.shortcuts.filter')}
            />
            <Button icon={<ReloadOutlined />} disabled={step < 2} />
          </div>
        </SettingFeature>
        <SettingGroup label={t('settings.shortcuts.group.navigation')} count={2}>
          {['toggleSidebar', 'togglePreview'].map((name, i) => (
            <SettingRow label={t(`settings.shortcuts.action.${name}`)} key={name}>
              <div
                className={
                  'shortcut-input' + (!i && step === 1 ? ' shortcut-input--capturing' : '')
                }
              >
                <div className="shortcut-input__field">
                  <kbd className="shortcut-input__kbd">
                    {i
                      ? 'Ctrl+Shift+/'
                      : step === 1
                        ? t('settings.shortcuts.pressKeys')
                        : step === 2
                          ? 'Ctrl+Shift+B'
                          : 'Ctrl+B'}
                  </kbd>
                </div>
              </div>
            </SettingRow>
          ))}
        </SettingGroup>
      </section>
    </div>
  );
}
