import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fileWindow, MAX_SCROLL_HEIGHT } from '@utils/virtualFileWindow';
import { layout } from './layout';

/**
 * 固定行高的连续列表。只挂载视口附近的节点，首尾留白保持滚动条长度。
 * 内容直接排入文档流，保留原有标题、列表分组和键盘焦点顺序。
 *
 * @param {object} props 列表参数。
 * @param {number} props.count 折叠、筛选后的总行数。
 * @param {number} props.rowHeight 单行的 CSS 像素高度，允许小数。
 * @param {(start: number, end: number) => React.ReactNode} props.children 渲染左闭右开的区间。
 */
export default function WindowedList({ count, rowHeight, children, ...props }) {
  const container = useRef(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  useLayoutEffect(() => {
    const element = container.current;
    /** 测量列表可视范围。 */
    const measure = () => {
      const style = getComputedStyle(element);
      const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const height = Math.max(0, element.clientHeight - padding);
      const top = element.scrollTop;
      setView((old) => (old.height === height && old.top === top ? old : { height, top }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 超长文档的滚动轨道受浏览器布局上限约束。反向换算为逻辑偏移，
  // 与文件树共用同一套窗口计算，避免最后几行无法滚入视口。
  const logicalHeight = count * rowHeight;
  const track = Math.min(MAX_SCROLL_HEIGHT, logicalHeight);
  const scale = track > view.height ? (logicalHeight - view.height) / (track - view.height) : 1;
  const { start, end, logicalOffset, physicalOffset } = fileWindow(
    count,
    view.height,
    view.top * scale,
    rowHeight,
  );
  const before = Math.max(0, start * rowHeight - (logicalOffset - physicalOffset));
  const after = Math.max(0, track - before - (end - start) * rowHeight);
  // 触控板经常在同一行内发送多次滚动事件，窗口未跨行时只需要更新上下留白。
  const rows = useMemo(() => children(start, end), [children, start, end]);

  return (
    <div
      {...props}
      ref={container}
      data-windowed-list=""
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        setView((previous) => (previous.top === top ? previous : { ...previous, top }));
      }}
    >
      <div aria-hidden="true" {...layout.height(before)} />
      {rows}
      <div aria-hidden="true" {...layout.height(after)} />
    </div>
  );
}
