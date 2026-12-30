/** @file 为 Markdown 预览和大纲提供按需更新的编辑器文本快照。 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getBuffer, subscribe } from '@utils/editorBuffer';

/**
 * 根据文本长度提高防抖下限，给长文档的按键处理留出时间。
 * @param {number} baseDelay 调用方设定的等待时间，单位为毫秒。
 * @param {number} contentLength 当前文本的字符串长度。
 * @returns {number} 本次更新应等待的毫秒数，不小于 baseDelay。
 */
function pickDelay(baseDelay, contentLength) {
  if (contentLength > 200_000) return Math.max(baseDelay, 1000);
  if (contentLength > 80_000) return Math.max(baseDelay, 480);
  if (contentLength > 30_000) return Math.max(baseDelay, 340);
  return baseDelay;
}

/**
 * 订阅指定标签的编辑缓冲区。连续输入期间延后更新，切换标签时直接读取新标签的内容。
 * 保存等需要即时正文的操作应直接读取缓冲区。
 * @param {string|null} tabId 要观察的标签标识。传入 null 时暂停订阅。
 * @param {string} [fallback=''] 未建立缓冲区时使用的正文，已有的空文本也会保留。
 * @param {number} [delay=220] 基础防抖时长，单位为毫秒，长文档会延长等待时间。
 * @returns {string} 对应当前标签的最近一次文本快照。
 */
export function useEditorBufferContent(tabId, fallback = '', delay = 220) {
  return useEditorBufferSnapshot(tabId, fallback, delay).content;
}

/**
 * 为既展示又修改正文的视图提供主动刷新入口。外部按键仍按延迟合并，本地命令写入后
 * 可在同一轮 React 更新里重新读取快照，避免新行的焦点落在旧文档相同位置的节点上。
 * @param {string|null} tabId 要观察的标签标识。
 * @param {string} fallback 缓冲区不存在时使用的文本。
 * @param {number} delay 外部编辑的基础防抖毫秒数。
 * @returns {{content:string, refresh:()=>void}} 当前正文和立即读取缓冲区的函数。
 */
export function useEditorBufferSnapshot(tabId, fallback = '', delay = 220) {
  const [snapshot, setSnapshot] = useState(() => ({ tabId, content: getBuffer(tabId, fallback) }));
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;

  /** 从活动缓冲区同步最新正文。 */
  const refresh = useCallback(() => {
    const content = getBuffer(tabId, fallbackRef.current);
    setSnapshot((previous) =>
      previous.tabId === tabId && previous.content === content ? previous : { tabId, content },
    );
  }, [tabId]);
  useEffect(refresh, [refresh, fallback]);

  useEffect(() => {
    if (tabId == null) return undefined;
    let timer = null;
    const unsub = subscribe((ids) => {
      if (!ids.has(tabId)) return;
      if (timer) clearTimeout(timer);
      const next = getBuffer(tabId, fallbackRef.current);
      const actualDelay = pickDelay(delay, next?.length || 0);
      timer = setTimeout(refresh, actualDelay);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [delay, tabId, refresh]);

  return {
    content: snapshot.tabId === tabId ? snapshot.content : getBuffer(tabId, fallback),
    refresh,
  };
}

export default useEditorBufferContent;
