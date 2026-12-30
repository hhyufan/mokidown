import { createElement, memo } from 'react';

/** 与常规预览保持相同的单子节点形态，避免带格式的标题生成不同锚点。 */
function inlineContent(parts, text, Code) {
  const nodes = parts.map((part, key) => {
    if (!part.tag) return text.slice(part.from, part.to);
    if (part.tag === 'code') return <Code key={key}>{part.value}</Code>;
    return createElement(part.tag, { key }, inlineContent(part.children, text, Code));
  });
  return nodes.length === 1 ? nodes[0] : nodes;
}

/**
 * 用真实标题组件和原有段落结构渲染后台已确认的正文。所有用户文本均交给 React 转义。
 */
const TextBlock = memo(function TextBlock({ line, fold, Heading, text, parts, Code }) {
  const content = parts ? inlineContent(parts, text, Code) : text;
  const children = fold
    ? [].concat(
        content,
        <span key="fold" className="md-preview__fold-ellipsis" aria-hidden="true" />,
      )
    : content;
  return (
    <div
      className="md-preview__source-block"
      data-md-start={line}
      data-md-end={line}
      data-md-fold={fold}
    >
      {Heading ? (
        <Heading node={{ position: { start: { line } } }} data-md-heading={fold ? line : undefined}>
          {children}
        </Heading>
      ) : (
        <p>{content}</p>
      )}
    </div>
  );
});

/** 仅向带行内格式的区块传递结构，使同一位置上未改动的纯文本段落能跳过渲染。 */
export default function TextPreview({ plan, content, components }) {
  return plan.map(({ line, level, from, to, fold, parts }) => (
    <TextBlock
      key={line}
      line={line}
      fold={fold}
      Heading={level ? components['h' + level] : undefined}
      parts={parts}
      Code={parts ? components.code : undefined}
      text={content.slice(from, to)}
    />
  ));
}
