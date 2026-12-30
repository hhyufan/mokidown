import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useImageGestures } from '../useImageGestures';
import {
  dragBox,
  historyStep,
  imagePoint,
  newDocument,
  pixelBox,
  rectangle,
  snappedPoint,
} from './geometry';
import { mosaicSample, renderDocument, textBox } from './paint';
import { defaults } from './options';

/** 按采样点构造自由笔迹。 */
function freehand(mark) {
  return mark.tool === 'brush' || (mark.tool === 'mosaic' && !mark.area);
}

/** 移动绘制中的几何元素。 */
function move(mark, dx, dy, frame, ctx) {
  const box = mark.tool === 'text' ? textBox(ctx, mark) : rectangle(mark.a, mark.b);
  const next = dragBox(box, 'move', dx, dy, frame);
  /** 按偏移量平移标注。 */
  const shift = (point) => ({ x: point.x + next.x - box.x, y: point.y + next.y - box.y });
  return { ...mark, a: shift(mark.a), b: mark.b && shift(mark.b) };
}

/** 每次手势只提交一次。草稿和已提交的标注共享 SVG 坐标系。 */
export function useDrawing({ source, transform, initialTool, scaleStep, restored, editable }) {
  const canvas = useRef(null);
  const [base] = useState(() => document.createElement('canvas'));
  const [original] = useState(() =>
    newDocument(source.naturalWidth, source.naturalHeight, transform.rotate),
  );
  const [history, dispatch] = useReducer(
    historyStep,
    restored?.history ?? { past: [], present: original, future: [] },
  );
  const { present } = history;
  const { frame, marks } = present;
  const [settings, setSettings] = useState(restored?.settings ?? defaults);
  const [tool, setTool] = useState(restored ? restored.tool : initialTool);
  const [crop, setCrop] = useState(restored?.crop ?? null);
  const [text, setText] = useState(restored?.text ?? null);
  const [selected, setSelected] = useState(-1);
  const [draft, setDraft] = useState(null);
  const [hiddenMove, setHiddenMove] = useState(-1);
  const drag = useRef(null);
  const raf = useRef(0);
  const mode = (editable || tool === 'move') && tool ? tool : 'idle';
  const gestures = useImageGestures({
    initialView: restored?.transform ?? transform,
    scaleStep,
    movable: mode === 'move',
  });
  const options = settings[tool];
  /** 更新尚未提交的标注状态。 */
  const change = (patch) =>
    setSettings((prev) => ({ ...prev, [tool]: { ...prev[tool], ...patch } }));
  const box = pixelBox(crop || frame);
  const hiddenIndex = text?.index ?? hiddenMove;

  useLayoutEffect(() => {
    if (canvas.current) renderDocument(canvas.current, source, transform, { frame, marks: [] });
    return () => cancelAnimationFrame(raf.current);
  }, [source, transform, frame]);

  /** 将一次编辑加入撤销历史。 */
  function commit(value) {
    dispatch({ type: 'commit', value });
    setSelected(-1);
    return value;
  }
  /** 用新内容替换目标标注。 */
  function replace(mark, index = -1) {
    const next = marks.slice();
    if (index < 0) next.push(mark);
    else if (mark) next[index] = mark;
    else next.splice(index, 1);
    return commit({ frame, marks: next });
  }

  /** 将输入转为文字标注。 */
  function textMark() {
    const mark = { ...settings.text, tool: 'text', text: text.value, a: text.a };
    mark.bounds = textBox(ctx(), mark);
    return mark;
  }

  /** 提交正在编辑的草稿。 */
  function finishDraft() {
    if (text) {
      setText(null);
      if (!text.value.trim()) return present;
      return replace(textMark(), text.index);
    }
    if (crop) {
      setCrop(null);
      setTool(null);
      if (
        box.width > 0 &&
        box.height > 0 &&
        (box.width !== frame.width || box.height !== frame.height)
      )
        return commit({ frame: box, marks });
    }
    return present;
  }

  /** 丢弃本次拖动的临时变化。 */
  function cancelDrag() {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    setDraft(null);
    setHiddenMove(-1);
    if (current.kind === 'crop') setCrop(current.previous);
  }

  useLayoutEffect(() => {
    if (!editable) {
      cancelDrag();
      setSelected(-1);
    }
  }, [editable]);

  /** 切换选中的编辑工具。 */
  function select(next) {
    cancelDrag();
    if (text || (crop && next && next !== tool)) finishDraft();
    setCrop(null);
    setSelected(-1);
    setTool(next === tool ? null : next);
  }

  /** 取消当前操作或选择。 */
  function cancel() {
    if (drag.current) cancelDrag();
    else if (text) setText(null);
    else if (selected >= 0) setSelected(-1);
    else select(null);
  }

  /** 在撤销与重做历史间移动。 */
  function step(type) {
    if (drag.current || text || crop) {
      cancelDrag();
      setText(null);
      setCrop(null);
      return;
    }
    setSelected(-1);
    dispatch({ type });
  }

  /** 取得画布绘制上下文。 */
  const ctx = () => base.getContext('2d');
  /** 将指针换算到原图坐标。 */
  const point = (e) => imagePoint(e, gestures.image.current, frame);
  /** 计算显示尺寸到原图的比例。 */
  const factor = () => frame.width / gestures.image.current.getBoundingClientRect().width;
  /** 按当前工具建立绘制或移动会话。 */
  function pointerDown(e) {
    if (e.button !== 0 || drag.current || e.target.closest('textarea')) return;
    e.currentTarget.focus({ preventScroll: true });
    // 移动是显式工具。关闭后既不拾取标注，也不把拖动转交给图片手势。
    if (mode === 'idle') return;
    if (!editable) return gestures.handlers.onPointerDown(e);
    if (text) {
      e.preventDefault();
      finishDraft();
      return;
    }
    const a = point(e);
    const scale = factor();
    const resizeHandle = tool === 'move' && e.target.dataset.handle;
    const hit = tool === 'move' && e.target.closest('[data-mark-index]');
    const index = resizeHandle ? selected : hit ? Number(hit.dataset.markIndex) : -1;
    setSelected(-1);
    if (tool === 'move' && index < 0) {
      gestures.handlers.onPointerDown(e);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (tool === 'text' && index < 0) {
      setText({ index: -1, a, value: '' });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const current = { id: e.pointerId, a, kind: tool, scale };
    drag.current = current;
    if (index >= 0) {
      current.kind = 'move';
      current.handle = resizeHandle;
      current.index = index;
      current.mark = marks[index];
      setSelected(index);
      setHiddenMove(index);
      setDraft(current.mark);
      return;
    }
    if (tool === 'crop') {
      current.handle = e.target.dataset.handle;
      current.previous = crop;
      if (!current.handle) setCrop(null);
      return;
    }
    const mark = { ...options, tool, a, b: a, points: [a] };
    current.mark = mark;
    if (tool === 'mosaic') {
      renderDocument(base, source, transform, present);
      mark.region = frame;
      mark.pixels = mosaicSample(base, mark.block);
      mark.texture = mark.pixels.toDataURL();
      base.width = base.height = 1;
    }
    if (freehand(mark)) setDraft({ ...mark });
  }

  /** 计算拖动中的临时结果。 */
  function updateDrag(e, current) {
    const p = point(e),
      { a, mark, handle, kind } = current;
    const dx = p.x - a.x,
      dy = p.y - a.y;
    if (kind === 'crop') {
      const next = handle
        ? dragBox(current.previous || frame, handle, dx, dy, frame)
        : rectangle(a, e.shiftKey ? snappedPoint(a, p, frame, true) : p);
      current.box = next;
      setCrop(next);
    } else if (kind === 'move') {
      const original = marks[current.index];
      if (handle === 'a' || handle === 'b') {
        const other = handle === 'a' ? 'b' : 'a';
        current.mark = {
          ...original,
          [handle]: e.shiftKey ? snappedPoint(original[other], p, frame, false) : p,
        };
      } else if (handle) {
        const box = dragBox(rectangle(original.a, original.b), handle, dx, dy, frame);
        current.mark = {
          ...original,
          a: { x: box.x, y: box.y },
          b: { x: box.x + box.width, y: box.y + box.height },
        };
      } else current.mark = move(original, dx, dy, frame, ctx());
    } else if (freehand(mark)) {
      const prev = mark.points.at(-1);
      if (Math.hypot(prev.x - p.x, prev.y - p.y) > current.scale * 0.35) mark.points.push(p);
    } else {
      mark.b = e.shiftKey
        ? snappedPoint(a, p, frame, kind === 'shape' && mark.shape !== 'line')
        : p;
    }
  }
  /** 跟踪当前指针的绘制轨迹。 */
  function pointerMove(e) {
    const current = drag.current;
    if (!current) {
      if (tool === 'move') gestures.handlers.onPointerMove(e);
      return;
    }
    if (current.id !== e.pointerId) return;
    updateDrag(e, current);
    if (current.kind !== 'crop' && !raf.current) {
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        if (current === drag.current) setDraft({ ...current.mark });
      });
    }
  }
  /** 结束手势并提交有效操作。 */
  function pointerUp(e) {
    const current = drag.current;
    if (!current) return gestures.handlers.onPointerUp(e);
    if (e.pointerId !== current.id) return;
    updateDrag(e, current);
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    drag.current = null;
    setDraft(null);
    setHiddenMove(-1);
    const { kind, mark, scale, index } = current;
    if (kind === 'crop') {
      const region = pixelBox(current.box);
      setCrop(region.width && region.height ? region : current.previous);
    } else if (kind === 'move') {
      const old = marks[index];
      if (
        Math.hypot(mark.a.x - old.a.x, mark.a.y - old.a.y) > scale ||
        (mark.b && Math.hypot(mark.b.x - old.b.x, mark.b.y - old.b.y) > scale)
      ) {
        replace(mark, index);
        setSelected(index);
      }
    } else if (freehand(mark) || Math.hypot(mark.b.x - mark.a.x, mark.b.y - mark.a.y) >= scale) {
      replace(mark);
    }
  }
  /** 中止手势并清除捕获。 */
  function abort(e) {
    if (drag.current?.id === e.pointerId) cancelDrag();
    gestures.handlers.onPointerCancel(e);
  }

  const selectedMark = marks[selected];
  const segment = selectedMark?.tool === 'arrow' || selectedMark?.shape === 'line';
  /** 开始修改已有文字。 */
  function editText() {
    if (selectedMark?.tool !== 'text') return;
    const { size, bold, color, backdrop, a, text: value } = selectedMark;
    setSettings((prev) => ({ ...prev, text: { size, bold, color, backdrop } }));
    setTool('text');
    setText({ index: selected, a, value });
    setSelected(-1);
  }
  const handlers = {
    onPointerDown: pointerDown,
    onPointerMove: pointerMove,
    onPointerUp: pointerUp,
    onPointerCancel: abort,
    onLostPointerCapture: abort,
    /** 双击命中时进入文本修改。 */
    onDoubleClick: (e) => {
      if (mode === 'crop' && crop) finishDraft();
      else if (selectedMark?.tool === 'text') editText();
      else if ((mode === 'idle' || mode === 'move') && selected < 0)
        gestures.handlers.onDoubleClick(e);
    },
  };
  const selection =
    selectedMark &&
    hiddenMove < 0 &&
    (selectedMark.tool === 'text'
      ? textBox(ctx(), selectedMark)
      : rectangle(selectedMark.a, selectedMark.b));

  // 切换到查看模式时保留输入草稿，不向撤销栈添加操作。
  const preview = !editable && text?.value.trim() ? textMark() : null;
  return {
    editable,
    gestures,
    canvas,
    draft: editable ? draft : preview,
    hiddenIndex: editable || preview ? hiddenIndex : -1,
    settings,
    history,
    original,
    frame,
    mode,
    tool,
    select,
    options,
    change,
    crop,
    box,
    finishDraft,
    cancel,
    text,
    setText,
    step,
    selection,
    segment: segment ? selectedMark : null,
    editText: selectedMark?.tool === 'text' ? editText : null,
    moving: hiddenMove >= 0,
    resizeHandles:
      selectedMark?.tool === 'shape' && selectedMark.shape !== 'line'
        ? ['nw', 'ne', 'se', 'sw']
        : [],
    /** 删除当前选中标注。 */
    remove: () => replace(null, selected),
    handlers,
    drag,
  };
}
