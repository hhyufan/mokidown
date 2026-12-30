import { Swatch } from './Primitives';
import { Dropdown } from '@components/ui';
import { normalizeTextColor } from '@utils/color';
import './colored-option-dropdown.scss';

/** 将色点与选项文字并排展示，颜色无效时使用主题强调色。 */
function ColoredOptionLabel({ option, compact }) {
  const color = normalizeTextColor(option.color, true) || 'var(--accent)';
  return (
    <span className="moki-colored-option-label">
      <Swatch className="moki-colored-option-label__dot" aria-hidden="true" color={color} />
      <span className="moki-colored-option-label__text">
        {compact ? option.value : (option.label ?? option.value)}
      </span>
    </span>
  );
}

/**
 * 显示带色点的当前值，点击按钮后从菜单选择。受控值按严格相等匹配，未命中时仍显示原值。
 * @param {Object} props 选项和触发按钮设置。
 * @param {string|number} props.value 当前选中值。
 * @param {Array<{value:string|number,label?:string,color?:string}>} props.options 菜单使用字符串作为键，各值转为字符串后需唯一。
 * @param {(value:string|number)=>void} [props.onChange] 选中后接收原始值，调用方负责更新 value。
 * @param {boolean} [props.compact=false] 只显示选项值，忽略 label。
 * @param {string} [props.label] 触发按钮的无障碍名称。
 * @param {string} [props.descriptionId] 关联说明文字所在元素的标识。
 * @returns {JSX.Element} 可交互菜单，选项为空或未传 onChange 时只渲染只读标签。
 */
export default function ColoredOptionDropdown({
  value,
  options,
  onChange,
  compact = false,
  label,
  descriptionId,
}) {
  const selected = options.find((option) => option.value === value) || { value };
  if (!options.length || !onChange)
    return <ColoredOptionLabel option={selected} compact={compact} />;
  const byKey = new Map(options.map((option) => [String(option.value), option]));
  return (
    <Dropdown
      trigger={['click']}
      overlayClassName="moki-colored-option-dropdown"
      menu={{
        items: [...byKey].map(([key, option]) => ({
          key,
          label: <ColoredOptionLabel option={option} compact={compact} />,
        })),
        /** 选择带颜色标识的选项。 */
        onClick: ({ key }) => onChange(byKey.get(key).value),
      }}
    >
      <button
        type="button"
        className="moki-colored-option-trigger"
        aria-label={label}
        aria-describedby={descriptionId}
      >
        <ColoredOptionLabel option={selected} compact={compact} />
      </button>
    </Dropdown>
  );
}
