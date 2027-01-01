import { useMemo } from 'react';
import Prism from 'prismjs';
import '../../src/assets/styles/prism-theme.scss';
import CodeBlockExecutionView from '../../src/components/editor/CodeBlockExecutionView';

/** 显示文件树对应的代码片段。 */
function CodeSample({ source }) {
  const tokens = useMemo(() => Prism.tokenize(source, Prism.languages.javascript), [source]);
  /** 为带类型的代码片段添加语法配色。 */
  const render = (items) =>
    items.map((token, index) =>
      typeof token === 'string' ? (
        token
      ) : (
        <span
          key={index}
          className={['token', token.type, ...[].concat(token.alias || [])].join(' ')}
        >
          {Array.isArray(token.content) ? render(token.content) : token.content}
        </span>
      ),
    );
  return (
    <pre className="language-javascript" data-code-language="javascript">
      <span className="lang-tag">javascript</span>
      <code className="language-javascript">{render(tokens)}</code>
    </pre>
  );
}

/** 通过离线记录驱动真实输出组件，无需打开终端或执行脚本。 */
export default function DemoCode({ source, result, step = 2 }) {
  const run = {
    runId: step,
    status: ['idle', 'preparing', 'success'][step],
    exitCode: step === 2 ? 0 : null,
    elapsedMs: step === 2 ? 120 : 0,
    logs: step === 2 ? [{ kind: 'stdout', text: String(result) }] : [],
  };
  return (
    <div className="md-runnable-code" inert="">
      <CodeSample source={source} />
      <CodeBlockExecutionView run={run} running={step === 1} />
    </div>
  );
}
