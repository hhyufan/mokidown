import { useTranslation } from 'react-i18next';
import { Tooltip } from '../ui/Popups';
import './code-block-execution.scss';

/** 编辑器与离线演示共用同一个执行工具栏和输出区，只有编辑器接入脚本服务及输入框。 */
export default function CodeBlockExecutionView({
  run,
  running,
  stale,
  onToggle,
  onClear,
  children,
}) {
  const { t } = useTranslation();
  const STATUS = {
    preparing: t('console.status.preparing'),
    running: t('console.status.running'),
    stopping: t('console.status.stopping'),
    stopped: t('console.status.stopped'),
    success: t('console.status.success'),
    error: t('console.status.error'),
  };
  return (
    <section
      className="md-code-execution"
      contentEditable={false}
      aria-label={t('codeBlock.label')}
    >
      <div className="md-code-execution__toolbar">
        <button
          type="button"
          disabled={run.status === 'stopping'}
          aria-label={running ? t('codeBlock.stopBlock') : t('codeBlock.runBlock')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggle}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            {running ? (
              <rect x="6" y="6" width="12" height="12" rx="1" />
            ) : (
              <path d="m8 5 11 7-11 7z" />
            )}
          </svg>
          {running ? t('console.stop') : t('console.run')}
        </button>
      </div>
      {run.runId && !run.dismissed && (
        <div className={`md-code-execution__result is-${run.status}`}>
          <header>
            <span>
              <i />
              {STATUS[run.status]}
              {run.exitCode != null && ` · ${t('console.exitCode', { code: run.exitCode })}`}
              {run.elapsedMs > 0 && ` · ${(run.elapsedMs / 1000).toFixed(2)} s`}
            </span>
            <Tooltip title={t('codeBlock.clear')} placement="top" mouseEnterDelay={0.3}>
              <button
                type="button"
                className="md-code-execution__clear md-preview__icon-action"
                aria-label={t('codeBlock.clear')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onClear}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
            </Tooltip>
          </header>
          {stale && <div className="md-code-execution__hint">{t('codeBlock.stale')}</div>}
          <div
            className="md-code-execution__output"
            role="log"
            aria-label={t('codeBlock.output')}
            tabIndex={0}
          >
            {run.truncated && (
              <div className="md-code-execution__hint">{t('console.truncated')}</div>
            )}
            <samp>
              {run.logs.map((entry, index) => (
                <span key={index} className={`md-code-execution__${entry.kind}`}>
                  {entry.text}
                </span>
              ))}
            </samp>
            {!run.logs.length && (
              <span className="md-code-execution__hint">
                {running ? t('console.waiting') : t('codeBlock.noOutput')}
              </span>
            )}
          </div>
          {children}
        </div>
      )}
    </section>
  );
}
