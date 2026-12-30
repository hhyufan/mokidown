import { useCallback } from 'react';
import { useFileManager } from './useFileManager';
import useEditorStore from '@store/useEditorStore';

/** 打开知识树文件。异步打开结束后再次核对当前路径，仅为仍处于活动状态的目标切换到预览模式。 */
export function useOpenTreeEditor() {
  const { openFileFromPath } = useFileManager();
  return useCallback(async (path) => {
    await openFileFromPath(path, path.split(/[\\/]/).pop());
    const state = useEditorStore.getState();
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (active?.path?.replace(/\\/g, '/') === path.replace(/\\/g, '/')) state.setViewMode('preview');
  }, [openFileFromPath]);
}
