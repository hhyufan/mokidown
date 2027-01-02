import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';

/** 在紧凑条和讲解框中使用同一个自动播放开关。 */
export default function TourCountdown({ seconds, paused, onToggle }) {
  const { t } = useTranslation();
  const title = t(paused ? 'onboarding.resumeAuto' : 'onboarding.pauseAuto');
  return (
    <Tooltip title={title} overlayClassName="moki-tour-tooltip" destroyOnHidden>
      <button
        type="button"
        className="moki-tour__countdown"
        onClick={onToggle}
        aria-label={title}
        aria-pressed={paused}
      >
        {!paused && seconds != null ? (
          seconds + 's'
        ) : (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            {paused ? (
              <>
                <rect x="3" y="2" width="3" height="12" rx="1" />
                <rect x="10" y="2" width="3" height="12" rx="1" />
              </>
            ) : (
              <path d="M4 2.7a.7.7 0 0 1 1.05-.6l9 5.3a.7.7 0 0 1 0 1.2l-9 5.3A.7.7 0 0 1 4 13.3Z" />
            )}
          </svg>
        )}
      </button>
    </Tooltip>
  );
}
