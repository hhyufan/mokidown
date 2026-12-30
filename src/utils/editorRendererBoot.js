import { createElement, forwardRef, lazy, useRef } from 'react';
import { importWithRetry } from './lazyWithRetry';
import { preloadMonacoEditor } from './monacoRuntimeBoot';
import { getFileLanguage } from './fileLanguage';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';

let milkdownRequest;
let loadedMilkdown;
let historyRequest;
const HISTORY_MODULE_TIMEOUT_MS = 15000;

/** 按路径后缀识别 Markdown 和 MDX，忽略后缀大小写。 */
export const isMarkdownPath = (path) =>
  typeof path === 'string' && /\.(?:md|markdown|mdx)$/i.test(path);

/** 排除内置页和图片后，综合路径、显示名与扩展名识别 Markdown，兼容恢复时名称缺少后缀的标签。 */
export const isMarkdownTab = (tab) => Boolean(
  tab && !tab.builtin && !tab.image &&
  (isMarkdownPath(tab.path) || isMarkdownPath(tab.name) || /^(?:md|markdown|mdx)$/i.test(tab.ext)),
);

/** 按需载入 Markdown 渲染器。 */
const loadMarkdownPreview = () => importWithRetry(() => import('../components/editor/MarkdownPreview'));
/** 按需载入树形文档编辑器。 */
const loadTreeEditor = () => importWithRetry(() => import('../components/editor/TreeEditor'));
/** 为 HTML 文件准备页面预览组件。 */
const loadHtmlPreview = () => importWithRetry(() => import('../components/editor/HtmlFilePreview'));
/** 在打开媒体文件时载入对应预览组件。 */
const loadMediaPreview = () => importWithRetry(() => import('../components/editor/MediaFilePreview'));
/** 按需获取插件提供的文档视图宿主。 */
const loadPluginCustomEditor = () => importWithRetry(() => import('../components/editor/PluginCustomEditorView'));
/** 在进入设置时加载设置页组件。 */
const loadSettingsPage = () => importWithRetry(() => import('../components/overlays/SettingsModal'));

export const MarkdownPreview = lazy(loadMarkdownPreview);
export const TreeEditor = lazy(loadTreeEditor);
export const HtmlFilePreview = lazy(loadHtmlPreview);
export const MediaFilePreview = lazy(loadMediaPreview);
export const PluginCustomEditorView = lazy(loadPluginCustomEditor);
export const SettingsPage = lazy(loadSettingsPage);

/**
 * 按活动标签及视图模式预载首屏组件。设置页和媒体页独立加载，
 * 分栏并行准备源码与预览，缺少专用预览的文件回退到 Monaco。
 */
export function prepareWorkspaceRenderer(tab, mode, settingsActive, activeRead) {
  if (settingsActive) return loadSettingsPage();
  if (!tab) return Promise.resolve();
  if (tab.image) return loadMediaPreview();
  const markdown = isMarkdownTab(tab);
  const tree = tab.ext?.toLowerCase() === 'mgtree';
  const html = /^(html?|xhtml)$/i.test(tab.ext || '');
  const svg = /^svg$/i.test(tab.ext || '');
  const customEditor = Boolean(findCustomEditorForTab(tab, usePluginContributions.getState().customEditors));
  const loads = [];
  if (mode !== 'preview' || !(markdown || tree || html || svg || customEditor)) {
    loads.push(preloadMonacoEditor(getFileLanguage(tab.name), activeRead));
  }
  if (markdown && mode === 'preview') loads.push(loadMilkdownEditor());
  if (markdown && mode === 'split') loads.push(loadMarkdownPreview());
  if (tree && mode !== 'edit') loads.push(loadTreeEditor());
  if (html && mode !== 'edit') loads.push(loadHtmlPreview());
  if (svg && mode !== 'edit') loads.push(loadMediaPreview());
  if (customEditor && mode !== 'edit') loads.push(loadPluginCustomEditor());
  return Promise.all(loads);
}

/** 共享 Milkdown 的模块请求。失败后重置请求和惰性组件，避免后续挂载复用失败结果。 */
export function loadMilkdownEditor() {
  milkdownRequest ??= importWithRetry(() => import('../components/editor/MilkdownMarkdownEditor'))
    .then((module) => {
      loadedMilkdown = module.default;
      return module;
    })
    .catch((error) => {
      milkdownRequest = undefined;
      PendingMilkdownEditor = lazy(loadMilkdownEditor);
      throw error;
    });
  return milkdownRequest;
}

let PendingMilkdownEditor = lazy(loadMilkdownEditor);

/** 优先复用已加载的 Milkdown 编辑器，首次按需加载时由外层 Suspense 提供占位。 */
export const MilkdownEditor = forwardRef(function MilkdownEditor(props, ref) {
  // 每个已挂载文档沿用首次选定的组件类型，避免预载完成后重新挂载编辑器。
  const Editor = useRef(loadedMilkdown ?? PendingMilkdownEditor).current;
  return createElement(Editor, { ...props, ref });
});

/** 预载历史对比模块并共享请求。超过 15 秒仍未完成或导入失败时，清除缓存以便重试。 */
export function loadHistoryDiffView() {
  if (historyRequest) return historyRequest;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Timed out loading the comparison module')),
      HISTORY_MODULE_TIMEOUT_MS,
    );
  });
  historyRequest = Promise.race([
    importWithRetry(() => import('../components/history/HistoryDiffView')),
    deadline,
  ])
    .finally(() => clearTimeout(timer))
    .catch((error) => {
      historyRequest = undefined;
      throw error;
    });
  return historyRequest;
}

/** 在后台预热历史视图与对应编辑器，渲染对比用 Milkdown，源码对比用 Monaco。 */
export function prepareComparisonRenderer(rendered) {
  void loadHistoryDiffView().catch(() => {});
  void (rendered ? loadMilkdownEditor() : preloadMonacoEditor()).catch(() => {});
}
