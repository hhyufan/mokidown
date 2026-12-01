import { useEffect, useState } from 'react';
import useEditorStore from '@store/useEditorStore';
import { getBuffer, subscribe } from '@utils/editorBuffer';
import { hasDyeSyntax } from '@utils/noteMarks';

/**
 * React-visible view of the active editor buffer. The buffer deliberately lives
 * outside Zustand so typing does not re-render the whole shell; this hook only
 * subscribes while the active tab needs wash-legend detection.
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
