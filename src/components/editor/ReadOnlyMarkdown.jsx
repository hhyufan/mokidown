import { TextViewport } from '@components/ui/Primitives';
import { Image } from '@components/ui/Image';
import { createElement, lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import rehypeInlineCodeTextColor from '@utils/rehypeInlineCodeTextColor';
import remarkMarkdownHtml from '@utils/remarkMarkdownHtml';
import {
  ALLOWED_IMAGE_PROTOCOLS,
  loadMarkdownImageSrc,
  markdownUrlTransform,
  rehypeNormalizeImageSrc,
  resolveMarkdownLinkPath,
} from '@utils/markdownAssets';
import { invoke } from '@utils/tauriInvoke';
import { waitForReaderContent } from '@/services/readerContentReady';
import MermaidImagePreview from './MermaidImagePreview';
import 'katex/dist/katex.min.css';
import './markdown-preview.scss';

const Mermaid = lazy(() => import('./MermaidRenderer'));
const remarkPlugins = [remarkGfm, remarkMath, remarkMarkdownHtml];
const schema = {
  ...defaultSchema,
  clobberPrefix: '',
  tagNames: [...defaultSchema.tagNames, 'span', 'mark', 'kbd', 'sub', 'sup', 'details', 'summary'],
  protocols: {
    ...defaultSchema.protocols,
    src: ALLOWED_IMAGE_PROTOCOLS,
  },
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes['*'] || []), 'className', 'id'],
    span: [
      ...(defaultSchema.attributes.span || []),
      'className',
      'class',
      'style',
      'dataMokiColor',
      'dataMokiMarkIndex',
    ],
    code: [...defaultSchema.attributes.code, 'className'],
  },
};
const rehypePlugins = [
  rehypeRaw,
  rehypeNormalizeImageSrc,
  [rehypeSanitize, schema],
  rehypeInlineCodeTextColor,
  rehypeKatex,
  [rehypeHighlight, { detect: false, ignoreMissing: true }],
];

function heading(level) {
  const text = (node) => node?.value || node?.children?.map(text).join('') || '';
  return function Heading({ node, children, ...props }) {
    const id = text(node)
      .toLowerCase()
      .replace(/[^\w\u4e00-\u9fff\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
    return createElement(`h${level}`, { ...props, id }, children);
  };
}

function ReaderImage({ src, alt, documentPath, node: _node, ...props }) {
  const [resolved, setResolved] = useState(src);
  const [pending, setPending] = useState(true);
  useEffect(() => {
    let cancelled = false;
    let objectUrl;
    setPending(true);
    setResolved(src);
    loadMarkdownImageSrc(src, documentPath)
      .then((result) => {
        if (cancelled) {
          if (result.objectUrl) URL.revokeObjectURL(result.objectUrl);
          return;
        }
        objectUrl = result.objectUrl;
        setResolved(result.src || src);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPending(false);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, documentPath]);
  return (
    <Image
      {...props}
      src={resolved}
      alt={alt || ''}
      loading="lazy"
      data-reader-pending={pending ? '' : undefined}
    />
  );
}

function ReaderMermaid({ code, dark, eager }) {
  const [pending, setPending] = useState(true);
  return (
    <div data-reader-pending={pending ? '' : undefined}>
      <Suspense fallback={<code>{code}</code>}>
        <Mermaid code={code} isDark={dark} eager={eager} onRendered={() => setPending(false)} />
      </Suspense>
    </div>
  );
}

/** 独立渲染只读 Markdown，不接入编辑器状态、运行按钮或可编辑的节点视图。 */
const ReadOnlyMarkdown = memo(function ReadOnlyMarkdown({
  content,
  documentPath,
  dark,
  fontSize,
  lineHeight,
  onReady,
  fragmentScope,
}) {
  const root = useRef(null);
  useEffect(() => {
    if (!onReady) return undefined;
    const controller = new AbortController();
    void waitForReaderContent(root.current, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) onReady();
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.error('[reader] Content readiness failed:', error);
          onReady();
        }
      });
    return () => controller.abort();
  }, [content, documentPath, dark, onReady]);
  const components = useMemo(
    () => ({
      h1: heading(1),
      h2: heading(2),
      h3: heading(3),
      h4: heading(4),
      h5: heading(5),
      h6: heading(6),
      pre: ({ node, children, ...props }) => {
        const isMermaid = node?.children.some((child) => child.tagName === 'code' &&
          child.properties?.className?.includes('language-mermaid'));
        return isMermaid ? children : <pre {...props}>{children}</pre>;
      },
      code: ({ className, children, node: _node, ...props }) => {
        if (className?.includes('language-mermaid')) {
          return (
            <ReaderMermaid code={String(children).trimEnd()} dark={dark} eager={Boolean(onReady)} />
          );
        }
        return (
          <code className={className} {...props}>
            {children}
          </code>
        );
      },
      img: (props) => <ReaderImage {...props} documentPath={documentPath} />,
      input: ({ node: _node, ...props }) => <input {...props} disabled readOnly />,
      table: ({ children, node: _node, ...props }) => (
        <div className="md-preview__table-wrap">
          <table {...props}>{children}</table>
        </div>
      ),
      a: ({ href, children, node: _node, ...props }) => (
        <a
          {...props}
          href={href}
          onClick={(event) => {
            if (href?.startsWith('#')) {
              event.preventDefault();
              let fragment = href.slice(1);
              try {
                fragment = decodeURIComponent(fragment);
              } catch {
                /* 锚点解码失败时直接用原文匹配元素 ID。 */
              }
              const selector = `#${CSS.escape(fragment)}`;
              const comparison = fragmentScope && root.current?.closest('.history-markdown-diff');
              const destination =
                root.current?.querySelector(selector) ||
                comparison?.querySelector(`${fragmentScope} ${selector}`);
              destination?.scrollIntoView({ block: 'center' });
            } else if (window.__TAURI_INTERNALS__) {
              event.preventDefault();
              const target = resolveMarkdownLinkPath(href, documentPath);
              const action =
                target.internal && target.path
                  ? invoke('open_reader_window', {
                      document: {
                        id: target.path,
                        name: target.path.split(/[\\/]/).pop(),
                        path: target.path,
                      },
                      x: null,
                      y: null,
                    })
                  : invoke('open_external', { url: href });
              void action.catch((error) => console.error('[reader] Could not open link:', error));
            }
          }}
          target={href?.startsWith('#') ? undefined : '_blank'}
          rel="noopener noreferrer"
        >
          {children}
        </a>
      ),
    }),
    [documentPath, dark, onReady, fragmentScope],
  );
  return (
    <TextViewport as="article"
      ref={root}
      className="md-preview reader__document"
      fontSize={fontSize} lineHeight={lineHeight / fontSize}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={markdownUrlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
      <MermaidImagePreview key={documentPath} rootRef={root} />
    </TextViewport>
  );
});

export default ReadOnlyMarkdown;
