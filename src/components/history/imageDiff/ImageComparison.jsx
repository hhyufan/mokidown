import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Tooltip } from '@components/ui';
import SegmentedSwitch from '@components/ui/SegmentedSwitch';
import {
  CloseOutlined,
  EditOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  ExpandOutlined,
} from '@components/ui/icons';
import { ToolButton } from '@components/ui/imageEditor/Tools';
import { boxProps } from '@components/ui/imageEditor/layout';
import { imageTransformProps } from '@components/ui/imageTransform';
import { useImageGestures } from '@components/ui/useImageGestures';
import { layout } from '@components/ui/layout';
import { useFileManager } from '@hooks/useFileManager';
import { canvasToPngBlob, copyImageCanvas, saveImageBlob } from '@utils/imageExport';
import useNotificationStore from '@store/useNotificationStore';
import useHistoryStore from '@store/useHistoryStore';
import { useComparisonImage } from './useComparisonImage';
import { centeredBox, compareImages, paintDifference } from './difference';
import './image-comparison.scss';

/** 将字节数转换为可读单位。 */
function bytes(n) {
  if (n < 1024) return n + ' B';
  return n < 1048576 ? (n / 1024).toFixed(2) + ' KiB' : (n / 1048576).toFixed(2) + ' MiB';
}

/** 计算带方向的文件大小变化。 */
function sizeDelta(a, b) {
  const delta = b - a;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const percent = a && delta ? ' (' + sign + ((Math.abs(delta) / a) * 100).toFixed(1) + '%)' : '';
  return sign + bytes(Math.abs(delta)) + percent;
}

/** 显示对比侧名称和图片尺寸。 */
function SideLabel({ label, name, path, side, item }) {
  return (
    <Tooltip title={path}>
      <div className="image-diff__label" data-side={side}>
        {label && <strong>{label}</strong>}
        <span>{name}</span>
        {item.image && (
          <small>
            {item.width} × {item.height} px · {bytes(item.size)}
          </small>
        )}
      </div>
    </Tooltip>
  );
}

/** 区分并排与差异视图。 */
function ModeIcon({ pair }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      {pair ? (
        <>
          <rect x="2" y="4" width="8" height="16" rx="2" />
          <rect x="14" y="4" width="8" height="16" rx="2" />
        </>
      ) : (
        <>
          <circle cx="9" cy="12" r="7" />
          <circle cx="15" cy="12" r="7" />
          <path d="M12 5.7a7 7 0 0 1 0 12.6 7 7 0 0 1 0-12.6Z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

/** 承载图片缩放与差异展示。 */
function ComparisonCanvas({ left, right, external, mode, setMode, edit, close }) {
  const single = left.missing ? 'after' : right.missing ? 'before' : null;
  const difference = !single && mode === 'difference';
  const { t } = useTranslation();
  const linkedViewport = useRef(null);
  const raster = useRef(null);
  const [stats, setStats] = useState(null);
  const [highlightCrop, setHighlightCrop] = useState(true);
  const [busy, setBusy] = useState(false);
  const width = Math.max(left.width || 0, right.width || 0);
  const height = Math.max(left.height || 0, right.height || 0);
  const frame = { x: 0, y: 0, width, height };
  const { image, viewport, transform, actions, handlers, dragging, minScale, maxScale } =
    useImageGestures({ linkedViewport, minScale: 0.01, maxScale: 64, scaleStep: 0.25 });
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setFit(entry.contentRect.width / width));
    observer.observe(image.current);
    return () => observer.disconnect();
  }, [image, width]);

  const tooLarge = width * height > 32 * 1024 * 1024 || Math.max(width, height) > 32767;
  useEffect(() => {
    if (!difference || tooLarge) {
      setStats(null);
      return;
    }
    const controller = new AbortController();
    setStats(null);
    compareImages(left, right, controller.signal)
      .then((comparison) => {
        if (!controller.signal.aborted) setStats({ left, right, ...comparison });
      })
      .catch(() => {
        if (!controller.signal.aborted) setStats({ left, right, error: true });
      });
    return () => controller.abort();
  }, [left, right, difference, tooLarge]);
  const result = stats?.left === left && stats?.right === right ? stats : null;
  const ready = difference && !tooLarge && result?.changed != null;
  useLayoutEffect(() => {
    if (!ready) return;
    try {
      paintDifference(raster.current, result, highlightCrop);
    } catch {
      setStats({ left, right, error: true });
    }
  }, [ready, result, highlightCrop, left, right]);
  const status = tooLarge
    ? 'workspaceDiff.errors.comparisonTooLarge'
    : result?.error
      ? 'imageDiff.failed'
      : 'imageDiff.computing';
  const diffName = (external.modifiedName || 'image').replace(/\.[^.]+$/, '') + '-diff.png';

  /** 导出生成的差异位图。 */
  async function exportDifference(copy) {
    const notify = useNotificationStore.getState().notify;
    setBusy(true);
    try {
      if (copy) await copyImageCanvas(raster.current);
      else if (!(await saveImageBlob(await canvasToPngBlob(raster.current), diffName)).saved)
        return;
      notify('success', t(copy ? 'media.imageCopied' : 'imageEditor.saved'));
    } catch {
      notify('error', t(copy ? 'media.imageCopyFailed' : 'imageEditor.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  /** 绘制单侧图片与元数据。 */
  const renderSide = (item, first) => {
    const before = first && single !== 'after';
    const name = before ? external.originalName : external.modifiedName;
    const showDiff = first && difference;
    return (
      <div
        ref={first ? viewport : linkedViewport}
        className="image-diff__viewport"
        hidden={!!(difference || single) && !first}
        data-side={before ? 'before' : 'after'}
        {...handlers}
      >
        <div
          className="image-diff__frame"
          ref={first ? image : undefined}
          data-natural-width={width}
          {...layout.variable('--ratio', width / height)}
        >
          <div className="image-diff__layer" {...imageTransformProps(transform)}>
            {showDiff
              ? !tooLarge && (
                  <canvas
                    width={width}
                    height={height}
                    ref={raster}
                    aria-label={t('imageDiff.difference')}
                    hidden={!ready}
                  />
                )
              : item.image && (
                  <img
                    src={item.url}
                    alt={name}
                    draggable={false}
                    {...boxProps(frame, centeredBox(frame, item))}
                  />
                )}
          </div>
        </div>
        {showDiff && !ready && <span role="status">{t(status)}</span>}
      </div>
    );
  };
  return (
    <>
      <div className="image-diff__toolbar">
        {single ? (
          <strong className="image-diff__status" data-side={single}>
            {left.missing ? 'Added' : 'Deleted'}
          </strong>
        ) : (
          <SegmentedSwitch
            className="image-diff__modes"
            aria-label={t('imageDiff.mode')}
            value={mode}
            onChange={setMode}
            options={['pair', 'difference'].map((value) => ({
              value,
              preview: <ModeIcon pair={value === 'pair'} />,
              label: t(`imageDiff.${value}`),
            }))}
          />
        )}
        <div className="image-diff__zoom">
          <Tooltip title={t('media.zoomOut')}>
            <button
              type="button"
              disabled={transform.scale <= minScale}
              aria-label={t('media.zoomOut')}
              onClick={actions.onZoomOut}
            >
              <ZoomOutOutlined />
            </button>
          </Tooltip>
          <Tooltip title={t('media.actualSize')}>
            <button
              type="button"
              className="image-diff__percent"
              aria-label={t('media.actualSize')}
              onClick={actions.onActualSize}
            >
              {Math.round(transform.scale * fit * 100)}%
            </button>
          </Tooltip>
          <Tooltip title={t('media.zoomIn')}>
            <button
              type="button"
              disabled={transform.scale >= maxScale}
              aria-label={t('media.zoomIn')}
              onClick={actions.onZoomIn}
            >
              <ZoomInOutlined />
            </button>
          </Tooltip>
          <span className="image-diff__separator" />
          <Tooltip title={t('media.fitPreview')}>
            <button type="button" aria-label={t('media.fitPreview')} onClick={actions.onReset}>
              <ExpandOutlined />
            </button>
          </Tooltip>
        </div>
        <div className="image-diff__actions">
          {difference && (
            <>
              {result?.crop && (
                <ToolButton
                  name="crop"
                  label={t(highlightCrop ? 'imageDiff.showRaw' : 'imageDiff.showCrop')}
                  active={highlightCrop}
                  onClick={() => setHighlightCrop(!highlightCrop)}
                />
              )}
              <ToolButton
                name="copy"
                label={t('imageDiff.copy')}
                disabled={!ready || busy}
                onClick={() => exportDifference(true)}
              />
              <ToolButton
                name="save"
                label={t('imageDiff.save')}
                disabled={!ready || busy}
                onClick={() => exportDifference(false)}
              />
            </>
          )}
          {edit && (
            <Tooltip title={t('imageDiff.edit')}>
              <Button
                type="text"
                size="small"
                icon={<EditOutlined />}
                aria-label={t('imageDiff.edit')}
                onClick={edit}
              />
            </Tooltip>
          )}
          <Tooltip title={t('history.closeDiff')}>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              aria-label={t('history.closeDiff')}
              onClick={close}
            />
          </Tooltip>
        </div>
      </div>
      {!single && (
        <div className="image-diff__labels">
          <SideLabel
            label={external.originalLabel || t('imageDiff.before')}
            name={external.originalName}
            path={external.originalPath}
            item={left}
            side="before"
          />
          <SideLabel
            label={external.modifiedLabel || t('imageDiff.after')}
            name={external.modifiedName}
            path={external.modifiedPath}
            item={right}
            side="after"
          />
        </div>
      )}
      <div
        className="image-diff__canvas"
        data-dragging={dragging || undefined}
        data-difference={difference || undefined}
      >
        {renderSide(left.missing ? right : left, true)}
        {renderSide(single ? {} : right, false)}
      </div>
      <div className="image-diff__footer">
        {single ? (
          <SideLabel
            name={left.missing ? external.modifiedName : external.originalName}
            path={left.missing ? external.modifiedPath : external.originalPath}
            item={left.missing ? right : left}
            side={single}
          />
        ) : (
          <span>
            {t('imageDiff.size')}{' '}
            <strong data-delta={Math.sign(right.size - left.size)}>
              {sizeDelta(left.size, right.size)}
            </strong>
          </span>
        )}
        {ready && result.crop ? (
          <Tooltip title={`x = ${result.crop.x}, y = ${result.crop.y}`}>
            <span role="status">
              {result.compared === result.matched
                ? t('imageDiff.cropIdentical')
                : t('imageDiff.cropChanged', {
                    pixels: (result.compared - result.matched).toLocaleString(),
                  })}
              {' · '}
              {t('imageDiff.cropOutside', {
                pixels: (result.changed - (result.compared - result.matched)).toLocaleString(),
              })}
            </span>
          </Tooltip>
        ) : (
          ready && (
            <span role="status">
              {result.changed === 0
                ? t('imageDiff.same')
                : t('imageDiff.pixels', { pixels: result.changed.toLocaleString() })}
            </span>
          )
        )}
      </div>
    </>
  );
}

/** 图片复用对比标签的身份、焦点和关闭流程，不创建文本模型。 */
export default function ImageComparison({ comparison, active = true }) {
  const { t } = useTranslation();
  const { external, tabId } = comparison;
  const { openFileFromPath } = useFileManager();
  const mode = useHistoryStore((s) => s.comparisonModes[tabId]);
  const left = useComparisonImage(external, 'left', active);
  const right = useComparisonImage(external, 'right', active);
  if (!active) return null;
  const rightSource = external.imageComparison.right;
  const edit =
    right.image && rightSource && !rightSource.git && !rightSource.file
      ? () => openFileFromPath(external.modifiedPath, external.modifiedName)
      : undefined;
  const error = left.error || right.error || (left.missing && right.missing && 'imageDiff.missing');
  return (
    <section className="image-diff" aria-label={t('imageDiff.mode')}>
      {error ? (
        <div className="image-diff__state" role="alert">
          {t(error)}
        </div>
      ) : left.pending || right.pending ? (
        <div className="image-diff__state" role="status">
          {t('media.loadingPreview')}
        </div>
      ) : (
        <ComparisonCanvas
          left={left}
          right={right}
          external={external}
          mode={mode || 'pair'}
          edit={edit}
          setMode={(next) => useHistoryStore.getState().setImageComparisonMode(tabId, next)}
          close={() => useHistoryStore.getState().clearDiff(comparison)}
        />
      )}
    </section>
  );
}
