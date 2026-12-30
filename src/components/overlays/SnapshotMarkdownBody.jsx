import { memo, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import useConfigStore from '@store/useConfigStore';
import Prism from '@utils/prismGlobal';
import remarkMarkdownHtml from '@utils/remarkMarkdownHtml';
import rehypeInlineCodeTextColor from '@utils/rehypeInlineCodeTextColor';
import rehypeTaskListTree from '@utils/rehypeTaskListTree';
import { normalizeTextColor } from '@utils/color';
import 'katex/dist/katex.min.css';
import {
  ALLOWED_IMAGE_PROTOCOLS,
  loadMarkdownImageSrc,
  markdownUrlTransform,
  rehypeNormalizeImageSrc,
} from '@utils/markdownAssets';

const SNAPSHOT_SANITIZE_SCHEMA = {
  ...defaultSchema,
  clobberPrefix: '',
  clobber: [],
  protocols: {
    ...defaultSchema.protocols,
    src: ALLOWED_IMAGE_PROTOCOLS,
  },
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'span',
    'div',
    'sup',
    'sub',
    'ins',
    'del',
    'mark',
    'kbd',
    'section',
    'details',
    'summary',
    'figure',
    'figcaption',
  ],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] || []), 'className', 'class', 'id', 'style'],
    span: [
      ...(defaultSchema.attributes?.span || []),
      'className',
      'class',
      'style',
      'id',
      'dataMokiColor',
      'dataMokiMarkIndex',
    ],
    code: [...(defaultSchema.attributes?.code || []), 'className', 'class'],
    img: [...(defaultSchema.attributes?.img || []), 'src', 'alt', 'title', 'width', 'height'],
    li: [...(defaultSchema.attributes?.li || []), ['dataTaskState', 'true', 'false', 'mixed']],
    input: ['type', 'checked', 'disabled', 'className', 'class'],
  },
};

const SNAPSHOT_REMARK_PLUGINS = [remarkGfm, remarkMath, remarkMarkdownHtml];
const snapshotStyleProperties = [
  'background',
  'background-image',
  'background-color',
  'box-decoration-break',
  '-webkit-box-decoration-break',
  'color',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-align',
  'text-decoration-line',
  'text-decoration-color',
  'white-space',
  'line-height',
  'border-color',
  'border-style',
  'border-width',
  'border-radius',
  'margin',
  'padding',
  'width',
  'max-width',
  'min-width',
  'height',
  'min-height',
  'display',
  'gap',
  'align-items',
  'justify-content',
  'flex-direction',
  'flex-wrap',
  'grid-template-columns',
  'grid-template-rows',
  'list-style-type',
];

function rehypeSnapshotStyles() {
  return (tree) => {
    let style;
    const visit = (node) => {
      if (typeof node.properties?.style === 'string') {
        style ||= document.createElement('span').style;
        style.cssText = node.properties.style;
        const allowed = snapshotStyleProperties.flatMap((property) => {
          const value = style.getPropertyValue(property);
          return value ? [`${property}: ${value}`] : [];
        });
        const dye = normalizeTextColor(
          style.getPropertyValue('--moki-color') || node.properties?.dataMokiColor || '',
          true,
        );
        if (dye) allowed.push(`--moki-color: ${dye}`);
        node.properties.style = allowed.join('; ');
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

function remarkSnapshotSelection({ html }) {
  return (tree) => {
    tree.children = [{ type: 'html', value: html }];
  };
}

const SNAPSHOT_REHYPE_PLUGINS = [
  rehypeRaw,
  rehypeNormalizeImageSrc,
  rehypeSnapshotStyles,
  [rehypeSanitize, SNAPSHOT_SANITIZE_SCHEMA],
  rehypeInlineCodeTextColor,
  rehypeKatex,
];

function SnapshotMarkdownImage({ src, alt, documentPath, ...props }) {
  const [resolved, setResolved] = useState(src);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = null;
    setResolved(src);
    loadMarkdownImageSrc(src, documentPath).then((result) => {
      if (cancelled) {
        if (result.objectUrl) URL.revokeObjectURL(result.objectUrl);
        return;
      }
      objectUrl = result.objectUrl;
      setResolved(result.src || src);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, documentPath]);

  return <img src={resolved} alt={alt || ''} {...props} />;
}

/** 渲染用于截图的 Markdown 正文。截取选区时沿用选区中的任务状态，并按源文档解析图片。 */
const SnapshotMarkdownBody = memo(function SnapshotMarkdownBody({
  content,
  selectionHtml,
  dark,
  documentPath,
  contentRef,
}) {
  const cascade = useConfigStore((state) => state.markdownTaskCascade !== false);
  const rehypePlugins = useMemo(
    () => [...SNAPSHOT_REHYPE_PLUGINS, [rehypeTaskListTree, { cascade, preserveStates: Boolean(selectionHtml) }]],
    [cascade, selectionHtml],
  );
  const components = useMemo(
    () => ({
      img: ({ src, alt, node: _node, ...props }) => (
        <SnapshotMarkdownImage src={src} alt={alt} documentPath={documentPath} {...props} />
      ),
      input: ({ type, checked, className, 'aria-checked': ariaChecked }) => type === 'checkbox' && (
        <span
          role="checkbox"
          aria-checked={ariaChecked ?? Boolean(checked)}
          aria-disabled="true"
          className={className || 'snapshot-card__standalone-checkbox md-preview__task-checkbox'}
        />
      ),
    }),
    [documentPath],
  );
  const remarkPlugins = useMemo(
    () =>
      selectionHtml
        ? [[remarkSnapshotSelection, { html: selectionHtml }]]
        : SNAPSHOT_REMARK_PLUGINS,
    [selectionHtml],
  );

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    el.querySelectorAll('pre > code[class*="language-"]').forEach((codeEl) => {
      try {
        Prism.highlightElement(codeEl);
      } catch {
        /* 缺少对应的 Prism 语法时，保留纯文本代码。 */
      }
    });
  }, [content, selectionHtml, contentRef]);

  return (
    <div
      ref={contentRef}
      className="snapshot-card__markdown"
      data-snapshot-theme={dark ? 'dark' : 'light'}
      onClick={(event) => {
        if (event.target.closest('a[href]')) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.target.closest('a[href]')) event.preventDefault();
      }}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={markdownUrlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

export default SnapshotMarkdownBody;
