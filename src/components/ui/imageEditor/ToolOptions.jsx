import { useTranslation } from 'react-i18next';
import { Slider } from '../Controls';
import ColorPicker from '../ColorPicker';
import FloatingSurface from '../FloatingSurface';
import { ToolButton } from './Tools';
import { presets } from './options';

/** 选择绘图颜色。 */
function Ink({ label, value, change }) {
  return (
    <ColorPicker
      className="image-tools__ink"
      popoverClassName="image-tools__palette"
      role="group"
      aria-label={label}
      size="small"
      placement="above"
      value={value}
      allowAlpha={false}
      presets={presets}
      onChange={change}
    />
  );
}

/** 调节工具粗细或字号。 */
function Range({ label, value, change, min = 1, max }) {
  return (
    <div className="image-tools__range">
      <span>{label}</span>
      <Slider
        min={min}
        max={max}
        value={value}
        onChange={change}
        ariaLabelForHandle={label}
        tooltip={{ open: false }}
      />
      <output>{value}</output>
    </div>
  );
}

/** 工具切换仅改变上下文参数栏，保留各工具上次设置。 */
export default function ToolOptions({ tool, options, change, box, apply, cancel, hasText }) {
  const { t } = useTranslation();
  if (!tool || tool === 'move') return null;
  const text = tool === 'text',
    shape = tool === 'shape',
    mosaic = tool === 'mosaic',
    crop = tool === 'crop';
  /** 切换当前工具的附加选项。 */
  const toggle = (name, key, active, value) => (
    <ToolButton name={name} active={active} onClick={() => change({ [key]: value })} />
  );
  return (
    <FloatingSurface
      className="image-tools image-tools--options"
      key={tool}
      role="group"
      aria-label={t(`imageEditor.${tool}`)}
    >
      {crop ? (
        <>
          <output className="image-tools__size">
            {box.width} × {box.height} px
          </output>
          <ToolButton name="cancel" label={t('common.cancel')} onClick={cancel} />
          <ToolButton
            name="confirm"
            label={t('imageEditor.applyCrop')}
            disabled={!box.width || !box.height}
            onClick={apply}
          />
        </>
      ) : (
        <>
          {shape && (
            <div className="image-tools__group">
              {['rect', 'ellipse', 'line'].map((kind) => (
                <ToolButton
                  key={kind}
                  name={kind}
                  active={options.shape === kind}
                  onClick={() => change({ shape: kind })}
                />
              ))}
            </div>
          )}
          {shape && options.shape !== 'line' && (
            <div className="image-tools__group">
              {toggle('outline', 'fill', !options.fill, false)}
              {toggle('fill', 'fill', options.fill, true)}
            </div>
          )}
          {tool === 'arrow' && (
            <div className="image-tools__group">
              {toggle('arrow', 'double', !options.double, false)}
              {toggle('doubleArrow', 'double', options.double, true)}
            </div>
          )}
          {mosaic && (
            <div className="image-tools__group">
              {toggle('brush', 'area', !options.area, false)}
              {toggle('rect', 'area', options.area, true)}
            </div>
          )}
          {text && (
            <div className="image-tools__group">
              {toggle('bold', 'bold', options.bold, !options.bold)}
              {toggle(
                'backdrop',
                'backdrop',
                !!options.backdrop,
                options.backdrop ? null : '#ffffff',
              )}
              {options.backdrop && (
                <Ink
                  label={t('imageEditor.backdrop')}
                  value={options.backdrop}
                  change={(backdrop) => change({ backdrop })}
                />
              )}
            </div>
          )}
          <div className="image-tools__settings">
            {text ? (
              <Range
                label={t('imageEditor.fontSize')}
                min={8}
                max={180}
                value={options.size}
                change={(size) => change({ size })}
              />
            ) : (
              !(shape && options.fill && options.shape !== 'line') &&
              !(mosaic && options.area) && (
                <Range
                  label={t(mosaic ? 'imageEditor.brushSize' : 'imageEditor.width')}
                  min={mosaic ? 8 : 1}
                  max={mosaic ? 180 : 48}
                  value={options.width}
                  change={(width) => change({ width })}
                />
              )
            )}
            {mosaic ? (
              <Range
                label={t('imageEditor.pixelSize')}
                min={4}
                max={64}
                value={options.block}
                change={(block) => change({ block })}
              />
            ) : (
              <Ink
                label={t('imageEditor.color')}
                value={options.color}
                change={(color) => change({ color })}
              />
            )}
            {text && hasText && (
              <ToolButton name="confirm" label={t('imageEditor.applyText')} onClick={apply} />
            )}
          </div>
        </>
      )}
    </FloatingSurface>
  );
}
