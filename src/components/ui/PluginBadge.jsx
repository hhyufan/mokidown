import { layout } from './layout';
import { normalizePluginBadge } from '@utils/pluginBadge';
import './plugin-badge.scss';

/**
 * 显示插件提供的文字标签或状态栏简写。先通过宿主校验，避免直接采用任意样式字符串。
 * @param {Object} props 徽章选项。
 * @param {{text:string,color:string,mark?:string,superscript?:string}} props.badge 非空文字、宿主色名或 #RRGGBB 颜色及可选简写和上标。
 * @param {'tag'|'status'} [props.variant='tag'] status 使用图形简写，并以完整标签作为无障碍名称。
 * @param {string} [props.className] 根元素附加类名。
 * @returns {JSX.Element|null} 徽章，缺少文字或颜色格式不合法时不渲染。
 */
export default function PluginBadge({ badge, className = '', variant = 'tag' }) {
  const value = normalizePluginBadge(badge);
  if (!value) return null;
  if (variant === 'status') {
    const mark = value.mark || value.text[0];
    return (
      <span
        className={`plugin-badge--file ${className}`}
        {...layout.variable('--plugin-badge-color', value.color)}
        aria-label={value.text}
        role="img"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect
            x="1.6"
            y="1.6"
            width="12.8"
            height="12.8"
            rx="2.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          />
          <text
            x="8"
            y={value.superscript ? 9.7 : 8.35}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={mark.length > 2 ? 5.7 : 7.6}
            fill="currentColor"
          >
            {mark}
          </text>
          {value.superscript && (
            <text x="13.5" y="7.5" textAnchor="end" fontSize="6" fill="currentColor">
              {value.superscript}
            </text>
          )}
        </svg>
      </span>
    );
  }
  return (
    <span
      className={`plugin-badge ${className}`}
      {...layout.variable('--plugin-badge-color', value.color)}
    >
      {value.text}
    </span>
  );
}
