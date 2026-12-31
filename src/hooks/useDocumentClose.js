import { useCallback, useEffect, useRef, useState } from 'react';
import useConfigStore from '@store/useConfigStore';
import useEditorStore, { RECOVERY_TAB_PREFIX } from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import { flushEditorBuffer, flushEditorBuffers, getBuffer } from '@utils/editorBuffer';
import { appWindow, historyCapture } from '@utils/tauriApi';
import { flushEditorSession } from '@/services/editorSession';
import { discardRecoverySnapshot, finishRecoveryReview, flushRecoverySnapshot } from '@/services/recoveryService';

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
  // 另存只处理写入失败的标签，其他文件仍需单独确认。
  if (decision?.saveAsId) {
    return {
      ask,
      skipped,
      toSave: targets.filter((tab) => tab.id === decision.saveAsId && tab.modified),
    };
  }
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
function remainingPrompt(ids, decision, failure) {
  // 自动保存被拒绝时还没有确认框，必须把未处理的文件也列出，不能直接丢弃。
  const offered = decision && new Set(decision.tabs.map((tab) => tab.id));
  const tabs = readTargets(ids).filter((tab) => tab.modified && (!offered || offered.has(tab.id)));
  if (!tabs.length) return null;
  const remaining = new Set(tabs.map((tab) => tab.id));
  const selected = decision ? decision.selected.filter((id) => remaining.has(id)) : [...remaining];
  return { ids, tabs, selected, failure: remaining.has(failure?.id) ? failure : null };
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
export function useDocumentClose({
  isDesktopWindow, saveTab, saveTabAs, openFileFromPath, onCloseRecovery = finishRecoveryReview,
}) {
  const [prompt, setPrompt] = useState(null);
  const waiting = !!prompt;
  const busy = useRef(false);
  const allowWindowClose = useRef(false);

  /** 关闭确认后允许移除的文档。 */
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
        !targets[0].id.startsWith(RECOVERY_TAB_PREFIX) &&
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
          const result = decision?.saveAsId
            ? await saveTabAs(tab.id)
            : await saveTab(tab.id, { automatic: !decision, closing: true });
          if (!result?.ok) {
            const failure = result?.writeFailed
              ? { id: tab.id, message: result.message }
              : decision?.failure;
            const retry = (decision || failure) && !result?.conflict && !result?.externalReloaded;
            setPrompt(retry ? remainingPrompt(ids, decision, failure) : null);
            if (result?.conflict) useEditorStore.getState().setActiveTab(tab.id);
            return;
          }
          if (ids && result.tabId && result.tabId !== tab.id) {
            ids.delete(tab.id);
            ids.add(result.tabId);
          }
        }

        if (decision?.saveAsId) {
          const remaining = remainingPrompt(ids, decision);
          if (remaining) {
            setPrompt(remaining);
            return;
          }
        }

        if (ask.length) {
          setPrompt({ ids, tabs: ask, selected: ask.map((tab) => tab.id) });
          return;
        }

        // 写入期间用户仍可编辑之前已保存的文件。只跳过用户明确放弃或由快照保护的
        // 那份正文，稍后多出的哪怕一个字也应阻止关闭。
        /** 识别需要提示保存的修改。 */
        const changed = () =>
          readTargets(ids).some(
            (tab) =>
              tab.modified && (!skipped.has(tab.id) || skipped.get(tab.id) !== getBuffer(tab.id)),
          );
        setPrompt(null);
        if (changed()) return;
        if (!exit) {
          // 只有明确关掉恢复页才消费对应草稿。取消批量关闭、关闭同名源文件或退出窗口都不算放弃。
          const reviews = targets
            .filter((tab) => tab.builtin === 'diff' && tab.id.startsWith(RECOVERY_TAB_PREFIX))
            .map((tab) => tab.id.slice(RECOVERY_TAB_PREFIX.length));
          useEditorStore.getState().closeTabs(ids);
          if (reviews.length) await onCloseRecovery(reviews);
          else if (decision || targets.some((tab) => tab.modified)) await flushRecoverySnapshot();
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
    [isDesktopWindow, openFileFromPath, waiting, saveTab, saveTabAs, onCloseRecovery],
  );

  /** 关闭多个标签前集中检查未保存内容。 */
  const requestTabsClose = useCallback((ids) => close(ids), [close]);
  /** 退出窗口前处理待保存文档。 */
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
      failure: prompt?.failure,
      /** 将无法写回的文件另存到用户选择的位置，取消时继续显示待处理列表。 */
      onSaveAs: () => close(prompt.ids, { ...prompt, saveAsId: prompt.failure.id }),
      /** 切换确认列表中的文档勾选。 */
      onToggleTab: (tab, checked) => {
        if (busy.current) return;
        setPrompt((previous) => {
          const selected = new Set(previous.selected);
          if (checked) selected.add(tab.id);
          else selected.delete(tab.id);
          return { ...previous, selected: [...selected] };
        });
      },
      /** 先保存勾选文档再继续关闭。 */
      onSaveSelected: () => close(prompt.ids, prompt),
      /** 放弃待保存内容并继续关闭。 */
      onDiscard: () => close(prompt.ids, { ...prompt, selected: [] }),
      /** 取消本次关闭流程。 */
      onCancel: () => {
        if (!busy.current) setPrompt(null);
      },
    },
  };
}
