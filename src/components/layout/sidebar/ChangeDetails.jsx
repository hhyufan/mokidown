import { Tooltip } from '../../ui/Popups';
import { textSearchRange } from '@utils/searchMatching';

const statusMark = {
  A: 'M5 8h6M8 5v6',
  '?': 'M5 8h6M8 5v6',
  D: 'M5 8h6',
  R: 'M5 8h6M9 6l2 2-2 2',
  C: 'M5 8h6M8 5v6',
  T: 'M5 8h6M9 6l2 2-2 2',
  U: 'M8 5v3.5m0 2v.25',
};

/** 突出显示匹配的文件名片段。 */
export function Highlight({ text, query }) {
  const value = query.trim();
  const match = value ? textSearchRange(text, value, false) : null;
  if (!match) return text;
  return (
    <>
      {text.slice(0, match.start)}
      <mark>{text.slice(match.start, match.start + match.length)}</mark>
      {text.slice(match.start + match.length)}
    </>
  );
}

/** 绘制文件变更状态图标。 */
export function ChangeStatus({ code, label }) {
  return (
    <Tooltip title={label} placement="top">
      <span className="workspace-changes__status" data-code={code}>
        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="2" y="2" width="12" height="12" rx="2" />
          {statusMark[code] ? (
            <path d={statusMark[code]} />
          ) : (
            <circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none" />
          )}
        </svg>
      </span>
    </Tooltip>
  );
}
