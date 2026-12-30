import * as React from 'react';
import { lazy, Suspense, useState } from 'react';
import { Tooltip } from '@components/ui';
import i18n from '@/i18n';
import { useTranslation } from 'react-i18next';

const ExternalFileConflictModal = lazy(() => import('./ExternalFileConflictModal'));

/** 显示外部文件变更、删除或访问受阻的提示，用户选择查看时再加载冲突处理对话框。 */
export default function ExternalFileConflictNotice({ conflict, onKeep, onUseDisk, onSaveAs }) {
  useTranslation();
  const [reviewOpen, setReviewOpen] = useState(false);
  return (
    <React.Fragment>
      <div className="external-file-notice" role="status">
        <Tooltip title={conflict.path} placement="top" mouseEnterDelay={0.3}>
          <span>
            {conflict.kind === 'blocked' ? i18n.t('sync.conflict.noticeBlocked')
              : conflict.kind === 'removed' ? i18n.t('sync.conflict.noticeRemoved') : i18n.t('sync.conflict.noticeChanged')}
            {' · '}{conflict.path.split(/[\\/]/).pop()}
          </span>
        </Tooltip>
        <button type="button" onClick={() => setReviewOpen(true)}>{i18n.t('sync.conflict.review')}</button>
      </div>
      {reviewOpen && (
        <Suspense fallback={null}>
          <ExternalFileConflictModal
            conflict={conflict}
            onKeep={onKeep}
            onUseDisk={onUseDisk}
            onSaveAs={onSaveAs}
            onClose={() => setReviewOpen(false)}
          />
        </Suspense>
      )}
    </React.Fragment>
  );
}
