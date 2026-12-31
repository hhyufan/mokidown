import { Fragment, useId, useState } from 'react';
import { normalizeServiceEndpoint, serviceAuth, supportsLocalAccess } from '@/services/extension/serviceEndpoint';
import { ApiOutlined, FolderOpenOutlined, SaveOutlined } from '@components/ui/icons';
import { Tooltip, Button, Input, InputNumber, Select, Space, Switch } from '@components/ui';
import FolderOpenIcon from '@components/ui/FolderOpenIcon';
import { normalizeTextColor } from '@utils/color';
import ColoredOptionDropdown from '@components/ui/ColoredOptionDropdown';
import { open } from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import { invoke } from '@utils/tauriInvoke';
import useExtensionStore from '@store/useExtensionStore';
import { SettingGroup, SettingRow } from './SettingsFields';
import './service-extensions.scss';

/** 检查选项是否包含颜色。 */
function hasOptionColor(option) {
  return typeof option?.color === 'string' && !!normalizeTextColor(option.color);
}

/**
 * 根据插件声明的 configuration 渲染通用设置表单，字段、帮助和操作名称均由插件提供。
 * 提交时将凭据与普通设置分开传递，保存成功后清空凭据输入框。
 */
export default function ExtensionSettings({ entry, act }) {
  const { t } = useTranslation();
  const formId = useId();
  const config =
    entry.package.configuration && Array.isArray(entry.package.configuration.fields)
      ? entry.package.configuration
      : null;
  const fields = config ? config.fields : [];
  const labels = config?.actions || {};
  const autoSaveSelects = fields.length > 0 && fields.every((field) => field.type === 'select');
  const [values, setValues] = useState(() => ({
    ...Object.fromEntries(
      fields
        .filter((field) => field.type !== 'secret' && field.type !== 'directory')
        .map((field) => [
          field.key,
          entry.settings[field.key] ?? field.default ?? (field.type === 'boolean' ? false : ''),
        ]),
    ),
    credential: '',
  }));
  const [manualLocalAccess, setManualLocalAccess] = useState(Boolean(entry.settings.manualLocalAccess));
  const local = supportsLocalAccess(entry.package, values.endpoint);
  const [workspace, setWorkspace] = useState(entry.settings.workspace || '');
  const [diagnostic, setDiagnostic] = useState('');
  const [diagnosticTone, setDiagnosticTone] = useState('success');
  /** 判断当前设置中是否存在指定键。 */
  const has = (type) => fields.some((field) => field.type === type);

  /** 提交插件配置。 */
  const save = async (extra = {}) => {
    const { credential: _credential, ...publicValues } = values;
    const settings = { ...entry.settings, ...publicValues, ...extra };
    if (config?.localAccess === 'auto') settings.manualLocalAccess = local && manualLocalAccess;
    if (settings.endpoint) settings.endpoint = normalizeServiceEndpoint(settings.endpoint);
    const auth = serviceAuth(entry.package, settings);
    await useExtensionStore.getState().configure(entry.package.id, settings, auth.localAccess ? '' : values.credential);
    setValues((current) => ({ ...current, credential: '' }));
    return settings;
  };

  /** 展示保存成功反馈。 */
  const showSaved = () => {
    setDiagnosticTone('success');
    setDiagnostic(t('extensions.configurationSaved'));
  };

  // 插件未声明合法的字段列表时仅显示提示。
  if (!config) return <p>{t('extensions.noConfiguration')}</p>;

  return (
    <Space direction="vertical" className="moki-ui-fill">
      {typeof config.groupLabel === 'string' && config.groupLabel.trim() && (
        <SettingGroup label={config.groupLabel} />
      )}
      {typeof config.html === 'string' && config.html.trim() && (
        // 插件可附带自定义样式和说明，在禁用脚本的沙箱框架中展示。
        <iframe
          className="extension-settings__html"
          sandbox=""
          title={t('extensions.configuration')}
          srcDoc={`<!doctype html><meta charset="utf-8"><style>${typeof config.css === 'string' ? config.css : ''}</style>${config.html}`}
        />
      )}
      {fields.map((field) => {
        if (field.type === 'secret') {
          return (
            <Fragment key={field.key}>
              {local && (
                <label className="extension-settings__field">
                  {t('extensions.autoLocalAccess')}
                  <Switch
                    checked={!manualLocalAccess}
                    aria-label={t('extensions.autoLocalAccess')}
                    onChange={(checked) => {
                      setManualLocalAccess(!checked);
                      setValues((current) => ({ ...current, credential: '' }));
                    }}
                  />
                </label>
              )}
              {(!local || manualLocalAccess) && (
                <Input.Password
                  aria-label={field.label}
                  placeholder={field.label}
                  autoComplete="off"
                  value={values.credential}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, credential: event.target.value }))
                  }
                />
              )}
            </Fragment>
          );
        }
        if (field.type === 'directory') {
          return (
            <div key={field.key} className="extension-settings__directory">
              <FolderOpenIcon className="extension-settings__folder" />
              <Tooltip title={workspace || ''} mouseEnterDelay={0.3}>
                <span className="extension-settings__path">
                  {workspace || t('extensions.noWorkspace')}
                </span>
              </Tooltip>
              <Button
                size="small"
                icon={<FolderOpenOutlined aria-hidden="true" />}
                onClick={() =>
                  act(async () => {
                    const picked = await open({ directory: true, multiple: false });
                    if (typeof picked === 'string') {
                      setWorkspace(picked);
                      await save({ workspace: picked });
                    }
                  })
                }
              >
                {field.label}
              </Button>
            </div>
          );
        }
        if (field.type === 'boolean')
          return (
            <label key={field.key} className="extension-settings__field">
              {field.label}
              <Switch
                checked={Boolean(values[field.key])}
                aria-label={field.label}
                onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
              />
            </label>
          );
        if (field.type === 'number')
          return (
            <label key={field.key} className="extension-settings__field">
              {field.label}
              <InputNumber
                aria-label={field.label}
                min={field.min}
                max={field.max}
                value={values[field.key] === '' ? null : values[field.key]}
                onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
              />
            </label>
          );
        if (field.type === 'select') {
          const description = typeof field.description === 'string' ? field.description.trim() : '';
          const descriptionId = description ? `${formId}-${field.key}-description` : undefined;
          const options = Array.isArray(field.options) ? field.options : [];
          /** 更新指定插件设置。 */
          const update = (value) => {
            if (!autoSaveSelects) {
              setValues((current) => ({ ...current, [field.key]: value }));
              return;
            }
            void act(async () => {
              const change = { [field.key]: value };
              await useExtensionStore.getState().configure(entry.package.id, change, undefined, { merge: true });
              setValues((current) => ({ ...current, ...change }));
            });
          };
          return (
            <SettingRow key={field.key} label={field.label} desc={description} descriptionId={descriptionId}>
              {options.some(hasOptionColor) ? (
                <div className="extension-settings__colored-options">
                  <ColoredOptionDropdown
                    label={field.label}
                    descriptionId={descriptionId}
                    value={values[field.key]}
                    options={options}
                    onChange={update}
                  />
                </div>
              ) : (
                <Select
                  className="extension-settings__select"
                  aria-label={field.label}
                  aria-describedby={descriptionId}
                  value={values[field.key]}
                  options={options}
                  popupMatchSelectWidth={false}
                  classNames={{ popup: { root: 'extension-settings__select-menu' } }}
                  onChange={update}
                />
              )}
            </SettingRow>
          );
        }
        return (
          <label key={field.key} className="extension-settings__field extension-settings__field--stacked">
            <span>{field.label}</span>
            <Input
              aria-label={field.label}
              placeholder={field.placeholder || field.label}
              value={values[field.key]}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  [field.key]: event.target.value,
                  ...(field.key === 'endpoint' && local !== supportsLocalAccess(entry.package, event.target.value)
                    ? { credential: '' } : {}),
                }))
              }
            />
          </label>
        );
      })}
      {typeof config.help === 'string' && config.help.trim() && (
        <blockquote className="extension-settings__help">{config.help}</blockquote>
      )}
      {!autoSaveSelects && <Space wrap>
        <Button size="small" icon={<SaveOutlined aria-hidden="true" />} onClick={() => act(async () => {
          await save();
          showSaved();
        })}>
          {labels.save || t('extensions.saveConfiguration')}
        </Button>
        {has('url') && config.test && (
          <Button
            size="small"
            icon={<ApiOutlined aria-hidden="true" />}
            onClick={() =>
              act(async () => {
                setDiagnostic('');
                try {
                  const settings = await save();
                  const base = settings.endpoint;
                  if (!base) throw new Error(t('extensions.checkProxy'));
                  const result = await invoke('extension_http_request', {
                    url: `${base}${config.test.path}`,
                    method: 'GET',
                    body: null,
                    ...serviceAuth(entry.package, settings),
                  });
                  if (result.status === 401 || result.status === 403)
                    throw new Error(t('extensions.keyRejected'));
                  if (result.status !== 200)
                    throw new Error(
                      `HTTP ${result.status}: ${config.test.failure || t('extensions.checkProxy')}`,
                    );
                  let data;
                  try {
                    data = JSON.parse(result.body);
                  } catch {
                    throw new Error(config.test.failure || t('extensions.checkProxy'));
                  }
                  const checks = Array.isArray(config.test.check) ? config.test.check : [];
                  if (checks.some((key) => data?.[key] === undefined))
                    throw new Error(config.test.failure || t('extensions.checkProxy'));
                  setDiagnosticTone('success');
                  setDiagnostic(config.test.success || t('extensions.connectionOk'));
                } catch (err) {
                  setDiagnosticTone('error');
                  setDiagnostic(String(err?.message || err));
                }
              })
            }
          >
            {labels.test}
          </Button>
        )}
      </Space>}
      {diagnostic && (
        <p className={`extension-settings__diagnostic is-${diagnosticTone}`} role="status">
          {diagnostic}
        </p>
      )}
    </Space>
  );
}
