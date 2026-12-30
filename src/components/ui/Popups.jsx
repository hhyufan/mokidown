/** @file 工具提示、气泡、菜单及模态框。统一受控显隐与越界调整的参数。 */

import { cloneElement, forwardRef, isValidElement } from 'react';
import RcTooltip from 'rc-tooltip';
import RcDropdown from 'rc-dropdown';
import RcMenu, { Item, Divider } from 'rc-menu';
import RcDialog from 'rc-dialog';
import { cn } from '../../utils/classNames';
import { CloseOutlined } from './icons';

/**
 * 将宿主显隐选项映射到底层浮层参数，省略 open 时保留组件内部状态。
 * @param {boolean|undefined} open 受控的可见状态。
 * @param {boolean|undefined} autoAdjustOverflow 仅在显式传入 false 时同时关闭水平和垂直调整。
 * @returns {Object} 传给 rc-tooltip 或 rc-dropdown 的可选参数。
 */
function triggerProps(open, autoAdjustOverflow) {
  return {
    ...(open === undefined ? {} : { visible: open }),
    ...(autoAdjustOverflow === false ? { align: { overflow: { adjustX: 0, adjustY: 0 } } } : {}),
  };
}

/**
 * 共用提示触发器。标题和内容为空时关闭浮层，数字标题 0 仍视为有效。
 * @param {Object} props 其他事件透传给触发元素，同名事件先调用子元素自身的回调。
 * @param {'tooltip'|'popover'} props.kind 指定提示布局和样式前缀。
 * @param {import('react').ReactNode} props.children 触发内容，非单个有效元素时包裹 span。
 * @param {import('react').ReactNode} [props.title] 文字提示或气泡标题。
 * @param {import('react').ReactNode} [props.content] 气泡正文。
 * @param {string} [props.placement='top'] 浮层相对触发元素的位置。
 * @param {boolean} [props.open] 受控显隐状态。
 * @param {Function} [props.onOpenChange] 接收新的可见状态。
 * @param {Function} [props.getPopupContainer] 根据触发节点返回浮层挂载容器。
 * @param {boolean} [props.arrow=true] 是否显示指向触发位置的箭头。
 * @param {boolean} [props.destroyOnHidden] 隐藏后销毁提示内容，触发元素仍保留。
 * @param {boolean} [props.autoAdjustOverflow] 传 false 时允许浮层越界。
 * @param {string|string[]} [props.trigger='hover'] 触发方式。
 * @param {number} [props.mouseEnterDelay=0.1] 悬停后打开提示的延时，单位为秒。
 * @param {string} [props.className] 合并到触发元素的类名。
 * @param {Object} [props.classNames] root 字段用于浮层根节点。
 * @param {string} [props.overlayClassName] 与 classNames.root 合并的浮层类名。
 * @param {string} [props.id] 工具提示标识。
 * @param {import('react').Ref} ref 指向触发元素。
 */
const Hint = forwardRef(function Hint(
  {
    title,
    content,
    children,
    kind,
    placement = 'top',
    open,
    onOpenChange,
    getPopupContainer,
    arrow = true,
    destroyOnHidden,
    autoAdjustOverflow,
    trigger = 'hover',
    mouseEnterDelay = 0.1,
    className,
    classNames,
    overlayClassName,
    id,
    ...events
  },
  ref,
) {
  const child = isValidElement(children) ? children : <span>{children}</span>;
  // 嵌套菜单会给提示组件注入触发属性，透传时保留按钮原有的布局和事件处理。
  const forwarded = { ...events };
  if (className) forwarded.className = cn(child.props.className, className);
  if (ref) forwarded.ref = ref;
  for (const key of Object.keys(events)) {
    const handler = child.props[key];
    if (
      /^on[A-Z]/.test(key) &&
      typeof handler === 'function' &&
      typeof events[key] === 'function'
    ) {
      /** 在转发事件时兼容浮层触发器。 */
      forwarded[key] = (...args) => {
        handler(...args);
        events[key](...args);
      };
    }
  }
  const target = cloneElement(child, forwarded);
  // 默认的 64px 锚点余量会把边缘按钮的提示重新推到窗口外。横向允许完全移回视口。
  const fitTooltip =
    kind === 'tooltip' && /^(top|bottom)/.test(placement) && autoAdjustOverflow !== false;
  // 编辑中提示消失时仍保留同一个触发元素，避免重新挂载导致焦点或指针捕获丢失。
  const empty = !content && !title && title !== 0;
  const overlay =
    kind === 'popover' ? (
      <>
        {title && <div className="moki-ui-popover-title">{title}</div>}
        <div className="moki-ui-popover-inner-content">{content}</div>
      </>
    ) : (
      title
    );
  return (
    <RcTooltip
      id={id}
      prefixCls={'moki-ui-' + kind}
      placement={placement}
      align={fitTooltip ? { overflow: { shiftX: true, adjustY: 1 } } : undefined}
      trigger={trigger}
      getTooltipContainer={getPopupContainer}
      overlayClassName={cn(overlayClassName, classNames?.root)}
      mouseEnterDelay={mouseEnterDelay}
      destroyTooltipOnHide={destroyOnHidden}
      showArrow={arrow}
      overlay={overlay}
      onVisibleChange={onOpenChange}
      {...triggerProps(empty ? false : open, autoAdjustOverflow)}
    >
      {target}
    </RcTooltip>
  );
});

/**
 * 在控件附近显示简短说明。
 * @param {Object} props 触发方式和定位参数同 Hint，使用 title 指定提示内容。
 * @param {import('react').Ref} ref 指向触发元素。
 */
export const Tooltip = forwardRef(function Tooltip(props, ref) {
  return <Hint kind="tooltip" ref={ref} {...props} />;
});
/**
 * 在控件附近显示带可选标题的内容面板。
 * @param {Object} props 触发方式和定位参数同 Hint，用 content 提供正文、title 提供标题。
 * @param {import('react').Ref} ref 指向触发元素。
 */
export const Popover = forwardRef(function Popover(props, ref) {
  return <Hint kind="popover" ref={ref} {...props} />;
});

/**
 * 显示菜单或自定义面板。包含 contextMenu 触发方式时按指针位置对齐。
 * @param {Object} props 其余属性传给 rc-dropdown。
 * @param {import('react').ReactElement} props.children 单个触发元素，需透传事件和类名。
 * @param {Object} [props.menu] items 以外的配置传给 rc-menu。
 * @param {Array} [props.menu.items] 带唯一 key 的普通菜单项或 type 为 divider 的分隔线。
 * @param {Function} [props.popupRender] 接收菜单节点并返回浮层内容，未传 items 时菜单节点为空。
 * @param {boolean} [props.open] 受控的可见状态。
 * @param {Function} [props.onOpenChange] 接收新的可见状态。
 * @param {boolean} [props.autoAdjustOverflow] 传 false 时关闭越界调整。
 * @param {string[]} [props.trigger] 触发方式列表，默认悬停打开。
 */
export function Dropdown({
  children,
  menu,
  popupRender,
  open,
  onOpenChange,
  autoAdjustOverflow,
  trigger = ['hover'],
  ...props
}) {
  const { items, ...menuProps } = menu || {};
  const list = items && (
    <RcMenu prefixCls="moki-ui-dropdown-menu" selectable={false} {...menuProps}>
      {items.map(({ key, type, icon, label, danger, ...item }) =>
        type === 'divider' ? (
          <Divider key={key} />
        ) : (
          <Item
            key={key}
            {...item}
            className={cn(danger && 'moki-ui-dropdown-menu-item-danger', item.className)}
          >
            {icon}
            <span className="moki-ui-dropdown-menu-title-content">{label}</span>
          </Item>
        ),
      )}
    </RcMenu>
  );
  return (
    <RcDropdown
      prefixCls="moki-ui-dropdown"
      trigger={trigger}
      alignPoint={trigger.includes('contextMenu')}
      overlay={popupRender ? popupRender(list) : list}
      onVisibleChange={onOpenChange}
      {...triggerProps(open, autoAdjustOverflow)}
      {...props}
    >
      {cloneElement(children, {
        className: cn(children.props.className, 'moki-ui-dropdown-trigger'),
      })}
    </RcDropdown>
  );
}

/**
 * 显示受控模态框。调用方提供内容及底部操作，并在响应关闭请求时更新 open。
 * @param {Object} props 其余参数传给 rc-dialog。
 * @param {boolean} [props.centered] 是否垂直居中。
 * @param {boolean} [props.open] 是否打开。
 * @param {boolean} [props.destroyOnHidden] 关闭动画结束后卸载内容，下次打开时重新挂载。
 * @param {Function} [props.onCancel] 响应关闭按钮、遮罩或按键触发的关闭请求。
 * @param {number|string} [props.width=520] 对话框宽度，数字以像素为单位。
 * @param {string} [props.wrapClassName] 附加到对话框外层的类名。
 * @param {Object} [props.classNames] 各部位的类名，wrapper 与外层类名及居中样式合并。
 */
export function Modal({
  centered,
  open,
  destroyOnHidden,
  onCancel,
  width = 520,
  wrapClassName,
  classNames,
  ...props
}) {
  return (
    <RcDialog
      prefixCls="moki-ui-modal"
      visible={open}
      destroyOnClose={destroyOnHidden}
      onClose={onCancel}
      width={width}
      classNames={{
        ...classNames,
        wrapper: cn(centered && 'moki-ui-modal-centered', wrapClassName, classNames?.wrapper),
      }}
      closeIcon={
        <span className="moki-ui-modal-close-x">
          <CloseOutlined />
        </span>
      }
      {...props}
    />
  );
}
