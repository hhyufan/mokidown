import { useEffect, useState } from 'react';
import useEditorStore from '@store/useEditorStore';
import { getBuffer, subscribe } from '@utils/editorBuffer';
import { hasDyeSyntax } from '@utils/noteMarks';

/**
 * 只在当前 Markdown 文档的实时缓冲区中检查文字标注语法，决定是否需要图例。
 * 输入不进入全局状态，避免每次按键重新渲染工作区。
 */
export default function useActiveTabHasDye() {
  const activeTabId = useEditorStore((state) => state.activeTabId);
  const tab = useEditorStore((state) =>
    state.tabs.find((item) => item.id === state.activeTabId),
  );
  const [content, setContent] = useState(() =>
    activeTabId ? getBuffer(activeTabId, tab?.content || '') : '',
  );

  useEffect(() => {
    setContent(activeTabId ? getBuffer(activeTabId, tab?.content || '') : '');
    if (!activeTabId) return undefined;
    return subscribe((ids) => {
      if (ids.has(activeTabId)) {
        setContent(getBuffer(activeTabId, tab?.content || ''));
      }
    });
  }, [activeTabId, tab?.content]);

  return Boolean(
    tab &&
      !tab.builtin &&
      !tab.image &&
      /\.(md|markdown|mdx)$/i.test(tab.name || '') &&
      hasDyeSyntax(content),
  );
}
