/**
 * @file Markdown 只读预览组件。
 *
 * 该文件负责将编辑器缓冲区内容转换为增强版 Markdown 预览，并串联脚注、
 * 代码高亮、Mermaid、数学公式、图片解析与大纲跳转等预览侧能力。
 */
import { MarkdownViewport } from '@components/ui/Primitives';
import { ImageHoverMask } from '@components/ui/ImagePreviewMask';
import {
  useMemo,
  useEffect,
  useRef,
  createElement,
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
import { Image } from '@components/ui';
import { clearFoldAnimations, updateFoldControl } from './markdownFoldControl';
import { observeFoldDrawers } from './markdownFoldDrawer';
import { useEditorBufferSnapshot } from '@hooks/useEditorBufferContent';
import { useOutlineJumpWhenReady } from '@hooks/useOutlineJumpWhenReady';
import { useDocumentScrollState } from '@hooks/useDocumentScrollState';
import { useMarkdownAnalysis } from '@hooks/useMarkdownAnalysis';
import { MarkdownAnchor, MarkdownBody, CodeBlock } from './MarkdownBody';
import MilkdownTooltips from './MilkdownTooltips';
import { highlightCode } from '@utils/prismLanguages';
import { getLangDisplay } from '@utils/codeLanguageLabel';
import i18n from '@/i18n';
import { useFileManager } from '@hooks/useFileManager';
import { useMarkdownImage } from '@hooks/useMarkdownImage';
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
import {
  resolveMarkdownLinkPath,
} from '@utils/markdownAssets';
import { openMarkdownLink, requestMarkdownLineJump } from '@/services/markdownNavigation';
import MermaidImagePreview from './MermaidImagePreview';
import MarkdownImageActions from './MarkdownImageActions';
import MarkdownCodePre from './MarkdownCodePre';
import TextPreview from './TextPreview';
import { useParagraphWindow } from '@hooks/useParagraphWindow';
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

const noFolds = [];

/** 只读取标题中实际的文字，避免嵌套强调生成空锚点或把 React 元素转成对象描述。 */
function headingText(children) {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(headingText).join('');
  return children?.props?.children == null ? '' : headingText(children.props.children);
}

/**
 * 为指定标题标签生成自动附带锚点 `id` 的渲染器。
 *
 * @param {keyof JSX.IntrinsicElements} tag 标题标签名。
 * @returns {Function} 供 React Markdown 使用的标题渲染函数。
 */
function makeHeading(tag, foldControl) {
  return /** 绘制带定位标识的标题。 */ function Heading({ children, node, ...props }) {
    const labelId = useId();
    const id = slugify(headingText(children));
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
  const resolved = useMarkdownImage(src, documentPath);
  /** 生成当前内容预览。 */
  const preview = (event) => {
    if (!src || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
    event.preventDefault();
    event.stopPropagation();
    onPreviewImage({ address: src, alt, src: event.currentTarget.currentSrc || event.currentTarget.src });
  };
  return (
    <img {...props} src={resolved?.src || src} alt={alt || ''} loading="lazy"
      tabIndex={0} data-moki-original-src={src} onClick={preview} onKeyDown={preview}
      data-startup-pending={resolved ? undefined : ''} />
  );
}

/**
 * 用 memo 复用 Markdown 预览树，避免滚动或焦点变化触发长文档重新解析和 VDOM 重建。
 *
 * @param {object} props 预处理后的 Markdown 内容与节点渲染配置。
 * @returns {JSX.Element} 预览树根节点。
 */
const MarkdownView = memo(function MarkdownView({ content, components, taskCascade, preview }) {
  if (preview) return <TextPreview content={content} components={components} plan={preview} />;
  return (
    <MarkdownBody
      taskCascade={taskCascade}
      components={components}
    >
      {content}
    </MarkdownBody>
  );
});

const requestIdle =
  typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback.bind(window)
    : (cb) =>
        setTimeout(
          () =>
            cb({
              /** 为无空闲调度接口的环境提供帧预算。 */
              timeRemaining: () => 16,
              didTimeout: false,
            }),
          16,
        );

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
  useEffect(() => setImagePreview(null), [activeTabId]);
  const activeTab = useEditorStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId));
  const fallback = activeTab?.content || '';
  const documentPath = activeTab?.path || '';
  const previewImage = useMarkdownImage(imagePreview?.address, documentPath);
  const taskCascade = useConfigStore((state) => state.markdownTaskCascade !== false);
  const foldingEnabled = useConfigStore((state) => state.markdownFolding !== false);
  const { content: rawContent, refresh: refreshPreview } = useEditorBufferSnapshot(activeTabId, fallback, 240);
  const containerRef = useRef(null);
  const { menu, openMenu, closeMenu } = useEditorContextMenu(activeTabId);
  useEffect(closeMenu, [closeMenu, rawContent]);
  /** 按预览目标构建右键菜单。 */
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
          /** 用独立标签打开图片。 */
          run: () => openImageTab(address, image?.alt, documentPath),
        }, { key: 'image-separator', separator: true }] : []),
        {
          key: 'copy',
          label: i18n.t('editor.menu.copy'),
          ...editingShortcutOf('copy'),
          disabled: !selected,
          /** 复制当前选区。 */
          run: () => navigator.clipboard.writeText(selected),
        },
        {
          key: 'copyAll',
          label: i18n.t('editor.menu.copyAll'),
          /** 复制完整文档源码。 */
          run: () => navigator.clipboard.writeText(rawContent),
        },
        {
          key: 'snapshot',
          label: i18n.t('editor.menu.snapshot'),
          keybinding: snapshotBinding,
          shortcut: formatKeybinding(snapshotBinding),
          runOnPress: true,
          /** 打开选中内容的快照工具。 */
          run: () => openSnapshotPayload(snapshotPayload),
        },
        {
          key: 'quickSnapshot',
          label: i18n.t('editor.menu.quickSnapshot'),
          keybinding: quickSnapshotBinding,
          shortcut: formatKeybinding(quickSnapshotBinding),
          runOnPress: true,
          /** 直接生成当前快照。 */
          run: () => runQuickSnapshot(snapshotPayload),
        },
        { key: 's1', separator: true },
        {
          key: 'selectAll',
          label: i18n.t('editor.menu.selectAll'),
          ...editingShortcutOf('selectAll'),
          /** 选中预览区正文。 */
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

  const { value: processedContent, pending: isAnalyzing, preview: textPlan } = useMarkdownAnalysis(
    activeTabId,
    rawContent,
    'footnotes',
  );

  // `useDeferredValue` 会把较重的 Markdown 树渲染降到较低优先级处理。新的
  // 预览树尚在构建时，旧树仍然保持可交互，从而降低长文档下编辑器、滚动条
  // 与侧边栏一起卡顿的概率。
  // 偏移表和正文必须一起延迟，防止把新版本的行号用于旧版本。
  const snapshot = useMemo(
    () => ({ tabId: activeTabId, content: processedContent, preview: textPlan }),
    [activeTabId, processedContent, textPlan],
  );
  const deferred = useDeferredValue(snapshot);
  // 同一篇文章允许暂时保留上一帧。切换标签时不能把旧文档的链接和图片交给新路径处理。
  const { content, preview } = deferred.tabId === activeTabId ? deferred : snapshot;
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
  // 局部段落更新不改变折叠边界，首块仍是原对象。重新解析或切换文档时再遍历所有块。
  const foldLayout = preview?.[0] ?? content;
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const blocks = Array.from(container.querySelectorAll(':scope > .md-preview__source-block'));
    const foldedLines = new Set(foldedRanges.map(({ start }) => start));
    /** 判断当前块是否被折叠。 */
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
  }, [foldLayout, foldedRanges, foldingEnabled, localLines, taskCascade, t]);
  useEffect(() => {
    if (containerRef.current) return observePreviewBlockSelection(containerRef.current);
  }, [content]);
  /** 查找跳转对应的代码块。 */
  const resolveCodeTarget = useCallback(
    (language, index) => findCodeBlock(containerRef.current, language, index),
    [],
  );
  /** 跳转前准备代码块的可见状态。 */
  const beforeCodeJump = useCallback((target) => {
    requestMarkdownLineJump(activeTabId, Number(target.dataset.sourceLine));
  }, [activeTabId]);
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

  /**
   * 为已识别语言的代码块补充可点击复制的语言标签。跳过已有标签的 `<pre>`，避免重复创建按钮。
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
    container.querySelectorAll('pre > code[class*="language-"]').forEach((codeEl) => {
      // 若首层子节点已经是 Prism token，说明这个代码块已高亮完成；只有正文
      // 真正变化时，React 才会重置 `code` 节点的子内容。
      if (codeEl.querySelector(':scope > .token')) return;
      // Mermaid 由专门的 `MermaidRenderer` 处理，这里不走 Prism 高亮。
      if (codeEl.classList.contains('language-mermaid')) return;
      const box = viewport && codeEl.getBoundingClientRect();
      if (box && box.height && box.bottom > viewport.top && box.top < viewport.bottom) {
        highlightCode(codeEl);
      } else {
        pending.push(codeEl);
      }
    });

    if (paintViewport || pending.length === 0) {
      addLangTags(container);
    }
    if (pending.length === 0) return;

    let i = 0;
    /** 在空闲时间处理待高亮队列。 */
    const work = (deadline) => {
      idleJobRef.current = null;
      /** 判断当前帧能否继续高亮。 */
      const hasTime = () =>
        deadline.didTimeout || (deadline.timeRemaining && deadline.timeRemaining() > 4);

      while (i < pending.length && hasTime()) {
        highlightCode(pending[i++]);
      }

      if (i < pending.length) {
        idleJobRef.current = requestIdle(work, { timeout: 500 });
      } else {
        addLangTags(container);
      }
    };

    idleJobRef.current = requestIdle(work, { timeout: 500 });
  }, [addLangTags, cancelHighlightJob]);

  /** 跳转到指定大纲标题。 */
  const navigateToOutline = useCallback((detail) => {
    let target;
    /** 将大纲条目解析为预览元素。 */
    const resolveTarget = () => {
      if (!target?.isConnected) {
        target = outlineHighlightTarget(findOutlineDomTarget(containerRef.current, detail));
      }
      return target;
    };
    showOutlineJump(resolveTarget, { waitForLayout: true });
  }, [showOutlineJump]);
  const requestOutlineJump = useOutlineJumpWhenReady({
    tabId: visible ? activeTabId : null,
    content: rawContent,
    pending: isAnalyzing || content !== processedContent,
    refresh: refreshPreview,
  }, navigateToOutline);
  useEffect(() => {
    if (!visible) return undefined;
    /** 响应外部大纲定位事件。 */
    const handler = (event) => {
      const detail = event.detail ?? {};
      if (detail.tabId && detail.tabId !== activeTabId) return;
      requestOutlineJump(detail);
    };
    window.addEventListener('outline:jump', handler);
    return () => window.removeEventListener('outline:jump', handler);
  }, [activeTabId, requestOutlineJump, visible]);

  /**
   * 处理 Markdown 普通链接点击。
   *
   * 对当前文档可解析的本地相对路径，改为在应用内打开到编辑器标签；
   * 其他外链仍保留浏览器默认新窗口行为。
   */
  const handleLinkClick = useCallback(
    (e, target) => {
      e.preventDefault();
      void openMarkdownLink(target, e.currentTarget, openFileFromPath);
    },
    [openFileFromPath],
  );

  // 分栏中 Monaco 常晚于预览就绪。只交换按钮调用的处理器，避免重建所有 Markdown
  // 渲染组件，丢失已挂载的任务、图片、选区和正在渲染的图表。
  const toggleFoldRef = useRef(onToggleFold);
  useLayoutEffect(() => {
    /** 展开预览先行折叠的行时必须清除本地记录，仅在源码同样折叠时通知它一起展开。 */
    toggleFoldRef.current = (line) => {
      if (!localLines?.has(line)) return onToggleFold?.(line);
      if (foldedRanges.some(({ start }) => start === line)) onToggleFold?.(line);
      return false;
    };
  }, [onToggleFold, localLines, foldedRanges]);
  /** 生成可交互的折叠控件。 */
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
            if (toggleFoldRef.current?.(line)) return;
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
    [activeTabId, t],
  );

  const components = useMemo(
    () => ({
      /** 包装预览容器并保留块属性。 */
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
      /** 绘制支持任务状态的列表项。 */
      li: ({ node, children, ...props }) => (
        <li {...props} data-outline-line={node?.position?.start?.line}>
          {foldControl(props['data-md-item'])}
          {children}
        </li>
      ),
      code: CodeBlock,
      /** 渲染可运行或预览的代码块。 */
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
      /** 处理预览中的链接导航。 */
      a: ({ href, children, id, className, ...props }) => {
        if (href?.startsWith('#')) return <MarkdownAnchor {...props} href={href} id={id} className={className} root={containerRef} origins={footnoteOrigins}>{children}</MarkdownAnchor>;
        const target = resolveMarkdownLinkPath(href, documentPath);
        if (target.internal && target.path) {
          return (
            <a
              href={target.path}
              id={id}
              className={className}
              onClick={(e) => {
                handleLinkClick(e, target);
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
      /** 加载文档引用的图片。 */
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
    // 调整分栏宽度等操作可能在源码不变时重建 React Markdown 树，需取消旧节点的高亮任务。
    return cancelHighlightJob;
  }, [cancelHighlightJob, components, content, foldedRanges, isStale, onReady, scheduleHighlight, visible]);
  const fontSize = previewZoomSync ? editorFontSize : previewFontSize || editorFontSize;
  const lineHeight = previewZoomSync ? editorLineHeight : previewLineHeight || editorLineHeight;
  const windowParagraphs = content.length >= 100_000 || preview?.length >= 1024;
  useParagraphWindow(containerRef, windowParagraphs, foldLayout, fontSize, lineHeight);

  useImperativeHandle(
    ref,
    () => ({
      /** 定位预览滚动容器。 */
      getScrollContainer: () => containerRef.current,
    }),
    [],
  );

  return (
    <MarkdownViewport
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
      data-window-paragraphs={windowParagraphs || undefined}
      fontSize={fontSize} lineHeight={lineHeight}
    >
      <MarkdownView content={content} components={components} taskCascade={taskCascade} preview={preview} />
      <MilkdownTooltips rootRef={containerRef} readOnly />
      {visible && (
        <MermaidImagePreview
          key={activeTabId}
          rootRef={containerRef}
          boundsRef={previewBoundsRef}
          openImageTab={openImageTab}
        />
      )}
      <ImageHoverMask rootRef={containerRef} disabled={!visible || !!(imagePreview || menu)} />
      <EditorContextMenu menu={menu} onClose={closeMenu} />
      {visible && imagePreview && (
        <Image
          previewOnly
          src={previewImage?.src || imagePreview.src}
          alt={imagePreview.alt || ''}
          preview={{
            visible: true,
            boundsRef: previewBoundsRef || containerRef,
            original: previewImage?.original,
            originalPending: !previewImage && imagePreview.src?.startsWith('blob:'),
            /** 同步图片预览开关状态。 */
            onVisibleChange: (open) => { if (!open) setImagePreview(null); },
            toolbarExtra: (
              <MarkdownImageActions
                address={imagePreview.address}
                documentPath={documentPath}
                onOpenTab={async () => {
                  if (await openImageTab(imagePreview.address, imagePreview.alt, documentPath)) {
                    setImagePreview(null);
                  }
                }}
              />
            ),
          }}
        />
      )}
    </MarkdownViewport>
  );
});

export default memo(MarkdownPreview);
