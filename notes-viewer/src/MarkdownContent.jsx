import { useRef } from 'react';
import MilkdownTooltips from '@components/editor/MilkdownTooltips';
import rehypeTooltipTitles from '@utils/rehypeTooltipTitles';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-css';
import 'katex/dist/katex.min.css';

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code || []), 'className'],
  },
};

/** 只对已有语法的代码块启用 Prism，未知语言由 React 转义后直接展示。 */
function Code({ className, children, inline }) {
  const lang = (className || '').match(/language-([\w-]+)/)?.[1];
  const text = String(children).replace(/\n$/, '');
  if (!inline && lang && Prism.languages[lang]) {
    return (
      <code
        className={`language-${lang}`}
        dangerouslySetInnerHTML={{ __html: Prism.highlight(text, Prism.languages[lang], lang) }}
      />
    );
  }
  return <code className={className}>{children}</code>;
}

/** 挂载只读正文，在 Markdown、公式和 HTML 处理后过滤节点，再接入编辑器的提示层。 */
export default function MarkdownContent({ markdown }) {
  const rootRef = useRef(null);
  return (
    <div className="md-preview" ref={rootRef}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          rehypeRaw,
          rehypeKatex,
          [rehypeSanitize, sanitizeSchema],
          rehypeTooltipTitles,
        ]}
        components={{ code: Code }}
      >
        {markdown}
      </ReactMarkdown>
      <MilkdownTooltips rootRef={rootRef} readOnly />
    </div>
  );
}
