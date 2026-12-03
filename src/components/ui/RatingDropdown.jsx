import { Dropdown } from 'antd';
import { normalizeTextColor } from '@utils/color';
import './rating-dropdown.scss';

function RatingLabel({ option, compact }) {
  const color = normalizeTextColor(option.color, true) || 'var(--accent)';
  return (
    <span className="moki-rating-label">
      <span className="moki-rating-label__dot" aria-hidden="true" style={{ background: color }} />
      <span className="moki-rating-label__text">{compact ? option.value : option.label ?? option.value}</span>
    </span>
  );
}

export default function RatingDropdown({ value, options, onChange, compact = false, label, descriptionId }) {
  const selected = options.find((option) => option.value === value) || { value };
  if (!options.length || !onChange) return <RatingLabel option={selected} compact={compact} />;
  const byKey = new Map(options.map((option) => [String(option.value), option]));
  return (
    <Dropdown
      trigger={['click']}
      overlayClassName="moki-rating-dropdown"
      menu={{
        items: [...byKey].map(([key, option]) => ({ key, label: <RatingLabel option={option} compact={compact} /> })),
        onClick: ({ key }) => onChange(byKey.get(key).value),
      }}
    >
      <button type="button" className="moki-rating-trigger" aria-label={label} aria-describedby={descriptionId}>
        <RatingLabel option={selected} compact={compact} />
      </button>
    </Dropdown>
  );
}
