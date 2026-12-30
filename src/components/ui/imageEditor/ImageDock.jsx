import { useRef } from 'react';
import ToolbarGrip from '../ToolbarGrip';
import FloatingSurface from '../FloatingSurface';

/** 拖动两层工具栏，始终相对于画布底部居中。工具切换、窗格缩放后由 CSS 重新约束位置。 */
export default function ImageDock({ options, children, locked }) {
  const dock = useRef(null);
  const drag = useRef(null);
  /** 记录工具栏拖动起点。 */
  function start(e) {
    if (locked || e.button !== 0 || drag.current) return;
    e.preventDefault();
    const offset = new DOMMatrixReadOnly(getComputedStyle(dock.current).transform);
    drag.current = { id: e.pointerId, x: e.clientX - offset.e, y: e.clientY - offset.f };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  /** 在画布可用边界内移动工具栏。 */
  function move(e) {
    const point = drag.current;
    if (locked || point?.id !== e.pointerId) return;
    dock.current.style.setProperty('--dock-x', e.clientX - point.x + 'px');
    dock.current.style.setProperty('--dock-y', e.clientY - point.y + 'px');
  }
  /** 还原工具栏默认位置。 */
  function reset() {
    dock.current.style.removeProperty('--dock-x');
    dock.current.style.removeProperty('--dock-y');
  }
  return (
    <div ref={dock} className="image-editor__dock">
      {options}
      <FloatingSurface className="image-tools image-tools--main">
        <ToolbarGrip
          disabled={locked}
          className="image-tools__grip"
          onPointerDown={start}
          onPointerMove={move}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onDoubleClick={locked ? undefined : reset}
        />
        {children}
      </FloatingSurface>
    </div>
  );
}
