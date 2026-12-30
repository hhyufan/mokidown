import ResolvedImage from './ResolvedImage';
import { useEffect, useMemo, useRef } from 'react';
import { MarkdownAnchor, MarkdownBody } from './MarkdownBody';
import MarkdownCodePre from './MarkdownCodePre';
import { findCodeBlock } from '@utils/knowledgeTree';
import { highlightCode } from '@utils/prismLanguages';
import useConfigStore from '@store/useConfigStore';

/** 同一语法树可在多个插件块中显示，锚点和跳转只在当前块内查找。 */
export default function PluginMarkdown({ block, onAction, documentPath }) {
  const taskCascade = useConfigStore((state) => state.markdownTaskCascade !== false);
  const origins = useRef(new WeakMap());
  const root = useRef(null);
  const { text, linkActionId } = block;
  const components = useMemo(
    () => ({
      /** 普通代码只读，知识树跳转至本块的同语言代码围栏。 */
      pre: (props) => (
        <MarkdownCodePre
          {...props}
          readOnly
          onTreeJump={(language, index) => {
            findCodeBlock(root.current, language, index)?.scrollIntoView({ block: 'center' });
          }}
        />
      ),
      /** 保留用户触发的锚点导航，其余链接只把地址交给插件。 */
      a: ({ href, children, node: _node, ...props }) => {
        if (href?.startsWith('#'))
          return (
            <MarkdownAnchor {...props} href={href} root={root} origins={origins}>
              {children}
            </MarkdownAnchor>
          );
        if (!href) return <span>{children}</span>;
        return (
          <a
            {...props}
            href={href}
            onAuxClick={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (linkActionId)
                onAction?.({ type: 'uiAction', actionId: linkActionId, value: href });
            }}
          >
            {children}
          </a>
        );
      },
      /** 图片使用与其他原生视图相同的文档路径和预览控件。 */
      img: ({ src, alt }) => <ResolvedImage src={src} alt={alt} documentPath={documentPath} />,
    }),
    [documentPath, linkActionId, onAction],
  );
  useEffect(() => {
    for (const code of root.current.querySelectorAll('pre > code[class*="language-"]')) {
      if (!code.querySelector('.token')) highlightCode(code);
    }
  }, [text, components]);
  return (
    <div ref={root} className="plugin-ui-view__markdown">
      <MarkdownBody plugin taskCascade={taskCascade} components={components}>
        {typeof text === 'string' ? text : ''}
      </MarkdownBody>
    </div>
  );
}
