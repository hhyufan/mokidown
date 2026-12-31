import { create } from 'zustand';
import useEditorStore, { RECOVERY_TAB_PREFIX } from '@store/useEditorStore';
import { isMarkdownPath, prepareComparisonRenderer } from '@utils/editorRendererBoot';
import { explorerPathKey } from '@utils/explorerPaths';

const hotData = import.meta.hot?.data;
let comparisonSequence = Date.now();

// 草稿随对比记录回收。改名导致编辑器重新挂载时，也可将同一份草稿交给更新后的记录。
export const comparisonDrafts = new WeakMap();

/** 判断当前对比能否使用 Markdown 预览。外部文件需左右两侧都是 Markdown，历史记录则需匹配源标签及其文档类型。 */
export function isMarkdownComparison(tab, diff) {
  if (diff?.external) {
    return [diff.external.originalPath, diff.external.modifiedPath].every(isMarkdownPath);
  }
  return Boolean(
    tab &&
    (diff?.sourceTabId ?? diff?.tabId) === tab.id &&
    (!diff?.originalPath || isMarkdownPath(diff.originalPath)) &&
    (!diff?.originalName || isMarkdownPath(diff.originalName)) &&
    (/^(?:md|markdown|mdx)$/i.test(tab.ext || '') ||
      isMarkdownPath(tab.name || tab.path)),
  );
}

/** 同一个变更的稳定标识：源标签 + 左右两侧路径。 */
function comparisonIdentity(sourceTabId, external) {
  return `${sourceTabId}|${external?.originalPath ?? ''}|${external?.modifiedPath ?? ''}|${external?.gitEdit?.layer ?? ''}|${external?.gitReference ?? ''}`;
}

/** 按文档类型选择对比模式。 */
function viewModeFor(external) {
  if (external?.imageComparison) return 'pair';
  return external &&
    [external.originalPath, external.modifiedPath].every(isMarkdownPath)
    ? 'preview'
    : 'edit';
}

/** 按对比标签标识读取独立记录，缺失时仅回退到同一标签的活动对比，避免切换标签时串用内容。 */
export function comparisonForTab(state, tabId) {
  return state.comparisons[tabId] ?? (state.diff?.tabId === tabId ? state.diff : null);
}

/**
 * 本地历史的状态（纯 UI，不持久化）。
 *
 * 每处变更对应自己的一条对比记录与标签页：`comparisons` 按对比标签 id 保存，
 * `diff` 始终指向当前激活的那条。切换标签时由编辑区调用 `activateComparison`
 * 把 `diff` 换成对应记录，关闭标签时再丢弃记录。
 */
const createHistoryState = (set, get) => ({
  diff: null,
  comparisons: {},
  comparisonModes: {},
  historyWrite: null,
  viewMode: 'preview',

  /** 设置或清空当前对比，不创建标签。外部对比默认使用源码视图，历史记录默认使用预览视图。 */
  setDiff: (diff) => {
    const viewMode = diff?.external?.imageComparison ? 'pair' : diff?.external ? 'edit' : 'preview';
    if (diff && !diff.external?.imageComparison) {
      const source = useEditorStore.getState().tabs.find(
        (tab) => tab.id === (diff.sourceTabId ?? diff.tabId),
      );
      prepareComparisonRenderer(viewMode === 'preview' && isMarkdownComparison(source, diff));
    }
    set({ diff, viewMode });
  },

  /** 只让本地历史的右栏跟随已确认的移动，保持历史路径、未提交正文和冲突检查基线。 */
  moveLocalComparison: (source, destination) => {
    const { diff } = get();
    if (!diff || diff.tabId !== source || diff.external || diff.pluginId || source === destination) return;
    const next = { ...diff, tabId: destination, originalPath: diff.originalPath || source };
    const draft = comparisonDrafts.get(diff);
    if (draft) {
      comparisonDrafts.set(next, { ...draft, comparison: next });
      comparisonDrafts.delete(diff);
    }
    set({ diff: next });
  },

  /** 打开对比并返回标签标识。同一变更复用已打开的对比标签，恢复草稿按恢复标识独立管理。 */
  openFileComparison: (tabId, content, external, label) => {
    const editor = useEditorStore.getState();
    const requested = editor.tabs.find((tab) => tab.id === tabId);
    const previous = get().comparisons[tabId];
    // 当前激活的是对比标签时，真正要对比的是它记录的原文件标签。
    const sourceTabId = requested?.builtin === 'diff' ? (previous?.sourceTabId ?? null) : tabId;
    const source = editor.tabs.find((tab) => tab.id === sourceTabId);
    const recoveryId = external?.recoveryId;
    const name = external?.modifiedName || label || source?.name || 'diff';
    const identity = comparisonIdentity(sourceTabId, external);
    const existing = !recoveryId && Object.values(get().comparisons).find(
      (item) => !item.external?.recoveryId && item.identity === identity &&
        editor.tabs.some((tab) => tab.id === item.tabId),
    );
    const id = recoveryId
      ? `${RECOVERY_TAB_PREFIX}${recoveryId}`
      : existing?.tabId ?? `diff:${crypto.randomUUID()}`;
    const viewMode = get().comparisonModes[id] ?? viewModeFor(external);
    if (!external?.imageComparison) prepareComparisonRenderer(viewMode === 'preview');
    const comparison = {
      tabId: id,
      sourceTabId,
      identity,
      timestamp: ++comparisonSequence,
      content,
      external,
      label,
    };
    set((state) => ({
      comparisons: { ...state.comparisons, [id]: comparison },
      comparisonModes: { ...state.comparisonModes, [id]: viewMode },
      diff: comparison,
      viewMode,
    }));
    editor.openComparisonTab({ id, name, sourceTabId });
    return id;
  },

  /** 切换标签时恢复该对比标签自己的数据。 */
  activateComparison: (tabId) => {
    const { comparisons, comparisonModes, diff } = get();
    const comparison = comparisons[tabId] ?? null;
    if (diff !== comparison) {
      set({
        diff: comparison,
        ...(comparison && { viewMode: comparisonModes[tabId] ?? viewModeFor(comparison.external) }),
      });
    }
  },

  /** 丢弃关闭的对比标签记录；当前 diff 指向被丢弃的记录时清空。 */
  discardComparisons: (tabIds) => {
    const discarded = new Set(tabIds);
    // 上次关闭的延迟回调不能删除已经重新打开的同名恢复标签。
    for (const tab of useEditorStore.getState().tabs) {
      if (tab.builtin === 'diff') discarded.delete(tab.id);
    }
    if (!discarded.size) return;
    set((state) => {
      const comparisons = { ...state.comparisons };
      const comparisonModes = { ...state.comparisonModes };
      for (const id of discarded) {
        delete comparisons[id];
        delete comparisonModes[id];
      }
      return {
        comparisons,
        comparisonModes,
        diff: state.diff && discarded.has(state.diff.tabId) ? null : state.diff,
      };
    });
  },

  /** 按图片对比标签记录双图或差异模式，并仅在该标签激活时更新当前视图。 */
  setImageComparisonMode: (tabId, mode) => {
    if (!get().comparisons[tabId]?.external?.imageComparison || !['pair', 'difference'].includes(mode)) return;
    set((state) => ({
      comparisonModes: { ...state.comparisonModes, [tabId]: mode },
      ...(state.diff?.tabId === tabId && { viewMode: mode }),
    }));
  },

  /** 切换指定对比的预览和源码视图，省略标识时使用当前对比。独立标签各自记住视图模式。 */
  toggleViewMode: (tabId) => {
    const state = get();
    const diff = tabId == null ? state.diff : comparisonForTab(state, tabId);
    if (!diff || diff.external?.imageComparison) return;
    const mode = state.comparisonModes[diff.tabId] ?? state.viewMode;
    const viewMode = mode === 'preview' ? 'edit' : 'preview';
    prepareComparisonRenderer(viewMode === 'preview');
    set({
      diff,
      viewMode,
      ...(state.comparisons[diff.tabId] && {
        comparisonModes: { ...state.comparisonModes, [diff.tabId]: viewMode },
      }),
    });
  },

  /** 先让编辑器离开标签，再释放记录。迟到的保存回执不能关掉同一位置的新对比。 */
  clearDiff: (comparison) => {
    const target = comparison ?? get().diff;
    if (!target) return;
    const { tabId } = target;
    const registered = get().comparisons[tabId];
    if (registered && registered !== target) return;
    const editor = useEditorStore.getState();
    if (editor.tabs.some((tab) => tab.id === tabId && tab.builtin === 'diff')) {
      editor.closeTabs([tabId]);
    }
    if (registered && get().comparisons[tabId] === target) get().discardComparisons([tabId]);
    else if (get().diff === target) set({ diff: null });
  },

  /**
   * 退出文本对比并返回修改侧文件，恢复草稿和图片只关闭对比。
   * 需要从磁盘打开文件来替换对比标签时，等打开成功再丢弃对比记录。
   */
  closeComparison: (comparison, openFile) => {
    const editor = useEditorStore.getState();
    const external = comparison.external;
    if (external?.recoveryId || external?.imageComparison) {
      get().clearDiff(comparison);
      return;
    }
    const path = external?.modifiedPath;
    const target = path && explorerPathKey(path);
    const file = editor.tabs.find((tab) => !tab.builtin && (target
      ? tab.path && explorerPathKey(tab.path) === target
      : tab.id === (comparison.sourceTabId ?? comparison.tabId)));
    const name = path && (external.modifiedName || path.split(/[\\/]/).at(-1));
    const tab = editor.tabs.find((tab) => tab.id === comparison.tabId);
    if (!file && path && openFile && tab?.builtin === 'diff') {
      return openFile(path, name, {
        replaceComparisonId: comparison.tabId,
        /** 验证对比请求仍属于当前标签。 */
        isCurrent: () => get().comparisons[comparison.tabId] === comparison,
      }).then((opened) => {
        if (opened) get().discardComparisons([comparison.tabId]);
        return opened;
      });
    }
    if (file) editor.setActiveTab(file.id);
    get().clearDiff(comparison);
    if (!file && path && openFile) return openFile(path, name);
  },

  /** 通知时间线刷新指定路径的历史记录，连续写入同一路径也会分别发出通知。 */
  notifyHistoryWrite: (path) => set({ historyWrite: { path } }),
});

// 编辑器与历史互相引用，已挂载的工具栏和异步回调可能仍持有之前的 store。
// 热更新只换操作方法，保留同一份记录、当前模式和 React 订阅。
const useHistoryStore = hotData?.historyStore ?? create(createHistoryState);
if (hotData?.historyStore) {
  const actions = createHistoryState(useHistoryStore.setState, useHistoryStore.getState);
  useHistoryStore.setState(Object.fromEntries(
    Object.entries(actions).filter(([, value]) => typeof value === 'function'),
  ));
} else if (hotData?.history) {
  useHistoryStore.setState(hotData.history);
  delete hotData.history;
}
if (hotData) {
  hotData.historyStore = useHistoryStore;
  import.meta.hot.accept();
}

export default useHistoryStore;
