import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './editor-image-preview.scss';

export default function EditorImagePreviewHost({ boundsRef, onHost }) {
  const hostRef = useRef(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    // A parent can attach its DOM ref after its children's layout effects.
    let observed;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    function fit() {
      const bounds = boundsRef.current;
      if (!bounds) return;
      if (bounds !== observed) {
        observer?.disconnect();
        observer?.observe(bounds);
        observed = bounds;
      }
      const { left, top, width, height } = bounds.getBoundingClientRect();
      Object.assign(host.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      onHost(host);
    }
    fit();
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
  return createPortal(<div className="editor-image-preview-host" data-no-drag ref={hostRef} />, document.body);
}
