/**
 * @file Markdown 只读预览组件。
 *
 * 该文件负责将编辑器缓冲区内容转换为增强版 Markdown 预览，并串联脚注、
 * 代码高亮、Mermaid、数学公式、图片解析与大纲跳转等预览侧能力。
 */
import {
  useMemo,
  useEffect,
  useRef,
  createElement,
  cloneElement,
  useCallback,
  useDeferredValue,
  useId,
  memo,
  useState,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Tooltip } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import { rehypeMarkdownSections } from './markdownSections';
import { clearFoldAnimations, updateFoldControl } from './markdownFoldControl';
import { observeFoldDrawers } from './markdownFoldDrawer';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import { useDocumentScrollState } from '@hooks/useDocumentScrollState';
import { useMarkdownAnalysis } from '@hooks/useMarkdownAnalysis';
import ReactMarkdown from 'react-markdown';
import MilkdownTooltips from './MilkdownTooltips';
import EditorImagePreviewHost from './EditorImagePreviewHost';
import rehypeTooltipTitles from '@utils/rehypeTooltipTitles';
import rehypeInlineCodeTextColor from '@utils/rehypeInlineCodeTextColor';
import remarkGfm from 'remark-gfm';
import remarkTaskListSpacing from '@utils/remarkTaskListSpacing';
import rehypeTaskListTree from '@utils/rehypeTaskListTree';
import remarkMath from 'remark-math';
import remarkMarkdownHtml from '@utils/remarkMarkdownHtml';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import Prism from '@utils/prismGlobal';
import 'katex/dist/katex.min.css';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-markup-templating';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-kotlin';
import 'prismjs/components/prism-swift';
import 'prismjs/components/prism-scss';
import 'prismjs/components/prism-sass';
import 'prismjs/components/prism-php';
import 'prismjs/components/prism-ruby';
import 'prismjs/components/prism-toml';
import 'prismjs/components/prism-ini';
import 'prismjs/components/prism-lua';
import 'prismjs/components/prism-r';
import 'prismjs/components/prism-dart';
import i18n from '@/i18n';
import { useFileManager } from '@hooks/useFileManager';
import { useOpenImageTab } from '@hooks/useOpenImageTab';
import { isImageAddress } from '@utils/imageFileTypes';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import useNotificationStore from '@store/useNotificationStore';
import { useEditorContextMenu } from '@hooks/useEditorContextMenu';
import EditorContextMenu from './EditorContextMenu';
import { editingShortcutOf, handleEditingShortcut } from '@utils/basicEditingShortcuts';
import { getResolvedHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import {
  capturePreviewSelection,
  openSnapshotPayload,
  runQuickSnapshot,
} from '@utils/snapshotCapture';
import { jumpToFootnote } from '@utils/footnoteParser';
import {
  ALLOWED_IMAGE_PROTOCOLS,
  loadMarkdownImageSrc,
  markdownUrlTransform,
  parseMarkdownLineHint,
  rehypeNormalizeImageSrc,
  resolveMarkdownLinkPath,
} from '@utils/markdownAssets';
import MermaidRenderer from './MermaidRenderer';
import MarkdownCodePre from './MarkdownCodePre';
import { rehypeCodeBlockIndexes } from '@utils/markdownCodeBlocks';
import { findCodeBlock } from '@utils/knowledgeTree';
import { useCodeBlockNavigation } from '@hooks/useCodeBlockNavigation';
import { useMarkdownJumpFeedback } from '@hooks/useMarkdownJumpFeedback';
import { findOutlineDomTarget, outlineHighlightTarget } from './outlineNavigation';
import './markdown-preview.scss';
import { observePreviewBlockSelection } from './previewBlockSelection';
import { observeTaskListStrikes } from './taskListStrike';
import { observeTaskListCheckboxes } from './taskListCheckboxMotion';

/**
 * 将标题文本归一化为可复用的锚点标识。
 *
 * @param {string} text 原始标题文本。
 * @returns {string} 适合挂载到 DOM `id` 的 slug。
 */
function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

const LANG_DISPLAY = {
  html: 'HTML',
  xml: 'XML',
  sql: 'SQL',
  css: 'CSS',
  cpp: 'C++',
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  py: 'Python',
  python: 'Python',
  php: 'PHP',
  md: 'Markdown',
  yml: 'YAML',
  yaml: 'YAML',
  json: 'JSON',
  rb: 'Ruby',
  java: 'Java',
  c: 'C',
  go: 'Go',
  rust: 'Rust',
  kotlin: 'Kotlin',
  swift: 'Swift',
  scss: 'SCSS',
  sass: 'Sass',
  bash: 'Bash',
  shell: 'Shell',
  sh: 'Shell',
  mermaid: 'Mermaid',
  jsx: 'JSX',
  tsx: 'TSX',
  vue: 'Vue',
  toml: 'TOML',
  ini: 'INI',
  lua: 'Lua',
  r: 'R',
  dart: 'Dart',
  cs: 'C#',
  csharp: 'C#',
  'c#': 'C#',
};

/**
 * 将代码块语言标识转换为用户可读的展示名称。
 *
 * @param {string} raw Markdown 代码块声明中的原始语言名。
 * @returns {string} 用于语言标签展示的名称。
 */
function getLangDisplay(raw) {
  const key = (raw || '').toLowerCase();
  return LANG_DISPLAY[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  clobber: [],
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'span',
    'div',
    'section',
    'details',
    'summary',
    'sup',
    'sub',
    'ins',
    'del',
    'mark',
    'abbr',
    'ruby',
    'rt',
    'rp',
    'dl',
    'dt',
    'dd',
    'figure',
    'figcaption',
    'kbd',
    'var',
    'samp',
  ],
  protocols: {
    ...defaultSchema.protocols,
    src: ALLOWED_IMAGE_PROTOCOLS,
  },
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] || []), 'className', 'class', 'style', 'id'],
    a: [
      ...(defaultSchema.attributes?.a || []),
      'id',
      'className',
      'class',
      'dataFootnoteRef',
      'dataFootnoteBackref',
    ],
    code: [...(defaultSchema.attributes?.code || []), 'className', 'class'],
    span: [
      ...(defaultSchema.attributes?.span || []),
      'className',
      'class',
      'style',
      'id',
      'dataMokiColor',
      'dataMokiMarkIndex',
    ],
    div: [...(defaultSchema.attributes?.div || []), 'className', 'class', 'style'],
    img: [
      ...(defaultSchema.attributes?.img || []),
      'src',
      'alt',
      'title',
      'width',
      'height',
      'className',
      'class',
    ],
    sup: ['id', 'class'],
    li: ['id', 'className', 'class'],
    ul: ['className', 'class'],
    ol: ['start', 'className', 'class'],
    input: ['type', 'checked', 'disabled', 'className', 'class'],
  },
};

const remarkPlugins = [remarkGfm, remarkTaskListSpacing, remarkMath, remarkMarkdownHtml];
const noFolds = [];

function rehypeSingleFootnoteBackref() {
  return (tree) => {
    let seen;
    const visit = (node) => {
      if (node.tagName === 'li' && /^user-content-fn-/.test(node.properties?.id || '')) {
        seen = false;
        visitChildren(node);
        seen = undefined;
      } else visitChildren(node);
    };
    const visitChildren = (node) => {
      if (!node.children) return;
      node.children = node.children.filter((child) => {
        if (seen !== undefined && child.properties?.dataFootnoteBackref != null) {
          if (seen) return false;
          seen = true;
        }
        visit(child);
        return true;
      });
    };
    visit(tree);
  };
}
const rehypePlugins = [
  rehypeRaw,
  rehypeNormalizeImageSrc,
  [rehypeSanitize, sanitizeSchema],
  rehypeInlineCodeTextColor,
  rehypeKatex,
  rehypeCodeBlockIndexes,
  rehypeTooltipTitles,
  rehypeSingleFootnoteBackref,
];
const taskCascadePlugins = [...rehypePlugins, rehypeTaskListTree, rehypeMarkdownSections];
const independentTaskPlugins = [
  ...rehypePlugins,
  [rehypeTaskListTree, { cascade: false }],
  rehypeMarkdownSections,
];

/**
 * 渲染 Markdown 代码节点，并按语言分流到普通代码、高亮代码或 Mermaid 组件。
 *
 * @param {object} props React Markdown 注入的代码节点属性。
 * @returns {JSX.Element} 代码节点对应的渲染结果。
 */
const CodeBlock = memo(function CodeBlock({ children, className, ...props }) {
  const match = /language-([^\s]+)/.exec(className || '');
  const lang = (match ? match[1] : '').toLowerCase().replace(/^c#$/, 'csharp');
  const code = String(children).replace(/\n$/, '');

  if (lang === 'mermaid') {
    const isDark = document.documentElement.dataset.theme === 'dark';
    return <MermaidRenderer code={code} isDark={isDark} />;
  }

  if (!match) {
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  }

  return (
    <code className={`language-${lang}`} {...props}>
      {children}
    </code>
  );
});

/**
 * 为指定标题标签生成自动附带锚点 `id` 的渲染器。
 *
 * @param {keyof JSX.IntrinsicElements} tag 标题标签名。
 * @returns {Function} 供 React Markdown 使用的标题渲染函数。
 */
function makeHeading(tag, foldControl) {
  return function Heading({ children, node, ...props }) {
    const labelId = useId();
    const text =
      typeof children === 'string'
        ? children
        : Array.isArray(children)
          ? children.map((c) => (typeof c === 'string' ? c : (c?.props?.children ?? ''))).join('')
          : '';
    const id = slugify(text);
    const control = foldControl(props['data-md-heading']);
    const attributes = { id, ...props, 'data-outline-line': node?.position?.start?.line };
    if (!control) return createElement(tag, attributes, children);
    return createElement(
      tag,
      {
        ...attributes,
        className: `${props.className || ''} moki-foldable-heading`,
        'aria-labelledby': labelId,
      },
      control,
      <span className="md-preview__fold-heading-label" id={labelId}>
        {children}
      </span>,
    );
  };
}

/**
 * 解析 Markdown 图片路径，并在组件生命周期内管理对象 URL。
 *
 * @param {object} props 图片节点属性。
 * @returns {JSX.Element} 解析后的图片元素。
 */
function MarkdownImage({ src, alt, documentPath, onPreviewImage, ...props }) {
  const [resolved, setResolved] = useState(null);
  const ready = resolved?.source === src && resolved?.documentPath === documentPath;

  useEffect(() => {
    let objectUrl = null;
    let cancelled = false;

    loadMarkdownImageSrc(src, documentPath).then((result) => {
      if (cancelled) {
        if (result.objectUrl) URL.revokeObjectURL(result.objectUrl);
        return;
      }
      objectUrl = result.objectUrl;
      setResolved({ source: src, documentPath, url: result.src || src });
    });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentPath, src]);

  const preview = (event) => {
    if (!src || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
    event.preventDefault();
    event.stopPropagation();
    onPreviewImage({ address: src, alt, src: event.currentTarget.currentSrc || event.currentTarget.src });
  };
  return (
    <img {...props} src={ready ? resolved.url : src} alt={alt || ''} loading="lazy"
      tabIndex={0} data-moki-original-src={src} onClick={preview} onKeyDown={preview}
      data-startup-pending={ready ? undefined : ''} />
  );
}

// 较重的 Markdown 解析与 VDOM 构建被隔离到独立的 `memo` 组件中，避免主题
// 切换、滚动、焦点变化等无关父级更新反复重跑整棵长文档渲染树。
/**
 * 负责实际提交 React Markdown 树的记忆化视图层。
 *
 * @param {object} props 预处理后的 Markdown 内容与节点渲染配置。
 * @returns {JSX.Element} 预览树根节点。
 */
const MarkdownView = memo(function MarkdownView({ content, components, taskCascade }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={taskCascade ? taskCascadePlugins : independentTaskPlugins}
      remarkRehypeOptions={{ footnoteBackContent: '↩' }}
      urlTransform={markdownUrlTransform}
      components={components}
    >
      {content}
    </ReactMarkdown>
  );
});

const requestIdle =
  typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback.bind(window)
    : (cb) => setTimeout(() => cb({ timeRemaining: () => 16, didTimeout: false }), 16);

const cancelIdle =
  typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function'
    ? window.cancelIdleCallback.bind(window)
    : (id) => clearTimeout(id);

/**
 * Markdown 预览主组件。
 *
 * 从编辑器缓冲区读取正文，完成预处理、增量高亮和预览交互接线，并根据
 * 编辑器或预览配置同步字号、行高与主题相关行为。
 *
 * @param {object} props 组件属性。
 * @returns {JSX.Element} Markdown 预览面板。
 */
const MarkdownPreview = forwardRef(function MarkdownPreview(
  { className, foldedRanges = noFolds, onToggleFold, visible = true, onReady, previewBoundsRef },
  ref,
) {
  const { t } = useTranslation();
  const footnoteOrigins = useRef(new WeakMap());
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const editorFontSize = useConfigStore((s) => s.fontSize);
  const editorLineHeight = useConfigStore((s) => s.lineHeight);
  const previewFontSize = useConfigStore((s) => s.previewFontSize);
  const previewLineHeight = useConfigStore((s) => s.previewLineHeight);
  const previewZoomSync = useConfigStore((s) => s.previewZoomSync);
  const { openFileFromPath } = useFileManager();
  const openImageTab = useOpenImageTab();
  const [imagePreview, setImagePreview] = useState(null);
  const [imagePreviewHost, setImagePreviewHost] = useState(null);
  useEffect(() => setImagePreview(null), [activeTabId]);
  const activeTab = useMemo(() => {
    return useEditorStore.getState().tabs.find((t) => t.id === activeTabId) || null;
  }, [activeTabId]);
  const fallback = activeTab?.content || '';
  const documentPath = activeTab?.path || '';
  const taskCascade = useConfigStore((state) => state.markdownTaskCascade !== false);
  const foldingEnabled = useConfigStore((state) => state.markdownFolding !== false);
  const rawContent = useEditorBufferContent(activeTabId, fallback, 240);
  const containerRef = useRef(null);
  const { menu, openMenu, closeMenu } = useEditorContextMenu(activeTabId);
  useEffect(closeMenu, [closeMenu, rawContent]);
  const handleContextMenu = (event) => {
    const image = event.target.closest?.('img[data-moki-original-src]');
    const href = event.target.closest?.('a[href]')?.getAttribute('href');
    const address = image?.dataset.mokiOriginalSrc || (isImageAddress(href) ? href : null);
    const selection = window.getSelection();
    const root = containerRef.current;
    const selected =
      root?.contains(selection?.anchorNode) && root?.contains(selection?.focusNode)
        ? selection.toString()
        : '';
    const hotkeys = getResolvedHotkeys();
    const snapshotBinding = hotkeys.captureSnapshot;
    const quickSnapshotBinding = hotkeys.quickSnapshot;
    const snapshotPayload = capturePreviewSelection(root, rawContent, activeTab, event.target);
    openMenu(
      event,
      [
        ...(address ? [{
          key: 'open-image-tab',
          label: t('media.openImageTab'),
          run: () => openImageTab(address, image?.alt, documentPath),
        }, { key: 'image-separator', separator: true }] : []),
        {
          key: 'copy',
          label: i18n.t('editor.menu.copy'),
          ...editingShortcutOf('copy'),
          disabled: !selected,
          run: () => navigator.clipboard.writeText(selected),
        },
        {
          key: 'copyAll',
          label: i18n.t('editor.menu.copyAll'),
          run: () => navigator.clipboard.writeText(rawContent),
        },
        {
          key: 'snapshot',
          label: i18n.t('editor.menu.snapshot'),
          keybinding: snapshotBinding,
          shortcut: formatKeybinding(snapshotBinding),
          runOnPress: true,
          run: () => openSnapshotPayload(snapshotPayload),
        },
        {
          key: 'quickSnapshot',
          label: i18n.t('editor.menu.quickSnapshot'),
          keybinding: quickSnapshotBinding,
          shortcut: formatKeybinding(quickSnapshotBinding),
          runOnPress: true,
          run: () => runQuickSnapshot(snapshotPayload),
        },
        { key: 's1', separator: true },
        {
          key: 'selectAll',
          label: i18n.t('editor.menu.selectAll'),
          ...editingShortcutOf('selectAll'),
          run: () => {
            const range = document.createRange();
            range.selectNodeContents(root);
            selection.removeAllRanges();
            selection.addRange(range);
          },
        },
      ],
      'preview',
    );
  };

  const { value: processedContent, pending: isAnalyzing } = useMarkdownAnalysis(
    activeTabId,
    rawContent,
    'footnotes',
  );

  // `useDeferredValue` 会把较重的 Markdown 树渲染降到较低优先级处理。新的
  // 预览树尚在构建时，旧树仍然保持可交互，从而降低长文档下编辑器、滚动条
  // 与侧边栏一起卡顿的概率。
  const content = useDeferredValue(processedContent);
  const [localFolds, setLocalFolds] = useState({ tabId: null, lines: new Set() });
  const localLines = localFolds.tabId === activeTabId ? localFolds.lines : null;
  const foldAnimations = useRef(new Map());
  useLayoutEffect(() => {
    if (!containerRef.current) return;
    const stopDrawers = observeFoldDrawers(containerRef.current);
    const stopStrikes = observeTaskListStrikes(containerRef.current);
    const stopCheckboxes = observeTaskListCheckboxes(containerRef.current);
    return () => {
      stopDrawers();
      stopStrikes();
      stopCheckboxes();
    };
  }, [activeTabId]);
  useEffect(() => {
    const pending = foldAnimations.current;
    return () => clearFoldAnimations(pending);
  }, [activeTabId]);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const blocks = Array.from(container.querySelectorAll(':scope > .md-preview__source-block'));
    const foldedLines = new Set(foldedRanges.map(({ start }) => start));
    const isFolded = (line) => foldedLines.has(line) || Boolean(localLines?.has(line));
    let hiddenUntil = 0;
    let rangeIndex = 0;
    for (const [index, block] of blocks.entries()) {
      const line = Number(block.dataset.mdStart);
      const endLine = Number(block.dataset.mdEnd);
      const end = Number(block.dataset.mdFold);
      while (foldedRanges[rangeIndex]?.end < line) rangeIndex++;
      const range = foldedRanges[rangeIndex];
      block.hidden =
        index < hiddenUntil || Boolean(range && line > range.start && endLine <= range.end);
      if (end && isFolded(line)) hiddenUntil = Math.max(hiddenUntil, end);
    }
    for (const button of container.querySelectorAll('button.md-preview__fold')) {
      const line = Number(button.dataset.mdFoldLine);
      const folded = isFolded(line);
      button.parentElement.dataset.mdCollapsed = String(folded);
      const label = t(folded ? 'editor.expandSection' : 'editor.collapseSection');
      updateFoldControl(button, folded, foldingEnabled, label, foldAnimations.current);
    }
  }, [content, foldedRanges, foldingEnabled, localLines, taskCascade, t]);
  useEffect(() => {
    if (containerRef.current) return observePreviewBlockSelection(containerRef.current);
  }, [content]);
  const resolveCodeTarget = useCallback(
    (language, index) => findCodeBlock(containerRef.current, language, index),
    [],
  );
  const beforeCodeJump = useCallback((target) => {
    if (target.dataset.sourceLine)
      window.dispatchEvent(
        new CustomEvent('editor:jump-to-line', {
          detail: { line: Number(target.dataset.sourceLine) },
        }),
      );
  }, []);
  const jumpToCode = useCodeBlockNavigation(
    activeTabId,
    resolveCodeTarget,
    !isAnalyzing && content === processedContent,
    beforeCodeJump,
  );
  const showOutlineJump = useMarkdownJumpFeedback(visible ? activeTabId : null);
  useDocumentScrollState(
    containerRef,
    activeTabId,
    'preview',
    visible && !isAnalyzing && content === processedContent,
  );

  // Prism 的代码块配色随应用样式表一起打包（见 `@styles/prism-theme.scss`），
  // 这里不再在运行时插入/移除 `<link id="prism-theme">`：那个元素此前由本组件和
  // Milkdown 编辑器共抢，任何一方卸载都会摘掉另一方正在使用的样式表。

  // 代码块语言标签以幂等方式补入：只给尚未添加标签的 `<pre>` 追加按钮，
  // 避免每次渲染都先删后建，造成长文档下不必要的 DOM 抖动和重排。
  /**
   * 为已识别语言的代码块补充复制入口与语言标签。
   *
   * @param {HTMLElement|null} container 当前预览容器。
   */
  const addLangTags = useCallback((container) => {
    if (!container) return;

    const notify = useNotificationStore.getState().notify;
    container.querySelectorAll('pre').forEach((pre) => {
      if (pre.querySelector(':scope > .lang-tag')) return;
      const code = pre.querySelector('code[class*="language-"]');
      if (!code) return;

      const langClass = [...code.classList].find((c) => c.startsWith('language-'));
      const rawLang = langClass ? langClass.replace('language-', '') : '';
      const displayLang = getLangDisplay(rawLang);

      const tag = document.createElement('button');
      tag.className = 'lang-tag';
      tag.textContent = displayLang;
      tag.dataset.mokiTooltip = i18n.t('editor.copyCode');
      tag.setAttribute('aria-label', i18n.t('editor.copyCode'));
      tag.addEventListener('click', () => {
        navigator.clipboard
          .writeText(code.textContent || '')
          .then(() => {
            notify('success', i18n.t('preview.copiedToClipboard'), '', 2500);
          })
          .catch(() => {
            notify('error', i18n.t('preview.copyFailed'), '', 2500);
          });
      });

      if (!pre.style.position) pre.style.position = 'relative';
      pre.appendChild(tag);
    });
  }, []);

  // 语法高亮在空闲时间分批执行。已经包含 Prism token 的代码块会被跳过，
  // 因此未发生正文变化的重渲染几乎不再产生额外高亮成本。
  const idleJobRef = useRef(null);

  /**
   * 取消尚未执行完成的空闲高亮任务。
   */
  const cancelHighlightJob = useCallback(() => {
    if (idleJobRef.current != null) {
      cancelIdle(idleJobRef.current);
      idleJobRef.current = null;
    }
  }, []);

  /**
   * 在浏览器空闲时间内分批执行 Prism 高亮，并在完成后补挂语言标签。
   */
  const scheduleHighlight = useCallback((paintViewport = false) => {
    const container = containerRef.current;
    if (!container) return;

    cancelHighlightJob();

    const pending = [];
    const viewport = paintViewport ? container.getBoundingClientRect() : null;
    const highlight = (element) => {
      try {
        Prism.highlightElement(element);
      } catch (_) {
        // Leave the original text visible when a grammar rejects this block.
      }
    };
    container.querySelectorAll('pre > code[class*="language-"]').forEach((codeEl) => {
      // 若首层子节点已经是 Prism token，说明这个代码块已高亮完成；只有正文
      // 真正变化时，React 才会重置 `code` 节点的子内容。
      if (codeEl.querySelector(':scope > .token')) return;
      // Mermaid 由专门的 `MermaidRenderer` 处理，这里不走 Prism 高亮。
      if (codeEl.classList.contains('language-mermaid')) return;
      const box = viewport && codeEl.getBoundingClientRect();
      if (box && box.height && box.bottom > viewport.top && box.top < viewport.bottom) {
        highlight(codeEl);
      } else {
        pending.push(codeEl);
      }
    });

    if (paintViewport || pending.length === 0) {
      addLangTags(container);
    }
    if (pending.length === 0) return;

    let i = 0;
    const work = (deadline) => {
      idleJobRef.current = null;
      const hasTime = () =>
        deadline.didTimeout || (deadline.timeRemaining && deadline.timeRemaining() > 4);

      while (i < pending.length && hasTime()) {
        highlight(pending[i++]);
      }

      if (i < pending.length) {
        idleJobRef.current = requestIdle(work, { timeout: 500 });
      } else {
        addLangTags(container);
      }
    };

    idleJobRef.current = requestIdle(work, { timeout: 500 });
  }, [addLangTags, cancelHighlightJob]);

  useEffect(() => {
    if (!visible) return undefined;
    const handler = (event) => {
      const detail = event.detail ?? {};
      if (detail.tabId && detail.tabId !== activeTabId) return;
      let target;
      const resolveTarget = () => {
        if (!target?.isConnected) {
          target = outlineHighlightTarget(findOutlineDomTarget(containerRef.current, detail));
        }
        return target;
      };
      showOutlineJump(resolveTarget, { waitForLayout: true });
    };

    window.addEventListener('outline:jump', handler);
    return () => window.removeEventListener('outline:jump', handler);
  }, [activeTabId, showOutlineJump, visible]);

  /**
   * 处理 Markdown 普通链接点击。
   *
   * 对当前文档可解析的本地相对路径，改为在应用内打开到编辑器标签；
   * 其他外链仍保留浏览器默认新窗口行为。
   */
  const handleLinkClick = useCallback(
    async (e, href) => {
      const anchor = e.currentTarget;
      const target = resolveMarkdownLinkPath(href, documentPath);
      if (!target.internal || !target.path) return;
      e.preventDefault();
      const fileName = target.path.split(/[\\/]/).pop() || target.path;
      await openFileFromPath(target.path, fileName);
      const lineHint =
        parseMarkdownLineHint(target.hash) ||
        parseMarkdownLineHint(
          [
            anchor?.textContent || '',
            anchor?.getAttribute?.('aria-label') || '',
            anchor?.querySelector?.('img')?.getAttribute?.('alt') || '',
            anchor?.querySelector?.('img')?.dataset?.mokiTooltip || '',
          ]
            .filter(Boolean)
            .join(' '),
        );
      if (lineHint?.line) {
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('editor:jump-to-line', {
              detail: { line: lineHint.line },
            }),
          );
        }, 150);
      }
    },
    [documentPath, openFileFromPath],
  );

  const foldControl = useCallback(
    (sourceLine) => {
      const line = Number(sourceLine);
      if (!line) return null;
      return (
        <button
          type="button"
          className="md-preview__fold"
          data-md-fold-line={line}
          aria-expanded="true"
          aria-label={t('editor.collapseSection')}
          onClick={(event) => {
            if (
              useConfigStore.getState().markdownFolding === false &&
              event.currentTarget.getAttribute('aria-expanded') !== 'false'
            )
              return;
            if (onToggleFold?.(line)) return;
            setLocalFolds(({ tabId, lines }) => {
              const next = new Set(tabId === activeTabId ? lines : []);
              if (next.has(line)) next.delete(line);
              else next.add(line);
              return { tabId: activeTabId, lines: next };
            });
          }}
        />
      );
    },
    [activeTabId, onToggleFold, t],
  );

  const components = useMemo(
    () => ({
      div: ({ node: _node, children, className, ...props }) => (
        <div className={className} {...props}>
          {props['data-md-code'] != null && (
            <>
              {foldControl(props['data-md-start'])}
              <span className="md-preview__folded-code-summary">
                {'```'}
                {props['data-md-code']}
                <span className="md-preview__fold-ellipsis" aria-hidden="true" />
              </span>
            </>
          )}
          {children}
        </div>
      ),
      li: ({ node, children, ...props }) => (
        <li {...props} data-outline-line={node?.position?.start?.line}>
          {foldControl(props['data-md-item'])}
          {children}
        </li>
      ),
      code: CodeBlock,
      pre: (props) => (
        <MarkdownCodePre
          {...props}
          onTreeJump={jumpToCode}
          documentId={activeTabId}
          filePath={documentPath}
          fileName={activeTab?.name || 'Markdown'}
        />
      ),
      h1: makeHeading('h1', foldControl),
      h2: makeHeading('h2', foldControl),
      h3: makeHeading('h3', foldControl),
      h4: makeHeading('h4', foldControl),
      h5: makeHeading('h5', foldControl),
      h6: makeHeading('h6', foldControl),
      a: ({ href, children, id, className, ...props }) => {
        if (href?.startsWith('#')) {
          return (
            <a
              href={href}
              id={id}
              className={
                props['data-footnote-ref'] != null
                  ? 'footnote-ref'
                  : props['data-footnote-backref'] != null
                    ? 'footnote-backref'
                    : className
              }
              onClick={(e) => {
                e.preventDefault();
                const back = e.currentTarget.matches('.footnote-backref, [data-footnote-backref]');
                const target = containerRef.current?.querySelector(`#${CSS.escape(href.slice(1))}`);
                if (!target) return;
                if (back) {
                  const definition = e.currentTarget.closest('li[id^="user-content-fn-"]');
                  const origin = footnoteOrigins.current.get(definition);
                  jumpToFootnote(origin?.isConnected ? origin : target, true);
                } else if (e.currentTarget.matches('.footnote-ref, [data-footnote-ref]')) {
                  footnoteOrigins.current.set(target, e.currentTarget);
                  jumpToFootnote(target, false);
                } else target.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              {...props}
            >
              {props['data-footnote-ref'] != null ? `[${children}]` : children}
            </a>
          );
        }
        const target = resolveMarkdownLinkPath(href, documentPath);
        if (target.internal && target.path) {
          return (
            <a
              href={target.path}
              id={id}
              className={className}
              onClick={(e) => {
                handleLinkClick(e, href);
              }}
              {...props}
            >
              {children}
            </a>
          );
        }
        return (
          <a
            href={href}
            id={id}
            className={className}
            target="_blank"
            rel="noopener noreferrer"
            {...props}
          >
            {children}
          </a>
        );
      },
      table: ({ children, ...props }) => (
        <div className="md-preview__table-wrap">
          <table {...props}>{children}</table>
        </div>
      ),
      input: ({ type, checked, ...props }) => {
        if (type === 'checkbox') {
          if (props.className === 'md-preview__task-checkbox') {
            return (
              <button
                type="button"
                disabled
                role="checkbox"
                className={props.className}
                aria-checked={props['aria-checked']}
              >
                <svg className="md-preview__task-strike" aria-hidden="true" />
              </button>
            );
          }
          return <input type="checkbox" checked={checked} readOnly {...props} />;
        }
        return <input type={type} {...props} />;
      },
      details: ({ children, ...props }) => <details {...props}>{children}</details>,
      summary: ({ children, ...props }) => <summary {...props}>{children}</summary>,
      del: ({ children }) => <del>{children}</del>,
      mark: ({ children }) => <mark>{children}</mark>,
      sup: ({ children, ...props }) => <sup {...props}>{children}</sup>,
      sub: ({ children }) => <sub>{children}</sub>,
      abbr: ({ children, ...props }) => <abbr {...props}>{children}</abbr>,
      kbd: ({ children }) => <kbd className="md-preview__kbd">{children}</kbd>,
      img: ({ src, alt, ...props }) => (
        <MarkdownImage {...props} src={src} alt={alt} documentPath={documentPath}
          onPreviewImage={setImagePreview} />
      ),
    }),
    [activeTabId, activeTab?.name, documentPath, foldControl, handleLinkClick, jumpToCode],
  );

  const isStale = isAnalyzing || content !== processedContent;
  useLayoutEffect(() => {
    if (isStale) return;
    if (visible) scheduleHighlight(true);
    onReady?.();
    // Component changes can replace the React Markdown tree even when its
    // source is identical (for example, when the split pane is resized).
    return cancelHighlightJob;
  }, [cancelHighlightJob, components, content, foldedRanges, isStale, onReady, scheduleHighlight, visible]);
  const fontSize = previewZoomSync ? editorFontSize : previewFontSize || editorFontSize;
  const lineHeight = previewZoomSync ? editorLineHeight : previewLineHeight || editorLineHeight;

  useImperativeHandle(
    ref,
    () => ({
      getScrollContainer: () => containerRef.current,
    }),
    [],
  );

  return (
    <div
      ref={containerRef}
      onMouseDown={(event) => {
        const selection = window.getSelection();
        if (
          event.button === 2 &&
          !selection?.isCollapsed &&
          containerRef.current?.contains(selection?.anchorNode)
        )
          event.preventDefault();
      }}
      onContextMenu={handleContextMenu}
      onKeyDownCapture={(event) => {
        if (event.target.closest('input, textarea, select')) return;
        if (
          handleEditingShortcut(event.nativeEvent, (action, custom) => {
            if (!custom) return false;
            if (action === 'copy') document.execCommand('copy');
            else if (action === 'selectAll') {
              const range = document.createRange();
              range.selectNodeContents(containerRef.current);
              const selection = window.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
            } else return false;
            return true;
          })
        )
          event.stopPropagation();
      }}
      className={`md-preview ${isStale ? 'md-preview--stale' : ''} ${className || ''}`}
      style={{
        fontSize: `${fontSize || 14}px`,
        lineHeight: (lineHeight || 24) / (fontSize || 14),
      }}
    >
      <MarkdownView content={content} components={components} taskCascade={taskCascade} />
      <MilkdownTooltips rootRef={containerRef} readOnly />
      <EditorContextMenu menu={menu} onClose={closeMenu} />
      {visible && imagePreview && (
        <EditorImagePreviewHost boundsRef={previewBoundsRef || containerRef} onHost={setImagePreviewHost} />
      )}
      {visible && imagePreview && imagePreviewHost && (
        <Image
          style={{ display: 'none' }}
          src={imagePreview.src}
          alt={imagePreview.alt || ''}
          preview={{
            visible: true,
            getContainer: () => imagePreviewHost,
            onVisibleChange: (open) => { if (!open) setImagePreview(null); },
            toolbarRender: (original) => cloneElement(original, undefined, original.props.children,
              <Tooltip title={t('media.openImageTab')}>
                <button className="markdown-image-open-tab" type="button"
                  aria-label={t('media.openImageTab')}
                  onClick={async () => {
                    if (await openImageTab(imagePreview.address, imagePreview.alt, documentPath)) {
                      setImagePreview(null);
                    }
                  }}>
                  <ExportOutlined />
                </button>
              </Tooltip>),
          }}
        />
      )}
    </div>
  );
});

export default memo(MarkdownPreview);
