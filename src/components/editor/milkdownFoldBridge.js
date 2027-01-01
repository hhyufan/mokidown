import {
  getDocumentViewState, registerDocumentViewState, requestDocumentViewStateSave, setDocumentViewState,
} from '@utils/documentViewState';
import { markdownFoldAnchors } from './markdownSections';
import { relocateMarkdownFolds, rememberMarkdownFolds } from './markdownFoldState';

const foldingId = 'editor.contrib.folding';

/** 按节点类型和出现顺序，将 ProseMirror 文档位置映射到 Markdown 源码的折叠锚点。 */
export function milkdownFoldPositions(doc, source) {
  const groups = new Map();
  for (const anchor of markdownFoldAnchors(source)) {
    if (!groups.has(anchor.kind)) groups.set(anchor.kind, []);
    groups.get(anchor.kind).push(anchor);
  }
  const indices = new Map();
  const positions = new Map();
  doc.descendants((node, pos) => {
    const index = indices.get(node.type.name) || 0;
    const anchor = groups.get(node.type.name)?.[index];
    if (!anchor) return;
    indices.set(node.type.name, index + 1);
    positions.set(pos, anchor);
  });
  return positions;
}

/**
 * 在 Monaco 行范围和富文本节点位置之间同步折叠状态。
 * 恢复时同时匹配起止行，写回时仅替换本插件管理的区间，保留其他折叠。
 * 显式开合立即写回，连续编辑只保留最新状态，在切换模式、会话采集或销毁视图时换算行号。
 */
export function createMilkdownFoldBridge(documentId, source, serialize) {
  let previousPositions = new Map();
  let initialDoc;
  let initialRegions;
  let initialPositions;
  let pending;

  /** 读取等待恢复的折叠记录。 */
  function readPendingFolds() {
    if (!pending) return undefined;
    const saved = getDocumentViewState(documentId, 'monaco') || {};
    const contribution = saved.contributionsState?.[foldingId] || {};
    // 会话恢复或新视图已经接管折叠状态时，旧视图的销毁回调不能再写回旧结果。
    if (pending.regions !== contribution.collapsedRegions) {
      pending = undefined;
      return undefined;
    }
    const { state, folded, previousFolded } = pending;
    const text = !folded.size || (initialDoc && state.doc.eq(initialDoc)) ? source : serialize(state);
    const positions = folded.size ? milkdownFoldPositions(state.doc, text) : new Map();
    const managedLines = new Set([...previousFolded]
      .map((pos) => previousPositions.get(pos)?.start).filter(Boolean));
    for (const pos of folded) if (positions.has(pos)) managedLines.add(positions.get(pos).start);
    const regions = (contribution.collapsedRegions || [])
      .filter((region) => !managedLines.has(region.startLineNumber));
    for (const pos of folded) {
      const anchor = positions.get(pos);
      if (anchor && anchor.end > anchor.start) regions.push({
        startLineNumber: anchor.start, endLineNumber: anchor.end, isCollapsed: true,
      });
    }
    previousPositions = positions;
    pending = undefined;
    // 仅更新折叠 memento，保留 Monaco 光标、滚动和其他 contribution 状态。
    return {
      ...saved,
      contributionsState: {
        ...saved.contributionsState,
        [foldingId]: rememberMarkdownFolds({
          ...contribution, collapsedRegions: regions.sort((a, b) => a.startLineNumber - b.startLineNumber),
        }, text),
      },
    };
  }

  return {
    /** 接入会话已有的合并采集机制，返回的注销函数在销毁时补采最后一批输入。 */
    registerFoldState() {
      return registerDocumentViewState('monaco', () => documentId, readPendingFolds);
    },
    /** 按当前文档还原初始折叠范围。 */
    initialFolds(doc) {
      const saved = getDocumentViewState(documentId, 'monaco');
      const previous = saved?.contributionsState?.[foldingId];
      if (doc === initialDoc && previous?.collapsedRegions === initialRegions) return initialPositions;
      previousPositions = previous?.collapsedRegions?.length ? milkdownFoldPositions(doc, source) : new Map();
      const updated = relocateMarkdownFolds(previous, source, previousPositions.values());
      if (updated !== previous) {
        setDocumentViewState(documentId, 'monaco', {
          ...saved, contributionsState: { ...saved.contributionsState, [foldingId]: updated },
        });
      }
      const regions = updated?.collapsedRegions;
      initialDoc = doc;
      initialRegions = regions;
      const lines = new Map((regions || []).filter((region) => region.isCollapsed !== false)
        .map((region) => [region.startLineNumber, region.endLineNumber]));
      initialPositions = new Set([...previousPositions]
        .filter(([, anchor]) => anchor.end != null && lines.get(anchor.start) === anchor.end).map(([pos]) => pos));
      return initialPositions;
    },
    /** 把编辑器折叠变化同步到外部。 */
    onFoldsChanged(state, folded, previousFolded, docChanged) {
      // 连续编辑会平移节点，移除旧行号时必须使用上次写回的坐标。
      const regions = getDocumentViewState(documentId, 'monaco')?.contributionsState?.[foldingId]?.collapsedRegions;
      if (pending && pending.regions === regions) previousFolded = pending.previousFolded;
      pending = { state, folded, previousFolded, regions };
      if (docChanged && folded.size) requestDocumentViewStateSave();
      else setDocumentViewState(documentId, 'monaco', readPendingFolds());
    },
  };
}
