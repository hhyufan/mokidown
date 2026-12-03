import { normalizePluginBadge } from '@utils/pluginBadge';
import './plugin-badge.scss';

export default function PluginBadge({ badge, className = '', variant = 'tag' }) {
  const value = normalizePluginBadge(badge);
  if (!value) return null;
  if (variant === 'status') {
    const mark = value.mark || value.text[0];
    return <span className={`plugin-badge--file ${className}`} style={{ '--plugin-badge-color': value.color }}
      title={value.text} aria-label={value.text} role="img">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.6" y="1.6" width="12.8" height="12.8" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <text x="8" y={value.superscript ? 9.7 : 8.35} textAnchor="middle" dominantBaseline="central" fontSize={mark.length > 2 ? 5.7 : 7.6} fill="currentColor">{mark}</text>
        {value.superscript && (
          <text x="13.5" y="7.5" textAnchor="end" fontSize="6" fill="currentColor">{value.superscript}</text>
        )}
      </svg>
    </span>;
  }
  return <span className={`plugin-badge ${className}`} style={{ '--plugin-badge-color': value.color }}>{value.text}</span>;
}
