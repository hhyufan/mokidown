import { useLayoutEffect, useRef } from 'react';
import './history.scss';

/** 按内容实测高度展开版本时间线，收起时保留列表节点并阻止内部控件接收焦点。 */
export default function HistoryTimeline({ className, expanded, loading, label, header, children }) {
  const bodyRef = useRef(null);
  const contentRef = useRef(null);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    const content = contentRef.current;
    /** 按容器尺寸刷新时间轴高度。 */
    const updateHeight = () => {
      body.style.setProperty('--timeline-content-height', `${content.offsetHeight}px`);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateHeight);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      className={['timeline', className, expanded && 'timeline--open'].filter(Boolean).join(' ')}
      aria-label={label}
    >
      <div className="timeline__frame">
        <header className="timeline__header">{header}</header>
        <div
          ref={bodyRef}
          className="timeline__body"
          aria-hidden={!expanded}
          aria-busy={loading}
          inert={expanded ? undefined : ''}
        >
          <div ref={contentRef} className="timeline__content">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
