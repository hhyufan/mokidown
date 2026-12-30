import { layout } from '@components/ui/layout';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FAST_FILE_SCROLL_SPEED, FILE_ROW_HEIGHT, FILE_SCROLL_IDLE_MS, fileWindow } from '@utils/virtualFileWindow';
import SidebarFileTooltips from '../SidebarFileTooltips';
import './virtual-file-list.scss';
import CurrentFileIndicator from './CurrentFileIndicator';

/**
 * 定高文件列表。逻辑行号与浏览器实际滚动范围分开计算，支持超长目录、方向预读和重命名行固定。
 * 请求范围采用左闭右开区间。渲染回调只收到驻留行，异步读盘完成后由 dataVersion 通知刷新。
 */
export default function VirtualFileList({ count: nextCount, retainRows = false, onReady, renderRow, onRangeChange, isRowReady, pinnedIndex = -1, dataVersion, role = 'list', ariaLabel, scrollTarget, resetKey, footer = null, revealFooter = false, currentFilePath = '' }) {
  const element = useRef(null);
  const viewportLayer = useRef(null);
  const rowLayer = useRef(null);
  const [viewport, setViewport] = useState(320);
  const [motion, setMotion] = useState({ offset: 0, velocity: 0 });
  const [contentWidth, setContentWidth] = useState(0);
  const resident = useRef(null);
  const count = retainRows && resident.current ? resident.current.count : nextCount;
  const footerHeight = footer ? FILE_ROW_HEIGHT : 0;
  const windowState = fileWindow(count, viewport, motion.offset, FILE_ROW_HEIGHT, motion.velocity, footerHeight);
  const latest = useRef(windowState);
  latest.current = windowState;
  const logicalOffset = useRef(0);
  const frame = useRef(null);
  const idleTimer = useRef(null);
  const lastPaint = useRef({ offset: 0, time: performance.now() });
  const expectedScroll = useRef(null);
  const previousReset = useRef(resetKey);
  const positioned = useRef(null);
  const revealed = useRef(null);
  const widthScope = useRef({ count, resetKey, dataVersion, viewportWidth: 0 });

  useLayoutEffect(() => {
    if (previousReset.current === resetKey) return;
    previousReset.current = resetKey;
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
    clearTimeout(idleTimer.current);
    logicalOffset.current = 0;
    expectedScroll.current = 0;
    element.current.scrollTop = 0;
    lastPaint.current = { offset: 0, time: performance.now() };
    resident.current = null;
    positioned.current = null;
    revealed.current = null;
    element.current.scrollLeft = 0;
    setContentWidth(0);
    setMotion({ offset: 0, velocity: 0 });
  }, [resetKey]);

  /** 滚动到目标文件行。 */
  const moveTo = useCallback((requestedOffset, syncScroll = true, immediate = false) => {
    const current = latest.current;
    const next = Math.max(0, Math.min(requestedOffset, current.logicalMax));
    if (next === logicalOffset.current && !immediate) return;
    logicalOffset.current = next;
    if (immediate) {
      // 主动定位时，在绘制前同步目标行与滚动条。
      if (frame.current != null) cancelAnimationFrame(frame.current);
      frame.current = null;
      clearTimeout(idleTimer.current);
      lastPaint.current = { offset: next, time: performance.now() };
      setMotion((previous) => previous.offset === next && previous.velocity === 0
        ? previous : { offset: next, velocity: 0 });
      return;
    }
    // 先平移已挂载的行，下一帧再填充新行，快速滚动和跳转期间避免闪出骨架屏。
    const painted = resident.current?.geometry || current;
    const covered = next >= painted.start * FILE_ROW_HEIGHT && next + current.viewport <= painted.end * FILE_ROW_HEIGHT;
    if (rowLayer.current) rowLayer.current.style.transform = covered ? `translateY(${painted.logicalOffset - next}px)` : '';
    const physical = current.logicalMax ? next / current.logicalMax * current.physicalMax : 0;
    if (syncScroll) {
      expectedScroll.current = physical;
      if (element.current) element.current.scrollTop = physical;
    }
    clearTimeout(idleTimer.current);
    // 滚轮增量先累加到引用，每帧只向 React 发布一次最新的逻辑位置。
    if (frame.current == null) {
      frame.current = requestAnimationFrame((time) => {
        frame.current = null;
        const offset = Math.min(logicalOffset.current, latest.current.logicalMax);
        logicalOffset.current = offset;
        const velocity = (offset - lastPaint.current.offset) / Math.max(8, Math.min(64, time - lastPaint.current.time));
        lastPaint.current = { offset, time };
        // 同步提交的范围仅限当前窗口，在下次绘制前完成视口切换。
        flushSync(() => setMotion({ offset, velocity }));
        idleTimer.current = setTimeout(() => {
          lastPaint.current = { offset: logicalOffset.current, time: performance.now() };
          setMotion((previous) => ({ ...previous, velocity: 0 }));
        }, FILE_SCROLL_IDLE_MS);
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (revealFooter && footerHeight) {
      moveTo(windowState.logicalMax, true, true);
      return;
    }
    if (!scrollTarget || positioned.current === scrollTarget) return;
    positioned.current = scrollTarget;
    let offset = scrollTarget.index * FILE_ROW_HEIGHT;
    if (scrollTarget.align === 'center') offset -= (viewport - FILE_ROW_HEIGHT) / 2;
    if (scrollTarget.align === 'end') offset -= viewport - FILE_ROW_HEIGHT;
    moveTo(offset, true, true);
  }, [scrollTarget, moveTo, viewport, revealFooter, footerHeight, windowState.logicalMax]);

  useLayoutEffect(() => {
    const node = element.current;
    if (rowLayer.current.hasAttribute('inert')) return;
    const previous = widthScope.current;
    const canShrink = previous.count !== count || previous.resetKey !== resetKey
      || previous.viewportWidth !== node.clientWidth || (role === 'list' && previous.dataVersion !== dataVersion);
    // 测量前清除继承的最小宽度，否则宽行折叠后占位元素仍会把自身的旧宽度当作内容宽度。
    const entries = [...rowLayer.current.children].map((wrapper) => wrapper.firstElementChild)
      .filter((row) => row && !row.hasAttribute('data-fit-viewport') && !row.querySelector('input, textarea'));
    const styles = entries.map((row) => ({ row, minimum: row.style.minWidth, width: row.style.width }));
    for (const { row } of styles) { row.style.minWidth = '0'; row.style.width = 'max-content'; }
    const measured = entries.reduce((maximum, row) => Math.max(maximum, row.offsetWidth, row.scrollWidth), 0);
    for (const { row, minimum, width } of styles) { row.style.minWidth = minimum; row.style.width = width; }
    const natural = measured > node.clientWidth + 1 ? measured : 0;
    const next = canShrink ? natural : Math.max(contentWidth, natural);
    widthScope.current = { count, resetKey, dataVersion, viewportWidth: node.clientWidth };
    if (Math.abs(next - contentWidth) > 1) setContentWidth(next);
  }, [contentWidth, count, dataVersion, renderRow, motion, viewport, resetKey, role]);

  useLayoutEffect(() => {
    if (revealFooter || !scrollTarget || revealed.current === scrollTarget || frame.current != null || element.current.getAttribute('aria-busy') === 'true') return;
    if (Number.isFinite(scrollTarget.horizontalOffset)) {
      element.current.scrollLeft = scrollTarget.horizontalOffset;
      revealed.current = scrollTarget;
      return;
    }
    if (!scrollTarget.path) return;
    const row = [...rowLayer.current.querySelectorAll('[data-path]')].find((item) => item.dataset.path === scrollTarget.path);
    if (!row) return;
    const target = scrollTarget.revealMatch ? row.querySelector('.explorer-match') || row : row;
    const bounds = element.current.getBoundingClientRect(), match = target.getBoundingClientRect();
    let left = element.current.scrollLeft;
    if (match.left < bounds.left + 12) left += match.left - bounds.left - 12;
    else if (match.right > bounds.left + element.current.clientWidth - 16) left += match.right - bounds.left - element.current.clientWidth + 16;
    left = Math.max(0, left);
    if (left > element.current.scrollWidth - element.current.clientWidth + 1) return;
    element.current.scrollLeft = left;
    revealed.current = scrollTarget;
  }, [scrollTarget, motion, dataVersion, contentWidth, revealFooter]);

  useEffect(() => () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
    clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }, []);

  useLayoutEffect(() => {
    const node = element.current;
    let scheduled = null;
    /** 测量虚拟列表可见范围。 */
    const measure = () => {
      scheduled = null;
      const height = node.clientHeight;
      if (height > 0) setViewport((previous) => previous === height ? previous : height);
    };
    /** 按新视口高度重算可见行。 */
    const resize = () => { if (scheduled == null) scheduled = requestAnimationFrame(measure); };
    measure();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => { observer.disconnect(); if (scheduled != null) cancelAnimationFrame(scheduled); };
  }, []);

  useLayoutEffect(() => {
    // 滚动输入等待绘制时，分页回填也可能引发渲染。不能让较早的位置覆盖最新滚动值。
    const physical = frame.current == null ? windowState.physicalOffset
      : windowState.logicalMax ? logicalOffset.current / windowState.logicalMax * windowState.physicalMax : 0;
    expectedScroll.current = physical;
    element.current.scrollTop = physical;
    if (frame.current == null) {
      rowLayer.current.style.transform = '';
    }
  }, [motion, windowState.physicalOffset, windowState.logicalMax, windowState.physicalMax]);

  useLayoutEffect(() => {
    onRangeChange?.(windowState.start, windowState.end, {
      visibleStart: windowState.visibleStart, visibleEnd: windowState.visibleEnd,
      direction: windowState.direction, velocity: motion.velocity,
    });
  }, [dataVersion, onRangeChange, windowState.start, windowState.end, windowState.visibleStart,
    windowState.visibleEnd, windowState.direction, motion.velocity]);

  useEffect(() => {
    const node = element.current;
    /** 处理文件列表滚动。 */
    const wheel = (event) => {
      const current = latest.current;
      if (event.shiftKey && !event.ctrlKey && !event.deltaX && node.scrollWidth > node.clientWidth) {
        event.preventDefault(); node.scrollLeft += event.deltaY; return;
      }
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || current.logicalMax <= current.physicalMax) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? FILE_ROW_HEIGHT : event.deltaMode === 2 ? node.clientHeight : 1);
      moveTo(logicalOffset.current + delta);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [moveTo]);

  const rows = [];
  for (let index = windowState.start; index < windowState.end; index += 1) rows.push(index);
  // 保持重命名输入框挂载，避免滚动时失去焦点。
  if (pinnedIndex >= 0 && pinnedIndex < count && !rows.includes(pinnedIndex)) rows.push(pinnedIndex);
  let ready = !retainRows;
  if (ready && isRowReady) {
    for (let index = windowState.visibleStart; index < windowState.visibleEnd; index++) {
      if (!isRowReady(index)) { ready = false; break; }
    }
  }
  useLayoutEffect(() => {
    if (ready) onReady?.();
  }, [ready, onReady]);
  // 等新页就绪再切换视口，快速滚动时不展示空白页，也不能让旧目标继续响应点击。
  const renderedRows = ready || !resident.current ? rows.map((index) => {
    const outside = index < windowState.start || index >= windowState.end;
    const top = outside ? 0 : index * FILE_ROW_HEIGHT - windowState.logicalOffset;
    return <div key={index} className="file-tree__virtual-row" data-pinned={index === pinnedIndex ? 'true' : undefined}>
      {renderRow(index, layout.rowMetrics(top, FILE_ROW_HEIGHT), {
        deferDetails: index !== pinnedIndex && Math.abs(motion.velocity) >= FAST_FILE_SCROLL_SPEED,
      })}
    </div>;
  }) : resident.current.rows.filter((row) => row.props['data-pinned'] !== 'true' || resident.current.pinnedIndex === pinnedIndex);
  if (ready) resident.current = { count, geometry: windowState, rows: renderedRows, pinnedIndex };

  return (
    <div
      className="file-tree__list"
      ref={element}
      tabIndex={0}
      role={role}
      aria-label={ariaLabel}
      data-scrolling={Math.abs(motion.velocity) >= FAST_FILE_SCROLL_SPEED ? 'fast' : 'idle'}
      aria-busy={!ready || undefined}
      onScroll={(event) => {
        const physical = event.currentTarget.scrollTop;
        if (expectedScroll.current != null && Math.abs(physical - expectedScroll.current) <= 1) return;
        expectedScroll.current = null;
        const current = latest.current;
        const next = current.physicalMax ? physical / current.physicalMax * current.logicalMax : 0;
        moveTo(next, false);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const current = latest.current;
        const destinations = {
          ArrowDown: logicalOffset.current + FILE_ROW_HEIGHT,
          ArrowUp: logicalOffset.current - FILE_ROW_HEIGHT,
          PageDown: logicalOffset.current + viewport,
          PageUp: logicalOffset.current - viewport,
          Home: 0,
          End: current.logicalMax,
        };
        if (Object.hasOwn(destinations, event.key)) {
          event.preventDefault();
          moveTo(destinations[event.key]);
        }
      }}
    >
      <div className="moki-ui-relative" {...layout.virtualCanvas(windowState.physicalHeight, contentWidth)}>
        <div className="file-tree__viewport" ref={viewportLayer} {...layout.height(Math.min(viewport, windowState.physicalHeight))}>
          <div className="file-tree__rows" ref={rowLayer} inert={!ready ? '' : undefined} data-pending={!ready || undefined}>
            {renderedRows}
            <CurrentFileIndicator currentPath={currentFilePath} layerRef={rowLayer} />
          </div>
        </div>
        {footer && (
          <div className="file-tree__footer moki-ui-footer-row" {...layout.pinnedFooter(FILE_ROW_HEIGHT)}>
            {footer}
          </div>
        )}
      </div>
      <SidebarFileTooltips listRef={element} />
    </div>
  );
}
