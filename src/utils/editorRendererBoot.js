import { createElement, forwardRef, lazy, useRef } from 'react';
import { importWithRetry } from './lazyWithRetry';
import { preloadMonacoEditor } from './monacoRuntimeBoot';
import { getFileLanguage } from './fileLanguage';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';

let milkdownRequest;
let loadedMilkdown;
let historyRequest;
const HISTORY_MODULE_TIMEOUT_MS = 15000;

export const isMarkdownPath = (path) =>
  typeof path === 'string' && /\.(?:md|markdown|mdx)$/i.test(path);

// A restored tab or a virtual document may have a display name without a suffix.
export const isMarkdownTab = (tab) => Boolean(
  tab && !tab.builtin && !tab.image &&
  (isMarkdownPath(tab.path) || isMarkdownPath(tab.name) || /^(?:md|markdown|mdx)$/i.test(tab.ext)),
);

const loadMarkdownPreview = () => importWithRetry(() => import('../components/editor/MarkdownPreview'));
const loadTreeEditor = () => importWithRetry(() => import('../components/editor/TreeEditor'));
const loadHtmlPreview = () => importWithRetry(() => import('../components/editor/HtmlFilePreview'));
const loadMediaPreview = () => importWithRetry(() => import('../components/editor/MediaFilePreview'));
const loadPluginCustomEditor = () => importWithRetry(() => import('../components/editor/PluginCustomEditorView'));
const loadSettingsPage = () => importWithRetry(() => import('../components/overlays/SettingsModal'));

export const MarkdownPreview = lazy(loadMarkdownPreview);
export const TreeEditor = lazy(loadTreeEditor);
export const HtmlFilePreview = lazy(loadHtmlPreview);
export const MediaFilePreview = lazy(loadMediaPreview);
export const PluginCustomEditorView = lazy(loadPluginCustomEditor);
export const SettingsPage = lazy(loadSettingsPage);

export function prepareWorkspaceRenderer(tab, mode, settingsActive) {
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
    loads.push(preloadMonacoEditor(getFileLanguage(tab.name)));
  }
  if (markdown && mode === 'preview') loads.push(loadMilkdownEditor());
  if (markdown && mode === 'split') loads.push(loadMarkdownPreview());
  if (tree && mode !== 'edit') loads.push(loadTreeEditor());
  if (html && mode !== 'edit') loads.push(loadHtmlPreview());
  if (svg && mode !== 'edit') loads.push(loadMediaPreview());
  if (customEditor && mode !== 'edit') loads.push(loadPluginCustomEditor());
  return Promise.all(loads);
}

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

export const MilkdownEditor = forwardRef(function MilkdownEditor(props, ref) {
  // Keep the resolved component type stable for each mounted document.
  const Editor = useRef(loadedMilkdown ?? PendingMilkdownEditor).current;
  return createElement(Editor, { ...props, ref });
});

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

export function prepareComparisonRenderer(rendered) {
  void loadHistoryDiffView().catch(() => {});
  void (rendered ? loadMilkdownEditor() : preloadMonacoEditor()).catch(() => {});
}
