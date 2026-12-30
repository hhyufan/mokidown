/** @file 图片预览对话框、交互画布和工具栏。图集按当前索引隔离手势与加载状态。 */

import { Suspense, useContext, useEffect, useId, useRef, useState } from 'react';
import Dialog from 'rc-dialog';
import { useTranslation } from 'react-i18next';
import { cn } from '../../utils/classNames';
import { Dropdown, Tooltip } from './Popups';
import ChevronIcon from './ChevronIcon';
import useNotificationStore from '@store/useNotificationStore';
import { hasImageOrientationChange, imageTransformProps, initialTransform } from './imageTransform';
import { useImageGestures } from './useImageGestures';
import ImagePreviewHost from './ImagePreviewHost';
import { ImagePreviewBounds } from './imagePreviewBounds';
import { ToolButton, ToolStrip } from './imageEditor/Tools';
import { lazyWithRetry } from '@utils/lazyWithRetry';
import {
  CheckOutlined,
  CloseOutlined,
  SwapOutlined,
  ReloadOutlined,
  LeftOutlined,
  RightOutlined,
  RotateLeftOutlined,
  RotateRightOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from './icons';

const prefix = 'moki-ui-image-preview';
const ImageEditor = lazyWithRetry(() => import('./imageEditor/ImageEditor'));
/** 工具栏按数组顺序渲染，每项依次指定翻译键后缀、图标和对应的手势操作名。 */
const operations = [
  ['flipY', SwapOutlined, 'onFlipY'],
  ['flipX', SwapOutlined, 'onFlipX'],
  ['rotateLeft', RotateLeftOutlined, 'onRotateLeft'],
  ['rotateRight', RotateRightOutlined, 'onRotateRight'],
  ['zoomOut', ZoomOutOutlined, 'onZoomOut'],
  ['zoomIn', ZoomInOutlined, 'onZoomIn'],
  ['reset', ReloadOutlined, 'onReset'],
];

/**
 * 为图标按钮提供一致的悬停提示和无障碍名称。
 * @param {Object} props 其余属性转交原生 button。
 * @param {string} props.label 按钮描述。
 * @param {import('react').ReactNode} props.children 按钮图标。
 */
export function ImagePreviewButton({ label, children, ...props }) {
  return (
    <Tooltip title={label} mouseEnterDelay={0.35}>
      <button type="button" aria-label={label} {...props}>
        {children}
      </button>
    </Tooltip>
  );
}

/** 预览工具栏的分体操作。主按钮执行当前选项，右侧箭头只切换操作类型。 */
export function ImagePreviewSplitButton({ label, options, value, onChange, onClick }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const id = useId();
  const current = options.find((option) => option.key === value);
  /** 收起复制菜单并恢复触发器焦点。 */
  function closeMenu() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  const action = (
    <ImagePreviewButton label={current.action} onClick={onClick}>
      {current.icon}
    </ImagePreviewButton>
  );
  if (options.length === 1) return action;
  return (
    <span className={prefix + '-split'} role="group" aria-label={label}>
      {action}
      <Dropdown
        trigger={['click']}
        open={open}
        onOpenChange={setOpen}
        placement="top"
        align={{ overflow: { shiftX: true } }}
        getPopupContainer={(node) => node.closest('.' + prefix + '-footer')}
        overlayClassName={prefix + '-menu'}
        autoDestroy
        afterPopupVisibleChange={(visible) => {
          if (visible) {
            const menu = trigger.current?.ownerDocument.getElementById(id);
            menu?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
          }
        }}
        menu={{
          id,
          'aria-label': label,
          items: options.map((option) => ({
            key: option.key,
            role: 'menuitemradio',
            'aria-checked': option.key === value,
            icon: (
              <>
                <span aria-hidden="true">{option.key === value && <CheckOutlined />}</span>
                <span aria-hidden="true">{option.icon}</span>
              </>
            ),
            label: option.label,
            /** 用空格确认选项或按 Tab 退出。 */
            onKeyDown: (event) => {
              if (event.key === 'Tab') {
                event.stopPropagation();
                closeMenu();
              } else if (event.key === ' ') {
                event.preventDefault();
                event.currentTarget.click();
              }
            },
          })),
          /** 切换当前复制格式并避免重复触发。 */
          onClick: ({ key, domEvent }) => {
            // 将焦点还给触发器之前，先阻止 Enter 再次激活它。
            if (domEvent.type === 'keydown') {
              domEvent.preventDefault();
              domEvent.stopPropagation();
            }
            onChange(key);
            closeMenu();
          },
        }}
      >
        <button
          type="button"
          ref={trigger}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          <ChevronIcon expanded={open} />
        </button>
      </Dropdown>
    </span>
  );
}

/**
 * 渲染当前图片，协调地址回退、缩放手势、快捷键与翻页。
 * @param {Object} props 画布属性。
 * @param {{src:string,alt?:string,fallback?:string}} props.item 当前预览图片。
 * @param {Object|boolean} props.options 预览选项，可用 imageRender、toolbarRender 和 countRender 替换默认内容。
 * @param {number} props.current 从零开始的索引，传给 countRender 的序号从一开始。
 * @param {number} props.count 图片总数。
 * @param {(index: number) => void} [props.onChange] 切换到有效索引时通知图集，首尾不循环。
 * @param {() => void} props.onClose 请求关闭预览。
 * @param {boolean} [props.grouped] 图集显示当前序号与总数。
 */
function ViewerCanvas({ item, options, current, count, onChange, onClose, grouped }) {
  const { t } = useTranslation();
  const { image, viewport, transform, actions, handlers, dragging, minScale, maxScale } =
    useImageGestures(options);
  const [loaded, setLoaded] = useState(null);
  const [failed, setFailed] = useState(null);
  const [showLoading, setShowLoading] = useState(false);
  const [session, setSession] = useState(null);
  const failedSource = failed !== null && failed.source === item.src;
  // 写回后正文和预览会换成新的 Blob 地址，当前标注仍须叠在最初的底图上。
  const src = session?.src ?? (failedSource && item.fallback ? item.fallback : item.src);
  const original = !failedSource && options.editable !== false ? options.original : null;
  const [writing, setWriting] = useState(false);
  const error = failedSource && failed.url === src;
  const loading = !error && loaded !== src;
  const { toolbarRender, imageRender, countRender } = options;
  const editing = session && !error;
  const disabledTools = loading || error || writing || options.originalPending;
  const canSave = original && !disabledTools && hasImageOrientationChange(transform);

  /** 将旋转翻转结果写入图片。 */
  async function saveOrientation() {
    if (!canSave) return;
    const currentImage = image.current;
    const notify = useNotificationStore.getState().notify;
    setWriting(true);
    try {
      const { overwriteTransformedImage } = await import('./imageEditor/file');
      if (await overwriteTransformedImage(original, currentImage, transform)) {
        actions.onReset();
        notify('success', t('imageEditor.overwritten'));
      } else notify('error', t('imageEditor.changed'));
    } catch {
      notify('error', t('imageEditor.saveFailed'));
    } finally {
      setWriting(false);
    }
  }

  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => setShowLoading(true), 250);
    return () => clearTimeout(timer);
  }, [loading, src]);

  /** 按从零开始的索引切换，越界或重复选择时不通知图集。 */
  const navigate = (index) => {
    if (index < 0 || index >= count || index === current) return;
    options.onTransform?.({
      transform: initialTransform,
      action: index < current ? 'prev' : 'next',
    });
    onChange(index);
  };
  useEffect(() => {
    if (editing) return undefined;
    /** 跳过输入法合成、查看器内的文本编辑以及带系统修饰键的快捷键。 */
    const handleKey = (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      // 菜单打开时由它处理方向键和 Escape，保留当前预览。
      if (
        viewport.current?.parentElement?.querySelector(
          '[aria-haspopup="menu"][aria-expanded="true"]',
        )
      )
        return;
      if (
        event.target.closest?.('.moki-ui-image-preview-stage') &&
        event.target.closest('input, textarea, [contenteditable="true"]')
      )
        return;
      if (
        original &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault();
        event.stopPropagation();
        void saveOrientation();
        return;
      }
      const command = {
        /** 切换到上一张图。 */
        ArrowLeft: () => navigate(current - 1),
        /** 切换到下一张图。 */
        ArrowRight: () => navigate(current + 1),
        '+': actions.onZoomIn,
        '=': actions.onZoomIn,
        '-': actions.onZoomOut,
        0: actions.onReset,
        1: actions.onActualSize,
        Escape: onClose,
      }[event.key];
      if (!command || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      command();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  });

  const info = { image: { url: item.src, alt: item.alt }, current, total: count, transform };
  const picture = (
    <img
      className={prefix + '-img'}
      ref={image}
      draggable={false}
      src={src}
      alt={item.alt || ''}
      {...imageTransformProps(transform)}
      {...handlers}
      onLoad={() => {
        setLoaded(src);
        setShowLoading(false);
      }}
      onError={() => setFailed({ source: item.src, url: src })}
    />
  );
  const buttons = {};
  const toolbar = (
    <div
      className={prefix + '-operations'}
      role="group"
      aria-label={t('media.imagePreview')}
      data-moki-surface=""
    >
      {options.editable !== false && (
        <ToolStrip
          disabled={disabledTools}
          select={(tool) => {
            if (image.current?.naturalWidth)
              setSession({ image: image.current, src, original, tool, transform });
          }}
        />
      )}
      <div className={prefix + '-transforms'}>
        {operations.map(([name, Icon, action]) => {
          const disabled =
            writing ||
            error ||
            (name === 'zoomOut' && transform.scale <= minScale) ||
            (name === 'zoomIn' && transform.scale >= maxScale);
          const base = prefix + '-operations-operation';
          const control = (
            <ImagePreviewButton
              key={name}
              className={cn(base, base + '-' + name, disabled && base + '-disabled')}
              disabled={disabled}
              label={t(`media.${name}`)}
              onClick={actions[action]}
            >
              <Icon />
            </ImagePreviewButton>
          );
          buttons[name + 'Icon'] = control;
          return control;
        })}
        {original && <ToolButton name="overwrite" disabled={!canSave} onClick={saveOrientation} />}
      </div>
      {options.toolbarExtra && <div className={prefix + '-extra'}>{options.toolbarExtra}</div>}
    </div>
  );
  return (
    <div
      className={cn(prefix + '-stage', dragging && prefix + '-moving')}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div
        ref={viewport}
        className={prefix + '-img-wrapper'}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {(error || (loading && showLoading)) && (
          <span className={prefix + '-message'} role="status">
            {t(error ? 'media.imageLoadFailed' : 'media.loadingPreview')}
          </span>
        )}
        {!error && (imageRender ? imageRender(picture, info) : picture)}
      </div>
      {editing ? (
        <Suspense
          fallback={
            <span className={prefix + '-message'} role="status">
              {t('media.loadingPreview')}
            </span>
          }
        >
          <ImageEditor
            session={session}
            name={item.alt}
            onBack={() => {
              if (session.src !== item.src) actions.onReset();
              setSession(null);
            }}
            onClose={onClose}
          />
        </Suspense>
      ) : (
        <div className={prefix + '-operations-wrapper'}>
          {options.closeIcon !== null && (
            <ImagePreviewButton
              className={prefix + '-close'}
              label={t('topbar.close')}
              onClick={onClose}
            >
              {options.closeIcon || <CloseOutlined />}
            </ImagePreviewButton>
          )}
          {count > 1 && (
            <>
              <ImagePreviewButton
                label={t('media.previousImage')}
                disabled={!current}
                className={prefix + '-switch-left'}
                onClick={() => navigate(current - 1)}
              >
                <LeftOutlined />
              </ImagePreviewButton>
              <ImagePreviewButton
                label={t('media.nextImage')}
                disabled={current === count - 1}
                className={prefix + '-switch-right'}
                onClick={() => navigate(current + 1)}
              >
                <RightOutlined />
              </ImagePreviewButton>
            </>
          )}
          <div className={prefix + '-footer'}>
            {grouped && (
              <div className={prefix + '-progress'} aria-live="polite">
                {countRender ? countRender(current + 1, count) : current + 1 + ' / ' + count}
              </div>
            )}
            {toolbarRender
              ? toolbarRender(toolbar, {
                  ...info,
                  icons: buttons,
                  actions: { ...actions, onClose, onActive: navigate },
                })
              : toolbar}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 在指定容器内打开查看器。优先使用 options.boundsRef，其次使用上下文中的窗格边界。
 * 指定边界后等待挂载节点定位完成，再显示对话框，避免先覆盖整个窗口。
 * @param {Object} props 其余图集属性传给画布。
 * @param {{src:string,alt?:string,fallback?:string}} props.item 当前图片及备用地址。
 * @param {number} [props.current=0] 图集索引，改变索引会重建画布。
 * @param {number} props.count 图片总数，多于一张时提供翻页操作。
 * @param {boolean} [props.grouped] 图集模式下显示序号。
 * @param {(index: number) => void} [props.onChange] 有多张图片时需提供，接收目标索引。
 * @param {Object|boolean} props.options 预览配置，无窗格边界时可通过 getContainer 指定容器。
 * @param {() => void} props.onClose 通知调用方关闭查看器，此前会报告变换已复位。
 */
export default function ImageViewer({ item, current = 0, options, onClose, ...props }) {
  const parentBounds = useContext(ImagePreviewBounds);
  const boundsRef = options.boundsRef ?? parentBounds;
  const [host, setHost] = useState(null);
  /** 退出预览并释放交互状态。 */
  const close = () => {
    options.onTransform?.({ transform: initialTransform, action: 'close' });
    onClose();
  };
  return (
    <>
      {boundsRef && <ImagePreviewHost boundsRef={boundsRef} onHost={setHost} />}
      {(!boundsRef || host) && (
        <Dialog
          visible
          prefixCls={prefix}
          getContainer={host ? () => host : options.getContainer}
          zIndex={options.zIndex}
          rootClassName={options.rootClassName}
          closable={false}
          keyboard={false}
          onClose={close}
        >
          {/* 本地图片打开后可能换成 Blob 地址。仅在翻页时重建画布，保留当前手势和变换。 */}
          <ViewerCanvas
            key={current}
            item={item}
            current={current}
            options={options}
            onClose={close}
            {...props}
          />
        </Dialog>
      )}
    </>
  );
}
