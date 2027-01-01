import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useNotificationStore from '@store/useNotificationStore';
import { editableImage } from '@utils/imageSource';
import VectorLayer from './VectorLayer';
import { useImageOutput } from './useImageOutput';
import { Tooltip } from '../Popups';
import FloatingSurface from '../FloatingSurface';
import { ToolButton, ToolStrip } from './Tools';
import ImageDock from './ImageDock';
import ToolOptions from './ToolOptions';
import { handles } from './geometry';
import { layout } from '../layout';
import { boxProps, paperProps, typeProps } from './layout';
import { useDrawing } from './useDrawing';
import './image-editor.scss';

/** 组合图片与矢量标注图层。 */
function Canvas({ drawing, originalUrl, name, children }) {
  const { t } = useTranslation();
  const { editable, canvas, frame, box, crop, handlers, tool, text, setText, selection, options } =
    drawing;
  const { image, viewport, transform, dragging } = drawing.gestures;
  const tip = useRef(null);
  const showTip = editable && (tool === 'brush' || (tool === 'mosaic' && !options.area));
  /** 计算编辑提示的显示位置。 */
  function positionTip(event) {
    const node = tip.current;
    if (!node || event.pointerType === 'touch') return;
    const rect = event.currentTarget.getBoundingClientRect();
    node.style.left = event.clientX - rect.left + 'px';
    node.style.top = event.clientY - rect.top + 'px';
    node.hidden = false;
  }
  return (
    <div className="image-editor__viewport" ref={viewport}>
      <div
        ref={image}
        tabIndex={-1}
        className="image-editor__paper"
        onPointerMoveCapture={positionTip}
        onPointerLeave={() => {
          if (tip.current) tip.current.hidden = true;
        }}
        {...paperProps(frame, transform)}
        data-zoom={transform.scale}
        data-natural-width={frame.width}
        data-mode={drawing.mode}
        data-dragging={dragging || drawing.moving || undefined}
        {...handlers}
      >
        {originalUrl ? (
          <img
            src={originalUrl}
            alt={name}
            draggable={false}
            className="image-editor__original"
            {...boxProps(frame, drawing.original.frame)}
          />
        ) : (
          <canvas ref={canvas} aria-label={t('imageEditor.title')} />
        )}
        <VectorLayer drawing={drawing} />
        {showTip && (
          <span
            ref={tip}
            hidden
            className="image-editor__tip"
            {...layout.percentWidth((options.width / frame.width) * 100)}
          />
        )}
        {editable && tool === 'crop' && (
          <div
            className="image-editor__crop"
            {...boxProps(frame, box)}
            data-handle={crop ? 'move' : undefined}
          >
            {handles.map((handle) => (
              <span key={handle} data-handle={handle} />
            ))}
          </div>
        )}
        {selection &&
          drawing.segment &&
          ['a', 'b'].map((handle) => (
            <span
              key={handle}
              className="image-editor__endpoint"
              data-handle={handle}
              {...boxProps(frame, { ...drawing.segment[handle], width: 0, height: 0 })}
            />
          ))}
        {selection && !drawing.segment && (
          <div className="image-editor__selection" {...boxProps(frame, selection)}>
            {drawing.resizeHandles.map((handle) => (
              <span key={handle} data-handle={handle} />
            ))}
          </div>
        )}
        {editable && text && (
          <textarea
            className="image-editor__text"
            {...typeProps(frame, text, options)}
            autoFocus
            aria-label={t('imageEditor.text')}
            placeholder={t('imageEditor.typeHere')}
            value={text.value}
            wrap="off"
            spellCheck={false}
            onChange={(e) => setText({ ...text, value: e.target.value })}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                drawing.cancel();
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                drawing.finishDraft();
              }
            }}
          />
        )}
      </div>
      {children}
    </div>
  );
}

/** 图片标签页和预览弹层共用的工作区，画布与标注使用同一组缩放、平移和裁剪手势。 */
export function ImageWorkspace({
  source,
  session,
  name,
  onClose,
  onBack,
  file,
  originalUrl,
  editable = true,
}) {
  const { t } = useTranslation();
  const root = useRef(null);
  const drawing = useDrawing({
    editable,
    source,
    transform: session.transform,
    initialTool: session.tool,
    restored: file?.draft,
    scaleStep: file ? 0.25 : undefined,
  });
  const { gestures, history, frame, tool, select, step, text, crop } = drawing;
  const { actions, transform, minScale, maxScale } = gestures;
  const [leaving, setLeaving] = useState(null);
  const { dirty, output, busy, message, canOverwrite } = useImageOutput({
    source,
    session,
    drawing,
    name,
    file,
    transform,
  });
  const [zoom, setZoom] = useState('');
  const paper = gestures.image;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setZoom(Math.round((entry.contentRect.width / frame.width) * 100) + '%');
    });
    observer.observe(paper.current);
    return () => observer.disconnect();
  }, [paper, frame.width]);

  useLayoutEffect(() => {
    if (!file) root.current.focus({ preventScroll: true });
  }, [file]);

  /** 离开编辑前检查未保存内容。 */
  function leave(where) {
    if (busy) return;
    if (dirty) setLeaving(where);
    else if (where === 'back') onBack();
    else onClose();
  }

  useEffect(() => {
    /** 按编辑状态分派快捷键。 */
    const keydown = (e) => {
      if (e.target?.closest?.('dialog.moki-picker')) return;
      if (file && !root.current?.contains(e.target) && e.target !== document.body) return;
      if (e.isComposing || e.defaultPrevented || e.altKey) return;
      if (document.querySelector('.image-tools__palette')) return;
      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (
        e.target.closest?.('input,textarea,[contenteditable=true]') &&
        !(command && key === 's') &&
        !(key === 'escape' && !e.target.closest('textarea'))
      )
        return;
      const viewCommand = {
        '+': actions.onZoomIn,
        '=': actions.onZoomIn,
        '-': actions.onZoomOut,
        0: actions.onReset,
        1: actions.onActualSize,
      }[key];
      let run;
      if (!editable) {
        if (command) return;
        run = viewCommand;
      } else if (leaving) {
        if (key === 'escape')
          /** 按退出键取消离开操作。 */
          run = () => setLeaving(null);
        else if (command)
          /** 确认期间拦截其他快捷键。 */
          run = () => {};
      } else if (command) {
        run = {
          /** 根据换挡键执行撤销或重做。 */
          z: () => step(e.shiftKey ? 'redo' : 'undo'),
          /** 恢复刚撤销的编辑。 */
          y: () => step('redo'),
          /** 选择覆盖原件或另存。 */
          s: () => output(canOverwrite && !e.shiftKey ? 'overwrite' : 'save'),
          /** 将编辑结果复制为图片。 */
          c: () => output('copy'),
        }[key];
      } else if (key === 'escape') {
        /** 先取消当前交互，再退出编辑工具。 */
        run = () => {
          if (drawing.drag.current || text || crop || drawing.selection) drawing.cancel();
          else if (file) select(null);
          else leave('back');
        };
      } else if (key === 'enter' && drawing.editText && !e.target.closest?.('button')) {
        run = drawing.editText;
      } else if (key === 'enter' && !e.target.closest?.('button') && (tool === 'crop' || text)) {
        /** 提交文字或裁剪草稿。 */
        run = () => {
          drawing.finishDraft();
          if (tool === 'crop') select(null);
        };
      } else if ((key === 'delete' || key === 'backspace') && drawing.selection) {
        run = drawing.remove;
      } else run = viewCommand;
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy && (!e.repeat || key === '+' || key === '-' || key === '=')) run();
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  });

  /** 应用当前编辑变更。 */
  function apply() {
    drawing.finishDraft();
    if (tool === 'crop') drawing.select(null);
    root.current.focus({ preventScroll: true });
  }

  return (
    <div
      className="image-editor"
      data-inline={!!file || undefined}
      data-view-only={!editable || undefined}
      aria-label={t('imageEditor.title')}
      ref={root}
      tabIndex={-1}
      aria-busy={busy}
      role="region"
      onKeyDown={file ? undefined : (e) => e.stopPropagation()}
    >
      {editable && (
        <div className="image-editor__top">
          {file ? (
            <span className="image-editor__size">
              {frame.width} × {frame.height}
            </span>
          ) : (
            <ToolButton name="back" label={t('imageEditor.back')} onClick={() => leave('back')} />
          )}
          <div className="image-editor__zoom">
            <ToolButton
              name="zoomOut"
              label={t('media.zoomOut')}
              disabled={transform.scale <= minScale}
              onClick={actions.onZoomOut}
            />
            <Tooltip title={t('media.actualSize')}>
              <button
                type="button"
                className="image-editor__ratio"
                aria-label={t('media.actualSize')}
                onClick={actions.onActualSize}
              >
                {zoom}
              </button>
            </Tooltip>
            <ToolButton
              name="zoomIn"
              label={t('media.zoomIn')}
              disabled={transform.scale >= maxScale}
              onClick={actions.onZoomIn}
            />
            <ToolButton name="fit" label={t('media.fitPreview')} onClick={actions.onReset} />
          </div>
          {!file && (
            <ToolButton name="cancel" label={t('topbar.close')} onClick={() => leave('close')} />
          )}
        </div>
      )}
      <Canvas drawing={drawing} name={name} originalUrl={originalUrl}>
        {message && (
          <span className="image-editor__message" role="status">
            {message}
          </span>
        )}
        {editable && (
          <ImageDock
            locked={tool === 'crop'}
            options={
              <ToolOptions
                tool={tool}
                options={drawing.options}
                box={drawing.box}
                change={drawing.change}
                apply={apply}
                cancel={drawing.cancel}
                hasText={!!text}
              />
            }
          >
            <ToolStrip tool={tool} select={select} />
            <div className="image-tools__group">
              <ToolButton
                name="move"
                active={tool === 'move'}
                disabled={tool === 'crop'}
                onClick={() => select('move')}
              />
              {drawing.selection && <ToolButton name="remove" onClick={drawing.remove} />}
              <ToolButton
                name="undo"
                label={t('editor.menu.undo')}
                disabled={!history.past.length && !text && !crop}
                onClick={() => step('undo')}
              />
              <ToolButton
                name="redo"
                label={t('editor.menu.redo')}
                disabled={!history.future.length || !!text || !!crop}
                onClick={() => step('redo')}
              />
            </div>
            <div className="image-tools__group">
              <ToolButton
                name="copy"
                label={t('imageEditor.copy')}
                disabled={busy}
                onClick={() => output('copy')}
              />
              {canOverwrite && (
                <ToolButton
                  name="overwrite"
                  disabled={busy || !dirty}
                  onClick={() => output('overwrite')}
                />
              )}
              <ToolButton
                name="save"
                label={t(file?.path && !canOverwrite ? 'imageEditor.copyOnly' : 'imageEditor.save')}
                disabled={busy}
                onClick={() => output('save')}
              />
            </div>
          </ImageDock>
        )}
      </Canvas>
      {leaving && (
        <div className="image-editor__scrim">
          <FloatingSurface
            role="alertdialog"
            aria-modal="true"
            aria-label={t('imageEditor.discardPrompt')}
            className="image-editor__discard"
          >
            <strong>{t('imageEditor.discardPrompt')}</strong>
            <div>
              <button type="button" autoFocus onClick={() => setLeaving(null)}>
                {t('imageEditor.continue')}
              </button>
              <button type="button" onClick={leaving === 'back' ? onBack : onClose}>
                {t('imageEditor.discard')}
              </button>
            </div>
          </FloatingSurface>
        </div>
      )}
    </div>
  );
}

/** 在用户首次选工具时取得可读原图。保留底下的预览节点，退出时恢复原先的查看位置。 */
export default function ImageEditor({ session, ...props }) {
  const { t } = useTranslation();
  const [source, setSource] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false;
    editableImage(session.image)
      .then((image) => {
        if (disposed) return;
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid dimensions');
        setSource(image);
      })
      .catch(() => {
        if (disposed) return;
        setFailed(true);
        useNotificationStore.getState().notify('error', t('imageEditor.unreadable'));
      });
    return () => {
      disposed = true;
    };
  }, [session, t]);
  if (failed)
    return (
      <FloatingSurface className="image-editor__error" role="alert">
        {t('imageEditor.unreadable')}{' '}
        <button type="button" onClick={props.onBack}>
          {t('imageEditor.back')}
        </button>
      </FloatingSurface>
    );
  if (!source)
    return (
      <div className="image-editor__waiting">
        {t('media.loadingPreview')}{' '}
        <button type="button" onClick={props.onBack}>
          {t('common.cancel')}
        </button>
      </div>
    );
  return <ImageWorkspace source={source} session={session} {...props} />;
}
