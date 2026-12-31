/** @file 支持点击、指针拖动及键盘切换的单选分段控件。 */

import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../utils/classNames';
import { IndicatorRail } from './Primitives';
import { layout } from './layout';
import './segmented-switch.scss';

/** 横向移动达到此像素数后才判定为拖动，避免轻微抖动吞掉点击。 */
const DRAG_THRESHOLD = 4;

/** 以轨道左边缘为原点测量选项，保留不等宽标签产生的小数像素。 */
function measureSlot(button, bounds) {
  const rect = button.getBoundingClientRect();
  const left = rect.left - bounds.left;
  return { left, width: rect.width, center: left + rect.width / 2 };
}

/**
 * 在一组互斥选项中切换。受控时由调用方更新 value，未设置初始值时选中首个可用项。
 * 拖动经过可用选项即触发变更，禁用项不参与选择。
 * @param {Object} props 其他属性传给最外层节点。
 * @param {string} [props.label] 选项组的无障碍名称，显式 aria-label 优先。
 * @param {Array<string|number|Object>} [props.options] 标量或含 value、label、preview、disabled 的选项，值应唯一。
 * @param {string|number} [props.value] 受控值，按严格相等匹配，未匹配时没有选中项。
 * @param {string|number} [props.defaultValue] 非受控初始值，仅首次挂载使用。
 * @param {Function} [props.onChange] 接收新选项值，重复选中同一项时不触发。
 * @param {string} [props.className] 外层附加类名。
 * @param {boolean} [props.disabled] 禁用整个选项组。
 * @param {boolean} [props.compact] 使用紧凑样式和按实测宽度移动的滑块。
 * @param {boolean} [props.block] 紧凑模式下铺满容器宽度。
 * @param {string} [props.size] 紧凑模式下可传 small。
 */
export default function SegmentedSwitch({
  label,
  options = [],
  value,
  defaultValue,
  onChange,
  className,
  disabled,
  compact,
  block,
  size,
  'aria-label': ariaLabel,
  ...props
}) {
  const choices = options.map((option) =>
    typeof option === 'object' ? option : { value: option, label: option },
  );
  const [local, setLocal] = useState(defaultValue);
  const current = value ?? local;
  const first = choices.findIndex((option) => !option.disabled);
  const selected =
    current === undefined ? first : choices.findIndex((option) => option.value === current);
  const rail = useRef(null);
  const buttons = useRef([]);
  const gesture = useRef(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState(null);
  const [position, setPosition] = useState(null);
  const thumb = drag ?? position;

  useLayoutEffect(() => {
    if (!compact || selected < 0) return;
    const group = rail.current;
    /** 选项、字体或容器宽度变化后，将常驻滑块对齐到当前选项。 */
    function alignThumb() {
      const button = buttons.current[selected];
      if (!button) return;
      const slot = measureSlot(button, group.getBoundingClientRect());
      setPosition((prev) => (prev?.left === slot.left && prev.width === slot.width ? prev : slot));
    }
    alignThumb();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(alignThumb);
    observer.observe(group);
    for (const button of buttons.current) {
      if (button) observer.observe(button);
    }
    return () => observer.disconnect();
  }, [compact, selected, choices.length]);

  /**
   * 检查整组和单项的禁用状态，按受控模式决定是否写入本地值。
   * @param {number} index 目标选项的数组下标。
   * @param {boolean} [focus=false] 是否聚焦目标按钮，键盘切换时启用。
   */
  function select(index, focus = false) {
    const choice = choices[index];
    if (!choice || disabled || choice.disabled) return;
    if (focus) buttons.current[index]?.focus({ preventScroll: true });
    if (index === selected) return;
    if (value === undefined) setLocal(choice.value);
    onChange?.(choice.value);
  }

  /**
   * 记录主指针的起点并捕获指针，只有按下可用选项时才开始跟踪。
   * @param {import('react').PointerEvent} event 轨道上的指针按下事件。
   */
  function start(event) {
    suppressClick.current = false;
    if (disabled || choices.length < 2 || event.button !== 0 || event.isPrimary === false) return;
    const origin = buttons.current.findIndex((button) => button?.contains(event.target));
    if (origin < 0 || choices[origin].disabled) return;
    const bounds = rail.current.getBoundingClientRect();
    // 逐项测量中心点，兼容不等宽标签和从右向左排列的界面。
    const slots = choices.map((_, index) => measureSlot(buttons.current[index], bounds));
    gesture.current = {
      id: event.pointerId,
      x: event.clientX,
      origin,
      slots,
      last: selected,
      dragging: false,
    };
    buttons.current[origin].setPointerCapture?.(event.pointerId);
  }

  /**
   * 在相邻按钮的实测中心点间插值，让滑块宽度和位置随拖动连续变化。
   * @param {import('react').PointerEvent} event 只处理发起手势的指针移动。
   */
  function move(event) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    const { slots, origin } = active;
    const delta = event.clientX - active.x;
    if (!active.dragging && Math.abs(delta) < DRAG_THRESHOLD) return;
    active.dragging = true;
    const direction = slots[0].center < slots[1].center ? 1 : -1;
    const x = slots[origin].center + delta;
    let i = 0;
    while (i < slots.length - 2 && (x - slots[i + 1].center) * direction > 0) i++;
    const a = slots[i],
      b = slots[i + 1];
    const ratio = Math.max(0, Math.min(1, (x - a.center) / (b.center - a.center || 1)));
    setDrag({
      index: i + ratio,
      left: a.left + (b.left - a.left) * ratio,
      width: a.width + (b.width - a.width) * ratio,
    });
    const next = Math.round(i + ratio);
    if (next !== active.last && !choices[next]?.disabled) {
      active.last = next;
      select(next);
    }
  }

  /**
   * 结束跟踪并清除滑块临时位置，正常抬起时将焦点移到最后选择的按钮。
   * @param {import('react').PointerEvent} event 指针抬起、取消或丢失捕获事件。
   */
  function finish(event) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.dragging) {
      suppressClick.current = true;
      setDrag(null);
      if (event.type === 'pointerup') buttons.current[active.last]?.focus({ preventScroll: true });
    }
    // 指针捕获使浏览器在拖动后仍向起点发送点击事件，避免又切回原选项。
    gesture.current = null;
  }

  /**
   * 方向键循环选择，左右键遵循文字方向。Home 和 End 跳到首尾可用项。
   * @param {import('react').KeyboardEvent} event 单选组收到的键盘事件。
   */
  function keydown(event) {
    const rtl = getComputedStyle(rail.current).direction === 'rtl';
    const direction = {
      ArrowLeft: rtl ? 1 : -1,
      ArrowRight: rtl ? -1 : 1,
      ArrowDown: 1,
      ArrowUp: -1,
    }[event.key];
    if (!direction && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const count = choices.length;
    const step = direction || (event.key === 'Home' ? 1 : -1);
    let index = direction ? selected : step === 1 ? -1 : 0;
    for (let i = 0; i < count; i++) {
      index = (index + step + count) % count;
      if (!choices[index].disabled) {
        select(index, true);
        break;
      }
    }
  }

  const handle = {
    ref: rail,
    role: 'radiogroup',
    'aria-label': ariaLabel || label,
    'data-dragging': !!drag,
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    onKeyDown: keydown,
  };
  const items = choices.map((option, index) => {
    const checked = index === selected;
    return (
      <button
        key={option.value}
        ref={(node) => {
          buttons.current[index] = node;
        }}
        type="button"
        role="radio"
        aria-checked={checked}
        disabled={disabled || option.disabled}
        tabIndex={index === (selected < 0 ? first : selected) ? 0 : -1}
        className={
          compact
            ? cn('moki-ui-segmented-item', checked && 'moki-ui-segmented-item-selected')
            : 'moki-segmented-switch__option'
        }
        data-selected={checked}
        onClick={(event) => {
          if (event.detail && suppressClick.current) return;
          select(index);
        }}
      >
        {option.preview}
        <span className={compact ? 'moki-ui-segmented-item-label' : 'moki-segmented-switch__text'}>
          {option.label}
        </span>
      </button>
    );
  });

  if (compact) {
    return (
      <div
        {...props}
        className={cn(
          'moki-ui-segmented',
          block && 'moki-ui-segmented-block',
          size === 'small' && 'moki-ui-segmented-sm',
          className,
        )}
      >
        <div {...handle} className="moki-ui-segmented-group">
          {thumb && (selected >= 0 || drag) && (
            <span
              aria-hidden="true"
              className="moki-ui-segmented-thumb"
              {...layout.segmentThumb(thumb.left, thumb.width)}
            />
          )}
          {items}
        </div>
      </div>
    );
  }
  return (
    <IndicatorRail
      {...props}
      {...handle}
      className={cn('moki-segmented-switch', className)}
      group="segment"
      count={choices.length}
      index={drag?.index ?? selected}
    >
      <span className="moki-segmented-switch__thumb" aria-hidden="true" />
      {items}
    </IndicatorRail>
  );
}
