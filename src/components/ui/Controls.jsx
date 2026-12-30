/** @file 按钮、选择控件和轻量排版组件，供宿主界面直接使用。 */

import { createElement, forwardRef } from 'react';
import RcCheckbox from 'rc-checkbox';
import RcSwitch from 'rc-switch';
import SegmentedSwitch from './SegmentedSwitch';
import RcSlider from 'rc-slider';
import { cn } from '../../utils/classNames';
import { ExclamationCircleOutlined, FileOutlined, LoadingOutlined } from './icons';
import { Tooltip } from './Popups';

/**
 * 渲染操作按钮或导航链接。普通按钮仅有两个汉字且无图标时会调整字距。
 * @param {Object} props 其余属性及事件交给原生元素，纯图标按钮应指定 aria-label。
 * @param {string} [props.type='default'] 视觉样式，与表单提交行为分开设置。
 * @param {string} [props.htmlType='button'] 原生按钮类型，表单提交时传 submit。
 * @param {string} [props.href] 传入非空地址时渲染链接，禁用或加载时移除跳转地址。
 * @param {import('react').ReactNode} [props.icon] 文字前的图标。
 * @param {import('react').ReactNode} [props.children] 按钮内容。
 * @param {boolean} [props.loading] 替换图标并禁用原生按钮。
 * @param {boolean} [props.disabled] 禁用原生按钮。链接上的自定义点击回调仍需自行判断是否可用。
 * @param {boolean} [props.danger] 标记需谨慎操作的按钮。
 * @param {boolean} [props.block] 占满容器宽度。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {import('react').Ref<HTMLButtonElement|HTMLAnchorElement>} ref 实际交互元素。
 */
export const Button = forwardRef(function Button(
  {
    type = 'default',
    htmlType = 'button',
    size,
    icon,
    loading,
    disabled,
    danger,
    block,
    className,
    children,
    href,
    ...props
  },
  ref,
) {
  const Element = href ? 'a' : 'button';
  const spaced =
    !icon &&
    !loading &&
    type !== 'link' &&
    type !== 'text' &&
    typeof children === 'string' &&
    /^\p{Script=Han}{2}$/u.test(children);
  const unavailable = disabled || loading;
  const attrs = href
    ? { href: unavailable ? undefined : href, 'aria-disabled': unavailable }
    : { type: htmlType, disabled: unavailable };
  return (
    <Element
      ref={ref}
      {...props}
      {...attrs}
      className={cn(
        'moki-ui-btn',
        'moki-ui-btn-' + type,
        size === 'small' && 'moki-ui-btn-sm',
        block && 'moki-ui-btn-block',
        danger && 'moki-ui-btn-dangerous',
        icon && !children && 'moki-ui-btn-icon-only',
        className,
      )}
    >
      {(loading || icon) && (
        <span className="moki-ui-btn-icon">{loading ? <LoadingOutlined /> : icon}</span>
      )}
      {typeof children === 'string' ? (
        <span className={spaced ? 'moki-ui-btn-pair' : undefined}>{children}</span>
      ) : (
        children
      )}
    </Element>
  );
});

/**
 * 将文字和复选框包在同一个标签内，点击文字也能切换。
 * @param {Object} props 透传给 rc-checkbox 的选项。
 * @param {boolean} [props.checked] 受控勾选状态。
 * @param {boolean} [props.disabled] 同时禁用复选框并更新标签样式。
 * @param {Function} [props.onChange] 通过事件的 target.checked 读取新状态。
 * @param {import('react').ReactNode} [props.children] 可点击的说明文字。
 */
export function Checkbox({ className, children, disabled, ...props }) {
  return (
    <label
      className={cn(
        'moki-ui-checkbox-wrapper',
        disabled && 'moki-ui-checkbox-wrapper-disabled',
        className,
      )}
    >
      <RcCheckbox prefixCls="moki-ui-checkbox" disabled={disabled} {...props} />
      {children != null && <span className="moki-ui-checkbox-label">{children}</span>}
    </label>
  );
}

/**
 * 显示即时生效的布尔开关。
 * @param {Object} props 透传给 rc-switch 的选项。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {boolean} [props.checked] 受控开关状态。
 * @param {Function} [props.onChange] 首个参数为切换后的布尔值。
 */
export function Switch({ className, size, ...props }) {
  return (
    <RcSwitch
      prefixCls="moki-ui-switch"
      loadingIcon={<span className="moki-ui-switch-handle" />}
      className={cn(size === 'small' && 'moki-ui-switch-small', className)}
      {...props}
    />
  );
}

/**
 * 在工具栏或表单中提供紧凑的互斥选项。
 * @param {Object} props 同 SegmentedSwitch，始终启用 compact 模式。
 */
export function Segmented(props) {
  return <SegmentedSwitch {...props} compact />;
}

/**
 * 为滑块的每个手柄显示各自的数值提示。
 * @param {Object} props 范围、步长和取值等选项传给 rc-slider。
 * @param {Object} [props.tooltip] 提示配置。
 * @param {boolean} [props.tooltip.open] 显式控制提示显隐，省略时由悬停触发。
 * @param {Function} [props.tooltip.formatter] 接收当前手柄的数值，返回要显示的内容。
 */
export function Slider({ tooltip, ...props }) {
  return (
    <RcSlider
      prefixCls="moki-ui-slider"
      {...props}
      handleRender={(node, { value }) => (
        <Tooltip
          title={tooltip?.formatter ? tooltip.formatter(value) : String(value)}
          open={tooltip?.open}
        >
          {node}
        </Tooltip>
      )}
    />
  );
}

/**
 * 在同级控件之间保留间距。
 * @param {Object} props 外层 div 的属性。
 * @param {string} [props.direction] 传 vertical 纵向排列，默认横向。
 * @param {boolean} [props.wrap] 允许在空间不足时换行。
 * @param {string} [props.size] 传 middle 使用中等间距。
 */
export function Space({ className, direction, wrap, size, ...props }) {
  return (
    <div
      className={cn(
        'moki-ui-space',
        direction === 'vertical' && 'moki-ui-space-vertical',
        wrap && 'moki-ui-space-wrap',
        size === 'middle' && 'moki-ui-space-middle',
        className,
      )}
      {...props}
    />
  );
}
/**
 * 将相邻输入框和按钮等控件紧靠排列。
 * @param {Object} props 外层 div 的属性。
 * @param {string} [props.size] 传 small 使用小尺寸。
 */
Space.Compact = function Compact({ className, size, ...props }) {
  return (
    <div
      className={cn('moki-ui-compact', size === 'small' && 'moki-ui-compact-sm', className)}
      {...props}
    />
  );
};

/**
 * 显示行内分类标签。
 * @param {Object} props 外层 span 的属性。
 * @param {boolean} [props.bordered=true] 是否显示边框。
 */
export function Tag({ bordered = true, className, ...props }) {
  return (
    <span
      className={cn('moki-ui-tag', !bordered && 'moki-ui-tag-borderless', className)}
      {...props}
    />
  );
}

/**
 * 列表或面板没有内容时显示占位提示。
 * @param {Object} props 空状态配置。
 * @param {import('react').ReactNode} [props.description] 图标下方的说明。
 * @param {import('react').ReactNode} [props.image] 未提供时使用文件图标。
 */
export function Empty({ description, image }) {
  return (
    <div className="moki-ui-empty">
      {image || <FileOutlined />}
      <div className="moki-ui-empty-description">{description}</div>
    </div>
  );
}
Empty.PRESENTED_IMAGE_SIMPLE = createElement(FileOutlined);

/**
 * 在页面内显示读屏程序可感知的提示消息。
 * @param {Object} props 消息配置。
 * @param {string} [props.type='info'] 提示的语义样式。
 * @param {boolean} [props.showIcon] 是否显示感叹号图标。
 * @param {import('react').ReactNode} props.message 主要信息。
 * @param {import('react').ReactNode} [props.description] 补充说明。
 */
export function Alert({ type = 'info', showIcon, message, description }) {
  return (
    <div role="alert" className={cn('moki-ui-alert', 'moki-ui-alert-' + type)}>
      {showIcon && <ExclamationCircleOutlined />}
      <div>
        <strong>{message}</strong>
        {description && <div>{description}</div>}
      </div>
    </div>
  );
}

/**
 * 用于段落内的短文本。
 * @param {Object} props 外层 span 的属性。
 * @param {string} [props.type] 传 secondary 弱化辅助信息。
 */
export function Text({ type, className, ...props }) {
  return (
    <span
      className={cn(
        'moki-ui-typography',
        type === 'secondary' && 'moki-ui-typography-secondary',
        className,
      )}
      {...props}
    />
  );
}

/**
 * 显示一段正文。
 * @param {Object} props 外层 p 的属性。
 * @param {boolean} [props.ellipsis] 开启样式截断，实际可见长度由容器宽度决定。
 */
export function Paragraph({ ellipsis, className, ...props }) {
  return (
    <p
      className={cn('moki-ui-typography', ellipsis && 'moki-ui-typography-ellipsis', className)}
      {...props}
    />
  );
}
