import { useEffect, useRef, useState } from 'react';
import { ApiOutlined, CheckOutlined, LinkOutlined, SettingOutlined } from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import { Button, Input, InputNumber } from '@components/ui';
import { SettingFeature, SettingRow } from './SettingsFields';
import { nativeAi, requestInsertion, useInlineAi } from '@/services/inlineCompletion';
import { editInlineSetting, flushInlineSettings } from '@/services/inlineAiPreferences';
import './inline-ai.scss';

/** 两颗星的轮廓与设置导航中的线性图标共用前景色。 */
export function SparklesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M10 4c1.2 6 2.8 7.8 8 9-5.2 1.2-6.8 3-8 9-1.2-6-2.8-7.8-8-9 5.2-1.2 6.8-3 8-9Z" />
      <path d="M18.5 2c.5 2.7 1.2 3.5 3.5 4-2.3.5-3 1.3-3.5 4-.5-2.7-1.2-3.5-3.5-4 2.3-.5 3-1.3 3.5-4Z" />
    </svg>
  );
}

/** 将服务错误映射为固定的本地化提示，不展示服务端正文。 */
function feedback(t, code) {
  if (!code) return '';
  if (/^\d{3}$/.test(code))
    return t(`ai.http${code}`, { code, defaultValue: t('ai.http', { code }) });
  const reason = [
    'endpoint',
    'credential',
    'storage',
    'model',
    'timeout',
    'response',
    'filtered',
    'tokenLimit',
    'reasoningOnly',
    'size',
    'empty',
    'testing',
    'connectedDisabled',
    'connected',
    'unavailable',
  ].includes(code)
    ? code
    : 'network';
  return t(`ai.${reason}`);
}

/** 即时保存内联补全选项。网络测试只使用固定样例，编辑参数后立即作废旧测试。 */
export default function InlineAiSettings() {
  const { t } = useTranslation();
  const { config, draft, saveError, error } = useInlineAi();
  const fields = { ...config, ...draft };
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const test = useRef();
  useEffect(
    () => () => {
      test.current?.abort();
      void flushInlineSettings();
    },
    [],
  );
  /** 让当前输入优先于未完成的网络响应，改换地址时清除原地址的输入框。 */
  function change(name, value) {
    test.current?.abort();
    setMessage('');
    if (name === 'endpoint') setKey('');
    if (name === 'key') setKey(value);
    editInlineSetting(name, value);
  }
  /** 等待最新地址与系统凭据写完再连接，测试不受自动触发开关限制。 */
  async function probe() {
    const controller = new AbortController();
    test.current = controller;
    const { signal } = controller;
    setMessage('testing');
    try {
      const saved = await flushInlineSettings();
      if (signal.aborted) return;
      if (!saved) {
        setMessage('');
        return;
      }
      const current = useInlineAi.getState().config;
      const result = await requestInsertion(
        current,
        { language: 'javascript', prefix: 'const answer = 40 + ', suffix: ';' },
        signal,
      );
      if (!signal.aborted)
        setMessage(!result ? 'empty' : current.enabled ? 'connected' : 'connectedDisabled');
    } catch (err) {
      if (!signal.aborted) setMessage(err.message);
    }
  }
  const builtin = fields.provider === 'builtin';
  const stored = config.stored && config.endpoint === fields.endpoint;
  const status = saveError || message || error;
  const connected = ['connected', 'connectedDisabled'].includes(status);
  const testing = status === 'testing';
  return (
    <div className="settings-section inline-ai-settings">
      <SettingFeature
        title={t('settings.ai.enabled')}
        description={t('settings.ai.enabledDesc')}
        section="ai"
        checked={fields.enabled}
        onChange={(value) => change('enabled', value)}
      >
        <div className="inline-ai-settings__keys">
          <span>
            <kbd>Alt</kbd> + <kbd>\</kbd> {t('ai.manual')}
          </span>
          <span>
            <kbd>Tab</kbd> {t('ai.accept')}
          </span>
          <span>
            <kbd>Esc</kbd> {t('ai.dismiss')}
          </span>
        </div>
      </SettingFeature>
      <section className="inline-ai-settings__service">
        <div className="inline-ai-settings__heading">
          <h3 className="settings-group__label">
            <ApiOutlined />
            {t('ai.service')}
          </h3>
          {builtin && (
            <Button icon={<LinkOutlined />} loading={testing} onClick={probe}>
              {t('ai.test')}
            </Button>
          )}
        </div>
        <div className="settings-group__body">
          {builtin ? (
            <>
              <SettingRow label={t('settings.ai.endpoint')} desc={t('settings.ai.endpointDesc')}>
                <Input
                  aria-label={t('settings.ai.endpoint')}
                  autoComplete="off"
                  spellCheck={false}
                  value={fields.endpoint}
                  onChange={(event) => change('endpoint', event.target.value)}
                  onBlur={flushInlineSettings}
                />
              </SettingRow>
              <SettingRow label={t('settings.ai.model')}>
                <Input
                  aria-label={t('settings.ai.model')}
                  placeholder={t('ai.model')}
                  spellCheck={false}
                  value={fields.model}
                  onChange={(event) => change('model', event.target.value)}
                  onBlur={flushInlineSettings}
                />
              </SettingRow>
              <SettingRow
                label={t('settings.ai.key')}
                desc={nativeAi() ? t('ai.vault') : t('ai.session')}
              >
                <Input.Password
                  aria-label={t('settings.ai.key')}
                  autoComplete="off"
                  value={key}
                  placeholder={stored ? t('ai.existing') : t('ai.optional')}
                  onChange={(event) => change('key', event.target.value)}
                  onBlur={() => {
                    void flushInlineSettings();
                    setKey('');
                  }}
                />
              </SettingRow>
            </>
          ) : (
            <p>{t('ai.pluginConfig', { provider: fields.provider })}</p>
          )}
          <div
            role="status"
            className="inline-ai-settings__status"
            data-kind={connected ? 'success' : testing ? 'busy' : 'error'}
          >
            {connected && <CheckOutlined />}
            {feedback(t, status)}
          </div>
        </div>
      </section>
      <section className="inline-ai-settings__parameters">
        <h3 className="settings-group__label">
          <SettingOutlined />
          {t('ai.behavior')}
        </h3>
        <div className="inline-ai-settings__grid">
          {[
            ['delay', 150, 3000, 50],
            ['context', 256, 12000, 256],
            ['tokens', 16, 1024, 16],
          ].map(([name, min, max, step]) => (
            <SettingRow key={name} label={t(`settings.ai.${name}`)} desc={t(`ai.${name}Hint`)}>
              <InputNumber
                aria-label={t(`settings.ai.${name}`)}
                min={min}
                max={max}
                step={step}
                precision={0}
                value={fields[name]}
                onChange={(value) => change(name, value)}
                onBlur={flushInlineSettings}
              />
            </SettingRow>
          ))}
        </div>
      </section>
    </div>
  );
}
