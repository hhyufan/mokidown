import { lazy, Suspense, useState } from 'react';
import { Checkbox, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import useThemeStore from '@store/useThemeStore';
import useConfigStore from '@store/useConfigStore';
import './external-file-conflict.scss';
import './recovery-review.scss';

const MonacoConflictDiff = lazy(() => import('./MonacoConflictDiff'));

export default function RecoveryReview({ drafts, onRestore, onDiscard }) {
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const fontFamily = useConfigStore((state) => state.fontFamily);
  const tabSize = useConfigStore((state) => state.tabSize);
  const [selected, setSelected] = useState(() => new Set(drafts.map((draft) => draft.recoveryId)));
  const [previewId, setPreviewId] = useState(drafts[0]?.recoveryId);
  const preview = drafts.find((draft) => draft.recoveryId === previewId) || drafts[0];
  const selectedDrafts = drafts.filter((draft) => selected.has(draft.recoveryId));
  const multiple = drafts.length > 1;

  const toggle = (id, checked) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  if (!preview) return null;
  const path = preview.path || t('unsaved.untitled');
  const diskState = !preview.path ? 'noDiskFile'
    : preview.diskState === 'changed' ? 'diskChanged'
      : preview.diskState === 'blocked' ? 'diskBlocked'
        : preview.diskState === 'missing' ? 'diskMissing' : 'diskUnchanged';

  return (
    <section className="recovery-review" aria-label={t('unsaved.recoveryTitle')}>
      <div className="external-file-notice recovery-review__notice">
        <Tooltip title={t('unsaved.recoveryHint')} placement="bottomLeft" mouseEnterDelay={0.3}>
          <span role="status">{t('unsaved.recoveryMessage', { count: drafts.length })}</span>
        </Tooltip>
        <div className="recovery-review__actions">
          <button type="button" className="recovery-review__discard" onClick={onDiscard}>
            {t('unsaved.discardAll')}
          </button>
          <button
            type="button"
            disabled={selectedDrafts.length === 0}
            onClick={() => onRestore(selectedDrafts)}
          >
            {t('unsaved.restoreSelected', { count: selectedDrafts.length })}
          </button>
        </div>
      </div>
      <div className={`recovery-review__workspace${multiple ? ' recovery-review__workspace--multiple' : ''}`}>
        {multiple && (
          <div className="recovery-review__list" role="group" aria-label={t('unsaved.draftList')}>
            {drafts.map((draft) => (
              <div
                key={draft.recoveryId}
                className={`recovery-review__draft${preview.recoveryId === draft.recoveryId ? ' recovery-review__draft--active' : ''}`}
              >
                <Checkbox
                  checked={selected.has(draft.recoveryId)}
                  aria-label={t('unsaved.selectDraft', { name: draft.name })}
                  onChange={(event) => toggle(draft.recoveryId, event.target.checked)}
                />
                <button
                  type="button"
                  className="recovery-review__file"
                  aria-pressed={preview.recoveryId === draft.recoveryId}
                  onClick={() => setPreviewId(draft.recoveryId)}
                >
                  <span className="recovery-review__name">{draft.name}</span>
                  <span className="recovery-review__location">{draft.path || t('unsaved.untitled')}</span>
                </button>
              </div>
            ))}
          </div>
        )}
        <section className="recovery-review__comparison" aria-label={t('unsaved.compareDraft')}>
          <div className="recovery-review__metadata">
            <Tooltip title={path} placement="topLeft" mouseEnterDelay={0.3}>
              <span className="recovery-review__path">{path}</span>
            </Tooltip>
            <span>{t(`unsaved.${diskState}`)}</span>
          </div>
          <div className="conflict-dialog__diff recovery-review__diff">
            <Suspense fallback={<div className="recovery-review__loading" role="status">{t('editor.loading')}</div>}>
              <MonacoConflictDiff
                original={preview.diskContent || ''}
                modified={preview.content || ''}
                fileName={preview.path || preview.name}
                localLabel={typeof preview.diskContent === 'string' ? t('sync.conflict.remote') : t('unsaved.noDiskContent')}
                remoteLabel={t('unsaved.recoveredContent')}
                theme={theme}
                fontFamily={fontFamily}
                tabSize={tabSize}
              />
            </Suspense>
          </div>
        </section>
      </div>
    </section>
  );
}
