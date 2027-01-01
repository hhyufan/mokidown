import { useCallback, useEffect } from 'react';
import i18n from '@/i18n';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import { useMarkdownJumpFeedback } from './useMarkdownJumpFeedback';

// 两个 Markdown 视图共用跳转时序。在布局和滚动恢复完成后定位目标代码块，
// 并为长距离平滑滚动保留足够的高亮时间。
/** 绑定跨视图的代码块导航。 */
export function useCodeBlockNavigation(documentId, resolveTarget, ready = true, beforeJump) {
  const request = useEditorStore((s) => s.knowledgeJump);
  const showFeedback = useMarkdownJumpFeedback(documentId);
  /** 定位并显示目标代码块。 */
  const jump = useCallback((language, index) => {
    const target = resolveTarget(language, index);
    if (!target) {
      useNotificationStore.getState().notify('info', i18n.t('knowledgeTree.missingCode', { language, index }), '', 2500);
      return;
    }
    beforeJump?.(target);
    showFeedback(target, { className: 'knowledge-tree-target', waitForLayout: true });
  }, [resolveTarget, beforeJump, showFeedback]);
  useEffect(() => {
    if (!ready || !request || request.tabId !== documentId) return;
    jump(request.language, request.index);
    if (useEditorStore.getState().knowledgeJump === request) useEditorStore.setState({ knowledgeJump: null });
  }, [documentId, ready, request, jump]);
  return jump;
}
