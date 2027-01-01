import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui/Popups';
import { tokenClass } from '@/services/mermaidLanguage/editor';

/** 将诊断行列换算为代码范围。 */
function codeRange(text, offset, start, end, tokens) {
  const parts = [];
  let cursor = start;
  for (const token of tokens) {
    const from = Math.max(start, token.from - offset);
    const to = Math.min(end, token.to - offset);
    if (to <= from) continue;
    if (cursor < from) parts.push(text.slice(cursor, from));
    parts.push(<span key={from} className={tokenClass(token.kind)}>{text.slice(from, to)}</span>);
    cursor = to;
  }
  if (cursor < end) parts.push(text.slice(cursor, end));
  return parts;
}

/** 绘制带错误位置的源码摘录。 */
function Excerpt({ diagnostic }) {
  const { source, line, column, length, tokens } = diagnostic;
  const frame = useRef(null);
  const lines = source.split('\n');
  const first = Math.max(line - 2, 0);
  const context = lines.slice(first, line + 1);
  let offset = 0;
  for (let i = 0; i < first; i++) offset += lines[i].length + 1;
  useLayoutEffect(() => {
    // 仅横向滚动摘录，让长行中的出错位置可见，保持文档滚动位置不变。
    const viewport = frame.current;
    const mark = viewport.querySelector('.mermaid-diagnostic__mark');
    if (!mark) return;
    /** 字体就绪或分栏宽度改变后，只有错误标记超出当前摘录时才调整横向位置。 */
    function revealMark() {
      const region = viewport.getBoundingClientRect();
      if (!region.width) return;
      const box = mark.getBoundingClientRect();
      if (box.left < region.left || box.right > region.right - 12) {
        viewport.scrollLeft += box.left - region.left - region.width / 3;
      }
    }
    viewport.scrollLeft = 0;
    revealMark();
    const observer = new ResizeObserver(revealMark);
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, [diagnostic]);
  return (
    <div ref={frame} className="mermaid-diagnostic__excerpt" dir="ltr">
      <div className="mermaid-diagnostic__lines">
        {context.map((text, index) => {
          const number = first + index + 1;
          const start = offset;
          offset += text.length + 1;
          const active = number === line;
          const from = active && column ? column - 1 : text.length;
          const to = Math.min(text.length, from + (length ?? 1));
          return (
            <div key={number} className="mermaid-diagnostic__row" data-error-line={active || undefined}>
              <span className="mermaid-diagnostic__number" aria-hidden="true">{number}</span>
              <span className="mermaid-diagnostic__code">
                {codeRange(text, start, 0, from, tokens)}
                {active && column != null && (
                  <span className="mermaid-diagnostic__mark">{codeRange(text, start, from, to, tokens)}</span>
                )}
                {codeRange(text, start, to, text.length, tokens)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// 解析器消息可能含不可信内容，反引号片段也只渲染为文本节点。
/** 将修复字符标记为行内代码。 */
function inlineCode(text) {
  return text.split(/(\x60[^\x60\n]+\x60)/).map((part, i) =>
    i % 2 ? <code key={i} className="mermaid-diagnostic__literal">{part.slice(1, -1)}</code> : part);
}

/** 把解析错误转换为修复建议。 */
function explain({ message = '', suggestion, code, expected }, t) {
  if (suggestion) return t('preview.mermaidSuggestHeader', { type: suggestion });
  if (/^No diagram type detected/i.test(message)) return t('preview.mermaidUnknownType');
  const closing = message.match(/has no closing `([^`]+)`/);
  if (closing) {
    return t(/^Unclosed node label/i.test(message) ? 'preview.mermaidCloseLabel' : 'preview.mermaidMissingEnd',
      { closing: closing[1] });
  }
  if (code === 'GANTT_INVALID_DATE') return t('preview.mermaidInvalidDate');
  if (code === 'UNKNOWN_DIRECTION') {
    const direction = message.match(/^Unknown direction `([^`]+)`: use TB, TD, BT, LR or RL/);
    if (direction) return t('preview.mermaidDirection', { direction: direction[1] });
  }
  if (code === 'UNEXPECTED' && expected?.length) {
    if (expected[0] === 'a node id') return t('preview.mermaidMissingNode');
    if (expected[0].startsWith('an arrow such as')) return t('preview.mermaidMissingArrow');
    if (expected.every(value => /^`[^`]+`$/.test(value))) {
      return t('preview.mermaidExpected', { options: expected.join(' / ') });
    }
  }
  if (code === 'UNEXPECTED_CHARACTER' && /an info diagram holds/.test(message)) {
    return t('preview.mermaidInfoSyntax');
  }
  return message;
}

/** 将 Mermaid 解析错误与源码摘录一起展示。能识别的错误使用本地化提示，其余保留原始原因。 */
export default function MermaidDiagnostic({ diagnostic, dark, onLocate }) {
  const { t } = useTranslation();
  const { line, column } = diagnostic;
  const location = line && t(column ? 'preview.mermaidPosition' : 'preview.mermaidLine', { line, column });
  const reason = explain(diagnostic, t);
  return (
    <div className="mermaid-diagnostic" data-tone={dark ? 'dark' : 'light'} contentEditable={false}>
      <div role="alert">
        <div className="mermaid-diagnostic__heading">
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <circle cx="10" cy="10" r="8" />
            <path d="M10 5.7v5.1M10 14h.01" />
          </svg>
          <span>{t(line ? 'preview.mermaidSyntaxError' : 'preview.mermaidError')}</span>
          {location && (onLocate ? (
            <Tooltip title={t('preview.mermaidLocate')}>
              <button className="mermaid-diagnostic__position" type="button"
                onClick={() => onLocate(diagnostic)}>
                {location}
              </button>
            </Tooltip>
          ) : <span className="mermaid-diagnostic__position">{location}</span>)}
        </div>
        {reason && <div className="mermaid-diagnostic__reason">{inlineCode(reason)}</div>}
      </div>
      {line && <Excerpt diagnostic={diagnostic} />}
    </div>
  );
}
