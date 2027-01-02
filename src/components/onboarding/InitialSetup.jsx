import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import AppDialog from '@components/overlays/AppDialog';
import SettingsArtwork from '@components/overlays/SettingsArtwork';
import { Button, Checkbox, Switch } from '@components/ui';
import AppMark from '@components/ui/AppMark';
import { layout } from '@components/ui/layout';
import {
  ArrowLeftOutlined,
  CheckOutlined,
  FileAddOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  HistoryOutlined,
  MoonOutlined,
  PictureOutlined,
  SaveOutlined,
  SunOutlined,
  StopOutlined,
} from '@components/ui/icons';
import MokiAmbient from '@components/moki/MokiAmbient';
import MokiSprite from '@components/moki/MokiSprite';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import { useAppearancePreview } from '@store/useAppearancePreview';
import { chooseBackground, installBackground } from '@/services/backgroundSelection';
import { loadMilkdownEditor } from '@utils/editorRendererBoot';
import { getDefaultBackgroundUrl } from '@utils/workspaceBackground';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import { isWindowsTauri } from '@utils/platform';
import './initial-setup.scss';

const steps = ['language', 'appearance', 'preferences', 'launch'];
const languages = ['zh', 'en'];
const backgrounds = [
  ['none', StopOutlined],
  ['default', PictureOutlined],
  ['custom', FolderOpenOutlined],
];
const preferences = [
  ['useMokiFileDialog', FolderOpenOutlined],
  ['autoSave', SaveOutlined],
  ['restoreLastSession', HistoryOutlined],
  ['startupAnimation', StartupIcon],
];

/** 以播放图标标识启动动画。 */
function StartupIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8.5 15.5 12 10 15.5Z" strokeLinejoin="round" />
    </svg>
  );
}

/** 首屏保留两种语言的原名和标题，选中时按官网文 / A 的动效交换主次。 */
function Language({ t, language, setLanguage }) {
  const alternate = language === 'zh' ? 'en' : 'zh';
  return (
    <>
      <div className="moki-setup__language-art" data-locale={language}>
        <SettingsArtwork section="locale">
          <text className="moki-setup__glyph moki-setup__glyph--zh" x="0" y="0">
            {t('setup.languageGlyph', { lng: 'zh' })}
          </text>
          <text className="moki-setup__glyph moki-setup__glyph--en" x="0" y="0">
            {t('setup.languageGlyph', { lng: 'en' })}
          </text>
        </SettingsArtwork>
      </div>
      <h2>{t('setup.languageTitle')}</h2>
      <p lang={alternate}>{t('setup.languageTitle', { lng: alternate })}</p>
      <div
        className="moki-setup__languages"
        role="group"
        aria-label={t('settings.general.language')}
      >
        {languages.map((key) => (
          <button
            type="button"
            key={key}
            lang={key}
            aria-pressed={language === key}
            data-setup-language={key}
            onClick={() => setLanguage(key)}
          >
            {key === 'zh' ? t('settings.general.languageZh') : 'English'}
            <span className="moki-setup__check" aria-hidden="true">
              {language === key && <CheckOutlined />}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

/** 在初始设置和启动摘要中显示同一项选择的名称。 */
function backgroundName(t, source, custom) {
  return source === 'custom' && custom ? custom.name : t(`setup.background.${source}`);
}

/** 两种主题独立计算壁纸和透明度，缩略图和窗口使用同一份草稿。 */
function previewBackground(source, custom, mode) {
  const config = useConfigStore.getState();
  const builtIn = source === 'default';
  return {
    url: builtIn
      ? getDefaultBackgroundUrl({ defaultBackgroundEnabled: true }, mode)
      : source === 'custom'
        ? custom?.url
        : '',
    transparency: builtIn ? config.defaultBackgroundTransparency : config.backgroundTransparency,
  };
}

/** 用欢迎页的标题、常用入口和日夜立绘展示实际编辑器配色。 */
function ThemePreview({ t, mode, source, custom }) {
  const { url, transparency } = previewBackground(source, custom, mode);
  return (
    <span
      aria-hidden="true"
      className="moki-setup__preview"
      {...layout.snapshotSurface(
        mode === 'dark',
        getBackgroundTransparency(transparency, mode),
        url,
      )}
    >
      <span className="moki-setup__workspace">
        <strong>
          <span>#</span>Notes
        </strong>
        <span>
          <FileAddOutlined />
          {t('moki.newDocument')}
        </span>
        <span>
          <FileTextOutlined />
          {t('moki.openFile')}
        </span>
        <span>
          <FolderOpenOutlined />
          {t('moki.openFolder')}
        </span>
      </span>
      <span className="moki-setup__portrait">
        <span className="moki-welcome__orbit" />
        <MokiAmbient />
        <MokiSprite theme={mode} />
      </span>
    </span>
  );
}

/** 明暗主题并排对照，背景来源只选一次。 */
function Appearance({ t, theme, setTheme, source, custom, selectImage, busy }) {
  return (
    <>
      <h2>{t('setup.appearanceTitle')}</h2>
      <p>{t('setup.appearanceHint')}</p>
      <div className="moki-setup__themes" role="group" aria-label={t('setup.appearance')}>
        {['light', 'dark'].map((mode) => (
          <button
            key={mode}
            type="button"
            className="moki-setup__theme"
            data-setup-theme={mode}
            aria-pressed={theme === mode}
            disabled={busy}
            onClick={() => setTheme(mode)}
          >
            <ThemePreview {...{ t, mode, source, custom }} />
            <span className="moki-setup__caption">
              {mode === 'light' ? <SunOutlined /> : <MoonOutlined />}
              {t(`moki.theme.${mode}`)}
              <span className="moki-setup__check" aria-hidden="true">
                {theme === mode && <CheckOutlined />}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div
        className="moki-setup__backgrounds"
        role="group"
        aria-label={t('settings.background.title')}
      >
        {backgrounds.map(([key, Icon]) => {
          const image = key === 'custom' && custom?.url;
          return (
            <button
              type="button"
              key={key}
              data-setup-background={key}
              aria-pressed={source === key}
              onClick={() => selectImage(key)}
              disabled={busy}
            >
              {image ? <img src={image} alt="" /> : <Icon />}
              <span>{backgroundName(t, key, custom)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** 只列当前平台实际支持的开关，保留原设置页的默认值。 */
function Preferences({ t, options, change }) {
  return (
    <>
      <h2>{t('setup.preferencesTitle')}</h2>
      <p>{t('setup.preferencesHint')}</p>
      <div className="moki-setup__options">
        {preferences.map(([key, Icon]) => {
          if (!(key in options)) return null;
          const label = t(`setup.${key}`);
          return (
            <div className="moki-setup__option" key={key}>
              <span className="moki-setup__option-icon">
                <Icon />
              </span>
              <div>
                <strong>{label}</strong>
                <p id={'setup-' + key}>{t(`setup.${key}Hint`)}</p>
              </div>
              <Switch
                aria-label={label}
                aria-describedby={'setup-' + key}
                data-setup-file-dialog={key === 'useMokiFileDialog' || undefined}
                checked={options[key]}
                onChange={(value) => change({ ...options, [key]: value })}
              />
            </div>
          );
        })}
      </div>
    </>
  );
}

/** 启动前可以取消勾选导览，不改变前两步的选择。 */
function Launch({ t, theme, source, custom, tour, setTour, busy }) {
  useEffect(() => {
    // 只预加载代码，确认启动后才创建笔记。加载失败时由编辑器挂载流程重试。
    if (tour) void loadMilkdownEditor().catch(() => {});
  }, [tour]);

  return (
    <>
      <div className="moki-setup__ready">
        <div className="moki-setup__portrait">
          <span className="moki-welcome__orbit" />
          <MokiAmbient />
          <MokiSprite theme={theme} art="themes" />
        </div>
        <h2>{t('setup.launchTitle')}</h2>
        <p>
          {t(`moki.theme.${theme}`)} / {backgroundName(t, source, custom)}
        </p>
      </div>
      <Checkbox
        className="moki-setup__tour"
        data-setup-tour=""
        disabled={busy}
        checked={tour}
        onChange={(event) => setTour(event.target.checked)}
      >
        {t('setup.startTour')}
      </Checkbox>
      <p className="moki-setup__tour-hint">{t('setup.tourHint')}</p>
    </>
  );
}

/** 仅在空白桌面主窗口首次进入时显示。预览和配置草稿在确认启动前不写入偏好。 */
export default function InitialSetup({ onLaunch }) {
  const { i18n } = useTranslation();
  const [index, setIndex] = useState(0);
  const [language, setLanguage] = useState(() => useConfigStore.getState().language);
  const [theme, setTheme] = useState(() => useThemeStore.getState().theme);
  const [options, setOptions] = useState(() => {
    const config = useConfigStore.getState();
    return Object.fromEntries(
      preferences
        .filter(([key]) => key !== 'useMokiFileDialog' || isWindowsTauri())
        .map(([key]) => [key, config[key] !== false]),
    );
  });
  const [source, setSource] = useState('default');
  const [custom, setCustom] = useState(null);
  const [tour, setTour] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const body = useRef(null);
  const t = i18n.getFixedT(language);
  const step = steps[index];

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    useAppearancePreview.setState({
      theme,
      background: previewBackground(source, custom, theme),
    });
  }, [theme, source, custom]);

  useLayoutEffect(() => {
    body.current?.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(
    () => () => {
      document.documentElement.dataset.theme = useThemeStore.getState().theme;
      useAppearancePreview.setState({ theme: null, background: null });
    },
    [],
  );
  useEffect(
    () => () => {
      if (custom) URL.revokeObjectURL(custom.url);
    },
    [custom],
  );

  /** 取消选图不改变已选背景，既有的临时图片可再次选中。 */
  async function selectImage(key) {
    setError('');
    if (key === 'custom' && (!custom || source === key)) {
      setBusy(true);
      try {
        const image = await chooseBackground(t('settings.background.images'));
        if (!image) return;
        setCustom({ ...image, url: URL.createObjectURL(image.blob) });
      } catch {
        setError('settings.background.error');
        return;
      } finally {
        setBusy(false);
      }
    }
    setSource(key);
  }

  /** 切页保留草稿，小窗口中把新的一步滚回开头。 */
  function changePage(page) {
    setIndex(page);
    setError('');
  }

  /** 确认后先保存所选资源和偏好，再允许真实编辑器开始导览。 */
  async function next() {
    if (step !== 'launch') return changePage(index + 1);
    setBusy(true);
    try {
      const config = { ...options, language };
      if (source === 'custom') await installBackground(custom, config);
      else
        useConfigStore.getState().loadConfig(
          {
            ...config,
            backgroundEnabled: source === 'default',
            defaultBackgroundEnabled: source === 'default',
          },
          { updatedAt: Date.now() },
        );
      useThemeStore.getState().setTheme(theme);
      await i18n.changeLanguage(language);
      onLaunch(tour);
    } catch {
      setError('setup.saveError');
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      width={788}
      rootClassName="moki-setup-root"
      aria-label={t('setup.title')}
      closable={false}
      maskClosable={false}
      keyboard={!busy}
      onCancel={() => !busy && onLaunch(false)}
      footer={null}
    >
      <section className="moki-setup" data-step={step} lang={language}>
        <header>
          <AppMark size={23} variant="wordmark" />
          <ol className="moki-setup__steps" aria-label={t('setup.title')}>
            {steps.map((name) => (
              <li
                key={name}
                aria-current={name === step ? 'step' : undefined}
                aria-label={t(`setup.${name}`)}
              />
            ))}
          </ol>
        </header>
        <div className="moki-setup__body" key={step} ref={body} tabIndex={-1} aria-live="polite">
          {step === 'language' && <Language {...{ t, language, setLanguage }} />}
          {step === 'appearance' && (
            <Appearance {...{ t, theme, setTheme, source, custom, selectImage, busy }} />
          )}
          {step === 'preferences' && <Preferences t={t} options={options} change={setOptions} />}
          {step === 'launch' && <Launch {...{ t, theme, source, custom, tour, setTour, busy }} />}
          {error && <p role="alert">{t(error)}</p>}
        </div>
        <footer>
          {index > 0 && (
            <Button
              className="moki-setup__back"
              type="text"
              disabled={busy}
              onClick={() => changePage(index - 1)}
            >
              <ArrowLeftOutlined /> {t('onboarding.previous')}
            </Button>
          )}
          <Button
            type="primary"
            className="moki-setup__next"
            disabled={busy}
            onClick={next}
            loading={busy && step === 'launch'}
          >
            {t(step === 'launch' ? 'setup.launchButton' : 'onboarding.next')}
          </Button>
          {step !== 'launch' && (
            <Button
              className="moki-setup__skip"
              type="text"
              disabled={busy}
              onClick={() => onLaunch(false)}
            >
              {t('setup.skip')}
            </Button>
          )}
        </footer>
      </section>
    </AppDialog>
  );
}
