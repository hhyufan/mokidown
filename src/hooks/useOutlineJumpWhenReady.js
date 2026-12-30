import { useCallback, useEffect, useRef } from 'react';
import { getBuffer } from '@utils/editorBuffer';

/**
 * 大纲、源码和预览各有独立的刷新节奏。点击时主动获取最新正文，只在对应版本
 * 完成分析和渲染后执行最后一次跳转。继续输入或切换标签会取消尚未定位的请求。
 * @param {{tabId: string|null, content: string, pending: boolean, refresh: () => void}} snapshot 当前视图使用的原文和刷新方法。
 * @param {(target: object) => void} navigate 使用最新渲染结果定位目标。
 * @returns {(target: object) => void} 接收大纲条目或预览跳转参数的函数。
 */
export function useOutlineJumpWhenReady({ tabId, content, pending, refresh }, navigate) {
  const queued = useRef(null);
  useEffect(() => {
    const request = queued.current;
    if (!request) return;
    if (request.tabId !== tabId || getBuffer(tabId, content) !== request.source) {
      queued.current = null;
      return;
    }
    if (pending || content !== request.source) return;
    queued.current = null;
    navigate(request.target);
  }, [tabId, content, pending, navigate]);

  return useCallback(
    (target) => {
      queued.current = null;
      if (!tabId) return;
      const source = getBuffer(tabId, content);
      if (!pending && source === content) {
        navigate(target);
        return;
      }
      queued.current = { tabId, source, target };
      if (source !== content) refresh();
    },
    [tabId, content, pending, refresh, navigate],
  );
}
