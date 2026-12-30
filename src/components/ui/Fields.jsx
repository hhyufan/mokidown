/** @file 表单输入与下拉选择。统一宿主外观，保留底层组件的值、事件和实例接口。 */

import { forwardRef, useState } from 'react';
import RcInput from 'rc-input';
import RcTextArea from 'rc-textarea';
import RcInputNumber from 'rc-input-number';
import RcSelect from 'rc-select';
import { cn } from '../../utils/classNames';
import {
  CloseCircleFilled,
  DownOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  UpOutlined,
} from './icons';

/**
 * 拼接控件外观、尺寸和校验状态对应的类名。
 * @param {string} name 组件类名前缀。
 * @param {Object} options 包含 size、variant、status 和附加 className，默认使用 outlined 外观。
 * @returns {string} 传给输入控件的类名。
 */
function fieldClasses(name, { size, variant = 'outlined', status, className }) {
  return cn(
    name + '-' + variant,
    size === 'small' && name + '-sm',
    status && name + '-status-' + status,
    className,
  );
}

/**
 * 单行文本输入，值变更时可通过事件的 target.value 读取内容。
 * @param {Object} props 其他输入属性透传给 rc-input。
 * @param {string} [props.variant='outlined'] 输入框外观。
 * @param {string} [props.status] 校验状态，仅影响样式，校验逻辑由业务提供。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {boolean} [props.allowClear] 使用宿主的清空图标。
 * @param {import('react').Ref} ref rc-input 暴露的实例，可用于聚焦和选区操作。
 */
export const Input = forwardRef(function Input(
  { variant, status, size, className, allowClear, ...props },
  ref,
) {
  return (
    <RcInput
      {...props}
      prefixCls="moki-ui-input"
      ref={ref}
      allowClear={allowClear && { clearIcon: <CloseCircleFilled /> }}
      className={fieldClasses('moki-ui-input', { size, variant, status, className })}
    />
  );
});

/**
 * 多行文本输入，支持通过 rows 或 autoSize 设置高度。
 * @param {Object} props 其他输入属性透传给 rc-textarea。
 * @param {string} [props.variant='outlined'] 输入框外观。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {import('react').Ref} ref 多行输入框实例。
 */
Input.TextArea = forwardRef(function TextArea({ variant, size, className, ...props }, ref) {
  return (
    <RcTextArea
      {...props}
      prefixCls="moki-ui-input"
      ref={ref}
      className={fieldClasses('moki-ui-input', { size, variant, className })}
    />
  );
});

/**
 * 默认隐藏密码，切换明文时保留输入框焦点。
 * @param {Object} props 同 Input，type 和 suffix 由显隐开关管理。
 * @param {import('react').Ref} ref 内部 Input 实例。
 */
Input.Password = forwardRef(function Password(props, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      {...props}
      ref={ref}
      type={visible ? 'text' : 'password'}
      suffix={
        <button
          className="moki-ui-input-password-toggle"
          type="button"
          aria-pressed={visible}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOutlined /> : <EyeInvisibleOutlined />}
        </button>
      }
    />
  );
});

/**
 * 带增减按钮的数字输入框。onChange 直接接收新值，清空时可能为 null。
 * @param {Object} props 数值边界、步长和精度等属性透传给 rc-input-number。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {import('react').Ref} ref 数字输入框实例。
 */
export const InputNumber = forwardRef(function InputNumber({ size, className, ...props }, ref) {
  return (
    <RcInputNumber
      {...props}
      ref={ref}
      prefixCls="moki-ui-input-number"
      className={fieldClasses('moki-ui-input-number', { size, className })}
      upHandler={<UpOutlined />}
      downHandler={<DownOutlined />}
    />
  );
});

/**
 * 下拉选择框，默认按每项 24 像素、列表可视高度 256 像素计算虚拟滚动。
 * @param {Object} props 其余选项透传给 rc-select。
 * @param {Array} [props.options] 选项列表，常用字段为 value、label 和 disabled。
 * @param {string} [props.mode] 省略为单选，可用 multiple、tags 或 combobox。
 * @param {string} [props.variant='outlined'] 输入框外观。
 * @param {string} [props.size] 传 small 使用小尺寸。
 * @param {import('react').ReactNode} [props.suffixIcon] 右侧图标，combobox 默认不显示箭头。
 * @param {boolean|number} [props.popupMatchSelectWidth] 浮层是否匹配输入框宽度，也可指定像素宽度。
 * @param {string} [props.popupClassName] 附加到下拉浮层的类名。
 * @param {Object} [props.classNames] 兼容 popup.root，和 popupClassName 同时生效。
 * @param {import('react').Ref} ref 选择框实例。
 */
export const Select = forwardRef(function Select(
  {
    size,
    className,
    classNames,
    variant,
    popupClassName,
    popupMatchSelectWidth,
    mode,
    suffixIcon = mode === 'combobox' ? null : <DownOutlined />,
    ...props
  },
  ref,
) {
  return (
    <RcSelect
      ref={ref}
      prefixCls="moki-ui-select"
      mode={mode}
      menuItemSelectedIcon={null}
      listItemHeight={24}
      listHeight={256}
      dropdownClassName={cn(popupClassName, classNames?.popup?.root)}
      dropdownMatchSelectWidth={popupMatchSelectWidth}
      className={fieldClasses('moki-ui-select', { size, variant, className })}
      suffixIcon={suffixIcon}
      {...props}
    />
  );
});

/**
 * 允许自由输入，也可从候选列表补全文本。
 * @param {Object} props 复用 Select 的选项，固定使用 combobox 模式。
 * @param {import('react').ReactElement} [props.children] 单个自定义输入框，需能接收底层传入的属性和事件。
 * @param {Function} [props.onChange] 接收输入值和对应选项，空值统一为字符串 ''。
 * @param {import('react').Ref} ref 内部选择框实例。
 */
export const AutoComplete = forwardRef(function AutoComplete(
  { children, onChange, ...props },
  ref,
) {
  return (
    <Select
      {...props}
      mode="combobox"
      ref={ref}
      getInputElement={children ? () => children : undefined}
      onChange={(value, option) => onChange?.(value ?? '', option)}
    />
  );
});
