/**
 * @file 编辑器内容区模块。
 *
 * 该文件负责在 Monaco、Markdown 所见即所得和只读预览之间切换，并集中
 * 处理排版缩放、分栏拖拽与自动保存触发等工作区级交互。
 */
import PluginSlot from '../PluginSlot';
import { layout } from '@components/ui/layout';
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import useEditorStore, { getEditorViewMode, useEditorViewMode } from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import useHistoryStore from '@store/useHistoryStore';
import useSnapshotStore from '@store/useSnapshotStore';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';
import MonacoEditor from '@components/editor/LazyMonacoEditor';
import FloatingToolbar from '@components/editor/FloatingToolbar';
import { applyMarkdownToolbarAction } from '@components/editor/applyMarkdownToolbarAction';
import FloatingRunButton from '@components/editor/FloatingRunButton';
import ScrollEdgeShadows from '@components/editor/ScrollEdgeShadows';
import { useFileManager } from '@hooks/useFileManager';
import { onTabMoved } from '@/services/workspaceMoves';
import { useResponsiveLayout } from '@hooks/useResponsiveLayout';
import { startContentTransition } from '@hooks/useContentTransition';
import { lazyWithRetry } from '@utils/lazyWithRetry';
import useActiveTabHasDye from '@hooks/useActiveTabHasDye';
import {
  isMarkdownTab,
  HtmlFilePreview, MarkdownPreview, MediaFilePreview, MilkdownEditor, PluginCustomEditorView, SettingsPage, TreeEditor, loadHistoryDiffView,
} from '@utils/editorRendererBoot';
import { recentPreviewEditors } from '@utils/editorRetention';
import { registerEditorPaneTransition } from '@utils/editorPaneTransition';
import { anchorMermaidZoom } from '@utils/mermaidScroll';
import { externalLink, openEditorLink } from '@utils/editorLinks';
import { createAppHotkeyHandlers } from '@utils/hotkeyCommands';
import { reportReactError, reportRuntimeLog } from '@/services/runtimeLogs';
import {
  bindMarkdownFolding,
  bindMarkdownScroll,
  toggleMonacoSection,
  prepareMonacoViewport,
} from '@components/editor/markdownSplitSync';
import './editor-content.scss';
import NoteLegendBar from './NoteLegendBar';
import WelcomeScreen from '@components/moki/WelcomeScreen';

// Markdown 相关渲染器保持在懒加载边界之后，确保非 Markdown 文件仍然走
// 轻量的 Monaco 路径；纯预览模式使用可编辑的所见即所得，分栏预览则只读。
const HistoryDiffView = lazy(loadHistoryDiffView);
/** 按需加载图片差异视图。 */
const loadImageDiff = () => import('@components/history/imageDiff/ImageComparison');
const ImageDiff = lazy(loadImageDiff);
/** 延迟加载快照面板。 */
const loadSnapshotModal = () => import('@components/overlays/SnapshotModal');

/**
 * Markdown 预览懒加载期间的占位节点。
 *
 * @returns {JSX.Element} 占据预览区尺寸的空白占位元素。
 */
const PreviewFallback = () => <div className="moki-ui-grow" />;

/** 在内容挂载后通知标签就绪。 */
function RendererReady({ tabId, onReady }) {
  useLayoutEffect(() => {
    onReady(tabId);
  }, [onReady, tabId]);
  return null;
}

/**
 * 将渲染器加载或初始化错误限制在编辑区内部，避免错误继续冒泡到应用根节点。
 */
class RendererErrorBoundary extends Component {
  state = { error: null };

  /** 记录渲染异常以触发恢复界面。 */
  static getDerivedStateFromError(error) {
    return { error };
  }

  /** 上报当前页面渲染错误。 */
  componentDidCatch(error, info) {
    reportReactError(error, info);
  }

  /** 显示页面内容或异常提示。 */
  render() {
    if (this.state.error) return this.props.fallback;
    return this.props.children;
  }
}

/**
 * 渲染器多次加载失败后的局部恢复界面。
 *
 * @returns {JSX.Element} 带有重新加载操作的错误提示。
 */
function RendererLoadError({
  onReady,
  message = 'editor.rendererLoadFailed',
  action = 'editor.reloadRenderer',
  onAction = () => window.location.reload(),
}) {
  const { t } = useTranslation();
  useLayoutEffect(() => {
    onReady?.();
  }, [onReady]);
  return (
    <div className="editor-content__renderer-error" role="alert">
      <strong>{t(message)}</strong>
      <button type="button" onClick={onAction}>
        {t(action)}
      </button>
    </div>
  );
}

/**
 * 网页和插件文档不写入会话，首次显示时再加载各自的视图及共享的跨域桥接脚本。
 * 每个页面独立等待模块加载，避免分栏另一侧的编辑器或已访问的网页跟着卸载。
 */
function lazyPage(importer) {
  const Page = lazyWithRetry(importer);
  return /** 按需挂载目标标签页。 */ function DeferredPage(props) {
    const visible = props.active !== false;
    return (
      <RendererErrorBoundary fallback={visible && <RendererLoadError />}>
        <Suspense fallback={visible && <div className={props.className} />}>
          <Page {...props} />
        </Suspense>
      </RendererErrorBoundary>
    );
  };
}

const WebPageView = lazyPage(() => import('@components/editor/WebPageView'));
const PluginDocsPage = lazyPage(() => import('./PluginDocsPage'));

/** 在工作区上方显示快照。 */
function SnapshotOverlay() {
  const [{ attempt, View }, setRenderer] = useState(() => ({
    attempt: 0,
    View: lazyWithRetry(loadSnapshotModal),
  }));
  /** 重新加载失败的页面。 */
  const retry = () => setRenderer(({ attempt }) => ({
    attempt: attempt + 1,
    View: lazyWithRetry(loadSnapshotModal),
  }));
  return (
    <RendererErrorBoundary
      key={attempt}
      fallback={
        <div className="editor-content__snapshot-error">
          <RendererLoadError message="snapshot.openFailed" action="runtimeLogs.retry" onAction={retry} />
        </div>
      }
    >
      <Suspense fallback={null}>
        <View />
      </Suspense>
    </RendererErrorBoundary>
  );
}

/** 按内容类型选择比较器。 */
function ComparisonRenderer({ comparison, active, onResolveRecovery }) {
  const images = comparison.external?.imageComparison;
  const [{ attempt, View }, setRenderer] = useState(() => ({ attempt: 0, View: images ? ImageDiff : HistoryDiffView }));
  /** 重试未成功的比较器加载。 */
  const retry = () =>
    setRenderer(({ attempt }) => ({ attempt: attempt + 1, View: lazy(images ? loadImageDiff : loadHistoryDiffView) }));
  return (
    <RendererErrorBoundary
      key={attempt}
      fallback={
        <RendererLoadError message="history.openFailed" action="runtimeLogs.retry" onAction={retry} />
      }
    >
      <Suspense fallback={null}>
        <View comparison={comparison} active={active} onResolveRecovery={onResolveRecovery} />
      </Suspense>
    </RendererErrorBoundary>
  );
}

const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 24;
const DEFAULT_FONT_SIZE = 14;
const DEFAULT_LINE_HEIGHT = 24;
// 触控板捏合通常会被浏览器转换成一串 `deltaY` 很小的滚轮事件，这里通过
// 累积阈值平滑缩放，避免字号在每个微小刻度上抖动；普通鼠标滚轮仍可立即生效。
const WHEEL_ZOOM_THRESHOLD = 24;
const WHEEL_ZOOM_RESET_MS = 250;
const MAX_WORKSPACE_SNAPSHOT_MS = 400;
// 普通标签只为新视图预留几帧，首次加载慢的渲染器继续在前台完成。
const MAX_TAB_SNAPSHOT_MS = 64;
const ZOOM_AREA_EDITOR = 'editor';
const ZOOM_AREA_PREVIEW = 'preview';
const ZOOM_TARGET_BOTH = 'both';

/**
 * 将字号限制在允许范围内，避免缩放结果超出配置边界。
 *
 * @param {number} value 待限制的字号值。
 * @returns {number} 落在允许范围内的字号。
 */
function clampFontSize(value) {
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, value));
}

/**
 * 读取目标区域当前的字号与行高，作为缩放计算基准。
 *
 * @param {'editor'|'preview'} [area=ZOOM_AREA_EDITOR] 需要读取排版配置的区域。
 * @returns {{currentFontSize: number, currentLineHeight: number}} 当前字号与行高。
 */
function getTypographyState(area = ZOOM_AREA_EDITOR) {
  const state = useConfigStore.getState();
  const isPreview = area === ZOOM_AREA_PREVIEW;
  const currentFontSize = isPreview
    ? state.previewFontSize || state.fontSize || DEFAULT_FONT_SIZE
    : state.fontSize || DEFAULT_FONT_SIZE;
  const currentLineHeight = isPreview
    ? state.previewLineHeight || state.lineHeight || DEFAULT_LINE_HEIGHT
    : state.lineHeight || DEFAULT_LINE_HEIGHT;

  return {
    currentFontSize,
    currentLineHeight,
  };
}

/**
 * 维持当前行高比例，推导目标字号对应的排版参数。
 *
 * @param {number} targetFontSize 目标字号。
 * @param {'editor'|'preview'} [area=ZOOM_AREA_EDITOR] 需要推导的目标区域。
 * @returns {{fontSize: number, lineHeight: number}} 与字号匹配的排版配置。
 */
function computeTypographyForSize(targetFontSize, area = ZOOM_AREA_EDITOR) {
  const { currentFontSize, currentLineHeight } = getTypographyState(area);
  const lineHeightRatio = currentLineHeight / currentFontSize;
  const nextFontSize = clampFontSize(targetFontSize);

  return {
    fontSize: nextFontSize,
    lineHeight: Math.round(nextFontSize * lineHeightRatio),
  };
}

/**
 * 生成一次缩放操作需要写回配置的字段集合。
 *
 * @param {'editor'|'preview'|'both'} target 缩放目标区域。
 * @param {number} targetFontSize 目标字号。
 * @returns {object} 需要写回配置中心的排版字段。
 */
function buildTypographyUpdate(target, targetFontSize) {
  if (target === ZOOM_TARGET_BOTH) {
    const editorTypography = computeTypographyForSize(targetFontSize, ZOOM_AREA_EDITOR);
    const previewTypography = computeTypographyForSize(targetFontSize, ZOOM_AREA_PREVIEW);

    return {
      fontSize: editorTypography.fontSize,
      lineHeight: editorTypography.lineHeight,
      previewFontSize: previewTypography.fontSize,
      previewLineHeight: previewTypography.lineHeight,
    };
  }

  const typography = computeTypographyForSize(targetFontSize, target);
  return target === ZOOM_AREA_PREVIEW
    ? {
        previewFontSize: typography.fontSize,
        previewLineHeight: typography.lineHeight,
      }
    : {
        fontSize: typography.fontSize,
        lineHeight: typography.lineHeight,
      };
}

/**
 * 基于当前字号与步进值，推导下一次缩放需要写回的配置字段。
 *
 * @param {'editor'|'preview'|'both'} target 缩放目标区域。
 * @param {number} delta 相对当前字号的增量。
 * @returns {object} 下一次缩放应提交的配置更新。
 */
function getNextTypographyUpdate(target, delta) {
  const { currentFontSize } = getTypographyState(
    target === ZOOM_TARGET_BOTH ? ZOOM_AREA_EDITOR : target,
  );
  return buildTypographyUpdate(target, currentFontSize + delta);
}

/**
 * 根据事件命中元素判断缩放应落到编辑区还是预览区。
 *
 * @param {EventTarget|null} target 触发缩放事件的命中节点。
 * @returns {'editor'|'preview'|null} 解析出的缩放区域。
 */
function resolveZoomArea(target) {
  if (!(target instanceof Element)) return null;
  if (target.closest('.editor-content__preview')) return ZOOM_AREA_PREVIEW;
  if (target.closest('.editor-content__editor')) return ZOOM_AREA_EDITOR;
  return null;
}

/**
 * 在 Markdown 分栏、纯编辑与纯预览场景间解析最终缩放目标。
 *
 * @param {EventTarget|null} target 触发缩放事件的命中节点。
 * @param {{viewMode: string, isMarkdown: boolean}} options 当前视图模式与文件类型信息。
 * @returns {'editor'|'preview'|'both'} 最终采用的缩放目标。
 */
function resolveZoomTarget(target, { viewMode, isMarkdown }) {
  if (!isMarkdown) return ZOOM_AREA_EDITOR;
  const { previewZoomSync = true } = useConfigStore.getState();
  if (viewMode === 'preview') return previewZoomSync ? ZOOM_TARGET_BOTH : ZOOM_AREA_PREVIEW;
  if (viewMode !== 'split') return ZOOM_AREA_EDITOR;
  if (previewZoomSync) return ZOOM_TARGET_BOTH;

  return resolveZoomArea(target) || ZOOM_AREA_EDITOR;
}

/**
 * 编辑器主内容组件。
 *
 * 根据当前文件类型与视图模式渲染编辑区、预览区或分栏布局，并监听缩放、
 * 触控手势和分栏拖拽等主工作区行为。
 */
function EditorContent({ onStartupReady, onTourReady, onResolveRecovery }) {
  const { t } = useTranslation();
  const tabs = useEditorStore((s) => s.tabRenderList);
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const snapshotPayload = useSnapshotStore((s) => s.payload);
  const snapshotBelongsToTab = snapshotPayload?.tabId === undefined ||
    snapshotPayload.tabId === activeTabId;
  useLayoutEffect(() => {
    if (snapshotPayload && !snapshotBelongsToTab) useSnapshotStore.getState().closeSnapshot();
  }, [snapshotPayload, snapshotBelongsToTab]);
  const viewMode = useEditorViewMode();
  const noteLegendOpen = useEditorStore((s) => s.noteLegendOpen);
  const setNoteLegendOpen = useEditorStore((s) => s.setNoteLegendOpen);
  const hasNoteDye = useActiveTabHasDye();
  const toggleSidebar = useEditorStore((s) => s.toggleSidebar);
  const toggleEditPreview = useEditorStore((s) => s.toggleEditPreview);
  // Monaco 会吞掉按键，应用级快捷键需要在编辑器内再注册一次；回调表只依赖
  // 两个稳定的 store action，因此可以安全地只构建一次。
  const appHotkeyHandlers = useMemo(
    () => createAppHotkeyHandlers({ toggleSidebar, togglePreview: toggleEditPreview }),
    [toggleSidebar, toggleEditPreview],
  );
  const historyDiff = useHistoryStore((s) => s.comparisons[activeTabId] ?? s.diff);
  useLayoutEffect(() => {
    const history = useHistoryStore.getState();
    if (
      historyDiff &&
      history.comparisons[activeTabId] === historyDiff &&
      history.diff !== historyDiff
    )
      history.activateComparison(activeTabId);
  }, [activeTabId, historyDiff]);
  const monacoRef = useRef(null);
  const milkdownRef = useRef(null);
  const surfaceRef = useRef(null);
  const workspaceTransition = useRef(null);
  const containerRef = useRef(null);
  const stopSplitDrag = useRef(null);
  const storeSplitRatio = useEditorStore((s) => s.splitRatio);
  const [splitRatio, setSplitRatio] = useState(storeSplitRatio);
  useEffect(() => {
    setSplitRatio(storeSplitRatio);
  }, [storeSplitRatio]);
  const [previewSyncHandle, setPreviewSyncHandle] = useState(null);
  const [splitEditor, setSplitEditor] = useState(null);
  const [foldedRanges, setFoldedRanges] = useState([]);
  const [monacoTextColor, setMonacoTextColor] = useState(null);
  const [milkdownTextColor, setMilkdownTextColor] = useState(null);
  const setConfig = useConfigStore((s) => s.setConfig);
  const { triggerAutoSave, openFileFromPath } = useFileManager();
  // 原路径的定时器随标签失效。新路径即使尚未收到编辑器的延迟通知，也要接续保存。
  useEffect(() => onTabMoved(triggerAutoSave), [triggerAutoSave]);
  const { isMobileLayout } = useResponsiveLayout();
  const activeTabMeta = useMemo(
    () => tabs.find((item) => item.id === activeTabId) || null,
    [tabs, activeTabId],
  );
  const pluginCustomEditors = usePluginContributions((s) => s.customEditors);
  const activeCustomEditor = useMemo(
    () => findCustomEditorForTab(activeTabMeta, pluginCustomEditors),
    [activeTabMeta, pluginCustomEditors],
  );
  const isCustomEditor = Boolean(activeCustomEditor);
  const isMarkdown = isMarkdownTab(activeTabMeta);
  const isTree = !activeTabMeta?.image && activeTabMeta?.ext?.toLowerCase() === 'mgtree';
  const isHtml = !activeTabMeta?.builtin && !activeTabMeta?.image && /^(html?|xhtml)$/i.test(activeTabMeta?.ext || '');
  const isSvg = !activeTabMeta?.builtin && !activeTabMeta?.image && /^svg$/i.test(activeTabMeta?.ext || '');
  const isWebPage = activeTabMeta?.builtin === 'web';
  const isPluginDocs = activeTabMeta?.builtin === 'pluginDocs';
  const isSettings = activeTabMeta?.builtin === 'settings';
  const settingsSplit = useEditorStore((state) => state.settingsSplit);
  const isSettingsSplit = Boolean(settingsSplit && activeTabMeta && !activeTabMeta.builtin && !activeTabMeta.tour);
  const webTabs = useMemo(
    () => new Map(tabs.filter((tab) => tab.builtin === 'web').map((tab) => [tab.id, tab])),
    [tabs],
  );
  const visitedWebTabs = useRef(new Set());
  useLayoutEffect(() => {
    for (const id of visitedWebTabs.current) {
      if (!webTabs.has(id)) visitedWebTabs.current.delete(id);
    }
    if (isWebPage) visitedWebTabs.current.add(activeTabId);
  }, [webTabs, activeTabId, isWebPage]);
  const hasPreview = isMarkdown || isTree || isHtml || isSvg || isCustomEditor;
  const splitRequested = viewMode === 'split' && hasPreview && !isSettingsSplit;
  const [splitPreviewTab, setSplitPreviewTab] = useState(null);
  const [htmlPreviewMounted, setHtmlPreviewMounted] = useState(false);
  const [htmlPreviewTab, setHtmlPreviewTab] = useState(null);
  const [mediaPreviewTab, setMediaPreviewTab] = useState(null);
  const [customPreviewTab, setCustomPreviewTab] = useState(null);
  const [markdownPreviewReady, setMarkdownPreviewReady] = useState(false);
  const [markdownPreviewTab, setMarkdownPreviewTab] = useState(null);
  const [readyEditors, setReadyEditors] = useState(() => new Set());
  const [settingsRendered, setSettingsRendered] = useState(false);
  /** 结束设置页加载状态。 */
  const markSettingsReady = useCallback(() => setSettingsRendered(true), []);
  const visitedEditors = useRef(new Set());
  const lastSingleMode = useRef('edit');
  // 网页分屏：右侧直接展示链接，不依赖 Markdown 预览的就绪状态。
  const webSplitUrl = useEditorStore((state) => state.webSplitUrl);
  const webSplitRevision = useEditorStore((state) => state.webSplitRevision);
  const isWebSplit = Boolean(webSplitUrl) && !isSettings && !isSettingsSplit && !activeTabMeta?.tour;
  // Markdown 分栏预览准备好之前，当前编辑区保持全宽。
  const isSplit =
    isSettingsSplit || isWebSplit || (splitRequested && (!isMarkdown || markdownPreviewReady));
  const showMilkdown =
    isMarkdown &&
    (viewMode === 'preview' ||
      (splitRequested && !isSplit && lastSingleMode.current === 'preview'));
  /** 报告 Markdown 预览就绪。 */
  const markMarkdownPreviewReady = useCallback(() => {
    setMarkdownPreviewReady(true);
    setMarkdownPreviewTab(activeTabId);
  }, [activeTabId]);
  /** 报告 HTML 预览就绪。 */
  const markHtmlPreviewReady = useCallback(() => setHtmlPreviewTab(activeTabId), [activeTabId]);
  /** 报告媒体内容就绪。 */
  const markMediaPreviewReady = useCallback(() => setMediaPreviewTab(activeTabId), [activeTabId]);
  /** 报告插件视图就绪。 */
  const markCustomPreviewReady = useCallback(() => setCustomPreviewTab(activeTabId), [activeTabId]);
  /** 报告正文编辑器就绪。 */
  const markEditorReady = useCallback((id) => {
    setReadyEditors((previous) => (previous.has(id) ? previous : new Set(previous).add(id)));
  }, []);
  /** 连接当前预览实例。 */
  const attachPreview = useCallback((handle) => {
    setPreviewSyncHandle(handle);
    if (!handle) setMarkdownPreviewReady(false);
  }, []);
  useLayoutEffect(() => {
    // 同一标签短暂切回源码时保留分栏视口。离开标签后释放隐藏预览，避免它继续解析其他文件。
    if (splitRequested && isMarkdown) setSplitPreviewTab(activeTabId);
    else setSplitPreviewTab((id) => id === activeTabId ? id : null);
    if (viewMode !== 'split') lastSingleMode.current = viewMode;
  }, [activeTabId, isMarkdown, splitRequested, viewMode]);
  useLayoutEffect(() => {
    if (isHtml && viewMode !== 'edit') setHtmlPreviewMounted(true);
    if (!isHtml) setHtmlPreviewMounted(false);
  }, [isHtml, viewMode]);

  // 图例的展开状态仅对当前文档生效，切换标签时收起。
  useEffect(() => {
    setNoteLegendOpen(false);
  }, [activeTabId, setNoteLegendOpen]);

  useEffect(() => {
    if (!hasNoteDye) setNoteLegendOpen(false);
  }, [hasNoteDye, setNoteLegendOpen]);
  /** 将树编辑结果写回源码。 */
  const handleTreeSourceChange = useCallback((content) => {
    const editor = monacoRef.current?.getEditor?.();
    const model = editor?.getModel();
    if (!model) return false;
    editor.pushUndoStop();
    editor.executeEdits('tree-editor', [{ range: model.getFullModelRange(), text: content }]);
    editor.pushUndoStop();
    return true;
  }, []);
  /** 切换预览折叠状态。 */
  const togglePreviewFold = useCallback(
    (line) => toggleMonacoSection(splitEditor, line),
    [splitEditor],
  );

  /**
   * 响应浮动工具栏插入动作，优先走编辑器原生能力，失败时回退到通用插入。
   *
   * @param {object} action 工具栏发出的插入或包裹动作描述。
   */
  const handleToolbarInsert = useCallback(
    (action) => {
      applyMarkdownToolbarAction(showMilkdown ? milkdownRef.current : monacoRef.current, action);
    },
    [showMilkdown],
  );

  /** 读取当前选区的颜色。 */
  const getActiveToolbarColor = useCallback(
    () => (showMilkdown ? milkdownRef.current : monacoRef.current)?.getActiveTextColor?.() ?? null,
    [showMilkdown],
  );

  // 分栏分隔条统一使用 Pointer Events，让桌面鼠标拖拽与移动端触摸拖拽
  // 共用同一套实现。`setPointerCapture` 对触摸场景尤其关键，否则手指离开
  // 分隔条命中区域后，Android Chrome 往往会停止派发 `pointermove`。
  //
  // 移动端纵向布局时，编辑区与预览区上下堆叠，因此要改为使用 `clientY`
  // 与容器高度计算比例，而不是桌面横向布局下的 `clientX` 与宽度。
  /**
   * 启动分栏分隔条拖拽，并按布局方向实时更新编辑区与预览区占比。
   *
   * @param {PointerEvent} e 分隔条上的指针按下事件。
   */
  const handleDividerPointerDown = useCallback(
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const workspace = containerRef.current;
      if (!workspace || stopSplitDrag.current) return;
      e.preventDefault();
      e.stopPropagation();

      const dividerEl = e.currentTarget;
      dividerEl.dataset.resizing = 'true';
      const vertical = isMobileLayout;
      const workspaceBox = workspace.getBoundingClientRect();
      const dividerBox = dividerEl.getBoundingClientRect();
      const grabOffset = vertical ? e.clientY - dividerBox.top : e.clientX - dividerBox.left;
      let frame = 0;
      let finalRatio = useEditorStore.getState().splitRatio;
      const bodyStyle = document.body.style;
      const previousCursor = bodyStyle.cursor;
      const previousUserSelect = bodyStyle.userSelect;
      bodyStyle.cursor = vertical ? 'row-resize' : 'col-resize';
      bodyStyle.userSelect = 'none';
      try {
        dividerEl.setPointerCapture(e.pointerId);
      } catch (_) {
        // 分隔条节点若已脱离文档，`setPointerCapture` 可能抛错；即便失败，
        // 拖拽仍可继续，只是手指移出原始目标后的稳定性会差一些。
      }

      /** 绘制拖动时的布局反馈。 */
      const paint = () => {
        frame = 0;
        workspace.style.setProperty('--split-ratio', `${finalRatio * 100}%`);
        dividerEl.setAttribute('aria-valuenow', Math.round(finalRatio * 100));
      };
      /** 跟随指针调整分栏。 */
      const onPointerMove = (moveEvt) => {
        if (moveEvt.pointerId !== e.pointerId) return;
        const ratio = vertical
          ? (moveEvt.clientY - workspaceBox.top - grabOffset) / workspaceBox.height
          : (moveEvt.clientX - workspaceBox.left - grabOffset) / workspaceBox.width;
        finalRatio = Math.max(0.15, Math.min(0.85, ratio));
        if (!frame) frame = requestAnimationFrame(paint);
      };

      /** 结束分栏拖动并解除监听。 */
      const stop = (endEvt) => {
        if (endEvt && endEvt.pointerId !== e.pointerId) return;
        if (stopSplitDrag.current !== stop) return;
        stopSplitDrag.current = null;
        if (endEvt?.type === 'pointerup') onPointerMove(endEvt);
        if (frame) cancelAnimationFrame(frame);
        paint();
        delete dividerEl.dataset.resizing;
        setSplitRatio(finalRatio);
        useEditorStore.getState().setSplitRatio(finalRatio);
        bodyStyle.cursor = previousCursor;
        bodyStyle.userSelect = previousUserSelect;
        try {
          dividerEl.releasePointerCapture(e.pointerId);
        } catch (_) {
          // 浏览器可能已在 `pointerup` 时自动释放捕获，这里直接忽略即可。
        }
        dividerEl.removeEventListener('pointermove', onPointerMove);
        dividerEl.removeEventListener('pointerup', stop);
        dividerEl.removeEventListener('pointercancel', stop);
        dividerEl.removeEventListener('lostpointercapture', stop);
      };

      dividerEl.addEventListener('pointermove', onPointerMove);
      dividerEl.addEventListener('pointerup', stop);
      dividerEl.addEventListener('pointercancel', stop);
      dividerEl.addEventListener('lostpointercapture', stop);
      stopSplitDrag.current = stop;
    },
    [isMobileLayout],
  );
  useLayoutEffect(
    () => () => {
      stopSplitDrag.current?.();
    },
    [isSplit, isMobileLayout],
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    const surface = surfaceRef.current;
    if (!container || !surface) return undefined;

    /** 同步排版偏好。 */
    const applyTypography = (update) => {
      Object.entries(update).forEach(([key, value]) => {
        setConfig(key, value);
      });
    };

    // 鼠标滚轮与触控板捏合同属滚轮通道处理。浏览器会把触控板捏合翻译成
    // `ctrlKey=true` 且 `deltaY` 很小的连续事件，因此要做阈值累积，避免
    // 缩放过程抖动或一次手势跳太多档。
    let wheelAccumulator = 0;
    let wheelResetTimer = null;

    /** 处理工作区滚轮缩放。 */
    const handleWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      if (!container.contains(event.target)) return;

      event.preventDefault();
      event.stopPropagation();

      wheelAccumulator += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      if (wheelResetTimer) clearTimeout(wheelResetTimer);
      wheelResetTimer = setTimeout(() => {
        wheelAccumulator = 0;
        wheelResetTimer = null;
      }, WHEEL_ZOOM_RESET_MS);

      if (Math.abs(wheelAccumulator) < WHEEL_ZOOM_THRESHOLD) return;

      const step = wheelAccumulator > 0 ? -1 : 1;
      const zoomTarget = resolveZoomTarget(event.target, { viewMode, isMarkdown: hasPreview });
      wheelAccumulator = 0;
      anchorMermaidZoom(event);
      applyTypography(getNextTypographyUpdate(zoomTarget, step));
    };

    /** 处理跳转外部的链接。 */
    const handleExternalClick = (event) => {
      if (
        event.button !== 0 ||
        !(event.ctrlKey || event.metaKey || useConfigStore.getState().openLinksInEditor)
      )
        return;
      const anchor = event.target?.closest?.('a[href]');
      if (anchor?.hasAttribute('download')) return;
      const url = externalLink(anchor?.getAttribute('href'));
      if (!url) return;
      event.preventDefault();
      event.stopPropagation();
      void openEditorLink(url).catch((error) => console.error('Unable to open link:', error));
    };

    // 触屏双指缩放单独走手势距离比例推导，避免把连续手势强行离散成滚轮步进，
    // 从而减轻移动端缩放时的跳变感。
    let pinchInitialDistance = 0;
    let pinchInitialFontSize = 0;
    let pinchLastAppliedSize = 0;
    let isPinching = false;
    let pinchZoomTarget = ZOOM_AREA_EDITOR;

    /** 计算两指间距。 */
    const getTouchDistance = (touches) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };

    /** 记录双指缩放起点。 */
    const handleTouchStart = (event) => {
      if (event.touches.length !== 2) return;
      const distance = getTouchDistance(event.touches);
      if (distance <= 0) return;

      isPinching = true;
      pinchInitialDistance = distance;
      pinchZoomTarget = resolveZoomTarget(event.target, { viewMode, isMarkdown: hasPreview });
      pinchInitialFontSize = getTypographyState(
        pinchZoomTarget === ZOOM_TARGET_BOTH ? ZOOM_AREA_EDITOR : pinchZoomTarget,
      ).currentFontSize;
      pinchLastAppliedSize = pinchInitialFontSize;
    };

    /** 按触点距离调整缩放。 */
    const handleTouchMove = (event) => {
      if (!isPinching || event.touches.length !== 2) return;
      const distance = getTouchDistance(event.touches);
      if (distance <= 0) return;

      event.preventDefault();
      event.stopPropagation();

      const scale = distance / pinchInitialDistance;
      const nextSize = clampFontSize(Math.round(pinchInitialFontSize * scale));
      if (nextSize === pinchLastAppliedSize) return;

      pinchLastAppliedSize = nextSize;
      applyTypography(buildTypographyUpdate(pinchZoomTarget, nextSize));
    };

    /** 结束触控缩放。 */
    const handleTouchEnd = (event) => {
      if (event.touches.length < 2) {
        isPinching = false;
      }
    };

    surface.addEventListener('wheel', handleWheel, { passive: false, capture: true });
    container.addEventListener('click', handleExternalClick, true);
    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      if (wheelResetTimer) clearTimeout(wheelResetTimer);
      surface.removeEventListener('wheel', handleWheel, { capture: true });
      container.removeEventListener('click', handleExternalClick, true);
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [activeTabId, hasPreview, setConfig, viewMode]);

  useEffect(() => {
    if (!isMarkdown || !splitEditor) return;
    return bindMarkdownFolding(splitEditor, setFoldedRanges);
  }, [isMarkdown, splitEditor]);

  useLayoutEffect(() => {
    const preview = previewSyncHandle?.getScrollContainer();
    if (!isSplit || !isMarkdown || !splitEditor || !preview) return;
    return bindMarkdownScroll(splitEditor, preview);
  }, [activeTabId, isMarkdown, isSplit, previewSyncHandle, splitEditor]);
  const showHistoryDiff = Boolean(historyDiff && historyDiff.tabId === activeTabId);
  const missingComparison = activeTabMeta?.builtin === 'diff' && !showHistoryDiff;
  const showWorkspace =
    !showHistoryDiff &&
    !missingComparison &&
    !isSettings &&
    (isWebSplit || (activeTabMeta && !isPluginDocs));
  useEffect(() => {
    if (missingComparison)
      reportRuntimeLog({
        message: 'No comparison record for the active tab',
        detail: activeTabId,
        announce: false,
      });
  }, [activeTabId, missingComparison]);
  const showMonaco = Boolean(
    showWorkspace &&
    activeTabMeta &&
    !activeTabMeta.image &&
    !isWebPage &&
    !isPluginDocs &&
    !showMilkdown &&
    (viewMode !== 'preview' || !hasPreview),
  );
  const showEditablePreview = Boolean(
    showWorkspace && (showMilkdown || (viewMode === 'preview' && isTree)),
  );
  const showHtmlPreview = Boolean(
    showWorkspace &&
    isHtml &&
    viewMode !== 'edit' &&
    !(isWebSplit && viewMode === 'split') &&
    !isSettingsSplit,
  );
  const showSplitTree = Boolean(showWorkspace && splitRequested && isTree && !isWebSplit);
  const showCustomPreview = Boolean(
    showWorkspace &&
    isCustomEditor &&
    viewMode === 'preview' &&
    !isWebSplit &&
    !isSettingsSplit,
  );
  const showSplitCustomEditor = Boolean(
    showWorkspace && splitRequested && isCustomEditor && !isWebSplit,
  );
  const showMediaPreview = Boolean(showWorkspace && (
    activeTabMeta?.image || (isSvg && viewMode !== 'edit' && !isSettingsSplit &&
      !(isWebSplit && viewMode === 'split'))
  ));
  const activeToolbarColor = showMilkdown
    ? milkdownTextColor
    : showMonaco
      ? monacoTextColor
      : null;
  const [monacoMounted, setMonacoMounted] = useState(false);
  useLayoutEffect(() => {
    if (showMonaco) setMonacoMounted(true);
  }, [showMonaco]);

  // 访问顺序与标签栏顺序分离。已淘汰的文档再次激活时从缓冲和视图快照恢复。
  const retainedEditors = useMemo(() => {
    return recentPreviewEditors(
      viewMode === 'preview' ? visitedEditors.current : [],
      tabs,
      showEditablePreview ? activeTabId : null,
    );
  }, [activeTabId, showEditablePreview, tabs, viewMode]);
  const editableTabs = useMemo(() => tabs.filter((tab) => retainedEditors.has(tab.id)), [tabs, retainedEditors]);
  useLayoutEffect(() => {
    const retained = retainedEditors;
    const dropped = [...visitedEditors.current].filter(
      (id) => !retained.has(id) && (!showSplitTree || id !== activeTabId),
    );
    visitedEditors.current = retained;
    if (dropped.length) {
      setReadyEditors((previous) => {
        const next = new Set(previous);
        for (const id of dropped) next.delete(id);
        return next;
      });
    }
  }, [activeTabId, retainedEditors, showSplitTree]);

  /** 取消尚未完成的页面过渡。 */
  const stopWorkspaceTransition = useCallback((preserveUpdate = false) => {
    const pending = workspaceTransition.current;
    if (!pending) return;
    if (preserveUpdate) pending.skip = true;
    else workspaceTransition.current = null;
    clearTimeout(pending.timer);
    pending.resolve?.();
    pending.resolve = null;
    pending.transition?.skipTransition();
  }, []);
  useLayoutEffect(() => stopWorkspaceTransition, [stopWorkspaceTransition]);
  const previousTab = useRef(activeTabId);
  useLayoutEffect(() => {
    if (previousTab.current === activeTabId) return;
    previousTab.current = activeTabId;
    // 已有快照时由新旧画面交叉淡化。直接打开文件或不支持局部快照时只淡入一次。
    if (workspaceTransition.current?.id === activeTabId) return;
    stopWorkspaceTransition();
    if (!activeTabId || showHistoryDiff || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const animation = surfaceRef.current?.animate?.(
      [{ opacity: 0.38 }, { opacity: 1 }],
      { id: 'tab-enter', duration: 165, easing: 'ease-out' },
    );
    return () => animation?.cancel();
  }, [activeTabId, showHistoryDiff, stopWorkspaceTransition]);
  useLayoutEffect(() => {
    if (showHistoryDiff) stopWorkspaceTransition();
  }, [showHistoryDiff, stopWorkspaceTransition]);
  useLayoutEffect(() => {
    // 窗口尺寸变化时立即移除旧尺寸的快照，避免遮挡调整后的编辑区。
    /** 尺寸改变时重排工作区。 */
    const onResize = () => stopWorkspaceTransition(true);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [stopWorkspaceTransition]);

  /** 对工作区切换应用过渡动画。 */
  const transitionWorkspace = useCallback(
    (update) => {
      stopWorkspaceTransition();
      if (!useEditorStore.getState().activeTabId) return update();
      const pending = {};
      workspaceTransition.current = pending;
      pending.transition = startContentTransition(surfaceRef.current, (animated) => {
        if (workspaceTransition.current !== pending) return;
        if (!animated || pending.skip) {
          workspaceTransition.current = null;
          update();
          return;
        }
        return new Promise((resolve) => {
          pending.resolve = resolve;
          const previousTab = useEditorStore.getState().activeTabId;
          flushSync(() => {
            if (!update()) {
              clearTimeout(pending.timer);
              pending.resolve = null;
              pending.transition?.skipTransition();
              resolve();
              return;
            }
            const state = useEditorStore.getState();
            const id = state.activeTabId;
            Object.assign(pending, { id, mode: getEditorViewMode(state) });
            pending.timer = setTimeout(
              stopWorkspaceTransition,
              id === previousTab ? MAX_WORKSPACE_SNAPSHOT_MS : MAX_TAB_SNAPSHOT_MS,
            );
            if (id !== previousTab) setHtmlPreviewTab(null);
          });
        });
      });
      void pending.transition?.finished
        .finally(() => {
          clearTimeout(pending.timer);
          if (workspaceTransition.current === pending) workspaceTransition.current = null;
        })
        .catch(() => {});
    },
    [stopWorkspaceTransition],
  );
  useLayoutEffect(() => registerEditorPaneTransition(transitionWorkspace), [transitionWorkspace]);

  const workspaceReady =
    (!showMonaco || Boolean(splitEditor?.getModel())) &&
    (!(showEditablePreview || showSplitTree) || readyEditors.has(activeTabId)) &&
    (!showHtmlPreview || htmlPreviewTab === activeTabId) &&
    (!showMediaPreview || mediaPreviewTab === activeTabId) &&
    (!(showCustomPreview || showSplitCustomEditor) || customPreviewTab === activeTabId) &&
    (!showWorkspace || !splitRequested || !isMarkdown || isWebSplit ||
      (isSplit && markdownPreviewTab === activeTabId));
  const monacoStartup = useRef(null);
  const startupReported = useRef(false);
  useLayoutEffect(() => {
    if (startupReported.current || !showMonaco || !splitEditor?.getModel()) return;
    monacoStartup.current = prepareMonacoViewport(splitEditor);
  }, [activeTabId, showMonaco, splitEditor]);
  useLayoutEffect(() => {
    const pending = workspaceTransition.current;
    if (!pending?.resolve) return;
    if (activeTabId !== pending.id || viewMode !== pending.mode || workspaceReady) {
      clearTimeout(pending.timer);
      pending.resolve();
      pending.resolve = null;
    }
  }, [activeTabId, viewMode, workspaceReady]);

  useLayoutEffect(() => {
    if (activeTabMeta?.tour && workspaceReady) onTourReady?.();
  }, [activeTabMeta?.tour, workspaceReady, onTourReady]);

  useEffect(() => {
    if (startupReported.current || !onStartupReady || !workspaceReady ||
        ((isSettings || isSettingsSplit) && !settingsRendered)) {
      return undefined;
    }
    let cancelled = false;
    const pending = showMonaco ? monacoStartup.current : null;
    void Promise.resolve(pending).then(() => {
      if (!cancelled) {
        startupReported.current = true;
        onStartupReady();
      }
    });
    return () => { cancelled = true; };
  }, [
    activeTabId, isSettings, isSettingsSplit, onStartupReady, settingsRendered,
    showMonaco, splitEditor, workspaceReady,
  ]);

  // 标签栏重排时保持 iframe 的 DOM 顺序，避免网页重新加载并丢失输入内容。
  const mountedWebTabs = new Set(visitedWebTabs.current);
  if (isWebPage) mountedWebTabs.add(activeTabId);

  return (
    <main
      ref={surfaceRef}
      className={`editor-content content-transition ${isMobileLayout ? 'editor-content--mobile' : ''}`}
    >
      {historyDiff && (
        <div className="editor-content__history-diff" hidden={!showHistoryDiff}>
          <ComparisonRenderer
            key={historyDiff.tabId}
            comparison={historyDiff}
            active={showHistoryDiff}
            onResolveRecovery={onResolveRecovery}
          />
        </div>
      )}
      {missingComparison && (
        <RendererLoadError
          message="history.openFailed"
          action="history.closeDiff"
          onAction={() => useEditorStore.getState().closeTabs([activeTabId])}
        />
      )}
      {!showHistoryDiff &&
        !missingComparison &&
        !showWorkspace &&
        (isSettings ? (
          <Suspense fallback={<PreviewFallback />}>
            <SettingsPage />
            <RendererReady onReady={markSettingsReady} />
          </Suspense>
        ) : isPluginDocs ? (
          <PluginDocsPage title={activeTabMeta.name} />
        ) : (
          <div className="editor-content__welcome">
            <WelcomeScreen />
          </div>
        ))}
      {showWorkspace && <PluginSlot position="editor.top" />}
      <div
        className={`editor-content__workspace${isSplit ? ' editor-content__workspace--split' : ''}`}
        ref={containerRef}
        hidden={!showWorkspace}
        {...layout.variable('--split-ratio', isSplit ? splitRatio * 100 + '%' : undefined)}
      >
        {showWorkspace && <PluginSlot position="editor.drawer"/>}
        {Array.from(mountedWebTabs, (id) => webTabs.get(id))
          .filter(Boolean)
          .map((tab) => (
            <WebPageView
              key={tab.id}
              active={tab.id === activeTabId && !showHistoryDiff}
              className="editor-content__primary-surface"
              url={tab.url}
              initialLocation={tab.webLocation}
              moveLabel={t('web.splitOpen')}
              onMove={(url) => useEditorStore.getState().openWebSplit(url)}
              onNavigate={(url) =>
                useEditorStore.getState().openWebTab(url, { replaceTabId: tab.id })
              }
              onPage={(url, icons) => useEditorStore.getState().setWebTabPage(tab.id, url, icons)}
            />
          ))}
        {(showMonaco || monacoMounted) && (
          <div
            className="editor-content__monaco-surface editor-content__primary-surface editor-scroll-frame"
            hidden={!showMonaco}
          >
            <MonacoEditor
              tabId={showMonaco ? activeTabId : null}
              ref={monacoRef}
              className={`editor-content__editor${isSplit ? ' editor-content__editor--half' : ''}`}
              onEditorReady={setSplitEditor}
              onOpenFile={openFileFromPath}
              onActiveTextColorChange={setMonacoTextColor}
              onAutoSave={triggerAutoSave}
              appHotkeyHandlers={appHotkeyHandlers}
            />
            {showMonaco && <ScrollEdgeShadows editor={splitEditor} />}
          </div>
        )}
        {editableTabs.map((tab) => {
          const active = showEditablePreview && tab.id === activeTabId;
          const tree = tab.ext?.toLowerCase() === 'mgtree';
          return (
            <div
              key={tab.id}
              className="editor-content__editable-preview editor-content__primary-surface editor-scroll-frame"
              data-inactive={!active || undefined}
              inert={!active ? '' : undefined}
            >
              <RendererErrorBoundary
                fallback={<RendererLoadError onReady={() => markEditorReady(tab.id)} />}
              >
                <Suspense fallback={<PreviewFallback />}>
                  {tree ? (
                    <>
                      <TreeEditor
                        tabId={tab.id}
                        className="editor-content__preview"
                        onAutoSave={triggerAutoSave}
                      />
                      <RendererReady tabId={tab.id} onReady={markEditorReady} />
                    </>
                  ) : (
                    <MilkdownEditor
                      ref={active ? milkdownRef : null}
                      tabId={tab.id}
                      active={active}
                      className="editor-content__preview editor-content__editor--milkdown"
                      onAutoSave={triggerAutoSave}
                      onReady={markEditorReady}
                      onActiveTextColorChange={setMilkdownTextColor}
                    />
                  )}
                </Suspense>
              </RendererErrorBoundary>
              {active && !tree && <ScrollEdgeShadows selector=".md-preview--milkdown" />}
            </div>
          );
        })}
        {showWorkspace && (
          <>
            {!activeTabMeta && (
              <div className="editor-content__welcome editor-content__primary-surface">
                <WelcomeScreen />
              </div>
            )}
            {isPluginDocs && <PluginDocsPage title={activeTabMeta.name} />}
            {showCustomPreview && activeCustomEditor && (
              <div className="editor-content__html-surface editor-content__primary-surface">
                <RendererErrorBoundary key={`${activeTabId}:${activeCustomEditor.id}`}
                  fallback={<RendererLoadError onReady={markCustomPreviewReady} />}>
                  <Suspense fallback={<PreviewFallback />}>
                    <PluginCustomEditorView
                      tab={activeTabMeta}
                      customEditor={activeCustomEditor}
                      className="editor-content__preview"
                      onReady={markCustomPreviewReady}
                    />
                  </Suspense>
                </RendererErrorBoundary>
              </div>
            )}
            {showMediaPreview && (
              <div className={isSvg && isSplit && !isWebSplit
                ? 'editor-content__html-surface editor-content__html-surface--half'
                : 'editor-content__html-surface editor-content__primary-surface'}>
                <RendererErrorBoundary key={activeTabId}
                  fallback={<RendererLoadError onReady={markMediaPreviewReady} />}>
                  <Suspense fallback={<PreviewFallback />}>
                    <MediaFilePreview tab={activeTabMeta} onReady={markMediaPreviewReady} />
                  </Suspense>
                </RendererErrorBoundary>
              </div>
            )}
            {isHtml && (viewMode !== 'edit' || htmlPreviewMounted) && (
              <div
                className={`editor-content__html-surface${isSplit && !isWebSplit ? ' editor-content__html-surface--half' : ''}`}
                hidden={viewMode === 'edit' || (isWebSplit && viewMode === 'split')}
              >
                <RendererErrorBoundary
                  key={activeTabId}
                  fallback={<RendererLoadError onReady={markHtmlPreviewReady} />}
                >
                  <Suspense fallback={<PreviewFallback />}>
                    <HtmlFilePreview onReady={markHtmlPreviewReady} />
                  </Suspense>
                </RendererErrorBoundary>
              </div>
            )}
            {!isWebSplit && (splitRequested || (splitPreviewTab === activeTabId && isMarkdown)) && (
              <div className="editor-content__split-surfaces" hidden={!isSplit}>
                <Tooltip title={t('editor.splitDivider')} placement="top" mouseEnterDelay={0.5}>
                  <div
                    className="editor-content__split-divider"
                    role="separator"
                    tabIndex={0}
                    aria-label={t('editor.splitDivider')}
                    aria-orientation={isMobileLayout ? 'horizontal' : 'vertical'}
                    aria-valuemin={15}
                    aria-valuemax={85}
                    aria-valuenow={Math.round(splitRatio * 100)}
                    onKeyDown={(event) => {
                      const decrease = isMobileLayout ? 'ArrowUp' : 'ArrowLeft';
                      const increase = isMobileLayout ? 'ArrowDown' : 'ArrowRight';
                      if (![decrease, increase, 'Home', 'End'].includes(event.key)) return;
                      event.preventDefault();
                      const value = Math.max(
                        0.15,
                        Math.min(
                          0.85,
                          event.key === 'Home'
                            ? 0.15
                            : event.key === 'End'
                              ? 0.85
                              : splitRatio + (event.key === decrease ? -0.02 : 0.02),
                        ),
                      );
                      setSplitRatio(value);
                      useEditorStore.getState().setSplitRatio(value);
                    }}
                    onPointerDown={handleDividerPointerDown}
                  />
                </Tooltip>
                <RendererErrorBoundary
                  fallback={
                    <RendererLoadError
                      onReady={
                        isMarkdown
                          ? markMarkdownPreviewReady
                          : isTree
                            ? () => markEditorReady(activeTabId)
                            : undefined
                      }
                    />
                  }
                >
                  <Suspense fallback={<PreviewFallback />}>
                    {isHtml || isSvg ? null : isTree ? (
                      <>
                        <TreeEditor
                          key={activeTabId}
                          className="editor-content__preview editor-content__preview--half"
                          onAutoSave={triggerAutoSave}
                          onSourceChange={handleTreeSourceChange}
                        />
                        <RendererReady tabId={activeTabId} onReady={markEditorReady} />
                      </>
                    ) : isCustomEditor && activeCustomEditor ? (
                      <PluginCustomEditorView
                        key={`${activeTabId}:${activeCustomEditor.id}`}
                        tab={activeTabMeta}
                        customEditor={activeCustomEditor}
                        className="editor-content__preview editor-content__preview--half"
                        onReady={markCustomPreviewReady}
                        previewBoundsRef={containerRef}
                      />
                    ) : (
                      <div className="editor-content__preview-frame editor-content__preview--half editor-scroll-frame">
                        <MarkdownPreview
                          ref={attachPreview}
                          visible={isSplit}
                          onReady={markMarkdownPreviewReady}
                          previewBoundsRef={containerRef}
                          foldedRanges={foldedRanges}
                          onToggleFold={togglePreviewFold}
                          className="editor-content__preview"
                        />
                        {isSplit && <ScrollEdgeShadows selector=".md-preview" />}
                      </div>
                    )}
                  </Suspense>
                </RendererErrorBoundary>
              </div>
            )}
            {(isWebSplit || isSettingsSplit) && (
              <div className="editor-content__split-surfaces">
                <div
                  className="editor-content__split-divider"
                  role="separator"
                  tabIndex={0}
                  aria-label={t('editor.splitDivider')}
                  aria-orientation={isMobileLayout ? 'horizontal' : 'vertical'}
                  aria-valuemin={15}
                  aria-valuemax={85}
                  aria-valuenow={Math.round(splitRatio * 100)}
                  onKeyDown={(event) => {
                    const decrease = isMobileLayout ? 'ArrowUp' : 'ArrowLeft';
                    const increase = isMobileLayout ? 'ArrowDown' : 'ArrowRight';
                    if (![decrease, increase, 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const value = Math.max(
                      0.15,
                      Math.min(
                        0.85,
                        event.key === 'Home'
                          ? 0.15
                          : event.key === 'End'
                            ? 0.85
                            : splitRatio + (event.key === decrease ? -0.02 : 0.02),
                      ),
                    );
                    setSplitRatio(value);
                    useEditorStore.getState().setSplitRatio(value);
                  }}
                  onPointerDown={handleDividerPointerDown}
                />
                {isSettingsSplit ? (
                  <div className="editor-content__preview editor-content__preview--half editor-content__settings-split">
                    <Suspense fallback={<PreviewFallback />}>
                      <SettingsPage side />
                      <RendererReady onReady={markSettingsReady} />
                    </Suspense>
                  </div>
                ) : (
                  <WebPageView
                    className="editor-content__preview editor-content__preview--half"
                    url={webSplitUrl}
                    requestKey={webSplitRevision}
                    onPage={(url) => useEditorStore.getState().setWebSplitPage(webSplitRevision, url)}
                    moveLabel={t('web.newTab')}
                    onMove={(url) => useEditorStore.getState().openWebTab(url, { fromSplit: true })}
                    onNavigate={(url) => useEditorStore.getState().openWebSplit(url)}
                    onClose={() => useEditorStore.getState().closeWebSplit()}
                  />
                )}
              </div>
            )}
            <FloatingRunButton />
          </>
        )}
      </div>

      {showWorkspace && <PluginSlot position="editor.bottom" />}
      {/* 浮动工具栏放在工作区外层，避免被内部 `overflow: hidden` 裁切。 */}
      {hasNoteDye && isMarkdown && !showHistoryDiff && (
        <NoteLegendBar key={activeTabId} open={noteLegendOpen} />
      )}
      {!showHistoryDiff && isMarkdown && (
        <FloatingToolbar
          key={activeTabMeta?.tour ? 'tour-toolbar-' + activeTabId : 'workspace'}
          demonstration={!!activeTabMeta?.tour}
          onInsert={handleToolbarInsert}
          getActiveColor={getActiveToolbarColor}
          activeColor={activeToolbarColor}
        />
      )}
      {snapshotPayload && snapshotBelongsToTab && <SnapshotOverlay />}
    </main>
  );
}

export default EditorContent;
