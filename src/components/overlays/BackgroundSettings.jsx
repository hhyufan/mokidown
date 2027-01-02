import { layout } from '@components/ui/layout';
import { useRef, useState } from 'react';
import { Button, Slider, Space, Switch } from '@components/ui';
import { DeleteOutlined, PictureOutlined } from '@components/ui/icons';
import { chooseBackground, IMAGE_TYPES, installBackground } from '@/services/backgroundSelection';
import { useTranslation } from 'react-i18next';
import useConfigStore from '@store/useConfigStore';
import useThemeStore from '@store/useThemeStore';
import useNotificationStore from '@store/useNotificationStore';
import { useBackgroundImage } from '@hooks/useBackgroundImage';
import {
  deleteBackgroundImage,
  getBackgroundTransparency,
  validateBackgroundImage,
} from '@utils/backgroundImage';
import { selectBackgroundTransparency } from '@utils/workspaceBackground';

/** 管理内置和自选背景。更换图片时先校验并保存新资源，写入设置成功后才清理旧图片。 */
export default function BackgroundSettings({ SettingGroup, SettingRow }) {
  const { t } = useTranslation();
  const config = useConfigStore();
  const theme = useThemeStore((state) => state.theme);
  const notify = useNotificationStore((state) => state.notify);
  const { url, error } = useBackgroundImage();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);

  /** 从本地选择壁纸。 */
  async function selectImage() {
    if (!window.__TAURI_INTERNALS__) {
      input.current?.click();
      return;
    }
    setBusy(true);
    try {
      const image = await chooseBackground(t('settings.background.images'));
      if (image) await installBackground(image);
    } catch {
      notify('error', t('notification.error'), t('settings.background.error'));
    } finally {
      setBusy(false);
    }
  }

  /** 保存用户上传的背景图。 */
  async function uploadImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      await validateBackgroundImage(file);
      await installBackground({ blob: file, name: file.name });
    } catch {
      notify('error', t('notification.error'), t('settings.background.error'));
    } finally {
      setBusy(false);
    }
  }

  /** 移除自定义壁纸。 */
  async function removeImage() {
    const id = config.backgroundImage;
    config.loadConfig(
      {
        backgroundImage: '',
        backgroundImageName: '',
        backgroundEnabled: config.defaultBackgroundEnabled && config.backgroundEnabled,
      },
      { updatedAt: Date.now() },
    );
    await deleteBackgroundImage(id).catch(() => {});
  }

  return (
    <SettingGroup label={t('settings.background.title')} icon={<PictureOutlined />}>
      <SettingRow
        label={t('settings.background.enable')}
        desc={t('settings.background.enableDesc')}
      >
        <Switch
          aria-label={t('settings.background.enable')}
          checked={config.backgroundEnabled}
          disabled={busy}
          onChange={(checked) => config.setConfig('backgroundEnabled', checked)}
        />
      </SettingRow>
      <SettingRow
        label={t('settings.background.default')}
        desc={t('settings.background.defaultDesc')}
      >
        <Switch
          aria-label={t('settings.background.default')}
          checked={config.defaultBackgroundEnabled}
          disabled={busy}
          onChange={(checked) =>
            config.loadConfig(
              { defaultBackgroundEnabled: checked, ...(checked && { backgroundEnabled: true }) },
              { updatedAt: Date.now() },
            )
          }
        />
      </SettingRow>
      <SettingRow
        label={t('settings.background.image')}
        desc={config.backgroundImageName || t('settings.background.imageDesc')}
      >
        <Space>
          <Button
            icon={<PictureOutlined aria-hidden="true" />}
            loading={busy}
            onClick={selectImage}
          >
            {t('settings.background.select')}
          </Button>
          {config.backgroundImage && (
            <Button
              danger
              icon={<DeleteOutlined aria-hidden="true" />}
              disabled={busy}
              onClick={removeImage}
            >
              {t('settings.background.remove')}
            </Button>
          )}
        </Space>
        <input
          ref={input}
          type="file"
          hidden
          accept={Object.values(IMAGE_TYPES).join(',')}
          aria-label={t('settings.background.select')}
          onChange={uploadImage}
        />
      </SettingRow>
      {error && (
        <div className="setting-background__error" role="alert">
          {t('settings.background.error')}
        </div>
      )}
      {config.backgroundEnabled && !config.defaultBackgroundEnabled && (
        <>
          {['light', 'dark'].map((mode) => (
            <SettingRow
              key={mode}
              label={t(`settings.background.${mode}`)}
              desc={t('settings.background.transparencyDesc')}
            >
              <div className="setting-background__slider">
                <Slider
                  min={0}
                  max={100}
                  step={1}
                  ariaLabelForHandle={t(`settings.background.${mode}`)}
                  value={getBackgroundTransparency(config.backgroundTransparency, mode)}
                  onChange={(value) =>
                    config.setConfig('backgroundTransparency', {
                      ...config.backgroundTransparency,
                      [mode]: value,
                    })
                  }
                  tooltip={{
                    /** 显示背景设置的当前值。 */
                    formatter: (value) => `${value}%`,
                  }}
                />
                <span>{getBackgroundTransparency(config.backgroundTransparency, mode)}%</span>
              </div>
            </SettingRow>
          ))}
        </>
      )}
      {url && (
        <div className={`setting-background__preview setting-background__preview--${theme}`}>
          <img
            src={url}
            alt={t('settings.background.preview')}
            {...layout.opacity(
              (100 - getBackgroundTransparency(selectBackgroundTransparency(config), theme)) / 100,
            )}
          />
          <span>{t('settings.background.preview')}</span>
        </div>
      )}
    </SettingGroup>
  );
}
