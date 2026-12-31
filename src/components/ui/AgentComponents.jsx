import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { layout } from './layout';
import { Button } from './Controls';
import './agent-components.scss';

/** 抽屉收起时保留子控件和输入草稿，多个插件共用宿主提供的展开状态。 */
export function EditorDrawer({ title, children, open, onToggle }) {
  const [local, setLocal] = useState(true);
  const expanded = open ?? local;
  const toggle = onToggle ?? setLocal;
  return (
    <section className="agent-drawer" data-open={expanded}>
      <button
        type="button"
        className="agent-drawer__head"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        <svg
          viewBox="0 0 20 20"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="2" y="3" width="16" height="14" rx="3" />
          <path d="M12 3v14" />
        </svg>
        <span>{title}</span>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d={expanded ? 'M3 8h10' : 'M3 8h10M8 3v10'}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </button>
      <div hidden={!expanded} className="agent-drawer__body">
        {children}
      </div>
    </section>
  );
}

/** 区分发送者、回复和系统说明，正文与嵌入组件均由 React 安全渲染。 */
export function MessageBubble({ role, label, text, children }) {
  return (
    <div className="agent-bubble" data-author={role}>
      {label && <strong>{label}</strong>}
      {text && <div>{text}</div>}
      {children}
    </div>
  );
}

/** 仅当阅读位置接近底部时跟踪追加内容，不打断用户向上阅读。 */
export function MessageList({ label, maxHeight, children }) {
  const ref = useRef();
  const follow = useRef(true);
  useEffect(() => {
    const list = ref.current;
    const observer = new ResizeObserver(() => {
      if (follow.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list.firstElementChild);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className="agent-messages"
      role="log"
      aria-label={label}
      ref={ref}
      tabIndex={0}
      {...layout.variable('--message-list-limit', maxHeight ? maxHeight + 'px' : undefined)}
      onScroll={(e) => {
        const list = e.currentTarget;
        follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
      }}
    >
      <div>{children}</div>
    </div>
  );
}

/** 按字素打印，流式追加保留已显示部分，减弱动态效果时直接显示全文。 */
export function Typewriter({ text = '', speed = 36 }) {
  const [visible, setVisible] = useState('');
  const shown = useRef('');
  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let token;
    /** 新增内容从上次字素边界继续，替换内容则重新播放。 */
    function reset() {
      clearInterval(token);
      if (!text.startsWith(shown.current)) shown.current = '';
      if (motion?.matches) shown.current = text;
      setVisible(shown.current);
      const tail = text.slice(shown.current.length);
      if (!tail) return;
      const segments = Intl.Segmenter ? new Intl.Segmenter().segment(tail) : tail;
      const iterator = segments[Symbol.iterator]();
      token = setInterval(() => {
        const { value, done } = iterator.next();
        if (done) return clearInterval(token);
        shown.current += typeof value === 'string' ? value : value.segment;
        setVisible(shown.current);
      }, speed);
    }
    reset();
    motion?.addEventListener('change', reset);
    return () => {
      clearInterval(token);
      motion?.removeEventListener('change', reset);
    };
  }, [text, speed]);
  return (
    <span className="agent-typewriter" aria-label={text}>
      <span aria-hidden="true">{visible}</span>
    </span>
  );
}

/** 每行仅解释第一个差异符号，保留缩进、空行和后续加减号。 */
export function DiffBlock({ title, text = '' }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return (
    <div className="agent-diff">
      {title && <div className="agent-diff__title">{title}</div>}
      <pre tabIndex={0}>
        <code>
          {lines.map((line, index) => (
            <span
              className="agent-diff__line"
              key={index}
              data-kind={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'remove' : 'context'}
            >
              <span aria-hidden="true">{index + 1}</span>
              {line}
              {index < lines.length - 1 ? '\n' : ''}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/** 以 Enter 发送、Shift+Enter 换行，输入法确认不提交。生成中只发送停止事件。 */
export function MessageComposer({ label, placeholder, disabled, loading, emit }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const inactive = disabled || !emit || (!loading && !draft.trim());
  /** 仅在有接收方时提交，停止时保留下一条消息。 */
  function submit() {
    if (inactive) return;
    emit(loading ? { type: 'stop' } : { type: 'send', text: draft });
    if (!loading) setDraft('');
  }
  return (
    <div className="agent-composer">
      <textarea
        rows={2}
        aria-label={label || placeholder}
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing &&
            e.keyCode !== 229 &&
            !loading
          ) {
            e.preventDefault();
            submit();
          }
          e.stopPropagation();
        }}
      />
      <Button size="small" type="primary" disabled={inactive} onClick={submit}>
        {t(loading ? 'agent.stop' : 'agent.send')}
      </Button>
    </div>
  );
}
