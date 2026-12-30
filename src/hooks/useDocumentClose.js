import { useCallback, useEffect, useRef, useState } from 'react';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import { flushEditorBuffer, flushEditorBuffers, getBuffer } from '@utils/editorBuffer';
import { appWindow, historyCapture } from '@utils/tauriApi';
import { flushEditorSession } from '@/services/editorSession';
import { discardRecoverySnapshot, flushRecoverySnapshot } from '@/services/recoveryService';

/** null 表示整窗退出，复查时也要包括等待期间新增的文档。 */
function readTargets(ids) {
  if (ids) {
    for (const id of ids) flushEditorBuffer(id);
  } else {
    flushEditorBuffers();
  }
  const { tabRenderList } = useEditorStore.getState();
  return ids ? tabRenderList.filter((tab) => ids.has(tab.id)) : tabRenderList;
}

/**
 * 第一次关闭只自动写入有路径的文档。收到确认框的选择后只保存勾选项，
 * 不能把“放弃”当成新的自动保存请求。略过的正文仅在本次关闭期间有效。
 */
function planClose(targets, exit, decision) {
  const { autoSave } = useConfigStore.getState();
  const ask = [];
  const skipped = new Map();
  const toSave = [];
  const offered = new Set(decision?.tabs.map((tab) => tab.id));
  const selected = new Set(decision?.selected);
  for (const tab of targets) {
    if (!tab.modified) continue;
    if (decision) {
      if (selected.has(tab.id)) toSave.push(tab);
      else if (offered.has(tab.id)) skipped.set(tab.id, getBuffer(tab.id));
    } else if (tab.image) {
      // 位图写回会合并标注，必须由用户明确选择保存。
      ask.push(tab);
    } else if (autoSave && tab.path) {
      toSave.push(tab);
    } else if (exit && autoSave) {
      // 整窗退出沿用未命名草稿的恢复快照，不主动打开保存对话框。
      skipped.set(tab.id, getBuffer(tab.id));
    } else {
      ask.push(tab);
    }
  }
  return { ask, skipped, toSave };
}

/** 前面的草稿可能已完成另存，重试时沿用新路径，只列出仍未保存的文件。 */
function remainingPrompt(ids, decision) {
  const offered = new Set(decision.tabs.map((tab) => tab.id));
  const tabs = readTargets(ids).filter((tab) => tab.modified && offered.has(tab.id));
  if (!tabs.length) return null;
  const remaining = new Set(tabs.map((tab) => tab.id));
  return { ids, tabs, selected: decision.selected.filter((id) => remaining.has(id)) };
}

/** 为桌面退出时的活动文档采集本地历史，跳过没有本机路径的标签。 */
function captureExitHistory() {
  const { activeTabId, tabs } = useEditorStore.getState();
  const tab = tabs.find((item) => item.id === activeTabId);
  if (!tab?.image && tab?.path && !/^[a-z][a-z\d+.-]*:\/\//i.test(tab.path)) {
    historyCapture(tab.path, getBuffer(tab.id, tab.content || '')).catch(console.error);
  }
}

/**
 * 协调标签、标题栏和系统窗口的关闭入口。写入沿用原有的文件队列和冲突检查，
 * 全部目标确认后才释放缓冲区。确认框只列出需要用户决定的文档。
 * @param {object} options 桌面窗口标记及文件管理器的保存、打开操作。
 * @returns {object} 批量关闭、关闭窗口的回调和未保存确认框属性。
 */
export function useDocumentClose({ isDesktopWindow, saveTab, openFileFromPath }) {
  const [prompt, setPrompt] = useState(null);
  const waiting = !!prompt;
  const busy = useRef(false);
  const allowWindowClose = useRef(false);

  const close = useCallback(
    async (tabIds, decision) => {
      const exit = tabIds === null;
      if ((exit && !isDesktopWindow) || busy.current || (waiting && !decision)) return;
      const ids = exit ? null : new Set(tabIds);
      const targets = readTargets(ids);
      if (!exit && !targets.length) return;
      if (
        !exit &&
        targets.length === 1 &&
        targets[0].builtin === 'diff' &&
        targets[0].id === useEditorStore.getState().activeTabId
      ) {
        const history = useHistoryStore.getState();
        const comparison = history.comparisons[targets[0].id];
        if (comparison) {
          history.closeComparison(comparison, openFileFromPath);
          return;
        }
      }

      busy.current = true;
      if (decision) setPrompt((current) => ({ ...current, loading: true }));
      try {
        const { toSave, ask, skipped } = planClose(targets, exit, decision);
        // 已有路径的自动保存先完成，混合关闭时“放弃”只处理随后列出的草稿。
        for (const tab of toSave) {
          const result = await saveTab(tab.id, { automatic: !decision });
          if (!result?.ok) {
            const retry = decision && !result?.conflict && !result?.externalReloaded;
            setPrompt(retry ? remainingPrompt(ids, decision) : null);
            if (result?.conflict) useEditorStore.getState().setActiveTab(tab.id);
            return;
          }
          if (ids && result.tabId && result.tabId !== tab.id) {
            ids.delete(tab.id);
            ids.add(result.tabId);
          }
        }

        if (ask.length) {
          setPrompt({ ids, tabs: ask, selected: ask.map((tab) => tab.id) });
          return;
        }

        // 写入期间用户仍可编辑之前已保存的文件。只跳过用户明确放弃或由快照保护的
        // 那份正文，稍后多出的哪怕一个字也应阻止关闭。
        const changed = () =>
          readTargets(ids).some(
            (tab) =>
              tab.modified && (!skipped.has(tab.id) || skipped.get(tab.id) !== getBuffer(tab.id)),
          );
        setPrompt(null);
        if (changed()) return;
        if (!exit) {
          useEditorStore.getState().closeTabs(ids);
          if (decision) await flushRecoverySnapshot().catch(console.error);
          return;
        }

        flushEditorSession();
        if (decision && skipped.size) await discardRecoverySnapshot();
        else await flushRecoverySnapshot();
        if (changed()) return;
        if (!decision) captureExitHistory();
        allowWindowClose.current = true;
        await appWindow.close();
      } catch (error) {
        allowWindowClose.current = false;
        setPrompt(null);
        console.error('[App] Failed to close documents:', error);
      } finally {
        busy.current = false;
      }
    },
    [isDesktopWindow, openFileFromPath, waiting, saveTab],
  );

  const requestTabsClose = useCallback((ids) => close(ids), [close]);
  const requestWindowClose = useCallback(() => close(null), [close]);
  useEffect(() => {
    if (!isDesktopWindow || typeof appWindow.onCloseRequested !== 'function') return undefined;
    const unlisten = appWindow.onCloseRequested((event) => {
      if (allowWindowClose.current) return;
      event.preventDefault();
      return requestWindowClose();
    });
    return () => {
      unlisten.then((stop) => stop()).catch(console.error);
    };
  }, [isDesktopWindow, requestWindowClose]);

  return {
    requestTabsClose,
    requestWindowClose,
    unsavedPrompt: {
      open: waiting,
      tabs: prompt?.tabs,
      selectedTabIds: prompt?.selected,
      loading: !!prompt?.loading,
      onToggleTab: (tab, checked) => {
        if (busy.current) return;
        setPrompt((previous) => {
          const selected = new Set(previous.selected);
          if (checked) selected.add(tab.id);
          else selected.delete(tab.id);
          return { ...previous, selected: [...selected] };
        });
      },
      onSaveSelected: () => close(prompt.ids, prompt),
      onDiscard: () => close(prompt.ids, { ...prompt, selected: [] }),
      onCancel: () => {
        if (!busy.current) setPrompt(null);
      },
    },
  };
}
