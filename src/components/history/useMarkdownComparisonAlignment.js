import { useLayoutEffect, useRef } from 'react';
import { comparisonLineReaders } from './comparisonLineReaders';
import { hasPendingMilkdownCodeBlocks } from '@components/editor/milkdownViewport';

const anchorSelector = '[data-history-anchor]';
const syncSelector = '[data-history-sync]';

/** 将布局差值写为像素尺寸。 */
function setPixels(element, property, value) {
  const current = parseFloat(element.style[property]);
  if (!Number.isFinite(current) || Math.abs(current - value) > 0.25) {
    element.style[property] = `${value}px`;
  }
}

/** 对齐嵌套块的对应位置。 */
function alignNestedBlocks(rows, anchors, syncPoints) {
  if (!syncPoints.some((pane) => pane.size)) return;
  const rowIndices = new Map(rows.map((row, i) => [row.dataset.historyRow, i]));
  // 先扣除上次布局添加的间距，避免重复对齐时累积偏移。
  const naturalTops = syncPoints.map((pane, side) => {
    const tops = new Map();
    let row;
    let anchorTop = 0;
    let padding = 0;
    for (const [key, point] of pane) {
      const index = rowIndices.get(point.dataset.historySyncRow);
      if (index === undefined) continue;
      if (index !== row) {
        row = index;
        anchorTop = anchors[side][index].getBoundingClientRect().bottom;
        padding = 0;
      }
      const { top, height } = point.getBoundingClientRect();
      tops.set(key, top - anchorTop - padding);
      padding += height;
    }
    return tops;
  });
  const newHeights = [new Map(), new Map()];
  let row;
  const newPadding = [0, 0];
  for (const [key, left] of syncPoints[0]) {
    if (!naturalTops.every((pane) => pane.has(key))) continue;
    if (row !== left.dataset.historySyncRow) {
      row = left.dataset.historySyncRow;
      newPadding.fill(0);
    }
    const tops = naturalTops.map((pane, side) => pane.get(key) + newPadding[side]);
    const boundary = Math.max(...tops);
    for (const [side, top] of tops.entries()) {
      const padding = boundary - top;
      newPadding[side] += padding;
      newHeights[side].set(key, padding);
    }
  }
  for (const [side, pane] of syncPoints.entries()) {
    for (const [key, point] of pane) setPixels(point, 'height', newHeights[side].get(key) ?? 0);
  }
}

/** 按两侧编辑器的实际高度对齐差异行和嵌套块。仅当两侧锚点与当前可见行一致时提交布局并通知调用方。 */
export function useMarkdownComparisonAlignment(ref, visibleRows, onAligned, enabled) {
  const alignRows = useRef(null);
  const onAlignedRef = useRef(onAligned);
  onAlignedRef.current = onAligned;
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    const root = ref.current;
    if (!root) return undefined;
    const layout = root.querySelector('.history-markdown-draft__layout');
    let frame = 0;
    let refresh = true;
    let editors = [];
    let rows = [];
    let anchors = [];
    let syncPoints = [];
    let observed = new Set();

    /** 测量并补齐两侧行高。 */
    const align = () => {
      frame = 0;
      if (!root.clientWidth) return;
      if (refresh) {
        refresh = false;
        editors = [...layout.querySelectorAll('.history-markdown-draft__pane .milkdown-editor')];
        rows = [...layout.querySelectorAll(':scope > [data-history-row]')];
        anchors = editors.map((editor) => [
          ...editor.querySelectorAll(`:scope > ${anchorSelector}`),
        ]);
        syncPoints = editors.map((editor) => new Map(
          [...editor.querySelectorAll(syncSelector)].map((point) => [point.dataset.historySync, point]),
        ));
        const next = new Set(
          editors.flatMap((editor) =>
            [...editor.children].filter((child) => !child.matches(anchorSelector)),
          ),
        );
        for (const element of observed) if (!next.has(element)) resize.unobserve(element);
        for (const element of next) if (!observed.has(element)) resize.observe(element);
        observed = next;
      }
      if (
        anchors.length !== 2 ||
        anchors.some(
          (pane) =>
            pane.length !== rows.length + 1 ||
            pane.at(-1)?.dataset.historyAnchor !== 'end' ||
            rows.some((row, i) => row.dataset.historyRow !== pane[i].dataset.historyAnchor),
        )
      ) {
        // 编辑器可能先于后台比较结果更新，此时继续使用上一轮测得的行位置。
        return;
      }

      for (const editor of editors) comparisonLineReaders.get(editor)?.();
      alignNestedBlocks(rows, anchors, syncPoints);
      const boxes = anchors.map((pane) => pane.map((anchor) => anchor.getBoundingClientRect()));
      let top = boxes[0][0].bottom - layout.getBoundingClientRect().top;
      const measurements = rows.map((row, i) => {
        const heights = boxes.map((pane) => Math.max(0, pane[i + 1].top - pane[i].bottom));
        const changed = row.hasAttribute('data-changed');
        const controls = [...row.querySelectorAll('[data-history-line]')];
        const offsets = [0, 0];
        const actions = controls.map((control) => {
          const side = control.parentElement.dataset.direction === 'right' ? 0 : 1;
          const anchorTop = boxes[side][i].bottom;
          const bounds = comparisonLineReaders.get(editors[side])?.(
            Number(control.dataset.historyAnchorLine ?? control.dataset.historyLine),
          );
          const position = Math.max(offsets[side], (bounds?.top ?? anchorTop) - anchorTop);
          offsets[side] = position + control.offsetHeight;
          return { control, position };
        });
        const painted = [new Set(), new Set()];
        const markers = [...row.querySelectorAll('[data-history-change-line]')].map((marker) => {
          const side = marker.parentElement.dataset.side === 'original' ? 0 : 1;
          const anchorTop = boxes[side][i].bottom;
          const bounds = comparisonLineReaders.get(editors[side])?.(
            Number(marker.dataset.historyChangeLine),
          );
          const position = Math.max(0, (bounds?.top ?? anchorTop) - anchorTop);
          const height = bounds
            ? Math.max(0, Math.min(heights[side] - position, bounds.bottom - bounds.top))
            : 0;
          const rect = `${Math.round(position)}:${Math.round(height)}`;
          const visible = height > 0 && !painted[side].has(rect);
          painted[side].add(rect);
          return {
            marker,
            position,
            height,
            visible,
          };
        });
        const minimum = row.hasAttribute('data-fold') ? 24 : changed ? 26 : 0;
        const height = Math.max(minimum, ...heights, ...offsets);
        const boundary = boxes[0][i + 1].height - (parseFloat(anchors[0][i + 1].style.height) || 0);
        const backgrounds = [...row.querySelectorAll('[data-history-background]')].map((element) => {
          if (element.dataset.kind === 'gap') return { element, start: 0, size: height };
          const side = element.dataset.side === 'original' ? 0 : 1;
          const anchor = boxes[side][i].bottom;
          const read = comparisonLineReaders.get(editors[side]);
          const first = read?.(Number(element.dataset.firstLine));
          const last = read?.(Number(element.dataset.lastLine));
          // 仅存在于源码中的定界符可能没有对应的可见行。
          const start = element.dataset.rowStart ? 0
            : Math.max(0, (first?.top ?? last?.top ?? anchor) - anchor);
          const end = element.dataset.rowEnd ? heights[side]
            : Math.min(heights[side], ((last ?? first)?.bottom ?? anchor) - anchor);
          return { element, start, size: Math.max(0, end - start) };
        });
        const measurement = {
          top,
          height: Math.max(0, height + boundary),
          gaps: heights.map((size) => height - size),
          heights,
          actions,
          markers,
          backgrounds,
        };
        top += measurement.height;
        return measurement;
      });

      for (const [i, row] of rows.entries()) {
        const { top, height, gaps, heights, actions, markers, backgrounds } = measurements[i];
        for (const [side, gap] of gaps.entries()) setPixels(anchors[side][i + 1], 'height', gap);
        setPixels(row, 'top', top);
        setPixels(row, 'height', height);
        for (const { control, position } of actions) setPixels(control, 'top', position);
        for (const { marker, position, height, visible } of markers) {
          marker.hidden = !visible;
          setPixels(marker, 'top', position);
          setPixels(marker, 'height', Math.max(0, height));
        }
        for (const tail of row.querySelectorAll('.history-markdown-diff__gap-tail')) {
          const side = tail.parentElement.dataset.side === 'original' ? 0 : 1;
          const band = backgrounds.findLast(({ element }) => element.parentElement === tail.parentElement);
          const start = band ? band.start + band.size : heights[side];
          setPixels(tail, 'top', start);
          setPixels(tail, 'height', gaps[side] > 0 ? Math.max(0, heights[side] + gaps[side] - start) : 0);
        }
        for (const { element, start, size } of backgrounds) {
          setPixels(element, 'top', start);
          setPixels(element, 'height', size);
        }
        if (row.dataset.positioned === undefined) row.dataset.positioned = '';
      }
      if (!root.hasAttribute('data-aligned')) {
        if (hasPendingMilkdownCodeBlocks(root)) {
          schedule();
          return;
        }
        root.setAttribute('data-aligned', '');
      }
      onAlignedRef.current?.();
    };

    /** 合并重复的布局测量。 */
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(align);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    const mutations = new MutationObserver((records) => {
      if (
        !records.some(
          ({ target, addedNodes, removedNodes }) =>
            target === layout ||
            editors.includes(target) ||
            target.matches?.('[data-history-row]') ||
            (target.closest?.('.history-markdown-draft__pane') &&
              (!root.hasAttribute('data-aligned') ||
                editors.some((editor) => !editor.isConnected) ||
                [...addedNodes, ...removedNodes].some((node) =>
                  node.matches?.(syncSelector) || node.querySelector?.(syncSelector)))),
        )
      )
        return;
      refresh = true;
      schedule();
    });
    mutations.observe(layout, { childList: true, subtree: true });
    /** 注册重新对齐当前对比行的入口。 */
    alignRows.current = () => {
      refresh = true;
      if (frame) cancelAnimationFrame(frame);
      align();
    };
    schedule();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      alignRows.current = null;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled, ref]);

  useLayoutEffect(() => {
    alignRows.current?.();
  }, [visibleRows]);
}
