import { jumpToFootnote } from '@utils/footnoteParser';
import ReactMarkdown from 'react-markdown';

import { memo } from 'react';
import {
  ALLOWED_IMAGE_PROTOCOLS,
  markdownUrlTransform,
  rehypeNormalizeImageSrc,
} from '@utils/markdownAssets';
import { normalizeTextColor } from '@utils/color';
import { remarkPlugins, rehypeMarkdownSections } from './markdownSections';
import rehypeTooltipTitles from '@utils/rehypeTooltipTitles';
import rehypeInlineCodeTextColor from '@utils/rehypeInlineCodeTextColor';
import rehypeTaskListTree from '@utils/rehypeTaskListTree';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import 'katex/dist/katex.min.css';
import MermaidRenderer from './MermaidRenderer';
import { rehypeCodeBlockIndexes } from '@utils/markdownCodeBlocks';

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

/** 为每个脚注保留单个返回链接。 */
function rehypeSingleFootnoteBackref() {
  return (tree) => {
    let seen;
    /** 定位脚注中的回跳节点。 */
    const visit = (node) => {
      if (node.tagName === 'li' && /^user-content-fn-/.test(node.properties?.id || '')) {
        seen = false;
        visitChildren(node);
        seen = undefined;
      } else visitChildren(node);
    };
    /** 遍历子项并整理脚注链接。 */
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
/**
 * 渲染 Markdown 代码节点，并按语言分流到普通代码、高亮代码或 Mermaid 组件。
 *
 * @param {object} props React Markdown 注入的代码节点属性。
 * @returns {JSX.Element} 代码节点对应的渲染结果。
 */
export const CodeBlock = memo(function CodeBlock({ node: _node, children, className, ...props }) {
  const match = /language-([^\s]+)/.exec(className || '');
  const lang = (match ? match[1] : '').toLowerCase().replace(/^c#$/, 'csharp');
  const code = String(children).replace(/\n$/, '');

  if (lang === 'mermaid') {
    return <MermaidRenderer code={code} />;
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

const markdownElements = {
  code: CodeBlock,
  /** 包装表格以容纳宽内容。 */
  table: ({ children, ...props }) => (
    <div className="md-preview__table-wrap">
      <table {...props}>{children}</table>
    </div>
  ),
  /** 将任务复选框绑定到文档状态。 */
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
  /** 保留折叠详情的展开状态。 */
  details: ({ children, ...props }) => <details {...props}>{children}</details>,
  /** 渲染详情块标题。 */
  summary: ({ children, ...props }) => <summary {...props}>{children}</summary>,
  /** 展示删除线文本。 */
  del: ({ children }) => <del>{children}</del>,
  /** 展示带底色的标记文本。 */
  mark: ({ children }) => <mark>{children}</mark>,
  /** 渲染上标内容。 */
  sup: ({ children, ...props }) => <sup {...props}>{children}</sup>,
  /** 渲染下标内容。 */
  sub: ({ children }) => <sub>{children}</sub>,
  /** 显示缩写的完整说明。 */
  abbr: ({ children, ...props }) => <abbr {...props}>{children}</abbr>,
  /** 按键帽样式展示快捷键。 */
  kbd: ({ children }) => <kbd className="md-preview__kbd">{children}</kbd>,
};

/** 对插件文本再次限制可控属性，允许语法类和薄涂色，不接受布局样式或任意宿主类名。 */
function restrictPluginMarkup() {
  /** 在 KaTeX 和任务列表生成可信的样式前过滤原始 HTML 属性。 */
  function visit(node) {
    const p = node.properties;
    if (p) {
      const color = node.tagName === 'span' && normalizeTextColor(p.dataMokiColor, true);
      delete p.style;
      delete p.class;
      if (Array.isArray(p.className)) {
        p.className = p.className.filter((name) =>
          /^(?:language-[\w+#-]+|math-inline|math-display|task-list-item|contains-task-list|footnotes|data-footnote-backref|sr-only)$/.test(
            name,
          ),
        );
      }
      if (color) {
        p.className = ['moki-text-color'];
        p.style = '--moki-color:' + color;
      }
      if (node.tagName === 'input') {
        p.type = 'checkbox';
        p.disabled = true;
      }
    }
    node.children?.forEach(visit);
  }
  return visit;
}

/** 保持两种预览的处理顺序一致。插件的附加净化在公式和任务树生成宿主属性之前执行。 */
function pipeline(plugin, cascade) {
  const stages = [...rehypePlugins];
  if (plugin) stages.splice(stages.indexOf(rehypeInlineCodeTextColor), 0, restrictPluginMarkup);
  return [...stages, [rehypeTaskListTree, { cascade }], rehypeMarkdownSections];
}
const native = [pipeline(false, false), pipeline(false, true)];
const embedded = [pipeline(true, false), pipeline(true, true)];

/** 主预览与插件共用语法插件、净化策略和语义组件，插件内容额外收窄原始 HTML 属性。 */
export function MarkdownBody({ plugin = false, taskCascade, components, ...props }) {
  return (
    <ReactMarkdown
      {...props}
      components={{ ...markdownElements, ...components }}
      remarkPlugins={remarkPlugins}
      rehypePlugins={(plugin ? embedded : native)[taskCascade ? 1 : 0]}
      urlTransform={markdownUrlTransform}
      remarkRehypeOptions={{ footnoteBackContent: '↩' }}
    />
  );
}

/** 限定页内跳转范围，多个脚注标记共用一个定义时返回用户刚才点击的位置。 */
export function MarkdownAnchor({
  href,
  children,
  id,
  className,
  root,
  origins,
  node: _node,
  ...props
}) {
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
        e.stopPropagation();
        if (href === '#') return;
        const back = e.currentTarget.matches('.footnote-backref, [data-footnote-backref]');
        const target = root.current?.querySelector(`#${CSS.escape(href.slice(1))}`);
        if (!target) return;
        if (back) {
          const definition = e.currentTarget.closest('li[id^="user-content-fn-"]');
          const origin = origins.current.get(definition);
          jumpToFootnote(origin?.isConnected ? origin : target, true);
        } else if (e.currentTarget.matches('.footnote-ref, [data-footnote-ref]')) {
          origins.current.set(target, e.currentTarget);
          jumpToFootnote(target, false);
        } else target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }}
      {...props}
      onAuxClick={(e) => e.preventDefault()}
    >
      {props['data-footnote-ref'] != null ? `[${children}]` : children}
    </a>
  );
}
