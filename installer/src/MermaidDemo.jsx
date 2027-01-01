import { useTranslation } from 'react-i18next';
import { diagrams } from 'virtual:moki-code-posters';
import { layout } from '../../src/components/ui/layout';
import '../../src/services/mermaidLanguage/tokens.scss';
import '../../src/components/editor/mermaid-renderer.scss';
import usePosterTheme from './usePosterTheme';

/** 依据 Monaco 的行内装饰区间切分文字，输入尚未到达的部分不参与排版。 */
function diagramLine(frame, start, text) {
  const parts = [];
  let offset = start;
  const end = start + text.length;
  for (const token of frame.tokens) {
    if (token.from < start || token.from >= end) continue;
    parts.push(frame.source.slice(offset, token.from));
    offset = Math.min(end, token.to);
    parts.push(
      <span key={token.from} className={'mermaid-token-' + token.kind}>
        {frame.source.slice(token.from, offset)}
      </span>,
    );
  }
  parts.push(frame.source.slice(offset, end));
  return parts;
}

/** 输入第三个节点期间保留上一次有效预览，完成编辑后切换到同一段源码生成的 SVG。 */
export default function MermaidDemo({ step, elapsed }) {
  const { i18n } = useTranslation();
  const mode = usePosterTheme();
  const frames = diagrams[i18n.language.startsWith('zh') ? 'zh' : 'en'];
  const sourceFrame = frames[step || 1];
  const drawing = frames[step].theme[mode];
  const { source } = sourceFrame;
  const length = frames[0].source.length + 1;
  const progress = Math.max(0, (elapsed - 420) / 1580);
  const shown = step
    ? source
    : source.slice(0, length + Math.floor((source.length - length) * progress));
  const cursor = shown.length - (step ? 1 : 0);
  const lines = ['```mermaid'];
  let start = 0;
  for (const text of shown.split('\n')) {
    const current = start + text.length === shown.length;
    if (current) {
      const before = source.slice(start, cursor);
      lines.push(
        <>
          {diagramLine(sourceFrame, start, before)}
          <u />
          {step > 0 && diagramLine(sourceFrame, cursor, source.slice(cursor))}
        </>,
      );
    } else {
      lines.push(diagramLine(sourceFrame, start, text));
    }
    start += text.length + 1;
  }
  lines.push('```');
  return (
    <div className="wf-flow">
      <div
        className="wf-flow-code monaco-editor"
        {...layout.variable('--flow-ink', drawing.foreground)}
      >
        <div className="wf-source" {...layout.variable('--flow-fence', drawing.fence)}>
          {lines.map((line, i) => (
            <span className="wf-source-line" key={i} data-line={i + 1}>
              {line}
            </span>
          ))}
        </div>
      </div>
      <div className="wf-graph md-preview">
        <div
          className="md-preview__mermaid"
          data-mermaid-backdrop="none"
          data-mermaid-engine="agentic"
          dangerouslySetInnerHTML={{ __html: drawing.svg }}
        />
      </div>
    </div>
  );
}
