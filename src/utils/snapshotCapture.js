import i18n from '@/i18n';
import useConfigStore from '@store/useConfigStore';
import useEditorStore from '@store/useEditorStore';
import useNotificationStore from '@store/useNotificationStore';
import useSnapshotStore from '@store/useSnapshotStore';
import useThemeStore from '@store/useThemeStore';
import { getBackgroundTransparency, readBackgroundImage } from '@utils/backgroundImage';
import {
  getDefaultBackgroundUrl,
  hasWorkspaceBackground,
  selectBackgroundTransparency,
} from '@utils/workspaceBackground';
import { getBuffer } from '@utils/editorBuffer';
import { getFileLanguage } from '@utils/fileLanguage';
import { sourceModelRange, sourceModelValue } from '@/components/editor/monacoBase64Projection';
import { selectedMarkdownHtml, selectedRange, selectionElement } from '@utils/markdownSelection';

const sources = new Map();

/**
 * 注册当前可见编辑器的截图采集回调，避免快捷键路径反向静态依赖 Monaco / Milkdown。
 */
export function registerSnapshotSource(kind, getter) {
  sources.set(kind, getter);
  return () => {
    if (sources.get(kind) === getter) sources.delete(kind);
  };
}

/** 从 Monaco 读取完整源文，选区非空时仅取选区并保留原始行号。未挂载模型时返回 null。 */
export function readMonacoSnapshot(editor, tab) {
  const model = editor?.getModel();
  if (!model) return null;
  const selection = editor.getSelection();
  const hasSelection = Boolean(selection && !selection.isEmpty());
  const content = hasSelection ? sourceModelRange(model, selection) : sourceModelValue(model);
  return {
    ...markdownPayload(tab, content, hasSelection),
    mode: 'code',
    language: model.getLanguageId() || 'plaintext',
    startLine: hasSelection ? selection.startLineNumber : 1,
  };
}

/**
 * 去掉多行代码块的公共前导缩进，保留相对缩进层级。
 */
export function trimCommonIndent(text, tabSize = 2) {
  const normalized = String(text || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const step = Math.max(1, Math.trunc(Number(tabSize) || 2));
  /** 将制表符按设置的缩进宽度换算成下一列位置。 */
  const nextColumn = (character, column) => column + (character === '\t' ? step - (column % step) : 1);
  let minIndent = Infinity;
  const indents = lines.map((line) => {
    const prefix = /^[ \t]*/.exec(line)[0];
    let columns = 0;
    for (const character of prefix) columns = nextColumn(character, columns);
    if (prefix.length < line.length) minIndent = Math.min(minIndent, columns);
    return prefix;
  });
  if (!Number.isFinite(minIndent) || minIndent <= 0) return normalized;
  return lines.map((line, index) => {
    const prefix = indents[index];
    let column = 0;
    let shiftedPrefix = '';
    for (const character of prefix) {
      const endColumn = nextColumn(character, column);
      const shiftedStart = Math.max(0, column - minIndent);
      const shiftedEnd = Math.max(0, endColumn - minIndent);
      if (shiftedEnd > shiftedStart) {
        // 只有平移后的制表位仍能对齐时才能保留原制表符。
        shiftedPrefix += nextColumn(character, shiftedStart) === shiftedEnd
          ? character
          : ' '.repeat(shiftedEnd - shiftedStart);
      }
      column = endColumn;
    }
    return shiftedPrefix + line.slice(prefix.length);
  }).join('\n');
}

/**
 * 生成默认导出的 PNG 文件名。
 */
export function formatSnapshotFileName(fileName) {
  const rawBase = String(fileName || '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.[^.]+$/, '');
  const base = Array.from(rawBase || '', (ch) => (ch.charCodeAt(0) < 32 ? '-' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `${base || 'mokidown'}-snapshot.png`;
}

/**
 * 从当前浏览器选区（例如分栏预览）提取截图载荷。
 */
function markdownPayload(tab, content, isSelection = false) {
  return {
    mode: 'markdown',
    content,
    language: 'markdown',
    fileName: tab?.name || '',
    documentPath: tab?.path || '',
    startLine: 1,
    isSelection,
  };
}

/** 提取代码块的语言、选区和文件信息用于截图。 */
function codePayload(code, tab, range) {
  const className = [...code.classList].find((name) => name.startsWith('language-'));
  let startLine = 1;
  if (range) {
    const prefix = code.ownerDocument.createRange();
    prefix.selectNodeContents(code);
    prefix.setEnd(range.startContainer, range.startOffset);
    startLine += (prefix.toString().match(/\n/g) || []).length;
  }
  return {
    ...markdownPayload(tab, range ? range.toString() : code.textContent, Boolean(range)),
    mode: 'code',
    language: className?.slice(9) || code.parentElement.dataset.codeLanguage || 'plaintext',
    startLine,
  };
}

/** 去除选区边界额外包含的空白行。 */
function trimEmptySelectionEdge(container, edge) {
  let child = container[edge];
  while (child) {
    if (child.nodeType === 1) {
      if (child.matches('pre, code, img, input, svg, hr, video, audio, canvas')) return;
      trimEmptySelectionEdge(child, edge);
    }
    if (child.textContent.trim() || child.querySelector?.('pre, code, img, input, svg, hr, video, audio, canvas')) return;
    child.remove();
    child = container[edge];
  }
}

/** 在截图前准备已渲染的文档块。 */
function prepareRenderedBlocks(container) {
  const document = container.ownerDocument;
  // 移除带有 break-spaces 的编辑器外壳，避免源文换行把本应并排的 HTML 元素拆开。
  for (const editor of container.querySelectorAll('.ProseMirror, .milkdown-editor, .milkdown')) {
    editor.replaceWith(...editor.childNodes);
  }
  for (const element of container.querySelectorAll('.ProseMirror-selectednode, .moki-block-selected, .selectedCell')) {
    element.classList.remove('ProseMirror-selectednode', 'moki-block-selected', 'selectedCell');
  }
  for (const block of container.querySelectorAll('.milkdown-code-block')) {
    const lines = [...block.querySelectorAll('.cm-content > .cm-line')];
    if (!lines.length) continue;
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    const language = block.dataset.language || block.querySelector('.language-button')?.textContent?.trim();
    if (language) code.className = `language-${language.toLowerCase().replace(/\s+/g, '-')}`;
    code.textContent = lines.map((line) => line.textContent).join('\n');
    pre.append(code);
    block.replaceWith(pre);
  }
  for (const formula of container.querySelectorAll('.katex-display, .katex:not(.katex-display .katex)')) {
    const latex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (!latex) continue;
    const code = document.createElement('code');
    code.className = formula.classList.contains('katex-display') ? 'language-math math-display' : 'language-math math-inline';
    code.textContent = latex;
    formula.replaceWith(code);
  }
}

/** 克隆当前选区并保留列表及布局祖先。选区完全落在同一代码块内时改用代码截图载荷。 */
export function captureRenderedSelection(root, tab, range = selectedRange(root)) {
  if (!range) return null;
  const start = selectionElement(range.startContainer);
  const code = start?.closest('pre > code');
  if (code && code.contains(range.endContainer)) return codePayload(code, tab, range);

  const container = root.ownerDocument.createElement('div');
  let fragment = range.cloneContents();
  const context = selectionElement(range.commonAncestorContainer);
  const editor = context?.closest('.ProseMirror');
  const contentRoot = editor && root.contains(editor) ? editor : root;
  // 补回选区被裁掉的格式祖先，例如有序列表与自定义 HTML 布局。
  for (let node = context; node && node !== contentRoot; node = node.parentElement) {
    const wrapper = node.cloneNode(false);
    wrapper.append(fragment);
    fragment = wrapper;
  }
  container.append(fragment);
  prepareRenderedBlocks(container);
  for (const row of container.querySelectorAll('li[data-item-type="task"]')) {
    row.dataset.taskState ||= row.dataset.checked === 'true' ? 'true' : 'false';
  }
  container.querySelectorAll([
    '[hidden]', '.md-preview__fold', '.md-preview__fold-ellipsis', '.md-preview__folded-code-summary',
    '.md-preview__html-edit', '.md-preview__html-panel', '.lang-tag', '.editor-context-menu',
    '.md-code-execution-mount', '.moki-markdown-marker', '.moki-code-dye-bridge',
    '.md-preview__selection-markers',
    '.md-preview__selection-cells',
    '.md-preview__task-checkbox',
    '.moki-code-fold', '.milkdown-code-block .language-picker',
  ].join(',')).forEach((element) => element.remove());
  trimEmptySelectionEdge(container, 'firstChild');
  trimEmptySelectionEdge(container, 'lastChild');
  const currentSelection = root.ownerDocument.getSelection();
  const content = currentSelection?.rangeCount && currentSelection.getRangeAt(0) === range
    ? currentSelection.toString()
    : container.textContent;
  if (!content.trim() && !container.querySelector('img, hr')) return null;
  return { ...markdownPayload(tab, content, true), selectionHtml: container.innerHTML };
}

/** 优先截取预览中的选区，其次取触发点所在代码块，最后使用调用方提供的完整 Markdown。 */
export function capturePreviewSelection(root, fallbackContent, tab, target) {
  const selected = captureRenderedSelection(root, tab);
  if (selected) return selected;
  const code = target?.closest('pre')?.querySelector(':scope > code');
  if (code && root?.contains(code)) return codePayload(code, tab);
  return markdownPayload(tab, fallbackContent);
}

/** 检查选区是否包含可导出的实际内容。 */
function hasSnapshotContent(payload) {
  return Boolean(payload?.content?.trim() || payload?.selectionHtml?.trim());
}

/**
 * 从当前聚焦的编辑器或活动标签采集代码 / Markdown 截图载荷。
 */
export function extractActiveEditorSnapshotPayload() {
  const editorState = useEditorStore.getState();
  const activeTab = editorState.tabs.find((tab) => tab.id === editorState.activeTabId) || null;
  if (!activeTab) return null;

  const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
  const selection = typeof window !== 'undefined' ? window.getSelection() : null;
  const selectionAnchor = selectionElement(selection?.anchorNode);

  /** 安全读取已注册的截图来源，允许失败后尝试下一项。 */
  const trySource = (kind) => {
    try {
      const result = sources.get(kind)?.();
      return hasSnapshotContent(result) ? result : null;
    } catch {
      return null;
    }
  };

  const focusedSource = activeEl?.closest('.monaco-editor, .md-preview--milkdown');
  const selectedSource = selectionAnchor?.closest('.md-preview--milkdown');
  const scopedPayload = trySource(focusedSource) ||
    (!selection?.isCollapsed && trySource(selectedSource));
  if (scopedPayload) return scopedPayload;

  let payload = null;
  if (!selection?.isCollapsed && selectionAnchor?.closest('.md-preview:not(.md-preview--milkdown)')) {
    const previewRoot = selectionAnchor.closest('.md-preview:not(.md-preview--milkdown)');
    payload = captureRenderedSelection(previewRoot, activeTab);
  } else if (!selection?.isCollapsed && selectionAnchor?.closest('.md-preview--milkdown')) {
    const selected = selectedMarkdownHtml(selectionAnchor.closest('.md-preview--milkdown'));
    if (selected) payload = captureRenderedSelection(selected.root, activeTab, selected.range);
  }
  if (!payload && activeEl?.closest?.('.monaco-editor')) {
    payload = trySource('monaco');
  } else if (!payload && activeEl?.closest?.('.milkdown-editor')) {
    payload = trySource('milkdown');
  }

  if (!payload) {
    const markdown = getFileLanguage(activeTab.name) === 'markdown';
    if (markdown && editorState.viewMode === 'preview') {
      payload = trySource('milkdown');
    } else {
      payload = trySource('monaco') || trySource('milkdown');
    }
  }

  if (!payload) {
    const content = getBuffer(activeTab.id, activeTab.content || '');
    const language = getFileLanguage(activeTab.name);
    const markdown = language === 'markdown';
    payload = {
      mode: markdown && editorState.viewMode !== 'edit' ? 'markdown' : 'code',
      content,
      language,
      fileName: activeTab.name || '',
      documentPath: activeTab.path || '',
      startLine: 1,
      isSelection: false,
    };
  }

  return payload;
}

/**
 * 打开截图工坊弹窗预览与编辑截图。
 */
export function openSnapshotPayload(payload) {
  if (!hasSnapshotContent(payload)) {
    useNotificationStore.getState().notify('info', i18n.t('snapshot.empty'), '', 2500);
    return false;
  }
  useSnapshotStore.getState().openSnapshot({
    ...payload,
    tabId: useEditorStore.getState().activeTabId,
  });
  return true;
}

/** 提取当前编辑器内容并打开截图工作台，用户可在导出前调整样式。 */
export function captureActiveEditorSnapshot() {
  const payload = extractActiveEditorSnapshotPayload();
  return openSnapshotPayload(payload);
}

/** 根据明暗模式解析快照要复用的壁纸与透明度。 */
async function resolveActiveAppBackground(dark, enabled) {
  if (!enabled) return { option: null };
  const config = useConfigStore.getState();
  if (!hasWorkspaceBackground(config)) return { option: null };
  let objectUrl = null;
  const theme = dark ? 'dark' : 'light';
  try {
    let imageUrl = getDefaultBackgroundUrl(config, theme);
    if (!imageUrl) {
      const blob = await readBackgroundImage(config.backgroundImage);
      if (!blob) return { option: null };
      objectUrl = URL.createObjectURL(blob);
      imageUrl = objectUrl;
    }
    const transparency = getBackgroundTransparency(
      selectBackgroundTransparency(config),
      theme,
    );
    return {
      option: {
        imageUrl,
        opacity: (100 - transparency) / 100,
        transparency,
      },
      /** 截图结束后回收本次创建的壁纸对象地址。 */
      cleanup: () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      },
    };
  } catch {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    return { option: null };
  }
}

/** 在离屏容器中将 Markdown 渲染到导出画布。 */
async function renderOffscreenMarkdownCanvas(payload, commonOptions, fallbackTokens) {
  const [{ createElement, createRef }, { createRoot }, { flushSync }, { default: SnapshotMarkdownBody }] =
    await Promise.all([
      import('react'),
      import('react-dom/client'),
      import('react-dom'),
      import('@components/overlays/SnapshotMarkdownBody'),
      import('@components/overlays/snapshot-modal.scss'),
    ]);

  const { getCardPalette, renderMarkdownSnapshotCanvas, SNAPSHOT_MARKDOWN_INSET, snapshotMarkdownVariables } =
    await import('@utils/snapshotExport');
  const palette = getCardPalette(commonOptions.dark, Boolean(commonOptions.appBackground));
  const innerWidth = Math.max(1, (commonOptions.cardWidth || 680) - SNAPSHOT_MARKDOWN_INSET * 2);
  const host = document.createElement('div');
  host.style.cssText = [
    'position:fixed',
    'left:-99999px',
    'top:0',
    `width:${innerWidth}px`,
    'visibility:hidden',
    'pointer-events:none',
    'z-index:-1',
  ].join(';');
  for (const [name, value] of Object.entries(snapshotMarkdownVariables(palette))) {
    host.style.setProperty(name, value);
  }

  document.body.appendChild(host);
  const contentRef = createRef();
  const root = createRoot(host);

  try {
    flushSync(() => root.render(
      createElement(SnapshotMarkdownBody, {
        content: payload.content,
        selectionHtml: payload.selectionHtml,
        dark: commonOptions.dark,
        documentPath: payload.documentPath || '',
        contentRef,
      }),
    ));

    // 等待两帧，让 Markdown 渲染、代码高亮和公式排版完成。
    await new Promise((resolve) =>
      { requestAnimationFrame(() => requestAnimationFrame(resolve)); },
    );
    // 为正文中的本地和远程图片留出异步解析时间。
    const imgs = [...(contentRef.current?.querySelectorAll('img') || [])];
    if (imgs.length) {
      await Promise.race([
        Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((res) => {
                  img.addEventListener('load', res, { once: true });
                  img.addEventListener('error', res, { once: true });
                }),
          ),
        ),
        new Promise((res) => { setTimeout(res, 1500); }),
      ]);
    }

    return await renderMarkdownSnapshotCanvas(contentRef.current, {
      ...commonOptions,
      fontSize: 14,
      fallbackTokens,
    });
  } finally {
    root.unmount();
    host.remove();
  }
}

/**
 * 按「设置 → 快速截图」的预设参数静默生成截图并直接复制或保存，不弹出编辑窗口。
 */
export async function runQuickSnapshot(payload) {
  const content = String(payload?.content || '');
  const notify = useNotificationStore.getState().notify;
  if (!hasSnapshotContent(payload)) {
    notify('info', i18n.t('snapshot.empty'), '', 2500);
    return false;
  }

  const quick = useSnapshotStore.getState().quick;
  const appTheme = useThemeStore.getState().theme;
  const config = useConfigStore.getState();
  const dark = quick.cardTheme === 'auto' ? appTheme === 'dark' : quick.cardTheme === 'dark';
  const renderMode = payload?.mode === 'markdown' ? 'markdown' : 'code';
  const language = payload?.language || (renderMode === 'markdown' ? 'markdown' : 'plaintext');
  const codeFontFamily = `'${config.fontFamily || 'JetBrains Mono'}', 'Source-HanSan', Consolas, monospace`;

  const { option: appBackground, cleanup } = await resolveActiveAppBackground(
    dark,
    quick.useAppBackground,
  );

  try {
    // 按键时先同步采集选区，仅在实际导出截图时加载画布和分词工具。
    const { copySnapshotCanvas, renderCodeSnapshotCanvas, saveSnapshotCanvas, tokenizeSnapshotCode } =
      await import('@utils/snapshotExport');
    const commonOptions = {
      dark,
      backdrop: quick.backdrop,
      customBackdropColor: quick.customBackdropColor,
      padding: quick.padding,
      radius: quick.radius,
      shadow: quick.shadow,
      windowStyle: quick.windowStyle,
      showFileName: quick.showFileName,
      showFileType: quick.showFileType,
      showWatermark: quick.showWatermark,
      appBackground,
      cardWidth: quick.cardWidth,
      scale: quick.scale,
      title: String(payload?.fileName || '').trim(),
      fontFamily: codeFontFamily,
    };

    let canvas;
    if (renderMode === 'markdown') {
      const fallbackTokens = await tokenizeSnapshotCode(content, 'markdown', dark);
      canvas = await renderOffscreenMarkdownCanvas(payload, commonOptions, fallbackTokens);
    } else {
      const effectiveCode = quick.trimIndent ? trimCommonIndent(content, config.tabSize) : content;
      const tokens = await tokenizeSnapshotCode(effectiveCode, language, dark);
      canvas = await renderCodeSnapshotCanvas({
        ...commonOptions,
        tokens,
        language,
        startLine: payload?.startLine || 1,
        showLineNumbers: quick.showLineNumbers,
        showIndentMarkers: quick.showIndentMarkers,
        showIndentRainbow: quick.showIndentRainbow,
        indentRainbowStyle: config.indentRainbowStyle || 'surface',
        tabSize: config.tabSize || 2,
        fontSize: 13.5,
      });
    }

    if (quick.quickAction === 'save') {
      const suggestedName = formatSnapshotFileName(payload?.fileName);
      const result = await saveSnapshotCanvas(canvas, suggestedName);
      if (result.saved) {
        notify('success', i18n.t('snapshot.quickSaved'), suggestedName, 2600);
      }
      return Boolean(result.saved);
    }

    await copySnapshotCanvas(canvas);
    notify('success', i18n.t('snapshot.quickCopied'), '', 2400);
    return true;
  } catch (error) {
    const key = quick.quickAction === 'save' ? 'snapshot.saveFailed' : 'snapshot.copyFailed';
    notify('error', i18n.t(key), error?.message || '', 3000);
    return false;
  } finally {
    cleanup?.();
  }
}

/** 直接使用当前快速截图配置处理编辑器内容，返回异步导出结果。 */
export function captureActiveQuickSnapshot() {
  const payload = extractActiveEditorSnapshotPayload();
  return runQuickSnapshot(payload);
}
