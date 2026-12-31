import { useMemo, useRef, useState } from 'react';
import { Button, Segmented, Tooltip } from '@components/ui';
import {
  CameraOutlined,
  CodeOutlined,
  EyeOutlined,
  PictureOutlined,
  ReloadOutlined,
} from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import DownloadIcon from '@components/ui/DownloadIcon';
import ImageCopyIcon from '@components/ui/ImageCopyIcon';
import useSnapshotStore from '@store/useSnapshotStore';
import useThemeStore from '@store/useThemeStore';
import useConfigStore from '@store/useConfigStore';
import { useBackgroundImage } from '@hooks/useBackgroundImage';
import { selectBackgroundTransparency } from '@utils/workspaceBackground';
import { trimCommonIndent } from '@utils/snapshotCapture';
import {
  SnapshotControlsPanel,
  SnapshotSizeControls,
  SnapshotStagePreview,
} from './SnapshotStudioView';
import { SettingFeature } from './SettingsFields';
import './snapshot-modal.scss';

/** 按当前设置生成快照样例。 */
function getSampleCode(tabSize) {
  return [
    '\texport function greet(name) {',
    '\t\tif (!name) {',
    `\t\t${' '.repeat(tabSize)}return "Hello, Moki!";`,
    '\t\t}',
    '\t\treturn `Hello, ${name}!`;',
    '\t}',
  ].join('\n');
}

/** 配置快速截图的复制或保存动作及独立样式偏好，用代码和 Markdown 示例预览效果。 */
export default function QuickSnapshotSettings({ SettingGroup }) {
  const { t } = useTranslation();
  const quick = useSnapshotStore((s) => s.quick);
  const setQuickPref = useSnapshotStore((s) => s.setQuickPref);
  const resetQuickPrefs = useSnapshotStore((s) => s.resetQuickPrefs);

  const appTheme = useThemeStore((s) => s.theme);
  const fontFamilyBase = useConfigStore((s) => s.fontFamily);
  const tabSize = useConfigStore((s) => s.tabSize) || 2;
  const indentRainbowStyle = useConfigStore((s) => s.indentRainbowStyle) || 'surface';
  const backgroundEnabled = useConfigStore((s) => s.backgroundEnabled);
  const backgroundTransparency = useConfigStore(selectBackgroundTransparency);

  const [sampleMode, setSampleMode] = useState('code');
  const markdownBodyRef = useRef(null);
  const stageScrollRef = useRef(null);

  const dark = quick.cardTheme === 'auto' ? appTheme === 'dark' : quick.cardTheme === 'dark';
  const { url: backgroundUrl } = useBackgroundImage({ theme: dark ? 'dark' : 'light' });
  const effectiveCode = useMemo(() => {
    const sample = getSampleCode(tabSize);
    return quick.trimIndent ? trimCommonIndent(sample, tabSize) : sample;
  }, [quick.trimIndent, tabSize]);
  const codeFontFamily = `'${fontFamilyBase || 'JetBrains Mono'}', 'Source-HanSan', Consolas, monospace`;

  const markdownSample = t('snapshot.sampleMarkdown');

  return (
    <div className="settings-section snapshot-quick-settings">
      <SettingFeature section="quickSnapshot" description={t('settings.quickSnapshot.subtitle')}>
        <div
          className="snapshot-quick-settings__top-actions"
          role="group"
          aria-label={t('settings.quickSnapshot.action')}
        >
          <Segmented
            className="settings-indent-segmented"
            aria-label={t('settings.quickSnapshot.action')}
            value={quick.quickAction || 'copy'}
            onChange={(value) => setQuickPref('quickAction', value)}
            options={[
              {
                value: 'copy',
                label: (
                  <span className="snapshot-modal__mode-opt">
                    <ImageCopyIcon /> {t('snapshot.copyImage')}
                  </span>
                ),
              },
              {
                value: 'save',
                label: (
                  <span className="snapshot-modal__mode-opt">
                    <DownloadIcon /> {t('snapshot.saveImage')}
                  </span>
                ),
              },
            ]}
          />
          <Tooltip title={t('snapshot.reset')}>
            <Button
              className="snapshot-quick-settings__reset"
              icon={<ReloadOutlined />}
              aria-label={t('snapshot.reset')}
              onClick={resetQuickPrefs}
            />
          </Tooltip>
        </div>
      </SettingFeature>
      <div className="settings-studio">
        <section className="settings-studio__preview">
          <div className="settings-studio__toolbar">
            <SettingGroup label={t('snapshot.preview')} icon={<CameraOutlined />} />
            <Segmented
              className="settings-indent-segmented snapshot-modal__mode-switch"
              aria-label={t('snapshot.preview')}
              value={sampleMode}
              onChange={setSampleMode}
              options={[
                {
                  value: 'code',
                  label: (
                    <span className="snapshot-modal__mode-opt">
                      <CodeOutlined /> {t('snapshot.modeCode')}
                    </span>
                  ),
                },
                {
                  value: 'markdown',
                  label: (
                    <span className="snapshot-modal__mode-opt">
                      <EyeOutlined /> {t('snapshot.modeMarkdown')}
                    </span>
                  ),
                },
              ]}
            />
          </div>
          <SnapshotStagePreview
            className="snapshot-quick-settings__stage"
            prefs={quick}
            onPrefChange={setQuickPref}
            dark={dark}
            renderMode={sampleMode}
            title={sampleMode === 'markdown' ? 'notes.md' : 'greet.js'}
            effectiveCode={effectiveCode}
            markdownContent={markdownSample}
            documentPath=""
            markdownBodyRef={markdownBodyRef}
            language={sampleMode === 'markdown' ? 'markdown' : 'javascript'}
            startLine={1}
            codeFontFamily={codeFontFamily}
            tabSize={tabSize}
            indentRainbowStyle={indentRainbowStyle}
            appBackgroundEnabled={backgroundEnabled}
            appBackgroundUrl={backgroundUrl}
            appBackgroundTransparency={backgroundTransparency}
            scrollRef={stageScrollRef}
            fitPreview
          />
          <div className="snapshot-quick-settings__sizes">
            <SnapshotSizeControls prefs={quick} onPrefChange={setQuickPref} />
          </div>
        </section>
        <SnapshotControlsPanel
          prefs={quick}
          onPrefChange={setQuickPref}
          dark={dark}
          renderMode={sampleMode}
          showAllCodeToggles
          appBackgroundEnabled={backgroundEnabled}
          appBackgroundUrl={backgroundUrl}
          controlsTop={
            <SettingGroup label={t('settings.quickSnapshot.title')} icon={<PictureOutlined />} />
          }
          togglesHeading={
            <SettingGroup label={t('settings.quickSnapshot.details')} icon={<EyeOutlined />} />
          }
          embedded
        />
      </div>
    </div>
  );
}
