import { layout } from '@components/ui/layout';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Segmented, Slider, Switch, Tooltip } from '@components/ui';
import { CameraOutlined, CloseOutlined, ReloadOutlined, StopOutlined } from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import { getBackgroundTransparency } from '@utils/backgroundImage';
import { useStageMaxCardWidth } from '@hooks/useStageMaxCardWidth';
import { DEFAULT_SNAPSHOT_PREFS } from '@store/useSnapshotStore';
import {
  SNAPSHOT_BACKDROPS,
  backdropCssGradient,
  formatLanguageLabel,
  getCardPalette,
  getSnapshotFramePadding,
  snapshotMarkdownVariables,
} from '@utils/snapshotExport';
import SnapshotCodePreview from './SnapshotCodePreview';
import SnapshotMarkdownBody from './SnapshotMarkdownBody';
import ColorPicker from '@components/ui/ColorPicker';
import { TEXT_COLOR_PRESETS } from '@utils/color';

/** 按当前偏好预览代码或 Markdown 截图，拖动卡片调整宽度时受舞台可用空间限制。 */
export function SnapshotStagePreview({
  prefs,
  onPrefChange,
  dark,
  renderMode,
  title,
  onTitleChange,
  titleEditable = false,
  effectiveCode = '',
  markdownContent = '',
  selectionHtml,
  documentPath = '',
  markdownBodyRef,
  language = 'plaintext',
  startLine = 1,
  codeFontFamily,
  tabSize = 2,
  indentRainbowStyle = 'surface',
  appBackgroundEnabled = false,
  appBackgroundUrl = '',
  appBackgroundTransparency,
  scrollRef,
  fitPreview = false,
  maxCardWidth = 960,
  className = '',
}) {
  const { t } = useTranslation();
  const [resizing, setResizing] = useState(false);
  const frameRef = useRef(null);
  const [zoom, setZoom] = useState(1);

  useLayoutEffect(() => {
    if (!fitPreview) return;
    const canvas = scrollRef.current;
    const frame = frameRef.current;
    /** 用布局尺寸计算等比预览，给四周和拖拽手柄留白，避免窗口宽度改写导出尺寸。 */
    function fitFrame() {
      if (!frame.offsetWidth || !frame.offsetHeight) return;
      const scale = Math.min(
        (canvas.clientWidth - 32) / frame.offsetWidth,
        (canvas.clientHeight - 32) / frame.offsetHeight,
        1,
      );
      if (scale > 0) setZoom(Math.floor(scale * 100) / 100);
    }
    fitFrame();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(fitFrame);
    observer.observe(canvas);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fitPreview, scrollRef]);

  const {
    backdrop,
    customBackdropColor = '#4091ff',
    padding,
    radius,
    shadow,
    windowStyle,
    showFileName,
    showFileType,
    showLineNumbers,
    showIndentMarkers,
    showIndentRainbow,
    showWatermark,
    useAppBackground,
    cardWidth,
  } = prefs;

  const minCardWidth = Math.min(400, maxCardWidth);
  const effectiveCardWidth = Math.max(minCardWidth, Math.min(cardWidth, maxCardWidth));

  const hasAppBackground = Boolean(appBackgroundEnabled && appBackgroundUrl);
  const activeAppBackground = Boolean(useAppBackground && hasAppBackground);
  const palette = useMemo(
    () => getCardPalette(dark, activeAppBackground),
    [dark, activeAppBackground],
  );

  const codeOptions = useMemo(() => ({
    dark,
    startLine,
    tabSize,
    showLineNumbers,
    showIndentMarkers,
    showIndentRainbow,
    indentRainbowStyle,
    fontSize: 13.5,
    fontFamily: codeFontFamily,
    foreground: palette.text,
    muted: palette.muted,
    ariaLabel: t('snapshot.preview'),
  }), [
    dark, startLine, tabSize, showLineNumbers, showIndentMarkers, showIndentRainbow,
    indentRainbowStyle, codeFontFamily, palette.text, palette.muted, t,
  ]);

  const transparency = getBackgroundTransparency(appBackgroundTransparency, dark ? 'dark' : 'light');

  /** 开始拖动卡片边缘。 */
  const startCardResize = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const initialWidth = effectiveCardWidth;
    setResizing(true);
    /** 按拖动距离调整卡片。 */
    const onMove = (moveEvent) => {
      const delta = ((moveEvent.clientX - startX) * 2) / zoom;
      const next = Math.max(
        minCardWidth,
        Math.min(maxCardWidth, Math.round((initialWidth + delta) / 10) * 10),
      );
      onPrefChange('cardWidth', next);
    };
    /** 结束尺寸修改。 */
    const onUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const stagePad = getSnapshotFramePadding(backdrop, padding);
  const stageBackground = stagePad
    ? backdropCssGradient(backdrop, dark, customBackdropColor)
    : 'none';
  const badgeText = renderMode === 'markdown' ? 'Markdown' : formatLanguageLabel(language);

  return (
    <section
      className={`snapshot-modal__stage${className ? ` ${className}` : ''}`}
      aria-label={t('snapshot.preview')}
    >
      <div className="snapshot-modal__canvas-scroll" ref={scrollRef}>
        <div
          className={`snapshot-frame${stagePad === 0 ? ' snapshot-frame--bare' : backdrop === 'transparent' ? ' snapshot-frame--transparent' : ''}`}
          ref={frameRef}
          {...layout.snapshotStage(stagePad, radius, stageBackground, fitPreview ? zoom : undefined)}
        >
          <div
            className={`snapshot-card${dark ? ' snapshot-card--dark' : ' snapshot-card--light'}${shadow && stagePad ? ' snapshot-card--shadow' : ''}`}
            {...layout.snapshotCard(effectiveCardWidth, radius, snapshotMarkdownVariables(palette))}
          >
            {activeAppBackground && (
              <div className="snapshot-card__wallpaper" {...layout.snapshotSurface(dark, transparency, activeAppBackground && appBackgroundUrl)} aria-hidden="true" />
            )}
            {windowStyle !== 'none' && (
              <div className={`snapshot-card__header snapshot-card__header--${windowStyle}`}>
                <div className="snapshot-card__chrome">
                  {windowStyle === 'mac' && (
                    <span className="snapshot-card__dots" aria-hidden="true">
                      <i className="is-red" />
                      <i className="is-yellow" />
                      <i className="is-green" />
                    </span>
                  )}
                  {windowStyle === 'moki' && (
                    <span className="snapshot-card__moki-dot" aria-hidden="true">
                      M
                    </span>
                  )}
                </div>
                {showFileName ? (
                  titleEditable ? (
                    <input
                      className="snapshot-card__title-input"
                      aria-label={t('snapshot.cardTitle')}
                      value={title}
                      placeholder={t('snapshot.titlePlaceholder')}
                      onChange={(event) => onTitleChange?.(event.target.value)}
                    />
                  ) : (
                    <span className="snapshot-card__title-text">{title}</span>
                  )
                ) : (
                  <span className="snapshot-card__title-spacer" aria-hidden="true" />
                )}
                {showFileType && <span className="snapshot-card__lang">{badgeText}</span>}
              </div>
            )}

            <div
              className={`snapshot-card__body${renderMode === 'markdown' ? ' snapshot-card__body--markdown' : ' snapshot-card__body--code'}`}
            >
              {renderMode === 'markdown' ? (
                <SnapshotMarkdownBody
                  content={markdownContent}
                  selectionHtml={selectionHtml}
                  dark={dark}
                  documentPath={documentPath}
                  contentRef={markdownBodyRef}
                />
              ) : (
                <SnapshotCodePreview code={effectiveCode} language={language} options={codeOptions} />
              )}
            </div>

            {showWatermark && (
              <div className="snapshot-card__watermark" aria-hidden="true">
                <span className="snapshot-card__watermark-dot">M</span>
                <span>MokiDown</span>
              </div>
            )}

            <div
              className={`snapshot-card__resize-handle${resizing ? ' is-active' : ''}`}
              role="separator"
              aria-orientation="vertical"
              aria-label={t('snapshot.width')}
              onMouseDown={startCardResize}
            >
              {resizing && (
                <span className="snapshot-card__width-badge">{effectiveCardWidth}px</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** 共享留白与宽度的取值规则，快速截图使用完整导出范围，工坊按舞台宽度设上限。 */
export function SnapshotSizeControls({ prefs, onPrefChange, maxCardWidth = 960 }) {
  const { t } = useTranslation();
  const { backdrop, padding, cardWidth } = prefs;
  const framePadding = getSnapshotFramePadding(backdrop, padding);
  const minCardWidth = Math.min(400, maxCardWidth);
  const effectiveCardWidth = Math.max(minCardWidth, Math.min(cardWidth, maxCardWidth));

  /** 更新卡片周围的留白。 */
  const setFramePadding = (value) => {
    if (value > 0 && backdrop === 'none') onPrefChange('backdrop', DEFAULT_SNAPSHOT_PREFS.backdrop);
    onPrefChange('padding', value);
  };

  return (
    <>
      <div className="snapshot-control snapshot-control--size">
        <div className="snapshot-control__row">
          <span className="snapshot-control__label">{t('snapshot.padding')}</span>
          <span className="snapshot-control__value">{framePadding}px</span>
        </div>
        <Slider
          ariaLabelForHandle={t('snapshot.padding')}
          min={0}
          max={80}
          value={framePadding}
          onChange={setFramePadding}
          tooltip={{ open: false }}
        />
      </div>

      <div className="snapshot-control snapshot-control--size">
        <div className="snapshot-control__row">
          <span className="snapshot-control__label">{t('snapshot.width')}</span>
          <span className="snapshot-control__value">{effectiveCardWidth}px</span>
        </div>
        <Slider
          ariaLabelForHandle={t('snapshot.width')}
          min={minCardWidth}
          max={maxCardWidth}
          step={10}
          value={effectiveCardWidth}
          onChange={(value) => onPrefChange('cardWidth', value)}
          tooltip={{ open: false }}
        />
      </div>
    </>
  );
}

/** 编辑截图卡片和导出选项。关闭背景时同步清零边距，重新选择背景时恢复必要的留白。 */
export function SnapshotControlsPanel({
  prefs,
  onPrefChange,
  dark,
  renderMode,
  showAllCodeToggles = false,
  appBackgroundEnabled = false,
  appBackgroundUrl = '',
  maxCardWidth = 960,
  controlsTop = null,
  togglesHeading = null,
  footer = null,
  embedded = false,
}) {
  const { t } = useTranslation();
  const {
    backdrop,
    customBackdropColor = '#4091ff',
    cardTheme,
    padding,
    shadow,
    windowStyle,
    showFileName,
    showFileType,
    showLineNumbers,
    showIndentMarkers,
    trimIndent,
    showIndentRainbow,
    showWatermark,
    useAppBackground,
    scale,
  } = prefs;

  const hasAppBackground = Boolean(appBackgroundEnabled && appBackgroundUrl);
  const showCodeControls = showAllCodeToggles || renderMode === 'code';
  const framePadding = getSnapshotFramePadding(backdrop, padding);
  const activeBackdrop = framePadding ? backdrop : 'none';

  /** 应用选中的背景方案。 */
  const selectBackdrop = (id) => {
    if (id === 'none') {
      onPrefChange('padding', 0);
      return;
    }
    onPrefChange('backdrop', id);
    if (framePadding === 0) onPrefChange('padding', DEFAULT_SNAPSHOT_PREFS.padding);
  };

  return (
    <aside
      className={`snapshot-modal__controls${embedded ? ' snapshot-modal__controls--embedded' : ''}`}
      aria-label={t('snapshot.settings')}
    >
      <div className="snapshot-modal__controls-scroll">
        {controlsTop}

        <div className="snapshot-control snapshot-control--backdrop">
          <div className="snapshot-control__label">{t('snapshot.backdropLabel')}</div>
          <div className="snapshot-swatches" role="radiogroup" aria-label={t('snapshot.backdropLabel')}>
            {SNAPSHOT_BACKDROPS.map((item) => {
              const bg = backdropCssGradient(item.id, dark);
              const active = activeBackdrop === item.id;
              return (
                <Tooltip key={item.id} title={t(item.labelKey)}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={t(item.labelKey)}
                    className={`snapshot-swatch snapshot-swatch--${item.id}${active ? ' is-active' : ''}`}
                    {...layout.background(bg)}
                    onClick={() => selectBackdrop(item.id)}
                  >
                    {item.id === 'none' && <StopOutlined aria-hidden="true" />}
                  </button>
                </Tooltip>
              );
            })}
          </div>
          <div className="snapshot-control__custom-color">
            <span className="snapshot-control__sublabel">{t('snapshot.backdrop.custom')}</span>
            <ColorPicker
              size="small"
              allowAlpha
              value={customBackdropColor}
              presets={TEXT_COLOR_PRESETS}
              previewOnPick
              className={activeBackdrop === 'custom' ? 'is-active-backdrop' : undefined}
              onChange={(color) => {
                onPrefChange('customBackdropColor', color);
                selectBackdrop('custom');
              }}
            />
          </div>
        </div>

        <div className="snapshot-control">
          <div className="snapshot-control__label">{t('snapshot.theme')}</div>
          <Segmented
            block
            aria-label={t('snapshot.theme')}
            className="settings-indent-segmented"
            value={cardTheme}
            onChange={(value) => onPrefChange('cardTheme', value)}
            options={[
              { value: 'auto', label: t('snapshot.themeAuto') },
              { value: 'light', label: t('snapshot.themeLight') },
              { value: 'dark', label: t('snapshot.themeDark') },
            ]}
          />
        </div>

        <div className="snapshot-control">
          <div className="snapshot-control__label">{t('snapshot.frame')}</div>
          <Segmented
            block
            aria-label={t('snapshot.frame')}
            className="settings-indent-segmented"
            value={windowStyle}
            onChange={(value) => onPrefChange('windowStyle', value)}
            options={[
              { value: 'moki', label: 'Moki' },
              { value: 'mac', label: 'macOS' },
              { value: 'minimal', label: t('snapshot.frameMinimal') },
              { value: 'none', label: t('snapshot.frameNone') },
            ]}
          />
        </div>

        {!embedded && (
          <SnapshotSizeControls prefs={prefs} onPrefChange={onPrefChange} maxCardWidth={maxCardWidth} />
        )}

        <div className="snapshot-control snapshot-control--scale">
          <div className="snapshot-control__label">{t('snapshot.scale')}</div>
          <Segmented
            block
            aria-label={t('snapshot.scale')}
            className="settings-indent-segmented"
            value={scale}
            onChange={(value) => onPrefChange('scale', value)}
            options={[
              { value: 2, label: '2x Retina' },
              { value: 3, label: '3x Ultra' },
            ]}
          />
        </div>

        {togglesHeading}
        <div className="snapshot-toggles">
          <label className="snapshot-toggle snapshot-toggle--stacked">
            <span className="snapshot-toggle__text">
              <span>{t('snapshot.appBackground')}</span>
              {!hasAppBackground && (
                <small className="snapshot-toggle__hint">{t('snapshot.appBackgroundEmpty')}</small>
              )}
            </span>
            <Switch
              size="small"
              aria-label={t('snapshot.appBackground')}
              checked={useAppBackground}
              onChange={(value) => onPrefChange('useAppBackground', value)}
            />
          </label>

          <label className="snapshot-toggle">
            <span>{t('snapshot.showFileName')}</span>
            <Switch
              size="small"
              aria-label={t('snapshot.showFileName')}
              checked={showFileName}
              onChange={(value) => onPrefChange('showFileName', value)}
            />
          </label>

          <label className="snapshot-toggle">
            <span>{t('snapshot.showFileType')}</span>
            <Switch
              size="small"
              aria-label={t('snapshot.showFileType')}
              checked={showFileType}
              onChange={(value) => onPrefChange('showFileType', value)}
            />
          </label>

          {showCodeControls && (
            <>
              <label className="snapshot-toggle">
                <span>{t('snapshot.lineNumbers')}</span>
                <Switch
                  size="small"
                  aria-label={t('snapshot.lineNumbers')}
                  checked={showLineNumbers}
                  onChange={(value) => onPrefChange('showLineNumbers', value)}
                />
              </label>
              <label className="snapshot-toggle">
                <span>{t('snapshot.trimIndent')}</span>
                <Switch
                  size="small"
                  aria-label={t('snapshot.trimIndent')}
                  checked={trimIndent}
                  onChange={(value) => onPrefChange('trimIndent', value)}
                />
              </label>
              <label className="snapshot-toggle">
                <span>{t('snapshot.indentRainbow')}</span>
                <Switch
                  size="small"
                  aria-label={t('snapshot.indentRainbow')}
                  checked={showIndentRainbow}
                  onChange={(value) => onPrefChange('showIndentRainbow', value)}
                />
              </label>
              <label className="snapshot-toggle">
                <span>{t('settings.editor.showWhitespace')}</span>
                <Switch
                  size="small"
                  aria-label={t('settings.editor.showWhitespace')}
                  checked={showIndentMarkers}
                  onChange={(value) => onPrefChange('showIndentMarkers', value)}
                />
              </label>
            </>
          )}

          <label className="snapshot-toggle">
            <span>{t('snapshot.shadow')}</span>
            <Switch
              size="small"
              aria-label={t('snapshot.shadow')}
              checked={shadow}
              onChange={(value) => onPrefChange('shadow', value)}
            />
          </label>

          <label className="snapshot-toggle">
            <span>{t('snapshot.watermark')}</span>
            <Switch
              size="small"
              aria-label={t('snapshot.watermark')}
              checked={showWatermark}
              onChange={(value) => onPrefChange('showWatermark', value)}
            />
          </label>
        </div>
      </div>

      {footer}
    </aside>
  );
}

/** 组合截图标题栏、预览区和设置面板。优先使用外部提供的滚动容器引用和卡片宽度上限。 */
export default function SnapshotStudioView({
  prefs,
  onPrefChange,
  onReset,
  onClose,
  dialogRef,
  dark,
  renderMode,
  title,
  onTitleChange,
  titleEditable = false,
  scopeBadge,
  headerTitle,
  headerSubtitle,
  headerCenter = null,
  controlsTop = null,
  footer = null,
  showAllCodeToggles = false,
  effectiveCode = '',
  markdownContent = '',
  selectionHtml,
  documentPath = '',
  markdownBodyRef,
  language = 'plaintext',
  startLine = 1,
  codeFontFamily,
  tabSize = 2,
  indentRainbowStyle = 'surface',
  appBackgroundEnabled = false,
  appBackgroundUrl = '',
  appBackgroundTransparency,
  stageScrollRef: externalScrollRef,
  maxCardWidth: externalMaxCardWidth,
  className = '',
}) {
  const { t } = useTranslation();
  const internalScrollRef = useRef(null);
  const stageScrollRef = externalScrollRef || internalScrollRef;
  const measuredMaxCardWidth = useStageMaxCardWidth(stageScrollRef, prefs.backdrop, prefs.padding);
  const maxCardWidth = externalMaxCardWidth ?? measuredMaxCardWidth;

  return (
    <div
      className={`snapshot-modal${className ? ` ${className}` : ''}`}
      ref={dialogRef}
      role="dialog"
      aria-label={headerTitle}
    >
      <header className="snapshot-modal__header">
        <div className="snapshot-modal__brand">
          <span className="snapshot-modal__icon" aria-hidden="true">
            <CameraOutlined />
          </span>
          <div className="snapshot-modal__title-wrap">
            <h2>{headerTitle}</h2>
            {scopeBadge && <span className="snapshot-modal__scope">{scopeBadge}</span>}
            {headerSubtitle && <span className="snapshot-modal__subtitle">{headerSubtitle}</span>}
          </div>
        </div>

        {headerCenter}

        <div className="snapshot-modal__header-actions">
          <Tooltip title={t('snapshot.reset')}>
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              aria-label={t('snapshot.reset')}
              onClick={onReset}
            />
          </Tooltip>
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label={t('snapshot.close')}
            onClick={onClose}
          />
        </div>
      </header>

      <div className="snapshot-modal__body">
        <SnapshotStagePreview
          prefs={prefs}
          onPrefChange={onPrefChange}
          dark={dark}
          renderMode={renderMode}
          title={title}
          onTitleChange={onTitleChange}
          titleEditable={titleEditable}
          effectiveCode={effectiveCode}
          markdownContent={markdownContent}
          selectionHtml={selectionHtml}
          documentPath={documentPath}
          markdownBodyRef={markdownBodyRef}
          language={language}
          startLine={startLine}
          codeFontFamily={codeFontFamily}
          tabSize={tabSize}
          indentRainbowStyle={indentRainbowStyle}
          appBackgroundEnabled={appBackgroundEnabled}
          appBackgroundUrl={appBackgroundUrl}
          appBackgroundTransparency={appBackgroundTransparency}
          scrollRef={stageScrollRef}
          maxCardWidth={maxCardWidth}
        />

        <SnapshotControlsPanel
          prefs={prefs}
          onPrefChange={onPrefChange}
          dark={dark}
          renderMode={renderMode}
          showAllCodeToggles={showAllCodeToggles}
          appBackgroundEnabled={appBackgroundEnabled}
          appBackgroundUrl={appBackgroundUrl}
          maxCardWidth={maxCardWidth}
          controlsTop={controlsTop}
          footer={footer}
        />
      </div>
    </div>
  );
}
