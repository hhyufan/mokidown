import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getVersion } from '@tauri-apps/api/app';
import AppMark from '@components/ui/AppMark';
import MokiSprite from '@components/moki/MokiSprite';
import { Button } from '@components/ui';
import {
  ArrowRightOutlined,
  DownloadOutlined,
  ExportOutlined,
  FileTextOutlined,
  GithubOutlined,
  GlobalOutlined,
  HistoryOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  StarFilled,
} from '@components/ui/icons';
import { REPO_URL, SITE_URL, INSTALLER_URL } from '@/configs/repository';
import { resolveInstallerUrl } from '@utils/installerDownload';
import { openEditorLink } from '@utils/editorLinks';
import { openExternal } from '@utils/tauriApi';
import { canCheckUpdates } from '@utils/appUpdater';
import { isWebDemo } from '@utils/webDemo';
import { dispatchHotkeyCommand } from '@utils/hotkeyCommands';
import useUpdateStore from '@store/useUpdateStore';
import useNotificationStore from '@store/useNotificationStore';
import { SettingGroup } from './SettingsFields';
import './about-settings.scss';

/** 按宿主能力提供版本、更新和下载入口，避免浏览其他设置时访问发布服务。 */
export default function AboutSettings({ showCharacter }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(import.meta.env.VITE_APP_VERSION);
  const [installerUrl, setInstallerUrl] = useState(INSTALLER_URL);
  const updateStage = useUpdateStore((s) => s.stage);
  const notify = useNotificationStore((s) => s.notify);
  const web = isWebDemo();
  const updating = ['checking', 'downloading', 'installing'].includes(updateStage);

  useEffect(() => {
    let alive = true;
    // 先显示构建版本。桌面以应用实际版本为准，网页预解析下载地址以保留原生链接点击。
    if (window.__TAURI_INTERNALS__) {
      getVersion()
        .then((value) => {
          if (alive && value) setVersion(value);
        })
        .catch(() => {});
    }
    if (web) {
      resolveInstallerUrl()
        .then((url) => {
          if (alive) setInstallerUrl(url);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [web]);

  /** 普通链接遵守编辑器的网页打开偏好，安装包交给系统下载。 */
  async function visit(url) {
    try {
      if (url === INSTALLER_URL) await openExternal(await resolveInstallerUrl());
      else await openEditorLink(url, { browserFallback: true });
    } catch (error) {
      notify('error', t('notification.error'), error?.message || String(error));
    }
  }

  const links = [
    ['repository', GithubOutlined, REPO_URL.replace('https://github.com/', ''), REPO_URL],
    ['website', GlobalOutlined, new URL(SITE_URL).hostname, SITE_URL],
    ['license', FileTextOutlined, 'GPL-3.0-only', REPO_URL + '/blob/main/LICENSE'],
  ];

  return (
    <div className="settings-section settings-about">
      <section className="settings-hero settings-about__hero" aria-label={t('app.name')}>
        <div className="settings-about__brand">
          <h2 className="settings-about__identity" aria-label={t('app.name')}>
            <AppMark variant="wordmark" size={48} />
            {version && (
              <span className="settings-about__version" aria-label={t('settings.about.version')}>
                v{version}
              </span>
            )}
          </h2>
          <p className="settings-about__tagline">{t('settings.about.tagline')}</p>
          <div className="settings-about__actions">
            {canCheckUpdates() && (
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                loading={updating}
                onClick={() => useUpdateStore.getState().check()}
              >
                {t('sidebar.footer.checkUpdates')}
              </Button>
            )}
            {web ? (
              <Button
                type="primary"
                icon={<DownloadOutlined />}
                href={installerUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t('settings.about.installer')}
              </Button>
            ) : (
              canCheckUpdates() && (
                <Button icon={<DownloadOutlined />} onClick={() => visit(INSTALLER_URL)}>
                  {t('settings.about.installer')}
                </Button>
              )
            )}
            <a
              className="settings-about__link"
              href={REPO_URL + '/releases'}
              onClick={(event) => {
                event.preventDefault();
                visit(event.currentTarget.href);
              }}
            >
              <HistoryOutlined />
              <span className="settings-about__link-label">{t('tasks.releaseNotes')}</span>
            </a>
          </div>
        </div>
        <div className="settings-about__art" aria-hidden="true">
          <svg viewBox="0 0 360 270" fill="none">
            <g stroke="currentColor" opacity=".36" transform="rotate(-22 180 135)">
              <ellipse cx="180" cy="135" rx="184" ry="70" />
              <ellipse cx="180" cy="135" rx="164" ry="108" strokeDasharray="3 7" />
              <circle cx="36" cy="91" r="5" fill="currentColor" />
              <circle cx="305" cy="187" r="3" fill="currentColor" />
            </g>
            <path fill="#ffc861" d="M71 36q2 12 13 14-11 2-13 14-2-12-13-14 11-2 13-14" />
            <path
              fill="currentColor"
              d="M285 35q2 10 11 12-9 2-11 12-2-10-11-12 9-2 11-12M51 201q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8"
            />
          </svg>
          {showCharacter && <MokiSprite art="bust" />}
        </div>
      </section>

      <SettingGroup label={t('settings.group.about')} icon={<InfoCircleOutlined />}>
        <dl className="settings-about__meta">
          <div>
            <dt>
              <AppMark size={18} />
              {t('settings.about.author')}
            </dt>
            <dd>{t('settings.about.authorDesc')}</dd>
          </div>
          <div>
            <dt>
              <AppMark variant="moki" size={18} />
              {t('onboarding.title')}
            </dt>
            <dd>
              <Button size="small" data-tour-start onClick={() => dispatchHotkeyCommand('onboarding')}>
                {t('onboarding.start')} <ArrowRightOutlined />
              </Button>
            </dd>
          </div>
          {links.map(([key, Icon, value, url]) => (
            <div key={key}>
              <dt>
                <Icon />
                {t(`settings.about.${key}`)}
              </dt>
              <dd>
                <button className="settings-about__link" type="button" onClick={() => visit(url)}>
                  <span className="settings-about__link-label">{value}</span>
                  <ExportOutlined />
                </button>
              </dd>
            </div>
          ))}
        </dl>
      </SettingGroup>
      <button type="button" className="settings-about__star" onClick={() => visit(REPO_URL)}>
        <StarFilled />
        <span className="settings-about__link-label">{t('settings.about.starHint')}</span>
      </button>
    </div>
  );
}
