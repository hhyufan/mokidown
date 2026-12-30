import { useLayoutEffect, useRef } from 'react';
import useEditorStore from '@store/useEditorStore';
import { explorerPathKey, parentDirectory } from '@utils/explorerPaths';

/** 计算指示条的目标位移。 */
const transformAt = (point, scale = 1) => `translate3d(${point.x}px, ${point.y}px, 0) scaleY(${scale})`;

/** 复用独立于虚拟行的当前文件指示条。行节点替换时重新定位，搜索选中状态不影响当前文件标记。 */
export default function CurrentFileIndicator({ currentPath, layerRef }) {
  const newlyCreated = useEditorStore((state) => Boolean(currentPath) && state.newlyCreatedTabId === currentPath);
  const element = useRef(null);
  const animation = useRef(null);
  const previous = useRef(null);
  const destination = useRef(null);
  const paintedPath = useRef('');
  const paintedParent = useRef('');
  const requestedPath = useRef('');

  useLayoutEffect(() => {
    const marker = element.current, layer = layerRef.current || marker?.parentElement;
    if (!marker || !layer) return;
    const row = !layer.hasAttribute('inert') && layer.querySelector('[aria-current="true"]');
    const icon = row && row.dataset.path === currentPath && row.querySelector('.project-tree__icon, .file-tree__item-icon');
    let next = null;
    if (icon) {
      const root = layer.getBoundingClientRect(), bounds = icon.getBoundingClientRect();
      next = { x: bounds.left - root.left - 5, y: bounds.top - root.top + (bounds.height - 14) / 2,
        path: currentPath, parent: explorerPathKey(row.dataset.directoryPath || parentDirectory(currentPath)) };
    }
    destination.current = next;
    const pathChanged = requestedPath.current !== currentPath;
    requestedPath.current = currentPath;
    const old = previous.current;
    previous.current = next;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !marker.animate;
    /** 取消当前位移动画。 */
    const stop = () => { animation.current?.cancel(); animation.current = null; };
    /** 直接贴合目标文件行。 */
    const snap = (point) => {
      stop(); marker.style.opacity = point ? '1' : '0';
      if (point) { marker.style.transform = transformAt(point); paintedPath.current = point.path; paintedParent.current = point.parent; }
      marker.dataset.motion = point ? 'idle' : 'hidden';
    };
    /** 播放选中标记过渡。 */
    const run = (frames, duration, motion, finished, easing = 'cubic-bezier(.2,.75,.25,1)') => {
      const effect = marker.animate(frames, { duration, easing, fill: 'both' });
      animation.current = effect; marker.dataset.motion = motion;
      void effect.finished.then(() => {
        if (animation.current !== effect) return;
        animation.current = null; effect.cancel(); finished();
      }).catch(() => {});
    };
    /** 首次显示文件指示条。 */
    const enter = (point) => {
      if (!point) { snap(null); return; }
      marker.style.transform = transformAt(point); marker.style.opacity = '1';
      paintedPath.current = point.path;
      paintedParent.current = point.parent;
      run([{ transform: transformAt(point, 0), opacity: 0 }, { transform: transformAt(point), opacity: 1 }], 190, 'enter', () => { marker.dataset.motion = 'idle'; });
    };

    if (reduced || newlyCreated) { snap(next); return; }
    if (!pathChanged) {
      // 布局变化和滚动只更新行位置，避免重复播放切换文件的动画。
      if (marker.dataset.motion === 'exit') return;
      if (!next) { snap(null); return; }
      if (!old || old.x !== next.x || old.y !== next.y) {
        if (paintedPath.current !== next.path) { stop(); enter(next); } else snap(next);
      }
      return;
    }
    const computed = getComputedStyle(marker);
    const visible = Number(computed.opacity) > .001 && paintedPath.current;
    const matrix = visible ? new DOMMatrixReadOnly(computed.transform === 'none' ? undefined : computed.transform) : null;
    // 两端使用相同的变换函数序列。计算后的矩阵与 scaleY(0) 插值时可能因矩阵不可逆而跳变，
    // 显式写出两端的缩放参数即可连续过渡。
    const at = matrix ? { x: matrix.m41, y: matrix.m42 } : next;
    const from = { transform: matrix ? transformAt(at, matrix.m22) : computed.transform, opacity: computed.opacity };
    stop();
    if (visible && next && paintedParent.current === next.parent) {
      marker.style.transform = transformAt(next); marker.style.opacity = '1'; paintedPath.current = next.path;
      run([from, { transform: transformAt(next), opacity: 1 }], 210, 'slide', () => { marker.dataset.motion = 'idle'; });
    } else if (visible) {
      // 围绕垂直中心缩放并同步淡出，避免收缩后停留成点。
      marker.style.transform = transformAt(at, 0); marker.style.opacity = '0';
      run([from, { transform: transformAt(at, 0), opacity: 0 }], 170, 'exit', () => enter(destination.current), 'cubic-bezier(.4,0,1,1)');
    } else enter(next);
  });

  useLayoutEffect(() => () => { animation.current?.cancel(); }, []);
  return <span className="file-tree__current-indicator" ref={element} aria-hidden="true" />;
}
