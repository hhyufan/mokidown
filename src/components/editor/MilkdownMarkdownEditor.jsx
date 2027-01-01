/**
 * Milkdown Markdown 编辑器模块。
 *
 * 该模块集中封装所见即所得编辑、只读预览增强、数学公式渲染、Mermaid 预览、
 * 代码块语言与预览面板、任务列表交互、图片资源补全，以及编辑器与外部缓冲区/
 * 自动保存链路之间的同步桥接逻辑，对上层暴露单一的 React 组件入口。
 */
import { MarkdownViewport } from '@components/ui/Primitives';
import { useParagraphWindow } from '@hooks/useParagraphWindow';
import {
  Component,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { importWithRetry } from '@utils/lazyWithRetry';
import { getLangDisplay } from '@utils/codeLanguageLabel';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import MarkdownTreeBlock from './MarkdownTreeBlock';
import { useCodeBlockNavigation } from '@hooks/useCodeBlockNavigation';
import { useMarkdownJumpFeedback } from '@hooks/useMarkdownJumpFeedback';
import { normalizeCodeLanguage } from '@utils/knowledgeTree';
import {
  createMilkdownHeadingFoldsPlugin,
  handleMilkdownFoldKeyDown,
  restoreMilkdownFolds,
  revealMilkdownOutlineTarget,
} from './milkdownHeadingFolds';
import { jumpToFootnote } from '@utils/footnoteParser';
import { createMilkdownFoldBridge, milkdownFoldPositions } from './milkdownFoldBridge';
import { bindMilkdownCursor } from './milkdownCursorPosition';
import { findOutlineDomTarget } from './outlineNavigation';
import { highlightOutlinePosition, milkdownOutlineHighlight } from './milkdownOutlineHighlight';
import { hasPendingMilkdownCodeBlocks } from './milkdownViewport';
import {
  bindComparisonLineReader,
  comparisonDecorations,
  comparisonLayoutKey,
  mapComparisonDecorations,
} from './milkdownComparisonLayout';
import { reportReactError } from '@/services/runtimeLogs';
import { registerPluginEditor, mergeEdits } from '@/services/pluginEditor';
import { codeBlockInlineAi } from './codeBlockInlineAi';
import { configureCodeBlockMetadata } from './milkdownCodeBlockSchema';
import { createMilkdownInlineAi, ghostDiagramPreview } from './milkdownInlineAi';
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react';
import {
  Editor,
  EditorViewReady,
  commandsCtx,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  parserCtx,
  rootCtx,
  serializerCtx,
} from '@milkdown/kit/core';
import {
  commonmark,
  bulletListSchema,
  createCodeBlockCommand,
  createCodeBlockInputRule,
  emphasisSchema,
  imageSchema,
  insertHrCommand,
  listItemSchema,
  paragraphSchema,
  remarkInlineLinkPlugin,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  gfm,
  footnoteDefinitionSchema,
  footnoteReferenceSchema,
  insertTableCommand,
  insertTableInputRule,
  tableCellSchema,
  tableHeaderRowSchema,
  tableHeaderSchema,
  tableRowSchema,
  tableSchema,
  toggleStrikethroughCommand,
  wrapInTaskListInputRule,
} from '@milkdown/kit/preset/gfm';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { codeBlockComponent, codeBlockConfig } from '@milkdown/kit/component/code-block';
import { milkdownCodeIndent } from './milkdownCodeIndent';
import { createSourceNodeVisitor } from './milkdownSourceNodes';
import { deferMilkdownLayout } from './milkdownPointer';
import {
  $ctx,
  $inputRule,
  $nodeSchema,
  $prose,
  $remark,
  getMarkdown,
  insert,
  replaceRange,
} from '@milkdown/kit/utils';
import { toggleMark } from '@milkdown/kit/prose/commands';
import { closeHistory, isHistoryTransaction, redo, undo } from '@milkdown/kit/prose/history';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { AllSelection, NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { useTranslation } from 'react-i18next';
import {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language';
import { Compartment, findClusterBreak } from '@codemirror/state';
import { EditorView as CodeMirrorView, ViewPlugin } from '@codemirror/view';
import { mermaidCodeLanguage } from './mermaidCodeMirror';
import { tags } from '@lezer/highlight';
import katex from 'katex';
import remarkMath from 'remark-math';
import remarkDocumentMetadata from '@utils/remarkDocumentMetadata';
import remarkMarkdownHtml from '@utils/remarkMarkdownHtml';
import remarkMarkdownTextColor from '@utils/remarkMarkdownTextColor';
import remarkTaskListSpacing from '@utils/remarkTaskListSpacing';
import {
  applyMilkdownTextColor,
  clearMilkdownTextColor,
  getActiveMilkdownTextColor,
  milkdownInlineCodeTextColorBridge,
  milkdownTextColorMark,
  orderInlineCodeBeforeTextColor,
  updateMilkdownNoteMarkColor,
} from './milkdownTextColorMark';
import { milkdownRawText } from './milkdownRawText';
import { milkdownTaskListCheckboxes } from './milkdownTaskListCheckboxes';
import { javascript, json, typescript } from '@codemirror/legacy-modes/mode/javascript';
import { html, xml } from '@codemirror/legacy-modes/mode/xml';
import { python } from '@codemirror/legacy-modes/mode/python';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { go } from '@codemirror/legacy-modes/mode/go';
import { rust } from '@codemirror/legacy-modes/mode/rust';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import '@milkdown/kit/prose/view/style/prosemirror.css';
import '@milkdown/kit/prose/tables/style/tables.css';
import '@milkdown/kit/prose/gapcursor/style/gapcursor.css';
import 'katex/dist/katex.min.css';
import { useFileManager } from '@hooks/useFileManager';
import { useEditorContextMenu } from '@hooks/useEditorContextMenu';
import EditorContextMenu from './EditorContextMenu';
import {
  extractMilkdownSnapshot,
  milkdownContextItems,
  pasteMilkdownClipboard,
} from './milkdownContextMenu';
import { registerSnapshotSource } from '@utils/snapshotCapture';
import {
  enableRenderedHtmlDragSelection,
  renderedMarkdownHtml,
  selectedMarkdownHtml,
  selectedRange,
} from '@utils/markdownSelection';
import { observePreviewBlockSelection } from './previewBlockSelection';
import { copyMarkdownImage, selectedImageSource } from './milkdownImageClipboard';
import { disablePresetMarkdownShortcuts, milkdownHotkeys } from './milkdownHotkeys';
import { handleEditingShortcut, runTextFieldShortcut } from '@utils/basicEditingShortcuts';
import useEditorStore from '@store/useEditorStore';
import { usePreviewTypography } from '@hooks/usePreviewTypography';
import useNotificationStore from '@store/useNotificationStore';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import { useDocumentScrollState } from '@hooks/useDocumentScrollState';
import {
  getDocumentViewState,
  registerDocumentViewState,
  requestDocumentViewStateSave,
} from '@utils/documentViewState';
import { getBuffer, setBuffer, registerEditorBufferFlusher, subscribe } from '@utils/editorBuffer';
import { hasMarkdownUndoStep } from '@utils/markdownUndo';
import { milkdownHistory, milkdownSharedHistory, replayMilkdownHistory } from './milkdownSharedHistory';
import { isImeComposing } from '@utils/keyboard';
import { createMarkdownImageHydrator, resolveMarkdownLinkPath } from '@utils/markdownAssets';
import { openMarkdownLink } from '@/services/markdownNavigation';
import { observeMarkdownEnhancements } from '@utils/observeMarkdownEnhancements';
import i18n from '@/i18n';
import MermaidRenderer from './MermaidRenderer';
import MermaidImagePreview from './MermaidImagePreview';
import { mermaidPreviewAt } from '@utils/mermaidImage';
import { attachCodeBlockExecutions } from './milkdownCodeBlockRuns';
import {
  milkdownEditingFlow,
  milkdownGapCursor,
  handleMilkdownBlockKeyDown,
  handleMilkdownBlankPointerDown,
  persistentMilkdownDocument,
} from './milkdownEditingFlow';
import { milkdownCodeEditingScroll, milkdownEditingScroll, milkdownPreserveScroll } from './milkdownEditingScroll';
import { milkdownMarkdownPaste } from './milkdownMarkdownPaste';
import { detailsBlockSchema, detailsBlockView, htmlBlockSchema, htmlBlockView, sanitizeMilkdownHtml } from './milkdownHtmlBlock';
import { inlineHtmlTag, milkdownInlineHtml } from './milkdownInlineHtml';
import { configureEditingWhitespace, initialEditingSelection } from './milkdownWhitespace';
import { milkdownLinkView } from './milkdownLinks';
import { configureEditingReferences, milkdownReferences } from './milkdownReferences';
import { configureEditingTables, milkdownTableKeys, milkdownTableView } from './milkdownTables';
import { milkdownMathPreview } from './milkdownMathPreview';
import { isAndroidRuntime } from '@utils/platform';
import MilkdownMediaTools from './MilkdownMediaTools';
import MilkdownTooltips from './MilkdownTooltips';
import { installLanguagePickerPlacement } from './milkdownLanguagePicker';
import { milkdownMediaEditor, milkdownMediaImageView } from './milkdownMedia';
import { openEditorLink } from '@utils/editorLinks';
import './markdown-preview.scss';
import './editor-first-line-placeholder.scss';
import {
  milkdownBlockSelection,
  milkdownFenceConfirmation,
  milkdownInlineLinkRule,
  milkdownInlineSyntaxSource,
  milkdownLiveSyntax,
} from './milkdownLiveSyntax';
import { CODE_FENCE_LANGUAGE_EVENT } from '@utils/markdownCodeFence';
import MarkdownCodeLanguageMenu from './MarkdownCodeLanguageMenu';
import { MATH_COMPLETION_EVENT, milkdownMathCompletion } from './milkdownMathCompletion';
import { milkdownMathMark } from './milkdownMathMark';
import MarkdownMathCompletionMenu from './MarkdownMathCompletionMenu';

const codeHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--md-code-keyword)' },
  {
    tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName],
    color: 'var(--md-code-name)',
  },
  { tag: [tags.function(tags.variableName), tags.labelName], color: 'var(--md-code-function)' },
  {
    tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)],
    color: 'var(--md-code-constant)',
  },
  { tag: [tags.definition(tags.name), tags.separator], color: 'var(--md-code-definition)' },
  {
    tag: [
      tags.typeName,
      tags.className,
      tags.number,
      tags.changed,
      tags.annotation,
      tags.modifier,
      tags.self,
      tags.namespace,
    ],
    color: 'var(--md-code-type)',
  },
  {
    tag: [
      tags.operator,
      tags.operatorKeyword,
      tags.url,
      tags.escape,
      tags.regexp,
      tags.link,
      tags.special(tags.string),
    ],
    color: 'var(--md-code-operator)',
  },
  { tag: [tags.meta, tags.comment], color: 'var(--md-code-comment)' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.heading, fontWeight: '600', color: 'var(--md-code-heading)' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: 'var(--md-code-atom)' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: 'var(--md-code-string)' },
  { tag: tags.invalid, color: 'var(--error)' },
]);

const codeMirrorTheme = CodeMirrorView.theme({
  '&': {
    color: 'var(--md-code-text)',
    backgroundColor: 'transparent',
    fontFamily: 'var(--font-editor)',
    fontSize: '0.9em',
  },
  '.cm-content': {
    padding: '16px',
  },
  '.cm-line': {
    padding: '0',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-editor)',
    lineHeight: '1.6',
  },
  '.cm-gutters': {
    display: 'none',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    {
      // 与 CodeMirror 聚焦时的选择器保持相同优先级，避免浅色主题的不透明默认色覆盖选区配色。
      backgroundColor: 'var(--selection-bg)',
    },
});

const codeBlockExtensions = [
  milkdownFenceConfirmation,
  milkdownCodeEditingScroll,
  codeMirrorTheme,
  CodeMirrorView.lineWrapping,
  milkdownCodeIndent,
  syntaxHighlighting(codeHighlightStyle),
];

const mathBlockType = 'math_block';
const mathSourceBlockType = 'math_source_block';
const imageSourceInlineType = 'image_source_inline';
const tableSourceBlockType = 'table_source_block';
const mathSourceEditMeta = 'mokidownMathSourceEdit';
const mathBlockSelectMeta = 'mokidownMathBlockSelect';
const markdownSourceEditMeta = 'mokidownMarkdownSourceEdit';
const remarkMathPlugin = $remark('remarkMath', () => remarkMath);
const documentMetadataPlugin = $remark('mokiDocumentMetadata', () => remarkDocumentMetadata);
const taskListSpacingPlugin = $remark('mokiTaskListSpacing', () => remarkTaskListSpacing);
const markdownTextColorPlugin = $remark('mokiMarkdownTextColor', () => remarkMarkdownTextColor);
const markdownHtmlPlugin = $remark('mokiMarkdownHtml', () => remarkMarkdownHtml, { editing: true });

const footnoteReferenceLink = footnoteReferenceSchema.extendSchema((base) => (ctx) => ({
  ...base(ctx),
  /** 输出脚注的上标引用。 */
  toDOM: (node) => [
    'sup',
    { 'data-type': 'footnote_reference', 'data-label': node.attrs.label },
    ['a', { class: 'footnote-ref', href: '#', contenteditable: 'false' }, `[${node.attrs.label}]`],
  ],
}));

const footnoteDefinitionWithBackref = footnoteDefinitionSchema.extendSchema((base) => (ctx) => ({
  ...base(ctx),
  /** 将脚注定义渲染为描述列表。 */
  toDOM: (node) => [
    'dl',
    { 'data-type': 'footnote_definition', 'data-label': node.attrs.label },
    ['dt', node.attrs.label],
    [
      'dd',
      ['div', 0],
      [
        'a',
        {
          class: 'footnote-backref',
          href: '#',
          contenteditable: 'false',
          'aria-label': i18n.t('editor.footnoteBack'),
        },
        '↩',
      ],
    ],
  ],
  parseDOM: [
    {
      tag: 'dl[data-type="footnote_definition"]',
      /** 读取脚注的关联标识。 */
      getAttrs: (dom) => ({ label: dom.dataset.label }),
      /** 定位脚注正文容器。 */
      contentElement: (dom) => dom.querySelector('dd > div') || dom.querySelector('dd'),
    },
  ],
}));
const katexOptionsCtx = $ctx(
  {
    throwOnError: false,
    strict: false,
  },
  'katexOptions',
);

const mathBlockSchema = $nodeSchema(mathBlockType, () => ({
  group: 'block',
  marks: '',
  defining: true,
  atom: true,
  isolating: true,
  attrs: {
    value: { default: '' },
  },
  parseDOM: [
    {
      tag: `div[data-type="${mathBlockType}"]`,
      preserveWhitespace: 'full',
      /** 从属性或节点文本中提取公式。 */
      getAttrs: (dom) => ({ value: dom.dataset.value || dom.textContent || '' }),
    },
  ],
  /** 保存块公式的原始值用于渲染。 */
  toDOM: (node) => [
    'div',
    {
      'data-type': mathBlockType,
      'data-value': node.attrs.value,
      class: 'md-preview__math md-preview__math--block',
      contenteditable: 'false',
    },
    node.attrs.value,
  ],
  parseMarkdown: {
    /** 识别 Markdown 数学块。 */
    match: (node) => node.type === 'math',
    /** 将公式值写入编辑器节点。 */
    runner: (state, node, type) => {
      state.addNode(type, { value: node.value });
    },
  },
  toMarkdown: {
    /** 匹配渲染态块公式。 */
    match: (node) => node.type.name === mathBlockType,
    /** 将公式属性序列化为数学块。 */
    runner: (state, node) => {
      state.addNode('math', undefined, node.attrs.value);
    },
  },
}));

const mathSourceBlockSchema = $nodeSchema(mathSourceBlockType, () => ({
  group: 'block',
  content: 'text*',
  marks: '',
  defining: true,
  isolating: true,
  code: true,
  parseDOM: [
    {
      tag: `div[data-type="${mathSourceBlockType}"]`,
      preserveWhitespace: 'full',
    },
  ],
  /** 生成公式源码编辑容器。 */
  toDOM: () => [
    'div',
    {
      'data-type': mathSourceBlockType,
      'data-math-label': i18n.t('editor.mathSourceLabel'),
      class: 'md-preview__math-source md-preview__math-source--block',
    },
    0,
  ],
  toMarkdown: {
    /** 匹配源码态块公式。 */
    match: (node) => node.type.name === mathSourceBlockType,
    /** 以当前编辑文本导出公式。 */
    runner: (state, node) => {
      state.addNode('math', undefined, node.textContent);
    },
  },
  parseMarkdown: {
    /** 禁止直接解析出临时公式源码态。 */
    match: () => false,
    /** 保留仅供内部切换的解析入口。 */
    runner: () => {},
  },
}));

/**
 * 为原子渲染节点生成对应的“源码态”节点 schema。
 *
 * @param {string} name ProseMirror 节点名称。
 * @param {{inline: boolean}} options 节点布局选项。
 * @returns {any} Milkdown 节点 schema 定义。
 */
function rawSourceNodeSchema(name, { inline }) {
  return $nodeSchema(name, () => ({
    group: inline ? 'inline' : 'block',
    content: 'text*',
    inline,
    marks: '',
    defining: !inline,
    isolating: true,
    code: !inline,
    parseDOM: [
      {
        tag: `${inline ? 'span' : 'div'}[data-type="${name}"]`,
        preserveWhitespace: inline ? undefined : 'full',
      },
    ],
    /** 输出原始标记的编辑容器。 */
    toDOM: () => [
      inline ? 'span' : 'div',
      {
        'data-type': name,
        class: `md-preview__raw-source md-preview__raw-source--${inline ? 'inline' : 'block'}`,
      },
      0,
    ],
    toMarkdown: {
      /** 匹配指定类型的源码节点。 */
      match: (node) => node.type.name === name,
      /** 按原文保留内嵌标记。 */
      runner: (state, node) => {
        state.addNode('html', undefined, node.textContent);
      },
    },
    parseMarkdown: {
      /** 避免从普通正文创建临时源码节点。 */
      match: () => false,
      /** 为禁用的解析路径提供空实现。 */
      runner: () => {},
    },
  }));
}

const imageSourceInlineSchema = rawSourceNodeSchema(imageSourceInlineType, { inline: true });
const tableSourceBlockSchema = rawSourceNodeSchema(tableSourceBlockType, { inline: false });

/**
 * 解析 Markdown 图片源码，提取图片属性。
 *
 * @param {string} source Markdown 图片源码。
 * @returns {{alt: string, src: string, title: string} | null} 解析结果。
 */
function parseImageSource(source) {
  const match = /^!\[([\s\S]*?)]\((\S*?)(?:\s+"([\s\S]*?)")?\)$/.exec(source);
  if (!match) return null;
  return {
    alt: match[1] || '',
    src: match[2] || '',
    title: match[3] || '',
  };
}

/**
 * 提取表格单元格的纯文本内容，并转义竖线字符。
 *
 * @param {any} cell 表格单元格节点。
 * @returns {string} 可写回 Markdown 表格的单元格文本。
 */
function tableCellText(cell) {
  return (cell.textContent || '').replace(/\|/g, '\\|').trim();
}

/**
 * 将表格节点序列化为 Markdown 表格源码。
 *
 * @param {any} node 表格节点。
 * @returns {string} Markdown 表格文本。
 */
function tableToSource(node) {
  const rows = [];
  node.forEach((row) => {
    const cells = [];
    row.forEach((cell) => {
      cells.push(tableCellText(cell));
    });
    rows.push(cells);
  });

  if (!rows.length) return '|  |\n| --- |';
  const header = rows[0] || [];
  const separator = header.map(() => '---');
  const body = rows.slice(1);
  return [header, separator, ...body].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

/**
 * 按 Markdown 表格规则拆分一行单元格文本。
 *
 * @param {string} line 单行表格源码。
 * @returns {string[]} 拆分后的单元格数组。
 */
function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let escaped = false;
  for (const char of trimmed) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

/**
 * 判断一行文本是否为 Markdown 表格分隔线。
 *
 * @param {string} line 单行表格源码。
 * @returns {boolean} 是分隔线时返回 `true`。
 */
function isTableSeparator(line) {
  return splitTableRow(line).every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

/**
 * 将 Markdown 表格源码解析回 ProseMirror 表格节点。
 *
 * @param {string} source 表格源码。
 * @param {any} schema 当前编辑器 schema。
 * @param {object} schemaTypes 表格相关节点类型集合。
 * @returns {any | null} 构造出的表格节点；解析失败时返回 `null`。
 */
function parseTableSource(source, schema, schemaTypes) {
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2 || !isTableSeparator(lines[1])) return null;

  const header = splitTableRow(lines[0]);
  const rows = lines.slice(2).map(splitTableRow);
  if (!header.length) return null;

  /** 构造可编辑段落。 */
  const makeParagraph = (text) =>
    schema.nodes.paragraph.create(null, text ? schema.text(text) : null);
  /** 创建表格单元格内容。 */
  const makeCell = (type, text) => type.create(null, makeParagraph(text));
  const headerRow = schemaTypes.tableHeaderRow.create(
    null,
    header.map((cell) => makeCell(schemaTypes.tableHeader, cell)),
  );
  const bodyRows = rows.map((row) =>
    schemaTypes.tableRow.create(
      null,
      header.map((_, index) => makeCell(schemaTypes.tableCell, row[index] || '')),
    ),
  );
  return schemaTypes.table.create(null, [headerRow, ...bodyRows]);
}

/**
 * 块级数学公式输入规则。
 *
 * 成对手势打出空对 `$|$`，在中间敲一个空格就是把这条公式要摆在正文之外：整段换成
 * 只含公式源码的可编辑块。输入规则只看得见光标左边的文本，右边那枚收尾 `$` 是手势
 * 自己补的，得在 handler 里点名确认。
 */
const mathBlockInputRule = $inputRule(
  (ctx) =>
    new InputRule(/^\$\s$/, (state, _match, start, end) => {
      const $start = state.doc.resolve(start);
      const $caret = state.doc.resolve(end);
      const closer = $caret.nodeAfter;
      const sourceType = mathSourceBlockSchema.type(ctx);
      if (
        !$start.parent.isTextblock ||
        $start.parentOffset ||
        closer?.text !== '$' ||
        closer.marks.length ||
        end + 1 !== $caret.end() ||
        !$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), sourceType)
      )
        return null;
      const from = $start.before();
      const tr = state.tr.replaceWith(from, $start.after(), sourceType.create());
      return tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView();
    }),
);

/**
 * 在 ProseMirror 中切换块级公式和表格的渲染态与源码态。
 *
 * 键盘或大纲定位到整块公式时展开源码。Backspace/Delete 命中非空公式或表格时
 * 先展开源码，命中图片则直接删除。选区离开后，将能解析的源码转回渲染节点。
 */
const mathValueEditPlugin = $prose((ctx) => {
  const blockType = mathBlockSchema.type(ctx);
  const blockSourceType = mathSourceBlockSchema.type(ctx);
  const imageType = imageSchema.type(ctx);
  const imageSourceType = imageSourceInlineSchema.type(ctx);
  const tableType = tableSchema.type(ctx);
  const tableSourceType = tableSourceBlockSchema.type(ctx);
  const tableTypes = {
    table: tableType,
    tableHeaderRow: tableHeaderRowSchema.type(ctx),
    tableHeader: tableHeaderSchema.type(ctx),
    tableRow: tableRowSchema.type(ctx),
    tableCell: tableCellSchema.type(ctx),
  };
  /** 识别公式相关节点。 */
  const isMathNode = (node) => node?.type === blockType;
  /** 判断渲染节点能否转入编辑。 */
  const isEditableRenderedNode = (node) => isMathNode(node) || node?.type === imageType;
  /** 识别当前可编辑源码节点。 */
  const isSourceNode = (node) =>
    node?.type === blockSourceType || node?.type === imageSourceType || node?.type === tableSourceType;
  const visitSourceNodes = createSourceNodeVisitor(isSourceNode);
  let mountedView;
  /** 按手势结束时的最新选区重新决定哪些源码需要收起，不使用按下时已失效的位置。 */
  const reconcileSources = () => {
    if (mountedView && !mountedView.isDestroyed && !mountedView.composing)
      mountedView.dispatch(mountedView.state.tr.setMeta('addToHistory', false));
  };
  /** 从选区边界删除单个单位。 */
  const deleteOne = (source, fromEnd) => (fromEnd ? source.slice(0, -1) : source.slice(1));

  /** 移除内容为空的公式块。 */
  const removeEmptyMathBlock = (view, pos, node, fromEnd) => {
    const { state } = view;
    const $pos = state.doc.resolve(pos);
    const index = $pos.index();
    const tr = closeHistory(state.tr);
    if ($pos.parent.canReplace(index, index + 1)) {
      tr.delete(pos, pos + node.nodeSize);
      tr.setSelection(TextSelection.near(tr.doc.resolve(pos), fromEnd ? -1 : 1));
    } else {
      tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  };

  /**
   * Home、End 等原生移动可能比 selectionchange 早一个按键。仅同步当前公式内的选区，
   * 让随后的删除和撤销都采用用户看到的位置，保留浏览器对软换行和跨行选择的处理。
   */
  const syncMathSelectionForDeletion = (view) => {
    const { doc, selection } = view.state;
    const { $from, $to } = selection;
    if ($from.parent.type !== blockSourceType || !$from.sameParent($to)) return;
    const { anchor, head } = readMilkdownSelection(view);
    if (anchor === selection.anchor && head === selection.head) return;
    if (Math.min(anchor, head) < $from.start() || Math.max(anchor, head) > $from.end()) return;
    const tr = view.state.tr.setSelection(TextSelection.create(doc, anchor, head));
    view.dispatch(tr.setMeta('addToHistory', false));
  };

  /** 处理源码节点内的删除键。 */
  const deleteInSourceNode = (view, event) => {
    if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
    const { selection } = view.state;
    if (!selection.empty) return false;

    const { $from } = selection;
    let depth = $from.depth;
    while (depth > 0 && !isSourceNode($from.node(depth))) depth -= 1;
    if (depth <= 0) return false;

    const node = $from.node(depth);
    const pos = $from.before(depth);
    const start = $from.start(depth);
    const offset = $from.pos - start;
    const source = node.textContent || '';
    if (node.type === blockSourceType && !source) {
      event.preventDefault();
      return removeEmptyMathBlock(view, pos, node, event.key === 'Backspace');
    }
    if (
      (event.key === 'Backspace' && offset <= 0) ||
      (event.key === 'Delete' && offset >= source.length)
    )
      return false;

    // 文档位置使用 UTF-16 偏移，删除范围需要覆盖完整字素，避免把 𝛼 或组合音标切成两半。
    const edge = findClusterBreak(source, offset, event.key === 'Delete');
    const from = start + Math.min(offset, edge);
    const to = start + Math.max(offset, edge);
    const tr = view.state.tr
      .delete(from, to)
      .setMeta(markdownSourceEditMeta, true);
    tr.setSelection(TextSelection.create(tr.doc, from));
    view.dispatch(tr.scrollIntoView());
    event.preventDefault();
    return true;
  };

  /** 将展示节点换为原始源码。 */
  const replaceWithRawSource = (
    view,
    pos,
    node,
    sourceType,
    source,
    fromEnd,
    cursorOffsetFromEnd = 0,
  ) => {
    const nextSource = deleteOne(source, fromEnd);
    if (!nextSource) {
      view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize).scrollIntoView());
      return true;
    }
    const replacement = sourceType.create(null, view.state.schema.text(nextSource));
    const tr = view.state.tr
      .replaceWith(pos, pos + node.nodeSize, replacement)
      .setMeta(markdownSourceEditMeta, true);
    const cursorPos = Math.min(
      pos + 1 + nextSource.length - cursorOffsetFromEnd,
      tr.doc.content.size,
    );
    tr.setSelection(TextSelection.create(tr.doc, Math.max(pos + 1, cursorPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  };

  /** 切换公式到源码编辑态。 */
  const replaceMathWithSource = (view, pos, node, fromEnd) => {
    if (!node.attrs.value) return removeEmptyMathBlock(view, pos, node, fromEnd);
    view.dispatch(
      mathSourceTransaction(
        view.state,
        pos,
        node,
        blockSourceType,
        fromEnd,
        false,
      ).scrollIntoView(),
    );
    return true;
  };

  /** 根据节点类型切换到可编辑源码。 */
  const replaceRenderedWithSource = (view, pos, node, fromEnd) => {
    // 图片是原子节点：退格/删除直接删掉整张图片，不再退回源码。
    if (node.type === imageType) {
      const tr = view.state.tr.delete(pos, pos + node.nodeSize);
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size))));
      view.dispatch(tr.scrollIntoView());
      return true;
    }
    if (isMathNode(node)) return replaceMathWithSource(view, pos, node, fromEnd);
    if (node.type === tableType)
      return replaceWithRawSource(
        view,
        pos,
        node,
        tableSourceType,
        tableToSource(node),
        fromEnd,
        0,
      );
    return false;
  };

  return new Plugin({
    /** 记录当前编辑器实例，让源码折叠与同一视图中的指针手势同步。 */
    view(view) {
      mountedView = view;
      return {
        /** 文档切换后不再向旧视图派发整理事务。 */
        destroy() { mountedView = null; },
      };
    },
    /** 在事务后修正源码和渲染状态。 */
    appendTransaction(transactions, _oldState, newState) {
      // 撤销和重做已恢复原有节点及选区。
      if (
        transactions.some((tr) => {
          const root = tr.getMeta('appendedTransaction') || tr;
          return (
            isHistoryTransaction(root) ||
            root.getMeta(mathSourceEditMeta) ||
            root.getMeta(markdownSourceEditMeta)
          );
        })
      )
        return null;
      // 整块选中就是「我要看它」：方向键走位与大纲跳转落到的都是这个选中态，就地掀开源码。
      // 光标一离开又由下面那条规矩合回渲染态，所以路过公式不会把它一直摊着。
      // 鼠标那一下另算（单击只选中，双击才展开），由事件那头带上 meta 把它排除在外。
      const { selection } = newState;
      if (
        selection instanceof NodeSelection &&
        isMathNode(selection.node) &&
        // 只认把选区放上来的那一笔：跟着来的补正事务不带 meta，不能算第二次「刚被选中」。
        transactions.some((tr) => tr.selectionSet && !tr.getMeta(mathBlockSelectMeta))
      )
        return mathSourceTransaction(
          newState,
          selection.from,
          selection.node,
          blockSourceType,
          false,
          true,
        ).scrollIntoView();
      let tr = null;
      /** 提交当前源码节点的替换。 */
      const replaceSource = (pos, node, replacement) => {
        if (mountedView && deferMilkdownLayout(mountedView.dom, reconcileSources)) return;
        tr ||= newState.tr;
        // 遍历基于 newState.doc，前面的替换已改变 tr.doc 中的位置。
        tr.replaceWith(
          tr.mapping.map(pos, 1),
          tr.mapping.map(pos + node.nodeSize, -1),
          replacement,
        );
      };

      visitSourceNodes(newState.doc, (node, pos) => {
        if (node.type === blockSourceType) {
          const { from, to } = newState.selection;
          if (from > pos && to < pos + node.nodeSize) return;
          const source = node.textContent;
          // 空的源码块折出去只剩一只空框，写回文件还平白留下 `$$\n\n$$` 这段没写完的语法。
          // 与行内空对同一条规矩（见 foldDraft）：没什么可折的就摊着，等用户回来接着写。
          if (!source.trim()) return;
          replaceSource(pos, node, blockType.create({ value: source }));
          return;
        }

        if (node.type === imageSourceType) {
          const attrs = parseImageSource(node.textContent);
          if (!attrs) return;
          replaceSource(pos, node, imageType.create(attrs));
          return;
        }

        if (node.type === tableSourceType) {
          const tableNode = parseTableSource(node.textContent, newState.schema, tableTypes);
          if (!tableNode) return;
          replaceSource(pos, node, tableNode);
        }
      });

      return tr;
    },
    props: {
      /** 分派源码编辑快捷键。 */
      handleKeyDown(view, event) {
        if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
        if (!event.isComposing) syncMathSelectionForDeletion(view);
        if (deleteInSourceNode(view, event)) return true;
        const { selection } = view.state;
        if (!selection.empty && !(selection instanceof NodeSelection)) return false;

        if (selection instanceof NodeSelection && isEditableRenderedNode(selection.node)) {
          event.preventDefault();
          return replaceRenderedWithSource(
            view,
            selection.from,
            selection.node,
            event.key === 'Backspace',
          );
        }

        const { $from } = selection;
        const side = event.key === 'Backspace' ? $from.nodeBefore : $from.nodeAfter;
        const pos = event.key === 'Backspace' ? $from.pos - (side?.nodeSize || 0) : $from.pos;

        if (!isEditableRenderedNode(side)) return false;
        event.preventDefault();
        return replaceRenderedWithSource(view, pos, side, event.key === 'Backspace');
      },
    },
  });
});

const taskListMarker = /^(?:([-+*])[ \u00a0]+)?\[([ xX\u00a0])\][ \u00a0]+$/;

/** 识别列表输入并转换任务标记。 */
function convertTaskListMarker(state, match, start, end) {
  const $start = state.doc.resolve(start);
  if (!$start.depth || $start.parent.type !== state.schema.nodes.paragraph || $start.parentOffset)
    return null;
  const { list_item: itemType, bullet_list: listType } = state.schema.nodes;
  const parent = $start.node(-1);
  const index = $start.index(-1);
  const checked = match[2].toLowerCase() === 'x';
  if (!match[1]) {
    if (parent.type !== itemType || index !== 0 || parent.attrs.checked != null) return null;
    return state.tr
      .delete(start, end)
      .setNodeMarkup($start.before(-1), undefined, { ...parent.attrs, checked });
  }
  if (!parent.canReplaceWith(index, index + 1, listType)) return null;
  const pos = $start.before();
  const tr = state.tr.delete(start, end);
  const paragraph = tr.doc.nodeAt(pos);
  tr.replaceWith(
    pos,
    pos + paragraph.nodeSize,
    listType.create(null, itemType.create({ checked }, paragraph)),
  );
  return tr.setSelection(TextSelection.create(tr.doc, pos + 3));
}

const taskListInputRule = $inputRule(() => new InputRule(taskListMarker, convertTaskListMarker));

const mathPlugins = [
  remarkMathPlugin,
  katexOptionsCtx,
  milkdownMathMark,
  mathBlockSchema,
  mathSourceBlockSchema,
  imageSourceInlineSchema,
  tableSourceBlockSchema,
  mathValueEditPlugin,
  mathBlockInputRule,
  milkdownMathPreview,
  milkdownMathCompletion,
].flat();

/**
 * 为 CodeMirror 流式语法高亮构建语言描述对象。
 *
 * @param {string} name 语言展示名。
 * @param {string[]} alias 语言别名集合。
 * @param {any} parser 对应的流式解析器。
 * @returns {LanguageDescription} 语言描述对象。
 */
function languageDescription(name, alias, parser) {
  return LanguageDescription.of({
    name,
    alias,
    support: new LanguageSupport(StreamLanguage.define(parser)),
  });
}

/**
 * 首次遇到对应围栏才加载较大的语法表。加载结果由语言描述缓存，而安装位置属于当前代码块。
 * 改选语言或销毁编辑器会同时卸载旧插件，后到的语法表不能覆盖新选择。
 */
function deferredLanguage(name, alias, parser) {
  const description = LanguageDescription.of({
    name,
    alias,
    /** 同一语言的多个代码块共享加载任务，失败后可再次请求。 */
    load: async () => new LanguageSupport(StreamLanguage.define(await parser())),
  });
  const slot = new Compartment();
  const loader = ViewPlugin.define((view) => {
    let active = true;
    description.load().then((language) => {
      if (active) view.dispatch({ effects: slot.reconfigure(language) });
    }).catch((error) => console.warn('[milkdown] Could not load ' + name, error));
    return {
      /** 切换语言后忽略当前视图已发出的请求。 */
      destroy() { active = false; },
    };
  });
  return { name, alias: description.alias, support: [slot.of([]), loader] };
}

const codeLanguages = [
  mermaidCodeLanguage,
  languageDescription('JavaScript', ['js', 'javascript', 'jsx'], javascript),
  languageDescription('TypeScript', ['ts', 'typescript', 'tsx'], typescript),
  languageDescription('JSON', ['json'], json),
  languageDescription('HTML', ['html'], html),
  languageDescription('XML', ['xml'], xml),
  deferredLanguage('CSS', ['css'], async () => (await import('@codemirror/legacy-modes/mode/css')).css),
  deferredLanguage('SCSS', ['scss', 'sass'], async () => (await import('@codemirror/legacy-modes/mode/css')).sCSS),
  languageDescription('Python', ['py', 'python'], python),
  deferredLanguage('SQL', ['sql'], async () => (await import('@codemirror/legacy-modes/mode/sql')).standardSQL),
  languageDescription('Shell', ['bash', 'shell', 'sh', 'powershell'], shell),
  deferredLanguage('C', ['c'], async () => (await import('@codemirror/legacy-modes/mode/clike')).c),
  deferredLanguage('C++', ['cpp', 'c++'], async () => (await import('@codemirror/legacy-modes/mode/clike')).cpp),
  deferredLanguage('C#', ['cs', 'csharp', 'c#'], async () => (await import('@codemirror/legacy-modes/mode/clike')).csharp),
  deferredLanguage('Java', ['java'], async () => (await import('@codemirror/legacy-modes/mode/clike')).java),
  deferredLanguage('Kotlin', ['kotlin', 'kt'], async () => (await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  languageDescription('Go', ['go'], go),
  languageDescription('Rust', ['rust', 'rs'], rust),
  languageDescription('Ruby', ['ruby', 'rb'], ruby),
  languageDescription('YAML', ['yaml', 'yml'], yaml),
  languageDescription('TOML', ['toml'], toml),
  deferredLanguage('Dart', ['dart'], async () => (await import('@codemirror/legacy-modes/mode/clike')).dart),
];

const copyIconSvg = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true">
  <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
</svg>`;

// 与底部状态栏视图切换复用同一套预览图标，用于从源码态切到预览态。
const previewIconSvg = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true">
  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
  <circle cx="12" cy="12" r="3"/>
</svg>`;

// 与底部状态栏视图切换复用同一套代码图标，用于从预览态切回源码态。
const editIconSvg = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true">
  <polyline points="16 18 22 12 16 6"/>
  <polyline points="8 6 2 12 8 18"/>
</svg>`;

/**
 * 识别代码块工具栏等交互控件，避免只读预览区域拦截它们的点击事件。
 *
 * @param {EventTarget | null} target 事件目标。
 * @returns {boolean} 命中编辑器工具栏控件时返回 `true`。
 */
function isInteractiveToolbarTarget(target) {
  return (
    target instanceof Element &&
    !!target.closest(
        '.tools, .language-button, .preview-toggle-button, .language-picker, .lang-tag, .md-code-execution, .mermaid-diagnostic',
    )
  );
}

/**
 * 将用户输入的语言名称或别名归一化为已知语言名。
 *
 * @param {string} raw 用户输入的语言文本。
 * @returns {string} 匹配到的标准语言名；未命中时返回空字符串。
 */
function findKnownCodeLanguageName(raw) {
  const value = String(raw || '')
    .trim()
    .toLowerCase();
  if (!value) return '';
  const match = codeLanguages.find(
    (language) =>
      language.name.toLowerCase() === value ||
      language.alias.some((alias) => alias.toLowerCase() === value),
  );
  return match?.name || '';
}

/**
 * 从代码块相关 DOM 节点反查其对应的 ProseMirror 代码块节点。
 *
 * @param {any} view 当前 ProseMirror 视图。
 * @param {Element | null} dom 触发事件的 DOM 节点。
 * @returns {{pos: number, node: any, rawPos: number, depth: number} | null} 解析结果。
 */
function resolveCodeBlockNodeFromDom(view, dom) {
  if (!(dom instanceof Element)) return null;

  const rawPos = view.posAtDOM(dom, 0);
  const maxPos = view.state.doc.content.size;
  const safePos = Math.max(0, Math.min(rawPos, maxPos));
  const $pos = view.state.doc.resolve(safePos);
  if ($pos.nodeAfter?.type.name === 'code_block') {
    return { pos: safePos, node: $pos.nodeAfter, rawPos, depth: $pos.depth + 1 };
  }

  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node?.type?.name !== 'code_block') continue;
    return {
      pos: $pos.before(depth),
      node,
      rawPos,
      depth,
    };
  }

  return null;
}

/**
 * 将任意事件目标提升为可用的 DOM 元素节点。
 *
 * @param {EventTarget | null} target 原始事件目标。
 * @returns {Element | null} 对应元素节点。
 */
function getEventTargetElement(target) {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

/**
 * 在语言选择器输入框按下回车时提交代码块语言修改。
 *
 * @param {any} view 当前 ProseMirror 视图。
 * @param {KeyboardEvent} event 键盘事件。
 * @returns {boolean} 事件被消费时返回 `true`。
 */
function commitTypedCodeBlockLanguage(view, event) {
  if (isImeComposing(event)) return false;
  if (event.key !== 'Enter') return false;

  const target = getEventTargetElement(event.target);
  const input = target?.closest('input.search-input');
  const option = target?.closest('.language-list-item[data-language]');
  if (!input && !option) return false;

  const picker = target.closest('.language-picker');
  const codeBlock = target.closest('.milkdown-code-block');
  if (!picker || !codeBlock) return false;

  event.preventDefault();
  event.stopImmediatePropagation();

  const typedValue = input?.value.trim() ?? '';
  const firstListedLanguage =
    picker.querySelector('.language-list-item[data-language]')?.dataset.language || '';
  const nextLanguage =
    option?.dataset.language ||
    findKnownCodeLanguageName(typedValue) ||
    typedValue ||
    firstListedLanguage;
  if (!nextLanguage) return true;

  const resolved = resolveCodeBlockNodeFromDom(view, codeBlock);
  if (!resolved) return true;
  if (resolved.node.attrs.language !== nextLanguage) {
    view.dispatch(view.state.tr.setNodeAttribute(resolved.pos, 'language', nextLanguage));
  }

  const button = codeBlock.querySelector('.language-button');
  button?.click();
  const cmRoot = codeBlock.querySelector('.codemirror-host:not(.hidden) > .cm-editor');
  const cm = cmRoot && CodeMirrorView.findFromDOM(cmRoot);
  if (cm) {
    cm.focus();
  } else {
    button?.focus({ preventScroll: true });
  }
  return true;
}

/**
 * 判断事件目标是否位于脚注定义区域。
 *
 * @param {EventTarget | null} target 事件目标。
 * @returns {boolean} 命中脚注定义区域时返回 `true`。
 */
function isFootnoteBackrefTarget(target) {
  if (!(target instanceof Element)) return false;
  return !!target.closest('dl[data-type="footnote_definition"] .footnote-backref');
}

/** 在正文与脚注之间跳转。 */
function handleFootnoteClick(event, origins) {
  const ref = event.target.closest?.('sup[data-type="footnote_reference"]');
  const back = event.target
    .closest?.('.footnote-backref')
    ?.closest('dl[data-type="footnote_definition"]');
  if (!ref && !back) return;
  const root = event.currentTarget;
  const label = CSS.escape((ref || back).dataset.label || '');
  const origin = back && origins.get(back);
  const target = ref
    ? root.querySelector(`dl[data-type="footnote_definition"][data-label="${label}" i]`)
    : origin?.isConnected
      ? origin
      : root.querySelector(`sup[data-type="footnote_reference"][data-label="${label}" i]`);
  if (target && ref) origins.set(target, ref);
  if (target) jumpToFootnote(target, Boolean(back));
  event.preventDefault();
  event.stopPropagation();
}

/**
 * 判断事件目标是否位于不可编辑的预览节点中。
 *
 * @param {EventTarget | null} target 事件目标。
 * @returns {boolean} 命中不可编辑预览区域时返回 `true`。
 */
function isNonEditablePreviewTarget(target) {
  return (
    target instanceof Element &&
    !isInteractiveToolbarTarget(target) &&
    (!!target.closest('sup[data-type="footnote_reference"]') ||
      isFootnoteBackrefTarget(target) ||
      !!target.closest(
        [
          '.md-preview__milkdown-mermaid-inline',
          '.md-preview__milkdown-mermaid',
          '.md-preview__mermaid',
          '.md-preview__math',
          '.md-preview__html',
          '.preview-panel',
          'img[data-moki-original-src]',
          'img[data-moki-resolved-src]',
        ].join(', '),
      ))
  );
}

/** 将图表编辑光标定位到报错处。 */
function locateMermaidError(element, { source, line, column, length }) {
  const block = element.closest('.milkdown-code-block');
  if (!block) return;
  if (block.querySelector('.codemirror-host.hidden')) {
    block.querySelector('.preview-toggle-button')?.click();
  }
  requestAnimationFrame(() => {
    const host = block.querySelector('.codemirror-host:not(.hidden) .cm-editor');
    const cm = host && CodeMirrorView.findFromDOM(host);
    if (!cm || cm.state.doc.toString() !== source || line > cm.state.doc.lines) return;
    const row = cm.state.doc.line(line);
    const anchor = Math.min(row.to, row.from + (column ?? 1) - 1);
    const head = column ? Math.min(row.to, anchor + (length ?? 1)) : row.to;
    cm.dispatch({ selection: { anchor, head }, scrollIntoView: true });
    cm.focus();
  });
}

/**
 * 生成把块级渲染态公式换成源码态节点的事务。
 *
 * @param {object} state 换节点用的编辑器状态。
 * @param {number} pos 公式节点位置。
 * @param {object} node 公式节点。
 * @param {object} sourceType 块级源码态节点类型。
 * @param {boolean} fromEnd 删除方向，`true` 时去掉正文末尾的字符。
 * @param {boolean} keepValue 原样展开，不删字符。
 * @returns {object} 换好节点并落好光标的事务。
 */
function mathSourceTransaction(state, pos, node, sourceType, fromEnd, keepValue) {
  const value = node.attrs.value || '';
  const nextValue = keepValue
    ? value
    : fromEnd
      ? value.slice(0, findClusterBreak(value, value.length, false))
      : value.slice(findClusterBreak(value, 0));
  const tr = state.tr
    .replaceWith(
      pos,
      pos + node.nodeSize,
      sourceType.create(null, nextValue ? state.schema.text(nextValue) : null),
    )
    .setMeta(mathSourceEditMeta, true);
  // Delete 从开头删，紧接着输入的字符也应留在开头。双击和退格仍从公式末尾继续编辑。
  const offset = keepValue || fromEnd ? nextValue.length : 0;
  tr.setSelection(TextSelection.create(tr.doc, pos + 1 + offset));
  return tr;
}

/**
 * 创建只读预览区域的事件隔离处理器。
 *
 * @param {() => any} getEditor 用于延迟获取 Milkdown 实例的函数。
 * @returns {(event: Event) => void} 预览区域事件处理器。
 */
function createNonEditablePreviewSelectionHandler(getEditor, readOnly) {
  return /** 阻止只读预览抢占编辑选区。 */ function stopNonEditablePreviewSelection(event) {
    // 图表由窗格的图片预览器接管。保留触摸滚动和点击，避免 PM 先选中整块并滚动到块首。
    if (mermaidPreviewAt(event.target)) {
      if (event.type !== 'click' && !event.target.closest('a')) {
        if (event.type === 'mousedown' && event.button === 0) event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.target.closest?.('.knowledge-tree')) return;
    if (event.target.closest?.('img[src], .milkdown-media-inline')) return;
    if (event.target.closest?.('sup[data-type="footnote_reference"], .footnote-backref')) return;

    if (
      readOnly ||
      event.target.closest?.(`[data-type="html_block"], ${renderedMarkdownHtml}`) ||
      !isNonEditablePreviewTarget(event.target)
    )
      return;

    getEditor()?.action((ctx) => {
      const view = getLiveMilkdownView(ctx);
      if (!view) return;
      const target = event.target.closest(
        [
          '.md-preview__milkdown-mermaid-inline',
          '.md-preview__milkdown-mermaid',
          '.md-preview__mermaid',
          '.md-preview__math',
          '.md-preview__html',
          '.preview-panel',
          'img[data-moki-original-src]',
          'img[data-moki-resolved-src]',
        ].join(', '),
      );
      if (!target) return;

      try {
        let resolved = resolveCodeBlockNodeFromDom(view, target);
        if (!resolved) {
          const $pos = view.state.doc.resolve(view.posAtDOM(target, 0));
          if ($pos.nodeAfter?.isAtom) resolved = { node: $pos.nodeAfter, pos: $pos.pos };
          else {
            for (let depth = $pos.depth; depth > 0; depth -= 1) {
              if ($pos.node(depth).isAtom) {
                resolved = { node: $pos.node(depth), pos: $pos.before(depth) };
                break;
              }
            }
          }
        }
        const pos = resolved?.pos ?? -1;
        const node = resolved?.node ?? null;
        if (!node?.isAtom && !node?.isBlock) return;
        const { nodes } = view.state.schema;
        // 双击公式是进入源码态的手势。PM 用 mousedown 序列判定双击，而这条隔离链
        // 正好把 mousedown 拦掉了，所以双击只能就地在这里换成源码节点。
        if (event.type === 'dblclick' && node.type === nodes[mathBlockType]) {
          view.dispatch(
            mathSourceTransaction(
              view.state,
              pos,
              node,
              nodes[mathSourceBlockType],
              false,
              true,
            ).scrollIntoView(),
          );
          view.focus();
          return;
        }
        view.dispatch(
          view.state.tr
            // 单击只落下整块选中：自动展开那条规矩认键盘走位与大纲跳转，这一刀要避开。
            .setSelection(NodeSelection.create(view.state.doc, pos))
            .setMeta(mathBlockSelectMeta, true)
            .scrollIntoView(),
        );
        view.focus();
      } catch {
        // 少数第三方预览 DOM 无法稳定映射回 ProseMirror 节点；即便如此，
        // 事件隔离仍能阻止 ProseMirror/CodeMirror 产生无效选区。
      }
    });

    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent?.stopImmediatePropagation?.();
    event.stopImmediatePropagation?.();
  };
}

/**
 * 将 HTML 占位节点渲染为只读 HTML 预览。
 *
 * @param {Element} root 编辑器根节点。
 * @returns {void}
 */
function renderMilkdownHtml(root) {
  root.querySelectorAll('span[data-type="html"]').forEach((node) => {
    const value = node.dataset.value || node.textContent || '';
    if (node.dataset.renderedValue === value) return;
    node.classList.add('md-preview__html');
    node.setAttribute('contenteditable', 'false');
    node.tabIndex = -1;
    // 成对排版标签通过文本装饰显示，单独渲染开始标签会多出空的高亮色块。
    node.innerHTML = inlineHtmlTag(value) ? '' : sanitizeMilkdownHtml(value);
    node.dataset.renderedValue = value;
  });
}

/**
 * 将数学节点渲染为 KaTeX 结果。
 *
 * @param {Element} root 编辑器根节点。
 * @returns {void}
 */
function renderMilkdownMath(root) {
  root.querySelectorAll(`div[data-type="${mathBlockType}"]`).forEach((node) => {
    const value = node.dataset.value || node.textContent || '';
    if (!value || node.dataset.renderedValue === value) return;
    try {
      katex.render(value, node, {
        throwOnError: false,
        strict: false,
        displayMode: true,
      });
      node.dataset.renderedValue = value;
    } catch {
      node.textContent = value;
      node.dataset.renderedValue = value;
    }
  });
}

/** 同步已解析的 Markdown，仅派发最小差异，保留光标及单步撤销。 */
function applyParsedMarkdown(view, next) {
  const { doc } = view.state;
  const start = doc.content.findDiffStart(next.content);
  if (start != null) {
    const { a, b } = doc.content.findDiffEnd(next.content);
    const overlap = Math.max(0, start - Math.min(a, b));
    const tr = view.state.tr.replace(start, a + overlap, next.slice(start, b + overlap));
    if (!tr.doc.eq(next)) tr.replaceWith(0, tr.doc.content.size, next.content);
    view.dispatch(tr);
  }
}

const milkdownFirstLinePlaceholder = $prose(() => new Plugin({
  props: {
    /** 提供即时渲染的节点装饰。 */
    decorations({ doc }) {
      const first = doc.firstChild;
      if (doc.childCount !== 1 || first?.type.name !== 'paragraph' || first.content.size) return null;
      return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'moki-first-line-placeholder' })]);
    },
  },
}));

/** 取得仍然有效的编辑视图。 */
function getLiveMilkdownView(ctx) {
  // Milkdown 在创建 ProseMirror 视图前会先注入占位对象。
  const view = ctx.isInjected(editorViewCtx) ? ctx.get(editorViewCtx) : undefined;
  return view?.state?.doc && !view.isDestroyed ? view : undefined;
}

/**
 * 失焦和页面离开可能早于 selectionchange，编辑器状态里的选区此时还没更新。
 * 将正文内的原生选区直接映射为文档坐标，保留选择方向，不派发事务或移动焦点。
 */
function readMilkdownSelection(view) {
  const { doc, selection } = view.state;
  const saved = { anchor: selection.anchor, head: selection.head };
  if (view.isDestroyed || view.composing || !(selection instanceof TextSelection)) {
    return saved;
  }
  const native = view.root.getSelection?.() ?? view.dom.ownerDocument.getSelection();
  // 失焦后仍然选中的文字应保留；空光标则只在编辑器聚焦时可信。
  if (
    native?.rangeCount !== 1 ||
    (native.isCollapsed && !view.hasFocus()) ||
    !view.dom.contains(native.anchorNode) ||
    !view.dom.contains(native.focusNode)
  ) {
    return saved;
  }
  try {
    const anchor = view.posAtDOM(native.anchorNode, native.anchorOffset, 1);
    const head = view.posAtDOM(native.focusNode, native.focusOffset, 1);
    return anchor >= 0 && head >= 0 && anchor <= doc.content.size && head <= doc.content.size
      ? { anchor, head } : saved;
  } catch {
    // 节点视图可能正在重建，无法映射时保留编辑器已提交的选区。
    return saved;
  }
}

/** 创建并连接即时渲染编辑器的各项交互。 */
/**
 * 核心 Milkdown 实例。
 *
 * 负责挂载编辑器、向外暴露工具栏操作能力，并把编辑中的 Markdown
 * 通过 `editorBuffer`、脏状态与自动保存节流器同步给应用其余部分。
 */
function MilkdownInner(
  {
    activeTabId,
    className,
    content,
    contentRevision,
    fontSize,
    lineHeight,
    onAutoSave,
    active,
    readOnly,
    onDraftChange,
    comparisonLayout,
    comparisonSource,
    comparisonPath,
    onReady,
    onActiveTextColorChange,
    previewBoundsRef,
  },
  ref,
) {
  const { t } = useTranslation();
  const isComparison = comparisonSource !== undefined;
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  const onActiveTextColorChangeRef = useRef(onActiveTextColorChange);
  onActiveTextColorChangeRef.current = onActiveTextColorChange;
  const activeRef = useRef(active);
  activeRef.current = active;
  const lastReportedTextColorRef = useRef(undefined);
  const comparisonLayoutRef = useRef(comparisonLayout);
  comparisonLayoutRef.current = comparisonLayout;
  const syncedComparisonRef = useRef(comparisonSource);
  const wrapperRef = useRef(null);
  const footnoteOrigins = useRef(new WeakMap());
  const editorRef = useRef(null);
  const currentTabIdRef = useRef(activeTabId);
  const onAutoSaveRef = useRef(onAutoSave);
  const saveTimerRef = useRef(null);
  const cursorRef = useRef(null);
  const publishedMarkdownRef = useRef(null);
  const publishedDocumentRef = useRef(null);
  // 序列化器内部按 LF 计算选区和标记位置，写回缓冲区与共享历史时才恢复文件中的换行符。
  const fileLineEnding = useMemo(() => content?.match(/\r\n?|\n/)?.[0] ?? '\n', [content]);
  /** 按打开文档的换行约定输出 Markdown，避免给代码块里尚存的 CRLF 叠加回车。 */
  const fileText = useCallback(
    (text) => fileLineEnding === '\n' ? text : text.replace(/\r\n?|\n/g, fileLineEnding),
    [fileLineEnding],
  );
  const mermaidRootsRef = useRef(new Map());
  const [inlinePreviews, setInlinePreviews] = useState([]);
  const [readyEditor, setReadyEditor] = useState(null);
  const [codeLanguageMenu, setCodeLanguageMenu] = useState(null);
  /** 收起代码语言菜单。 */
  const closeCodeLanguageMenu = useCallback(() => setCodeLanguageMenu(null), []);
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root || readOnly) return undefined;
    /** 读取事件携带的语言菜单参数。 */
    const open = (event) => setCodeLanguageMenu(event.detail);
    root.addEventListener(CODE_FENCE_LANGUAGE_EVENT, open);
    return () => root.removeEventListener(CODE_FENCE_LANGUAGE_EVENT, open);
  }, [readOnly]);
  const [mathCompletion, setMathCompletion] = useState(null);
  /** 关闭公式补全。 */
  const closeMathCompletion = useCallback(() => setMathCompletion(null), []);
  useEffect(() => {
    const root = wrapperRef.current;
    if (!root || readOnly) return undefined;
    /** 显示事件指定的公式候选项。 */
    const open = (event) => setMathCompletion(event.detail);
    root.addEventListener(MATH_COMPLETION_EVENT, open);
    return () => root.removeEventListener(MATH_COMPLETION_EVENT, open);
  }, [readOnly]);

  useEffect(() => {
    /** 重绘当前文本颜色。 */
    const recolour = (event) => {
      if (!activeRef.current || readOnly) return;
      const { index, color, fromColor } = event.detail || {};
      const editor = editorRef.current;
      if (!editor || index == null || !color) return;
      try {
        editor.action((ctx) =>
          updateMilkdownNoteMarkColor(
            ctx.get(editorViewCtx),
            milkdownTextColorMark.type(ctx),
            index,
            color,
            fromColor,
          ),
        );
      } catch {
        // 编辑器在销毁与重建之间可能暂时不可用，下一次变化时再同步。
      }
    };
    window.addEventListener('mokidown:note-mark-color', recolour);
    return () => window.removeEventListener('mokidown:note-mark-color', recolour);
  }, [readOnly]);
  const inlinePreviewId = useRef(0);
  const inlinePreviewSources = useRef(new Map());
  const [renderTick, setRenderTick] = useState(0);
  const mediaToolsRef = useRef(null);
  /** 定位正在操作的媒体视图。 */
  const getMediaView = useCallback(() => {
    const editor = editorRef.current;
    return editor?.status === 'Created' ? editor.action(getLiveMilkdownView) : undefined;
  }, []);
  const contextMenuSelection = useRef(null);
  const { menu, openMenu, closeMenu } = useEditorContextMenu(`${activeTabId}:${contentRevision}`);
  useEffect(() => {
    if (active) return;
    closeMenu();
    closeCodeLanguageMenu();
    closeMathCompletion();
  }, [active, closeCodeLanguageMenu, closeMathCompletion, closeMenu]);
  /** 按当前选区生成快捷菜单。 */
  const handleContextMenu = (event) => {
    const selection = contextMenuSelection.current || selectedRange(event.currentTarget);
    contextMenuSelection.current = null;
    const editor = editorRef.current;
    if (!editor || readOnly || event.target.closest('input, textarea, button, select')) return;
    const items = milkdownContextItems({
      editor,
      target: event.target,
      selectionRoot: event.currentTarget,
      domRange: selection,
      x: event.clientX,
      y: event.clientY,
      documentPath,
      t: i18n.t.bind(i18n),
      canReplayHistory: isComparison
        ? undefined
        : (direction) => hasMarkdownUndoStep(activeTabId, direction),
      replayHistory: isComparison ? undefined : replayHistory,
    });
    openMenu(event, items, 'wysiwyg');
  };
  const { openFileFromPath } = useFileManager();
  const markTabDirty = useEditorStore((s) => s.markTabDirty);
  const openImageTab = useEditorStore((s) => s.openImageTab);
  const documentPath = useMemo(() => {
    if (comparisonPath != null) return comparisonPath;
    return useEditorStore.getState().tabs.find((tab) => tab.id === activeTabId)?.path || '';
  }, [activeTabId, comparisonPath]);

  currentTabIdRef.current = activeTabId;
  onAutoSaveRef.current = onAutoSave;

  useLayoutEffect(() => {
    if (!active || !activeTabId || readOnly || isComparison) return undefined;
    let timer;
    /** 切回标签时立即取当前正文，连续输入时只统计最新缓冲，旧版本不能覆盖新标签的页脚。 */
    const refreshCount = () => {
      timer = null;
      const state = useEditorStore.getState();
      const tab = state.getActiveTab();
      if (tab?.id !== activeTabId || (tab.contentRevision ?? 0) !== contentRevision) return;
      const count = tab.content?.length ?? 0;
      if (state.characterCount !== count) state.setCharacterCount(count);
    };
    refreshCount();
    const unsubscribe = subscribe((ids) => {
      if (ids.has(activeTabId) && !timer) timer = setTimeout(refreshCount, 250);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [active, activeTabId, contentRevision, isComparison, readOnly]);

  /**
   * 将编辑器内部变更批量转发到应用层副作用。
   *
   * 这里把内容缓冲、脏标记与自动保存拆成不同节流窗口，
   * 避免每次按键都立刻触发整条 React/Zustand 链路。
   */
  const scheduleEditorSideEffects = useCallback(
    (markdown) => {
      const tabId = currentTabIdRef.current;
      if (!tabId || readOnly) return;
      if (isComparison) {
        onDraftChangeRef.current(markdown);
        return;
      }

      setBuffer(tabId, markdown);

      // 保存后才触发的延迟回调会再次点亮未保存标记。
      markTabDirty(tabId, true);

      if (!saveTimerRef.current) {
        saveTimerRef.current = setTimeout(() => {
          saveTimerRef.current = null;
          const current = useEditorStore.getState().tabs.find((tab) => tab.id === tabId);
          if (current && (current.contentRevision ?? 0) === contentRevision)
            onAutoSaveRef.current?.(tabId);
        }, 300);
      }
    },
    [contentRevision, isComparison, markTabDirty, readOnly],
  );

  /** 向工作区同步编辑缓冲内容。 */
  const publishEditorContent = useCallback(
    (ctx) => {
      if (readOnly) return;
      const view = getLiveMilkdownView(ctx);
      if (!view) return;
      const tab = useEditorStore.getState().tabs.find((item) => item.id === activeTabId);
      if (
        !isComparison &&
        (!tab ||
          (tab.contentRevision ?? 0) !== contentRevision ||
          currentTabIdRef.current !== activeTabId)
      )
        return;
      const doc = persistentMilkdownDocument(view.state);
      if (publishedDocumentRef.current?.eq(doc)) return;
      const markdown = fileText(ctx.get(serializerCtx)(doc));
      publishedDocumentRef.current = doc;
      if (markdown === publishedMarkdownRef.current) return;
      publishedMarkdownRef.current = markdown;
      scheduleEditorSideEffects(markdown);
      setRenderTick((value) => value + 1);
    },
    [activeTabId, contentRevision, fileText, isComparison, readOnly, scheduleEditorSideEffects],
  );

  /** 按共享历史回放撤销或重做。 */
  const replayHistory = (direction) =>
    editorRef.current?.action((ctx) => {
      const view = getLiveMilkdownView(ctx);
      if (!view) return false;
      publishEditorContent(ctx);
      const result = replayMilkdownHistory(ctx, view, activeTabId, direction);
      if (!result) return false;
      publishedDocumentRef.current = persistentMilkdownDocument(view.state);
      publishedMarkdownRef.current = fileText(result.serialized);
      scheduleEditorSideEffects(result.text);
      setRenderTick((value) => value + 1);
      return true;
    });

  const editorInfo = useEditor(
    (root) => {
      let foldSerializer;
      const foldBridge =
        !isComparison &&
        createMilkdownFoldBridge(activeTabId, content || '', (state) => {
          const doc = persistentMilkdownDocument(state);
          if (doc === publishedDocumentRef.current) return publishedMarkdownRef.current;
          return foldSerializer(doc);
        });
      const editor = Editor.make()
        .config((ctx) => {
          configureEditingWhitespace(ctx, { readOnly: readOnly && !isComparison });
          configureEditingTables(ctx);
          configureEditingReferences(ctx);
          configureCodeBlockMetadata(ctx);
          if (!readOnly) disablePresetMarkdownShortcuts(ctx);
          ctx.set(rootCtx, root);
          ctx.set(defaultValueCtx, content || '');
          ctx.set(katexOptionsCtx.key, {
            throwOnError: false,
            strict: false,
          });
          ctx.set(codeBlockConfig.key, {
            ...ctx.get(codeBlockConfig.key),
            extensions: readOnly ? codeBlockExtensions : [
              ...codeBlockExtensions,
              codeBlockInlineAi(
                () => activeRef.current,
                (cm) => {
                  const block = cm.dom.closest('.milkdown-code-block');
                  return resolveCodeBlockNodeFromDom(ctx.get(editorViewCtx), block)?.node.attrs.language || 'plaintext';
                },
              ),
            ],
            languages: codeLanguages,
            expandIcon: '',
            searchIcon: '',
            clearSearchIcon: 'x',
            searchPlaceholder: 'Search language',
            noResultText: 'No result',
            copyText: '',
            copyIcon: copyIconSvg,
            /** 序列化选区并写入剪贴板。 */
            onCopy: () =>
              useNotificationStore
                .getState()
                .notify('success', i18n.t('preview.copiedToClipboard'), '', 2500),
            /** 绘制代码块语言选择器。 */
            renderLanguage: (language) => getLangDisplay(language),
            /** 挂载代码块的渲染预览。 */
            renderPreview: (language, source) => {
              const mermaid = /^mermaid$/i.test(language || '');
              if (!mermaid && !/^(tree|mgtree)$/i.test(language || '')) return null;
              const id = String(++inlinePreviewId.current);
              const className = mermaid ? 'md-preview__milkdown-mermaid-inline' : 'milkdown-knowledge-tree';
              inlinePreviewSources.current.set(id, { source, mermaid });
              // Milkdown 会清理并复制预览 HTML，等副本进入编辑器 DOM 后再挂载到实际占位节点。
              return `<div class="${className}" data-inline-preview="${id}" contenteditable="false"></div>`;
            },
            /** 绘制源码和预览切换入口。 */
            previewToggleButton: (previewOnlyMode) =>
              previewOnlyMode ? editIconSvg : previewIconSvg,
            previewOnlyByDefault: true,
            previewLabel: 'Preview',
            previewLoading: 'Rendering...',
          });
          ctx.update(editorViewOptionsCtx, (prev) => ({
            ...prev,
            /** 检查当前文档是否允许输入。 */
            editable: () => !readOnly,
            attributes: {
              class: readOnly ? 'milkdown-editor milkdown-editor--readonly' : 'milkdown-editor',
              'aria-label': 'Markdown WYSIWYG editor',
            },
          }));
        })
        .use((ctx) => async () => {
          await ctx.wait(EditorViewReady);
          const view = getLiveMilkdownView(ctx);
          if (editor !== editorRef.current || !view) return;
          // Milkdown 会先移除 serializerCtx 再销毁视图，保留序列化器以便最后一次采集折叠行号。
          if (foldBridge) foldSerializer = ctx.get(serializerCtx);
          const selection = !readOnly && initialEditingSelection(view.state);
          if (selection) view.dispatch(view.state.tr.setSelection(selection));
          if (foldBridge) restoreMilkdownFolds(view, foldBridge.initialFolds(view.state.doc));
          if (!readOnly) {
            publishedDocumentRef.current = persistentMilkdownDocument(view.state);
            publishedMarkdownRef.current = content || '';
          }
        })
        .use(documentMetadataPlugin)
        .use(markdownTextColorPlugin)
        .use(markdownHtmlPlugin)
        .use(milkdownTextColorMark)
        .use(
          $prose(
            (ctx) =>
              new Plugin({
                /** 监听编辑视图并上报活动状态。 */
                view(initialView) {
                  /** 从当前视图读取待上报状态。 */
                  const report = (view) => {
                    const next = activeRef.current
                      ? getActiveMilkdownTextColor(view.state, milkdownTextColorMark.type(ctx))
                      : null;
                    if (next !== lastReportedTextColorRef.current) {
                      lastReportedTextColorRef.current = next;
                      onActiveTextColorChangeRef.current?.(next);
                    }
                  };
                  report(initialView);
                  return {
                    /** 视图变化时同步状态。 */
                    update(view) {
                      report(view);
                    },
                    /** 卸载上报监听。 */
                    destroy() {
                      if (lastReportedTextColorRef.current !== null) {
                        lastReportedTextColorRef.current = null;
                        onActiveTextColorChangeRef.current?.(null);
                      }
                    },
                  };
                },
              }),
          ),
        )
        .use(milkdownTableKeys)
        .use(commonmark.filter((plugin) =>
          plugin !== createCodeBlockInputRule && !remarkInlineLinkPlugin.includes(plugin)))
        .use(milkdownReferences)
        .use(milkdownLinkView)
        .use(orderInlineCodeBeforeTextColor)
        .use(milkdownInlineCodeTextColorBridge)
        .use(
          gfm.filter(
            (plugin) =>
              ![
                insertTableInputRule,
                wrapInTaskListInputRule,
                footnoteDefinitionSchema,
                footnoteReferenceSchema,
              ].includes(plugin),
          ),
        )
        .use(footnoteDefinitionWithBackref)
        .use(footnoteReferenceLink)
        .use(milkdownTableView)
        .use(htmlBlockSchema)
        .use(htmlBlockView)
        .use(detailsBlockSchema)
        .use(detailsBlockView)
        .use(milkdownInlineHtml)
        .use(taskListSpacingPlugin)
        .use(milkdownRawText)
        .use(milkdownTaskListCheckboxes(taskListMarker, convertTaskListMarker))
        .use(taskListInputRule)
        .use(mathPlugins)
        .use(milkdownHistory)
        .use(milkdownMediaEditor)
        .use(milkdownMediaImageView)
        .use(codeBlockComponent)
        .use(milkdownBlockSelection);

      if (foldBridge) {
        editor.use($prose(() => createMilkdownHeadingFoldsPlugin(foldBridge)));
        editor.use(milkdownOutlineHighlight);
      }
      if (!readOnly) {
        editor.use(
          $prose((ctx) => createMilkdownInlineAi(
            (source) => ctx.get(parserCtx)(source),
            () => activeRef.current,
          )),
        );
      }
      if (!readOnly && !isComparison) {
        editor.use(milkdownFirstLinePlaceholder);
        editor.use(
          milkdownSharedHistory(activeTabId, () => {
            const store = useEditorStore.getState();
            const tab = store.tabs.find((item) => item.id === activeTabId);
            return tab && (tab.contentRevision ?? 0) === contentRevision;
          }, fileText),
        );
        editor.use(milkdownEditingScroll);
        editor.use(
          $prose(
            (ctx) =>
              new Plugin({
                /** 建立延迟更新任务。 */
                view: () => {
                  let timer;
                  return {
                    /** 内容改变后调度更新。 */
                    update(view, previous) {
                      if (view.state.doc === previous.doc) {
                        cursorRef.current?.move();
                        return;
                      }
                      clearTimeout(timer);
                      timer = setTimeout(() => {
                        publishEditorContent(ctx);
                        cursorRef.current?.refresh();
                      }, 200);
                    },
                    /** 卸载时取消待执行任务。 */
                    destroy() {
                      clearTimeout(timer);
                    },
                  };
                },
              }),
          ),
        );
      }
      if (!readOnly)
        editor
          .use(milkdownHotkeys)
          .use(milkdownMarkdownPaste)
          .use(clipboard)
          .use(milkdownEditingFlow)
          .use(milkdownGapCursor)
          .use(milkdownInlineSyntaxSource)
          .use(milkdownLiveSyntax)
          .use(milkdownInlineLinkRule);
      if (isComparison)
        editor.use(
          $prose(
            (ctx) =>
              new Plugin({
                key: comparisonLayoutKey,
                state: {
                  /** 创建初始对比标记。 */
                  init: (_, { doc }) => comparisonDecorations(doc, comparisonLayoutRef.current),
                  /** 根据事务刷新对比范围。 */
                  apply(tr, decorations) {
                    const layout = tr.getMeta(comparisonLayoutKey);
                    if (layout) return comparisonDecorations(tr.doc, layout);
                    // 等待工作线程返回结果时沿用原有块的折叠和对齐状态。
                    return tr.docChanged ? mapComparisonDecorations(decorations, tr) : decorations;
                  },
                },
                props: {
                  /** 向视图提供差异装饰。 */
                  decorations: (state) => comparisonLayoutKey.getState(state),
                },
                /** 绑定对比行位置读取器。 */
                view: (view) => ({
                  destroy: bindComparisonLineReader(view, () => comparisonLayoutRef.current),
                  /** 编辑正文变化后同步视图状态。 */
                  update(view, previous) {
                    if (readOnly || view.state.doc === previous.doc) return;
                    queueMicrotask(() => {
                      if (!view.isDestroyed) publishEditorContent(ctx);
                    });
                  },
                }),
              }),
          ),
        );

      editorRef.current = editor;
      return editor;
    },
    [activeTabId, content, isComparison, readOnly, publishEditorContent],
  );

  // React 端 loading 可能属于刚卸载的实例。只有本次创建完成且视图就绪才绑定光标和对比布局。
  const mountedEditor = editorInfo.get();
  const editorLoading = editorInfo.loading || !mountedEditor || mountedEditor !== editorRef.current ||
    mountedEditor.status !== 'Created' || !getMediaView();
  const viewportReady = !editorLoading && readyEditor === mountedEditor;
  useLayoutEffect(() => {
    if (!active || !viewportReady || isComparison || readOnly || !activeTabId) return undefined;
    const view = getMediaView();
    if (!view) return undefined;
    const cursor = bindMilkdownCursor(view, activeTabId, contentRevision);
    cursorRef.current = cursor;
    return () => {
      cursor.destroy();
      cursorRef.current = null;
    };
  }, [active, activeTabId, contentRevision, getMediaView, isComparison, readOnly, viewportReady]);
  const windowParagraphs = !isComparison && content?.length >= 100_000;
  useParagraphWindow(wrapperRef, windowParagraphs && viewportReady, activeTabId, fontSize, lineHeight);
  useLayoutEffect(() => {
    if (editorLoading || (!isComparison && !active) || viewportReady) return undefined;
    const root = wrapperRef.current;
    const editor = editorRef.current;
    // 代码视图加载较慢或失败时，仍需及时显示正文。
    const deadline = performance.now() + 400;
    let frame = 0;
    /** 在定位前准备可见区域。 */
    const prepareViewport = () => {
      if (editorRef.current !== editor) return;
      if (!isComparison && root && performance.now() < deadline && hasPendingMilkdownCodeBlocks(root)) {
        frame = requestAnimationFrame(prepareViewport);
      } else {
        setReadyEditor(editor);
      }
    };
    prepareViewport();
    return () => cancelAnimationFrame(frame);
  }, [active, editorLoading, isComparison, viewportReady]);
  useLayoutEffect(() => {
    if (!active) {
      if (lastReportedTextColorRef.current !== null) {
        lastReportedTextColorRef.current = null;
        onActiveTextColorChangeRef.current?.(null);
      }
      return;
    }
    if (editorLoading) return;
    try {
      editorRef.current?.action((ctx) => {
        const next = getActiveMilkdownTextColor(
          ctx.get(editorViewCtx).state,
          milkdownTextColorMark.type(ctx),
        );
        if (next !== lastReportedTextColorRef.current) {
          lastReportedTextColorRef.current = next;
          onActiveTextColorChangeRef.current?.(next);
        }
      });
    } catch {
      // 视图挂载后再读取文字颜色。
    }
  }, [active, editorLoading]);

  useLayoutEffect(() => {
    if (viewportReady) onReady?.();
  }, [onReady, viewportReady]);

  useEffect(() => {
    if (!active || isComparison || readOnly || editorLoading) return;
    return registerPluginEditor(
      () => (activeRef.current ? activeTabId : null),
      (edits) => {
        const tab = useEditorStore.getState().tabs.find((t) => t.id === activeTabId);
        if (!tab || (tab.contentRevision ?? 0) !== contentRevision || !editorRef.current)
          throw new Error(i18n.t('pluginErrors.readBeforeEdit'));
        const source = mergeEdits(getBuffer(tab.id, tab.content), edits);
        return editorRef.current.action((ctx) => {
          const view = getLiveMilkdownView(ctx);
          if (!view || view.composing) throw new Error(i18n.t('pluginErrors.composing'));
          const next = ctx.get(parserCtx)(source);
          if (!next) throw new Error(i18n.t('pluginErrors.richTextEdits'));
          applyParsedMarkdown(view, next);
          publishedDocumentRef.current = persistentMilkdownDocument(view.state);
          publishedMarkdownRef.current = fileText(ctx.get(serializerCtx)(publishedDocumentRef.current));
          scheduleEditorSideEffects(source);
          return source;
        });
      },
    );
  }, [
    active,
    activeTabId,
    contentRevision,
    editorLoading,
    fileText,
    isComparison,
    readOnly,
    scheduleEditorSideEffects,
  ]);

  useLayoutEffect(() => {
    if (!isComparison || editorLoading || syncedComparisonRef.current === comparisonSource)
      return;
    editorRef.current?.action((ctx) => {
      const view = getLiveMilkdownView(ctx);
      if (!view) return;
      syncedComparisonRef.current = comparisonSource;
      if (comparisonSource === publishedMarkdownRef.current) return;
      const next = ctx.get(parserCtx)(comparisonSource);
      if (!next) return;
      applyParsedMarkdown(view, next);
      publishedDocumentRef.current = persistentMilkdownDocument(view.state);
      publishedMarkdownRef.current = comparisonSource;
    });
  }, [comparisonSource, editorLoading, isComparison]);

  useLayoutEffect(() => {
    if (!isComparison || editorLoading || !comparisonLayout) return;
    editorRef.current?.action((ctx) => {
      const view = getLiveMilkdownView(ctx);
      if (!view) return;
      view.dispatch(
        view.state.tr.setMeta(comparisonLayoutKey, comparisonLayout).setMeta('addToHistory', false),
      );
    });
  }, [comparisonLayout, editorLoading, isComparison]);

  /** 解析源代码对应的渲染位置。 */
  const resolveCodeTarget = useCallback(
    (language, index) => {
      const view = getMediaView();
      if (!view || !Number.isSafeInteger(index) || index < 1) return null;
      let count = 0;
      let target = null;
      view.state.doc.descendants((node, pos) => {
        if (
          node.type.name !== 'code_block' ||
          normalizeCodeLanguage(node.attrs.language || '') !== normalizeCodeLanguage(language)
        )
          return;
        if (++count === index) {
          // 知识树可以指向折叠的代码本身，也可能隔着多层标题和列表。
          revealMilkdownOutlineTarget(view, pos);
          target = view.nodeDOM(pos);
        }
        return false;
      });
      return target instanceof HTMLElement ? target : null;
    },
    [getMediaView],
  );
  const jumpToCode = useCodeBlockNavigation(
    activeTabId,
    resolveCodeTarget,
    active && !isComparison && !editorLoading,
  );
  const showOutlineJump = useMarkdownJumpFeedback(active && !isComparison ? activeTabId : null);
  const outlineMap = useRef(null);

  useEffect(() => {
    if (editorLoading || readOnly) return undefined;
    const editor = editorRef.current;
    if (isComparison) {
      const wrapper = wrapperRef.current;
      if (!editor || !wrapper) return undefined;
      return registerSnapshotSource(wrapper, () =>
        extractMilkdownSnapshot(editor, null, documentPath.split(/[\\/]/).pop(), documentPath),
      );
    }
    const stopFlusher = registerEditorBufferFlusher(
      () => activeTabId,
      () => editor?.action(publishEditorContent),
    );
    const stopSnapshot = registerSnapshotSource('milkdown', () => {
      if (!editor) return null;
      const tab = useEditorStore.getState().tabs.find((item) => item.id === activeTabId);
      return extractMilkdownSnapshot(editor, null, tab?.name || '', tab?.path || documentPath);
    });
    return () => {
      stopFlusher();
      stopSnapshot();
    };
  }, [activeTabId, documentPath, editorLoading, isComparison, readOnly, publishEditorContent]);

  useDocumentScrollState(
    wrapperRef,
    activeTabId,
    'milkdownScroll',
    !isComparison && !editorLoading,
  );
  useEffect(() => {
    if (isComparison || editorLoading || readOnly) return undefined;
    const editor = editorRef.current;
    if (!editor) return undefined;
    let stopView;
    editor.action((ctx) => {
      const view = getLiveMilkdownView(ctx);
      if (!view) return;
      const saved = getDocumentViewState(activeTabId, 'milkdown');
      if (saved && Number.isFinite(saved.anchor) && Number.isFinite(saved.head)) {
        const end = view.state.doc.content.size;
        const anchor = Math.max(0, Math.min(end, saved.anchor));
        const head = Math.max(0, Math.min(end, saved.head));
        const selection = TextSelection.between(
          view.state.doc.resolve(anchor),
          view.state.doc.resolve(head),
        );
        view.dispatch(view.state.tr.setSelection(selection).setMeta(milkdownPreserveScroll, true));
      }
      stopView = registerDocumentViewState(
        'milkdown',
        () => activeTabId,
        () => readMilkdownSelection(view),
      );
    });
    /** 保存工具栏操作前的选区。 */
    const saveSelection = () => {
      if (wrapperRef.current?.contains(document.getSelection()?.anchorNode))
        requestDocumentViewStateSave();
    };
    document.addEventListener('selectionchange', saveSelection);
    return () => {
      stopView?.();
      document.removeEventListener('selectionchange', saveSelection);
    };
  }, [activeTabId, editorLoading, isComparison, readOnly]);

  useImperativeHandle(
    ref,
    () => ({
      /** 取得当前编辑器实例。 */
      getEditor: () => editorRef.current,
      /** 读取光标所在文字颜色。 */
      getActiveTextColor: () => {
        let color = null;
        try {
          editorRef.current?.action((ctx) => {
            color = getActiveMilkdownTextColor(
              ctx.get(editorViewCtx).state,
              milkdownTextColorMark.type(ctx),
            );
          });
        } catch {
          color = null;
        }
        return color;
      },
      /** 读取最新 Markdown 正文。 */
      getCurrentValue: () => {
        const markdown = editorRef.current?.action((ctx) => {
          const view = getLiveMilkdownView(ctx);
          if (view) return fileText(ctx.get(serializerCtx)(persistentMilkdownDocument(view.state)));
        });
        if (markdown != null) return markdown;
        return isComparison ? content ?? '' : getBuffer(activeTabId, content ?? '');
      },
      /** 将工具栏操作转换为编辑器命令。 */
      handleToolbarAction(action) {
        let handled = false;
        editorRef.current?.action((ctx) => {
          const view = getLiveMilkdownView(ctx);
          if (!view) return;
          const commands = ctx.get(commandsCtx);
          /** 调用命令并记录是否已处理。 */
          const run = (command, payload) => {
            handled = Boolean(commands.call(command.key, payload));
            view.focus();
          };

          switch (action?.command) {
            case 'bold':
              run(toggleStrongCommand);
              break;
            case 'italic':
              handled = toggleMark(emphasisSchema.type(ctx), { marker: '*' })(
                view.state,
                view.dispatch.bind(view),
              );
              view.focus();
              break;
            case 'strikethrough':
              run(toggleStrikethroughCommand);
              break;
            case 'textColor': {
              const markType = milkdownTextColorMark.type(ctx);
              handled = action.clear
                ? clearMilkdownTextColor(view, markType)
                : applyMilkdownTextColor(view, markType, action.color);
              view.focus();
              break;
            }
            case 'heading':
              run(wrapInHeadingCommand, action.level || 1);
              break;
            case 'blockquote':
              run(wrapInBlockquoteCommand);
              break;
            case 'table':
              run(insertTableCommand, { row: action.rows || 3, col: action.columns || 3 });
              break;
            case 'code':
              run(createCodeBlockCommand, '');
              break;
            case 'link':
            case 'image':
              mediaToolsRef.current?.open(action.command);
              handled = true;
              break;
            case 'taskList':
              {
                const paragraph = paragraphSchema.type(ctx).createAndFill();
                const item = listItemSchema.type(ctx).create({ checked: false }, paragraph);
                const list = bulletListSchema.type(ctx).create(null, item);
                view.dispatch(view.state.tr.replaceSelectionWith(list).scrollIntoView());
              }
              handled = true;
              view.focus();
              break;
            case 'hr':
              run(insertHrCommand);
              break;
            default:
              handled = false;
          }
        });
        return handled;
      },
      /** 在选区插入文本。 */
      insertText(text) {
        if (getMediaView()) editorRef.current?.action(insert(text, true));
      },
      /** 使用指定标记包围选区。 */
      wrapSelection(before, after) {
        editorRef.current?.action((ctx) => {
          const view = getLiveMilkdownView(ctx);
          if (!view) return;
          const { from, to, empty } = view.state.selection;
          if (empty) {
            insert(`${before}${after}`, true)(ctx);
            return;
          }
          const selected = getMarkdown({ from, to })(ctx);
          replaceRange(`${before}${selected}${after}`, { from, to })(ctx);
        });
      },
    }),
    [activeTabId, content, fileText, getMediaView, isComparison],
  );

  useEffect(() => {
    if (isComparison || editorLoading || !wrapperRef.current || isAndroidRuntime())
      return undefined;
    return attachCodeBlockExecutions({
      root: wrapperRef.current,
      documentId: activeTabId,
      filePath: documentPath,
      fileName:
        useEditorStore.getState().tabs.find((tab) => tab.id === activeTabId)?.name || 'Markdown',
      getView: getMediaView,
    });
  }, [activeTabId, documentPath, editorLoading, getMediaView, isComparison]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    const images = createMarkdownImageHydrator(wrapper, documentPath);
    /** 刷新图片与内嵌内容的渲染。 */
    const run = () => {
      images.refresh();
      renderMilkdownHtml(wrapper);
      renderMilkdownMath(wrapper);
    };

    const stop = observeMarkdownEnhancements(
      wrapper,
      `img[src], span[data-type="html"], div[data-type="${mathBlockType}"]`,
      run,
      ['data-value', 'src'],
    );

    return () => {
      stop();
      images.dispose();
    };
  }, [documentPath, readOnly]);

  useEffect(() => {
    if (!readOnly || isComparison) return undefined;
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    // 独立只读视图才需要 Prism。异步模块返回时可能已经切换文件或卸载。
    let disposed = false;
    let stop;
    void importWithRetry(() => import('./milkdownReadOnlyCodeBlocks'))
      .then(({ enhanceCodeBlocks }) => {
        if (disposed) return;
        const mermaidRoots = mermaidRootsRef.current;
        stop = observeMarkdownEnhancements(wrapper, 'pre', () => {
          enhanceCodeBlocks(wrapper, { mermaidRoots });
        });
      })
      .catch((error) => {
        if (!disposed) console.warn('[milkdown] Could not load read-only code blocks:', error);
      });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [isComparison, readOnly, renderTick]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;
    /** 触发预览资源更新。 */
    const refresh = () => {
      const next = [...wrapper.querySelectorAll('[data-inline-preview]')]
        .flatMap((element) => {
          const id = element.dataset.inlinePreview;
          const preview = ghostDiagramPreview(element) ?? inlinePreviewSources.current.get(id);
          return preview ? [{ element, id, ...preview }] : [];
        });
      setInlinePreviews((entries) => {
        if (
          entries.length === next.length &&
          entries.every((entry, index) => entry.element === next[index].element)
        )
          return entries;
        for (const entry of entries)
          if (!next.some((item) => item.id === entry.id))
            inlinePreviewSources.current.delete(entry.id);
        return next;
      });
    };
    const observer = new MutationObserver(refresh);
    observer.observe(wrapper, { childList: true, subtree: true });
    refresh();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;
    const stopSelection = observePreviewBlockSelection(wrapper, { highlightBlocks: false });
    const stopHtmlDrag = enableRenderedHtmlDragSelection(wrapper);
    return () => {
      stopHtmlDrag();
      stopSelection();
    };
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    /** 处理文档内链接点击。 */
    const handleLinkClick = (event) => {
      if (getEventTargetElement(event.target)?.closest('.milkdown-media-inline')) return;
      if (getEventTargetElement(event.target)?.closest('img')) return;
      const anchor = getEventTargetElement(event.target)?.closest('a[href]');
      const href = anchor?.getAttribute('href') || '';
      if (!anchor || !href || href.startsWith('#')) return;

      const target = resolveMarkdownLinkPath(href, documentPath);
      if (!target.internal || !target.path) {
        if (/^(https?:|mailto:|tel:|sms:)/i.test(href)) {
          event.preventDefault();
          void openEditorLink(href, { browserFallback: true }).catch((error) =>
            console.error('Unable to open link:', error),
          );
        } else if (/^(javascript:|data:|vbscript:)/i.test(href)) event.preventDefault();
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent?.stopImmediatePropagation?.();
      event.stopImmediatePropagation?.();
      void openMarkdownLink(target, anchor, openFileFromPath);
    };

    wrapper.addEventListener('click', handleLinkClick, true);
    return () => wrapper.removeEventListener('click', handleLinkClick, true);
  }, [documentPath, openFileFromPath]);

  useEffect(() => {
    if (isComparison || !active) return undefined;
    /** 接收跨组件导航请求。 */
    const handler = (event) => {
      const detail = event.detail ?? {};
      if (detail.tabId && detail.tabId !== activeTabId) return;
      const view = getMediaView();
      if (!view) return;
      const source = getBuffer(activeTabId, content || '');
      const { doc } = view.state;
      if (outlineMap.current?.doc !== doc || outlineMap.current.source !== source) {
        const lines = new Map();
        for (const [position, anchor] of milkdownFoldPositions(doc, source)) {
          lines.set(`${anchor.kind}:${anchor.start}`, position);
        }
        outlineMap.current = { doc, source, lines };
      }
      const kind = detail.type === 'heading' ? 'heading' : 'list_item';
      const position = outlineMap.current.lines.get(`${kind}:${detail.line}`);
      /** 滚动到指定大纲位置。 */
      const jump = (pos) => {
        const node = doc.nodeAt(pos);
        if (!node || node.type.name !== kind) return false;
        revealMilkdownOutlineTarget(view, pos);
        const label =
          kind === 'list_item' && node.firstChild?.type.name === 'paragraph' ? pos + 1 : pos;
        showOutlineJump(
          () => (!view.isDestroyed && view.state.doc === doc ? view.nodeDOM(label) : null),
          {
            /** 突出显示刚定位的标题。 */
            highlight: () => highlightOutlinePosition(view, label),
          },
        );
        return true;
      };
      if (position != null && jump(position)) return;

      const target = findOutlineDomTarget(view.dom, detail);
      if (!target) return;
      const $point = doc.resolve(view.posAtDOM(target, 0));
      for (let depth = $point.depth; depth > 0; depth--) {
        if ($point.node(depth).type.name === kind && jump($point.before(depth))) {
          return;
        }
      }
      revealMilkdownOutlineTarget(view, $point.pos);
      showOutlineJump(target);
    };

    window.addEventListener('outline:jump', handler);
    return () => window.removeEventListener('outline:jump', handler);
  }, [active, activeTabId, content, getMediaView, isComparison, showOutlineJump]);

  useEffect(() => {
    if (readOnly || editorLoading) return undefined;
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    /** 在空白处建立输入焦点。 */
    const focusBlank = (event) => {
      if (event.target.closest?.('.knowledge-tree')) return;
      const view = getMediaView();
      if (view) handleMilkdownBlankPointerDown(view, event);
    };
    wrapper.addEventListener('pointerdown', focusBlank, true);
    return () => wrapper.removeEventListener('pointerdown', focusBlank, true);
  }, [readOnly, editorLoading, getMediaView]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    const handler = createNonEditablePreviewSelectionHandler(() => editorRef.current, readOnly);
    const events = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart'];
    events.forEach((eventName) => {
      wrapper.addEventListener(eventName, handler, true);
    });

    return () => {
      events.forEach((eventName) => {
        wrapper.removeEventListener(eventName, handler, true);
      });
    };
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return undefined;
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    const releaseLanguagePicker = installLanguagePickerPlacement(wrapper);
    let committedLanguage = false;
    /** 处理即时渲染区域按键。 */
    const keydownHandler = (event) => {
      if (mermaidPreviewAt(event.target)) return;
      if (event.key === 'Enter') {
        if (committedLanguage && event.repeat) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        committedLanguage = false;
      }
      editorRef.current?.action((ctx) => {
        const view = getLiveMilkdownView(ctx);
        if (!view) return;
        if (commitTypedCodeBlockLanguage(view, event)) {
          committedLanguage = true;
          return;
        }
        if (handleMilkdownFoldKeyDown(view, event)) return;
        handleMilkdownBlockKeyDown(view, event);
      });
    };

    wrapper.addEventListener('keydown', keydownHandler, true);
    return () => {
      releaseLanguagePicker();
      wrapper.removeEventListener('keydown', keydownHandler, true);
    };
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return undefined;
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    /** 阻止空结果区域响应无效交互。 */
    const blockNoResultInteraction = (event) => {
      const target = getEventTargetElement(event.target);
      const noResult = target?.closest('.language-list-item.no-result');
      if (!noResult) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    };

    const events = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart'];
    events.forEach((eventName) => {
      wrapper.addEventListener(eventName, blockNoResultInteraction, true);
    });

    return () => {
      events.forEach((eventName) => {
        wrapper.removeEventListener(eventName, blockNoResultInteraction, true);
      });
    };
  }, [readOnly]);

  useEffect(
    () => () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      mermaidRootsRef.current.forEach((root) => root.unmount());
      mermaidRootsRef.current.clear();
    },
    [],
  );

  return (
    <MarkdownViewport
      ref={wrapperRef}
      onClick={(event) => handleFootnoteClick(event, footnoteOrigins.current)}
      onMouseDownCapture={(event) => {
        const range = event.button === 2 ? selectedRange(event.currentTarget) : null;
        const image = event.target.closest?.('img[src], [data-moki-empty-image]');
        const selection = image && getMediaView()?.state.selection;
        const editingImage = selection?.node?.type.name === 'image' || (image && !range?.toString().trim());
        contextMenuSelection.current = !editingImage && range ? range.cloneRange() : null;
        if (contextMenuSelection.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onContextMenuCapture={(event) => {
        const image = event.target.closest?.('img[src], [data-moki-empty-image]');
        if (contextMenuSelection.current || (!image && selectedRange(event.currentTarget)))
          handleContextMenu(event);
      }}
      onContextMenu={handleContextMenu}
      onCopyCapture={(event) => {
        const view = getMediaView();
        if (
          !view?.dom.contains(event.target) ||
          event.target.closest('input, textarea, .cm-editor, .milkdown-media-inline')
        )
          return;
        // 预览内的原生拖选只复制可见文字。正文全选或跨过 HTML 时保留 Markdown 与注释。
        if ((!view.hasFocus() || view.state.selection.empty) && selectedMarkdownHtml(view.dom)) {
          event.preventDefault();
          event.stopPropagation();
          event.clipboardData.setData(
            'text/plain',
            view.dom.ownerDocument.getSelection().toString(),
          );
          return;
        }
        const src = selectedImageSource(view.state);
        if (!src) return;
        event.preventDefault();
        event.stopPropagation();
        void copyMarkdownImage(src, documentPath);
      }}
      onKeyDownCapture={(event) => {
        const view = getMediaView();
        if (!view?.dom.contains(event.target)) return;
        if (event.target.closest(renderedMarkdownHtml)) return;
        const input = event.target.closest('input, textarea');
        const handled = handleEditingShortcut(event.nativeEvent, (action, custom) => {
          if (input) return runTextFieldShortcut(input, action, custom);
          const cmRoot = event.target.closest('.cm-editor');
          if (action === 'copy' && !cmRoot) {
            const image = selectedImageSource(view.state);
            if (image) {
              void copyMarkdownImage(image, documentPath);
              return true;
            }
          }
          const direction = action === 'undo' ? -1 : action === 'redo' ? 1 : 0;
          if (direction && !isComparison && !readOnly && replayHistory(direction)) return true;
          if (!custom) return false;
          if (readOnly && action !== 'copy' && action !== 'selectAll') return true;
          const cm = cmRoot && CodeMirrorView.findFromDOM(cmRoot);
          if (direction) {
            (direction < 0 ? undo : redo)(view.state, view.dispatch);
          } else if (action === 'paste') {
            const { doc, selection } = cm?.state ?? view.state;
            void pasteMilkdownClipboard(view, cm, () => {
              const state = cm?.state ?? view.state;
              return (
                !view.isDestroyed &&
                (!cm || cm.dom.isConnected) &&
                state.doc === doc &&
                state.selection.eq(selection)
              );
            }).catch(() =>
              useNotificationStore
                .getState()
                .notify('error', i18n.t('editor.menu.actionFailed'), '', 2500),
            );
          } else if (action === 'selectAll') {
            if (cm) cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } });
            else view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
          } else {
            view.dom.ownerDocument.execCommand(action);
          }
          return true;
        });
        if (handled) event.stopPropagation();
      }}
      className={`md-preview md-preview--milkdown ${!readOnly && !isComparison ? 'md-preview--milkdown-stable-scroll' : ''} ${editorLoading ? 'md-preview--stale' : ''} ${className || ''}`}
      data-window-paragraphs={windowParagraphs || undefined}
      data-milkdown-starting={!isComparison && !viewportReady ? '' : undefined}
      fontSize={fontSize} lineHeight={lineHeight} firstLinePlaceholder={t('editor.firstLinePlaceholder')}
    >
      <Milkdown />
      {isComparison && !editorInfo.loading && !mountedEditor && (
        <p role="alert">{i18n.t('editor.loadFailed')}</p>
      )}
      {inlinePreviews.map((entry) =>
        createPortal(
          entry.mermaid ? (
            <MermaidRenderer
              code={entry.source}
              eager={entry.ghost}
              onLocate={readOnly || entry.ghost ? undefined : diagnostic => locateMermaidError(entry.element, diagnostic)}
            />
          ) : (
            <MarkdownTreeBlock source={entry.source} filePath={documentPath} onJump={jumpToCode} />
          ),
          entry.element,
          entry.id,
        ),
      )}
      <MilkdownTooltips rootRef={wrapperRef} readOnly={readOnly} />
      {active && !editorLoading && (
        <MermaidImagePreview
          key={'mermaid-' + activeTabId}
          rootRef={wrapperRef}
          boundsRef={previewBoundsRef}
          openImageTab={openImageTab}
        />
      )}
      <MilkdownMediaTools
        key={activeTabId}
        ref={mediaToolsRef}
        rootRef={wrapperRef}
        previewBoundsRef={previewBoundsRef}
        documentPath={documentPath}
        getView={getMediaView}
        ready={active && !editorLoading}
        readOnly={readOnly}
      />
      <EditorContextMenu menu={active ? menu : null} onClose={closeMenu} />
      <MarkdownCodeLanguageMenu
        request={active ? codeLanguageMenu : null}
        onClose={closeCodeLanguageMenu}
      />
      <MarkdownMathCompletionMenu
        request={active ? mathCompletion : null}
        onClose={closeMathCompletion}
      />
    </MarkdownViewport>
  );
}

const ForwardedMilkdownInner = forwardRef(MilkdownInner);

class MilkdownErrorBoundary extends Component {
  /**
   * 初始化错误边界状态。
   *
   * @param {object} props React 组件属性。
   */
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  /**
   * 在渲染阶段错误发生后，将异常同步到边界状态。
   *
   * @param {Error} error 捕获到的异常。
   * @returns {{error: Error}} 供 React 合并的状态对象。
   */
  static getDerivedStateFromError(error) {
    return { error };
  }

  /**
   * 记录 Milkdown 初始化或渲染期间抛出的错误。
   *
   * @param {Error} error 捕获到的异常。
   * @returns {void}
   */
  componentDidCatch(error, info) {
    reportReactError(error, info);
    this.props.onReady?.();
  }

  /**
   * 渲染错误回退界面或正常子树。
   *
   * @returns {import('react').ReactNode} 当前错误边界的渲染结果。
   */
  render() {
    if (this.state.error) {
      return (
        <div
          className={`md-preview md-preview--milkdown md-preview--error ${this.props.className || ''}`}
        >
          <p>{i18n.t('editor.loadFailed')}</p>
          <pre>{String(this.state.error?.message || this.state.error)}</pre>
        </div>
      );
    }

    return this.props.children;
  }
}

/**
 * 对外暴露的 Milkdown Markdown 组件。
 *
 * 根据当前标签、是否只读以及预览缩放同步配置，选择合适的内容源和字号，
 * 并用 ErrorBoundary 包住第三方编辑器初始化过程。
 */
const MilkdownMarkdownEditor = forwardRef(function MilkdownMarkdownEditor(
  {
    className,
    onAutoSave,
    readOnly = false,
    comparison,
    tabId,
    active = true,
    onReady,
    onActiveTextColorChange,
  },
  ref,
) {
  const documentVersion = useEditorStore(
    useShallow((s) => {
      const id = tabId ?? s.activeTabId;
      return { id, revision: s.tabs.find((tab) => tab.id === id)?.contentRevision ?? 0 };
    }),
  );
  const activeTabId = comparison?.tabId ?? documentVersion.id;
  const contentRevision = comparison ? 0 : documentVersion.revision;
  const { fontSize, lineHeight } = usePreviewTypography(comparison?.typography);
  // 外部替换正文时重建编辑器，普通输入和保存保留原实例及撤销历史。
  const fallback = useMemo(() => {
    const tab = useEditorStore.getState().tabs.find((t) => t.id === documentVersion.id);
    return getBuffer(documentVersion.id, tab?.content || '');
  }, [documentVersion]);
  const bufferedContent = useEditorBufferContent(
    readOnly && !comparison ? activeTabId : null,
    fallback,
    240,
  );
  const content = comparison ? comparison.initialContent : readOnly ? bufferedContent : fallback;
  const comparisonReady = comparison?.onReady;
  /** 通知宿主编辑器已就绪。 */
  const notifyReady = useCallback(() => {
    comparisonReady?.();
    onReady?.(activeTabId);
  }, [activeTabId, comparisonReady, onReady]);

  return (
    <MilkdownErrorBoundary
      key={`${activeTabId}:${contentRevision}`}
      className={className}
      onReady={notifyReady}
    >
      {/* 只读内容重建时一并重置工厂与加载状态，避免新视图复用上一代实例。 */}
      <MilkdownProvider key={readOnly && !comparison ? `read:${content}` : `${!!comparison}:${readOnly}`}>
        <ForwardedMilkdownInner
          ref={ref}
          activeTabId={activeTabId}
          className={className}
          content={content}
          contentRevision={contentRevision}
          fontSize={fontSize}
          lineHeight={lineHeight}
          onAutoSave={onAutoSave}
          active={active}
          onDraftChange={comparison?.onChange}
          comparisonLayout={comparison?.layout}
          comparisonSource={comparison?.content}
          comparisonPath={comparison?.filePath}
          onReady={notifyReady}
          onActiveTextColorChange={onActiveTextColorChange}
          previewBoundsRef={comparison?.previewBoundsRef}
          readOnly={readOnly}
        />
      </MilkdownProvider>
    </MilkdownErrorBoundary>
  );
});

export default MilkdownMarkdownEditor;
