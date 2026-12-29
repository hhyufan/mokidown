import { useRef, useState } from 'react';
import './segmented-switch.scss';

const DRAG_THRESHOLD = 4;

export default function SegmentedSwitch({ label, options, value, onChange, className = '' }) {
  const count = options.length;
  const last = Math.max(0, count - 1);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));

  const railRef = useRef(null);
  const optionRefs = useRef([]);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const [dragIndex, setDragIndex] = useState(null);

  const selectIndex = (index, { focus = false } = {}) => {
    const clamped = Math.max(0, Math.min(last, index));
    if (options[clamped] && options[clamped].value !== value) {
      onChange(options[clamped].value);
    }
    if (focus) optionRefs.current[clamped]?.focus();
  };

  const indexFromClientX = (clientX) => {
    const rail = railRef.current;
    if (!rail || count <= 1) return 0;
    const rect = rail.getBoundingClientRect();
    const padding = 3;
    const innerWidth = Math.max(1, rect.width - padding * 2);
    const slotWidth = innerWidth / count;
    const rtl = getComputedStyle(rail).direction === 'rtl';
    const offsetX = rtl ? rect.right - padding - clientX : clientX - (rect.left + padding);
    return Math.max(0, Math.min(last, Math.floor(offsetX / slotWidth)));
  };

  const handlePointerDown = (event) => {
    if (count <= 1) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    const padding = 3;
    const innerWidth = Math.max(1, rect.width - padding * 2);
    const slotWidth = innerWidth / count;
    const rtl = getComputedStyle(rail).direction === 'rtl';
    const pressedSlot = indexFromClientX(event.clientX);

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      slotWidth,
      rtl,
      startIndex: pressedSlot === selected ? selected : pressedSlot,
      dragging: false,
      lastEmitted: selected,
    };
  };

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    if (!drag.dragging && Math.abs(deltaX) < DRAG_THRESHOLD) return;

    if (!drag.dragging) {
      drag.dragging = true;
      suppressClickRef.current = true;
      railRef.current?.setPointerCapture?.(event.pointerId);
    }

    const signedDelta = drag.rtl ? -deltaX : deltaX;
    const raw = drag.startIndex + signedDelta / drag.slotWidth;
    const clamped = Math.max(0, Math.min(last, raw));
    setDragIndex(clamped);

    const nearest = Math.round(clamped);
    if (nearest !== drag.lastEmitted && options[nearest]) {
      drag.lastEmitted = nearest;
      onChange(options[nearest].value);
    }
  };

  const finishDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const wasDragging = drag.dragging;
    dragRef.current = null;
    if (wasDragging) {
      if (railRef.current?.hasPointerCapture?.(event.pointerId)) {
        railRef.current.releasePointerCapture(event.pointerId);
      }
      setDragIndex(null);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  const handleKeyDown = (event) => {
    if (count <= 1) return;
    const rtl = railRef.current ? getComputedStyle(railRef.current).direction === 'rtl' : false;
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';

    if (event.key === forward || event.key === 'ArrowDown') {
      event.preventDefault();
      selectIndex((selected + 1) % count, { focus: true });
    } else if (event.key === backward || event.key === 'ArrowUp') {
      event.preventDefault();
      selectIndex((selected - 1 + count) % count, { focus: true });
    } else if (event.key === 'Home') {
      event.preventDefault();
      selectIndex(0, { focus: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      selectIndex(last, { focus: true });
    }
  };

  const activeIndex = dragIndex ?? selected;

  return (
    <div
      ref={railRef}
      className={`moki-segmented-switch${className ? ` ${className}` : ''}`}
      role="radiogroup"
      aria-label={label}
      data-dragging={dragIndex !== null ? 'true' : 'false'}
      style={{ '--segment-count': count, '--segment-index': activeIndex }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <span className="moki-segmented-switch__thumb" aria-hidden="true" />
      {options.map((option, index) => {
        const isSelected = index === selected;
        return (
          <button
            key={option.value}
            ref={(node) => {
              optionRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={isSelected}
            tabIndex={isSelected ? 0 : -1}
            className="moki-segmented-switch__option"
            data-selected={isSelected ? 'true' : 'false'}
            onKeyDown={handleKeyDown}
            onClick={() => {
              if (suppressClickRef.current) return;
              selectIndex(index);
            }}
          >
            {option.preview}
            <span className="moki-segmented-switch__text">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
