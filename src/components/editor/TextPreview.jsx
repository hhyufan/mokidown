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

// 比较局部坐标。前一组增删文字造成的整体偏移无需重建本组的 React 节点。
/** 比较分页内容能否复用。 */
function samePage(previous, next) {
  if (
    previous.components !== next.components ||
    previous.text !== next.text ||
    previous.rows.length !== next.rows.length
  )
    return false;
  const delta = next.rows[0].from - previous.rows[0].from;
  return previous.rows.every((row, i) => {
    const other = next.rows[i];
    return (
      row.from + delta === other.from &&
      row.to + delta === other.to &&
      row.line === other.line &&
      row.level === other.level &&
      row.fold === other.fold &&
      row.parts === other.parts
    );
  });
}

/** 渲染当前可见文本页。 */
const TextPage = memo(function TextPage({ rows, text, components }) {
  const base = rows[0].from;
  return rows.map(({ line, level, from, to, fold, parts }) => (
    <TextBlock
      key={line}
      line={line}
      fold={fold}
      Heading={level ? components['h' + level] : undefined}
      parts={parts}
      Code={parts ? components.code : undefined}
      text={text.slice(from - base, to - base)}
    />
  ));
}, samePage);

/** 按组复用未改动的区块，不增加 DOM 包装层，保留原有折叠、同步滚动和选区结构。 */
export default function TextPreview({ plan, content, components }) {
  const pages = [];
  const size = 128;
  for (let index = 0; index < plan.length; index += size) {
    const rows = plan.slice(index, index + size);
    pages.push(
      <TextPage
        key={index}
        rows={rows}
        components={components}
        text={content.slice(rows[0].from, rows.at(-1).to)}
      />,
    );
  }
  return pages;
}
