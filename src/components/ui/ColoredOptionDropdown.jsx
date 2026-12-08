import { Dropdown } from 'antd';
import { normalizeTextColor } from '@utils/color';
import './colored-option-dropdown.scss';

function ColoredOptionLabel({ option, compact }) {
  const color = normalizeTextColor(option.color, true) || 'var(--accent)';
  return (
    <span className="moki-colored-option-label">
      <span className="moki-colored-option-label__dot" aria-hidden="true" style={{ background: color }} />
      <span className="moki-colored-option-label__text">{compact ? option.value : option.label ?? option.value}</span>
    </span>
  );
}

export default function ColoredOptionDropdown({ value, options, onChange, compact = false, label, descriptionId }) {
  const selected = options.find((option) => option.value === value) || { value };
  if (!options.length || !onChange) return <ColoredOptionLabel option={selected} compact={compact} />;
  const byKey = new Map(options.map((option) => [String(option.value), option]));
  return (
    <Dropdown
      trigger={['click']}
      overlayClassName="moki-colored-option-dropdown"
      menu={{
        items: [...byKey].map(([key, option]) => ({ key, label: <ColoredOptionLabel option={option} compact={compact} /> })),
        onClick: ({ key }) => onChange(byKey.get(key).value),
      }}
    >
      <button type="button" className="moki-colored-option-trigger" aria-label={label} aria-describedby={descriptionId}>
        <ColoredOptionLabel option={selected} compact={compact} />
      </button>
    </Dropdown>
  );
}
