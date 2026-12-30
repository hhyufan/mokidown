import { useTranslation } from 'react-i18next';
import { Tooltip } from './Popups';

/** 统一悬浮工具栏的抓手外观和提示，拖动范围由所在窗格决定。 */
export default function ToolbarGrip({ disabled = false, ...props }) {
  const { t } = useTranslation();
  return (
    <Tooltip title={disabled ? null : t('toolbar.drag')} placement="top" mouseEnterDelay={0.3}>
      <div aria-disabled={disabled || undefined} {...props}>
        <svg viewBox="0 0 16 24" width="10" height="16" aria-hidden="true" fill="currentColor">
          {[6, 12, 18].map((y) => (
            <g key={y}>
              <circle cx="5" cy={y} r="1.5" />
              <circle cx="11" cy={y} r="1.5" />
            </g>
          ))}
        </svg>
      </div>
    </Tooltip>
  );
}
