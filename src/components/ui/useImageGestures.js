/** @file 统一处理图片预览的鼠标、触控、滚轮及工具栏操作。 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { initialTransform, constrainToPane, MIN_SCALE, MAX_SCALE, zoomAt } from './imageTransform';

/**
 * 从当前指针计算窗格内的手势中心与间距，单指操作的间距为零。
 * @param {Map<number,{x:number,y:number}>} points 最多两个活动指针，位置取自 clientX 和 clientY。
 * @param {HTMLElement} viewport 提供坐标原点的预览窗格。
 * @returns {{x:number,y:number,distance:number}} 相对窗格中心的位置及指针间距。
 */
function gesture(points, viewport) {
  const [a, b = a] = points.values();
  const bounds = viewport.getBoundingClientRect();
  return {
    x: (a.x + b.x - bounds.width) / 2 - bounds.left,
    y: (a.y + b.y - bounds.height) / 2 - bounds.top,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

/**
 * 连接预览手势与图片变换。连续指针事件从最近的变换计算，不依赖 React 刷新频率。
 * @param {Object} options 查看器选项。
 * @param {number} [options.minScale=0.7] 最小缩放倍数。
 * @param {number} [options.maxScale=50] 最大缩放倍数。
 * @param {number} [options.scaleStep=0.5] 缩放增量，放大一步时乘以 1 + scaleStep。
 * @param {boolean} [options.movable=true] 是否允许拖动平移，禁用后仍可双指缩放。
 * @param {boolean} [options.wheel=true] 是否启用滚轮缩放，预览仍会拦截滚轮以避免滚动正文。
 * @param {Function} [options.onTransform] 接收包含操作名称 action 和约束后变换 transform 的对象。
 * @param {Object} [options.initialView] 进入编辑时复用预览的位置与比例，旋转和翻转已绘入画布。
 * @param {Object} [options.linkedViewport] 与主窗格同尺寸的第二窗格，共享缩放和平移。
 * @returns {Object} viewport 与 image 绑定到窗格和图片，handlers 绑定图片，actions 供工具栏调用。
 */
export function useImageGestures({
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
  scaleStep = 0.5,
  movable = true,
  wheel = true,
  onTransform,
  initialView,
  linkedViewport,
}) {
  const viewport = useRef(null);
  const image = useRef(null);
  const points = useRef(new Map());
  const size = useRef({});
  const [transform, setTransform] = useState(() => {
    if (!initialView) return initialTransform;
    const { x, y, scale } = initialView;
    return { ...initialTransform, x, y, scale };
  });
  const live = useRef(transform);
  const [dragging, setDragging] = useState(false);
  /** 将候选变换 next 限制在窗格内，更新后通过 action 标识本次操作。 */
  const update = useCallback(
    (next, action) => {
      const bounded = constrainToPane(next, size.current.image, size.current.pane);
      if (bounded === live.current) return;
      live.current = bounded;
      setTransform(bounded);
      onTransform?.({ action, transform: bounded });
    },
    [onTransform],
  );

  /** 缩放至目标倍数 scale，point 是相对窗格中心的锚点，传 null 时保留图片中心。 */
  const zoom = useCallback(
    (scale, point, action) => {
      update(zoomAt(live.current, scale, point, minScale, maxScale), action);
    },
    [minScale, maxScale, update],
  );

  useEffect(() => {
    const node = viewport.current;
    const linked = linkedViewport?.current;
    /** 按滚动距离调整步幅，单次滚动最多缩放一步。 */
    const handleWheel = (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!wheel) return;
      // 触控板横向滑动和横滚轮按平移处理，忽略手势夹带的微小纵向分量。
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        if (!movable) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientWidth : 1;
        update({ ...live.current, x: live.current.x - event.deltaX * unit }, 'move');
        return;
      }
      if (!event.deltaY) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const point = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      };
      const step = 1 + Math.min(1, Math.abs(event.deltaY) / 100) * scaleStep;
      zoom(live.current.scale * (event.deltaY < 0 ? step : 1 / step), point, 'wheel');
    };
    node.addEventListener('wheel', handleWheel, { passive: false });
    linked?.addEventListener('wheel', handleWheel, { passive: false });
    // 使用 contentRect 获取布局尺寸，避免缩放、旋转及过渡帧影响边界计算。
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === node) size.current.pane = entry.contentRect;
        else {
          // 矢量画布用实际布局宽度缩放以保持清晰，手势约束使用缩放前的尺寸。
          const scale = Number(entry.target.dataset.zoom) || 1;
          const { width, height } = entry.contentRect;
          size.current.image = { width: width / scale, height: height / scale };
        }
      }
      update(live.current, 'dragRebound');
    });
    observer.observe(node);
    if (image.current) observer.observe(image.current);
    return () => {
      node.removeEventListener('wheel', handleWheel);
      linked?.removeEventListener('wheel', handleWheel);
      observer.disconnect();
    };
  }, [scaleStep, update, wheel, zoom, linkedViewport, movable]);

  /** 释放事件对应的指针，双指操作只抬起一指时可继续拖动。 */
  const finish = (event) => {
    if (!points.current.delete(event.pointerId) || points.current.size) return;
    setDragging(false);
  };
  /** 定位图片所属的预览窗格。 */
  const paneOf = (event) =>
    linkedViewport?.current?.contains(event.currentTarget)
      ? linkedViewport.current
      : viewport.current;
  const handlers = {
    /** 捕获最多两个指针，使指针移出图片后也能继续本次操作。 */
    onPointerDown(event) {
      if (
        event.button !== 0 ||
        points.current.size >= 2 ||
        (!movable && event.pointerType === 'mouse')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      setDragging(true);
    },
    /** 比较移动前后的指针间距与中心，先以原中心缩放，再按中心位移平移。 */
    onPointerMove(event) {
      const active = points.current;
      if (!active.has(event.pointerId)) return;
      const before = gesture(active, paneOf(event));
      active.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const after = gesture(active, paneOf(event));
      let next = live.current;
      if (active.size === 2 && before.distance) {
        next = zoomAt(
          next,
          (next.scale * after.distance) / before.distance,
          before,
          minScale,
          maxScale,
        );
      }
      if (movable)
        next = { ...next, x: next.x + after.x - before.x, y: next.y + after.y - before.y };
      update(next, active.size === 2 ? 'touchZoom' : 'move');
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    /** 双击在适配尺寸与局部放大之间切换，保留已做的旋转和翻转。 */
    onDoubleClick(event) {
      const rect = paneOf(event).getBoundingClientRect();
      const point = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      };
      if (live.current.scale === 1) zoom(1 + scaleStep, point, 'doubleClick');
      else update({ ...live.current, scale: 1, x: 0, y: 0 }, 'doubleClick');
    },
  };
  /** 按给定角度旋转图片。 */
  const rotate = (degrees, action) =>
    update({ ...live.current, rotate: live.current.rotate + degrees }, action);
  /** 工具栏和快捷键共享操作。适配尺寸对应倍数 1，实际大小由原始宽度与布局宽度之比决定。 */
  const actions = {
    /** 按步长放大当前图像。 */
    onZoomIn: () => {
      const scale = live.current.scale;
      const next = scale * (1 + scaleStep);
      zoom(scale < 1 ? Math.min(1, next) : next, null, 'zoomIn');
    },
    /** 缩小时保留允许的最小比例。 */
    onZoomOut: () => zoom(live.current.scale / (1 + scaleStep), null, 'zoomOut'),
    /** 将图片逆时针旋转。 */
    onRotateLeft: () => rotate(-90, 'rotateLeft'),
    /** 将图片顺时针旋转。 */
    onRotateRight: () => rotate(90, 'rotateRight'),
    /** 沿水平方向翻转。 */
    onFlipX: () => update({ ...live.current, flipX: !live.current.flipX }, 'flipX'),
    /** 沿垂直方向翻转。 */
    onFlipY: () => update({ ...live.current, flipY: !live.current.flipY }, 'flipY'),
    /** 恢复初始视图变换。 */
    onReset: () => update(initialTransform, 'reset'),
    /** 按原始像素尺寸显示。 */
    onActualSize: () => {
      const img = image.current;
      const naturalWidth = img?.naturalWidth || Number(img?.dataset.naturalWidth);
      const width = size.current.image?.width || img?.offsetWidth;
      if (naturalWidth && width) zoom(naturalWidth / width, null, 'zoomIn');
    },
  };
  return { viewport, image, transform, actions, handlers, dragging, minScale, maxScale };
}
