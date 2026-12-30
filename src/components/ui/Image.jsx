/** @file 内联图片与分组预览。缩略图保留在原布局中，单图和图集共用查看器。 */

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { cn } from '../../utils/classNames';
import ImageViewer from './ImageViewer';
import { PreviewMask } from './ImagePreviewMask';

const Gallery = createContext(null);

/**
 * 管理预览开关。指定 visible 后，由调用方在回调中更新可见状态。
 * @param {boolean|Object} preview 传 false 禁用预览，配置对象可提供 visible 和 onVisibleChange。
 * @returns {[boolean, Function]} 实际可见状态与切换函数。onVisibleChange 接收新状态、原状态和可选图片索引。
 */
function useVisibility(preview) {
  const [opened, setOpened] = useState(false);
  const visible = !!preview && (preview.visible ?? opened);
  /** 切换图集中的当前图片。 */
  const change = useCallback(
    (next, current) => {
      setOpened(next);
      preview?.onVisibleChange?.(next, visible, current);
    },
    [preview, visible],
  );
  return [visible, change];
}

/**
 * 渲染单张图片。处于 Image.PreviewGroup 内时，将预览交给所属图集。
 * @param {Object} props 其余原生图片属性透传给 img。
 * @param {string} props.src 缩略图地址，更换地址后重新判断加载状态。
 * @param {string} [props.alt] 替代文本，预览沿用。
 * @param {string} [props.fallback] 主图出错时使用的备用地址。
 * @param {import('react').ReactNode} [props.placeholder] 当前图片加载前的占位内容。
 * @param {boolean|Object} [props.preview=true] 可覆盖预览地址 src、遮罩 mask 及查看器选项。
 * @param {boolean} [props.previewOnly] 不挂载缩略图，适合由外部控制 visible 的单图。
 * @param {string} [props.className] 图片类名。
 * @param {string} [props.wrapperClassName] 缩略图外层类名。
 * @param {Function} [props.onClick] 打开预览前触发，调用 preventDefault 可取消本次打开。
 * @param {Function} [props.onLoad] 图片加载成功回调。
 * @param {Function} [props.onError] 图片加载失败回调。
 */
export function Image({
  preview = true,
  previewOnly,
  src,
  alt,
  fallback,
  placeholder,
  className,
  wrapperClassName,
  onClick,
  onError,
  onLoad,
  ...props
}) {
  const gallery = useContext(Gallery);
  const [visible, change] = useVisibility(preview);
  const [failed, setFailed] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const element = useRef(null);
  const item = useMemo(
    () => ({ src: preview?.src || src, alt, fallback }),
    [preview?.src, src, alt, fallback],
  );
  const register = gallery?.register;
  const canPreview = !!preview;
  useLayoutEffect(() => {
    if (register && canPreview && element.current) return register(element.current, item);
    return undefined;
  }, [register, canPreview, item]);
  const enabled = !!preview && !gallery?.disabled;
  /** 从目标图片打开预览。 */
  const open = (event) => {
    onClick?.(event);
    if (!enabled || event.defaultPrevented) return;
    if (gallery) gallery.open(element.current, item);
    else change(true);
  };
  return (
    <>
      {!previewOnly && (
        <span
          className={cn('moki-ui-image', enabled && 'moki-ui-image-interactive', wrapperClassName)}
          ref={element}
          onClick={open}
          tabIndex={enabled ? 0 : undefined}
          onKeyDown={(event) => {
            if (enabled && (event.key === 'Enter' || event.key === ' ')) {
              open(event);
              event.preventDefault();
            }
          }}
        >
          {placeholder && loaded !== src && placeholder}
          <img
            className={cn('moki-ui-image-img', className)}
            alt={alt || ''}
            src={failed === src && fallback ? fallback : src}
            {...props}
            onLoad={(event) => {
              setLoaded(src);
              onLoad?.(event);
            }}
            onError={(event) => {
              setFailed(src);
              onError?.(event);
            }}
          />
          {enabled && preview.mask !== false && <PreviewMask>{preview.mask}</PreviewMask>}
        </span>
      )}
      {!gallery && visible && (
        <ImageViewer item={item} count={1} options={preview} onClose={() => change(false)} />
      )}
    </>
  );
}

/**
 * 为多张图片提供共享查看器。未指定 items 时按节点在文档中的顺序收集图片。
 * @param {Object} props 图集选项。
 * @param {boolean|Object} [props.preview=true] current 从零开始，onChange 接收新旧索引。
 * @param {Array<string|{src:string,alt?:string,fallback?:string}>} [props.items] 指定图集顺序，按地址匹配入口。
 * @param {import('react').ReactNode} [props.children] 由 Image 组成的图集入口，可嵌套布局。
 */
function PreviewGroup({ preview = true, items, children }) {
  const [visible, change] = useVisibility(preview);
  const [index, setIndex] = useState(0);
  const [images, setImages] = useState([]);
  const refs = useRef(new Map());
  /** 按缩略图节点 el 注册预览项 item，返回卸载或地址变化时使用的清理函数。 */
  const register = useCallback((el, item) => {
    refs.current.set(el, item);
    return () => refs.current.delete(el);
  }, []);
  /** 优先采用显式图集，否则按实际 DOM 顺序取图，避免挂载次序影响翻页。 */
  const all = useCallback(
    () =>
      items
        ? items.map((item) => (typeof item === 'string' ? { src: item } : item))
        : [...refs.current]
            .sort(([a], [b]) => (a.compareDocumentPosition(b) & 4 ? -1 : 1))
            .map(([, item]) => item),
    [items],
  );
  /** 自动收集时由 el 区分同地址图片，显式图集按 item.src 匹配，未命中时打开首项。 */
  const open = useCallback(
    (el, item) => {
      const next = all();
      const selected = Math.max(
        0,
        next.findIndex((entry) =>
          items ? entry.src === item.src : entry === refs.current.get(el),
        ),
      );
      setImages(next);
      setIndex(selected);
      change(true, selected);
    },
    [all, change, items],
  );
  const gallery = useMemo(
    () => ({ register, open, disabled: !preview }),
    [register, open, preview],
  );
  useLayoutEffect(() => {
    if (visible) setImages(all());
  }, [visible, all, children]);
  const current = preview?.current ?? index;
  return (
    <Gallery.Provider value={gallery}>
      {children}
      {visible && images[current] && (
        <ImageViewer
          item={images[current]}
          options={preview}
          grouped
          current={current}
          count={images.length}
          onClose={() => change(false, current)}
          onChange={(next) => {
            setIndex(next);
            preview.onChange?.(next, current);
          }}
        />
      )}
    </Gallery.Provider>
  );
}

Image.PreviewGroup = PreviewGroup;
