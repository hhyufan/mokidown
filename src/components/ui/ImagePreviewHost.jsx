/** @file 将图片预览层挂到 body，同步其在文档窗格内的可见边界。 */

import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * 在滚动和尺寸变化时重新测量窗格，避免预览层受编辑器祖先元素裁剪。
 * @param {Object} props 挂载选项。
 * @param {import('react').RefObject<HTMLElement>} props.boundsRef 提供预览区域的窗格引用。
 * @param {(host: HTMLDivElement|null) => void} props.onHost 收到已定位的节点，卸载时收到 null。
 */
export default function ImagePreviewHost({ boundsRef, onHost }) {
  const hostRef = useRef(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    let observed;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    /** 更新预览层的位置和大小，窗格节点被替换时将尺寸监听转到新节点。 */
    function fit() {
      const bounds = boundsRef.current;
      if (!bounds) return;
      if (bounds !== observed) {
        observer?.disconnect();
        observer?.observe(bounds);
        observed = bounds;
      }
      const { left, top, width, height } = bounds.getBoundingClientRect();
      Object.assign(host.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      onHost(host);
    }
    fit();
    // 父组件的引用可能在子组件布局完成后才就绪，下一帧再测量一次。
    const frame = requestAnimationFrame(fit);
    window.addEventListener('resize', fit);
    document.addEventListener('scroll', fit, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', fit);
      document.removeEventListener('scroll', fit, true);
      onHost(null);
    };
  }, [boundsRef, onHost]);
  return createPortal(
    <div className="editor-image-preview-host" data-no-drag ref={hostRef} />,
    document.body,
  );
}
