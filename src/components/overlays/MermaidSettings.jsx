import { PercentWidth } from '@components/ui/Primitives';
import { useId, useRef, useState } from 'react';
import { Button, Segmented, Select, Tooltip } from '@components/ui';
import {
  ApartmentOutlined,
  CompressOutlined,
  EyeOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import MermaidRenderer from '@components/editor/MermaidRenderer';
import useConfigStore from '@store/useConfigStore';
import {
  MERMAID_BACKDROPS,
  MERMAID_DRAWING_STYLES,
  MERMAID_FALLBACK_THEMES,
  MERMAID_PALETTES,
} from '@utils/mermaidPreferences';
import { SettingGroup, SettingRow } from './SettingsFields';
import './mermaid-settings.scss';

/** 按用途组织图表选项。 */
function groupOptions(groups, t) {
  return Object.entries(groups).map(([group, entries]) => ({
    label: t(`settings.notes.mermaid.group.${group}`),
    options: entries.map(([value, label]) => ({ value, label })),
  }));
}

/** 绘制背景模式缩略图。 */
function BackdropSwatchArt({ pattern }) {
  return (
    <span className="mermaid-backdrop-chip__sample" data-pattern={pattern} aria-hidden="true">
      <svg viewBox="0 0 36 32" width="36" height="32" fill="none">
        {pattern === 'none' && (
          <path
            d="M12.5 21.5L23.5 10.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        )}
        {pattern === 'dots' && (
          <g fill="currentColor">
            {[6, 14, 22, 30].flatMap((cx) =>
              [5.5, 12.5, 19.5, 26.5].map((cy) => (
                <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.15" />
              )),
            )}
          </g>
        )}
        {pattern === 'blueprint' && (
          <g stroke="currentColor" strokeWidth="1">
            <path d="M9.5 0V32M18.5 0V32M27.5 0V32M0 8.5H36M0 16.5H36M0 24.5H36" />
          </g>
        )}
      </svg>
    </span>
  );
}

/** 选择图表底纹类型。 */
function BackdropPatternPicker({ label, options, value, onChange }) {
  const chipRefs = useRef([]);
  const dragging = useRef(false);
  const count = options.length;
  const selected = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  /** 将焦点移到相邻背景选项。 */
  const moveSelection = (nextIndex) => {
    const clamped = Math.max(0, Math.min(count - 1, nextIndex));
    if (options[clamped] && options[clamped].value !== value) {
      onChange(options[clamped].value);
    }
    chipRefs.current[clamped]?.focus();
  };

  /** 处理底纹选择快捷键。 */
  const handleKeyDown = (event) => {
    if (count <= 1) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      moveSelection((selected + 1) % count);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection((selected - 1 + count) % count);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveSelection(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveSelection(count - 1);
    }
  };

  return (
    <div
      className="mermaid-backdrop-picker"
      role="radiogroup"
      aria-label={label}
      onPointerDown={(event) => {
        dragging.current = event.pointerType === 'mouse' && event.button === 0;
      }}
      onPointerLeave={() => {
        dragging.current = false;
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      onPointerMove={(event) => {
        if (!dragging.current || event.buttons !== 1) return;
        const chip = event.target.closest('[role="radio"]');
        const index = chipRefs.current.indexOf(chip);
        if (index >= 0 && index !== selected) moveSelection(index);
      }}
    >
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <button
            key={option.value}
            ref={(node) => {
              chipRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            className="mermaid-backdrop-chip"
            data-pattern={option.value}
            onClick={() => onChange(option.value)}
            onKeyDown={handleKeyDown}
          >
            <BackdropSwatchArt pattern={option.value} />
            <span className="mermaid-backdrop-chip__label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 设置 Mermaid 的风格、配色和背景。调整回退主题时切换到官方引擎预览，修改风格或配色时恢复自动选择。 */
export default function MermaidSettings() {
  const { t } = useTranslation();
  const preferences = useConfigStore((state) => state.mermaid);
  const setConfig = useConfigStore((state) => state.setConfig);
  const [engine, setEngine] = useState('auto');
  const [zoom, setZoom] = useState(100);
  const surfaceRef = useRef(null);
  const previewLabel = useId();
  const fallbackDescription = useId();

  /** 应用图表偏好变化。 */
  const update = (key, value) => {
    setConfig('mermaid', { ...useConfigStore.getState().mermaid, [key]: value });
    if (key === 'fallbackTheme') setEngine('official');
    if (key === 'drawingStyle' || key === 'palette') setEngine('auto');
  };

  return (
    <div className="settings-studio mermaid-settings">
      <figure
        className="settings-studio__preview mermaid-settings__preview"
        aria-labelledby={previewLabel}
      >
        <div className="settings-studio__toolbar">
          <SettingGroup
            label={<span id={previewLabel}>{t('settings.notes.mermaid.preview')}</span>}
            icon={<EyeOutlined />}
          />
          <Segmented
            aria-label={t('settings.notes.mermaid.previewEngine')}
            className="settings-indent-segmented"
            value={engine}
            onChange={setEngine}
            options={[
              { value: 'auto', label: 'Agentic Mermaid' },
              { value: 'official', label: 'Mermaid 13' },
            ]}
          />
        </div>
        <div className="mermaid-settings__stage" ref={surfaceRef}>
          <div
            className="snapshot-modal__canvas-scroll"
            tabIndex={0}
            role="region"
            aria-labelledby={previewLabel}
          >
            <PercentWidth className="mermaid-settings__paper" percent={zoom}>
              <MermaidRenderer
                code={t('settings.notes.mermaid.sample')}
                engine={engine}
                eager
                settingsPreview
                surfaceRef={surfaceRef}
              />
            </PercentWidth>
          </div>
        </div>

        <div className="mermaid-settings__zoom">
          <Tooltip title={t('tree.zoomOut')}>
            <Button
              size="small"
              type="text"
              icon={<ZoomOutOutlined />}
              aria-label={t('tree.zoomOut')}
              disabled={zoom <= 50}
              onClick={() => setZoom((value) => value - 25)}
            />
          </Tooltip>
          <span>{zoom}%</span>
          <Tooltip title={t('tree.zoomIn')}>
            <Button
              size="small"
              type="text"
              icon={<ZoomInOutlined />}
              aria-label={t('tree.zoomIn')}
              disabled={zoom >= 200}
              onClick={() => setZoom((value) => value + 25)}
            />
          </Tooltip>
          <Tooltip title={t('settings.notes.mermaid.fit')}>
            <Button
              size="small"
              type="text"
              icon={<CompressOutlined />}
              aria-label={t('settings.notes.mermaid.fit')}
              onClick={() => setZoom(100)}
            />
          </Tooltip>
        </div>
      </figure>
      <section className="mermaid-settings__options">
        <SettingGroup label={t('settings.notes.mermaid.title')} icon={<ApartmentOutlined />} />
        <div className="mermaid-settings__controls">
          <SettingRow label={t('settings.notes.mermaid.drawingStyle')}>
            <Select
              aria-label={t('settings.notes.mermaid.drawingStyle')}
              virtual={false}
              showSearch
              optionFilterProp="label"
              value={preferences.drawingStyle}
              options={groupOptions(MERMAID_DRAWING_STYLES, t)}
              onChange={(value) => update('drawingStyle', value)}
            />
          </SettingRow>
          <SettingRow label={t('settings.notes.mermaid.palette')}>
            <Select
              aria-label={t('settings.notes.mermaid.palette')}
              virtual={false}
              showSearch
              optionFilterProp="label"
              value={preferences.palette}
              options={[
                { value: 'style', label: t('settings.notes.mermaid.followStyle') },
                ...groupOptions(MERMAID_PALETTES, t),
              ]}
              onChange={(value) => update('palette', value)}
            />
          </SettingRow>
          <SettingRow label={t('settings.notes.mermaid.fallbackTheme')}>
            <Select
              aria-label={t('settings.notes.mermaid.fallbackTheme')}
              aria-describedby={fallbackDescription}
              virtual={false}
              showSearch
              optionFilterProp="label"
              value={preferences.fallbackTheme}
              options={[
                { value: 'auto', label: t('settings.notes.mermaid.followApp') },
                ...groupOptions(MERMAID_FALLBACK_THEMES, t),
              ]}
              onChange={(value) => update('fallbackTheme', value)}
            />
          </SettingRow>
        </div>
        <p id={fallbackDescription} className="mermaid-settings__description">
          {t('settings.notes.mermaid.fallbackDesc')}
        </p>
        <div className="mermaid-settings__backdrop">
          <SettingRow label={t('settings.notes.mermaid.backdrop')}>
            <BackdropPatternPicker
              label={t('settings.notes.mermaid.backdrop')}
              value={preferences.backdrop}
              options={MERMAID_BACKDROPS.map((value) => ({
                value,
                label: t(`settings.notes.mermaid.backdrop.${value}`),
              }))}
              onChange={(value) => update('backdrop', value)}
            />
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
