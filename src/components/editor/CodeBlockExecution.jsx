import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import CodeBlockExecutionView from './CodeBlockExecutionView';
import { Tooltip } from '@components/ui';
import useCodeBlockRunStore, { EMPTY_BLOCK_RUN, isBlockRunning } from '@store/useCodeBlockRunStore';
import { scriptRunner } from '@/services/scriptRunner';
import { isImeComposing } from '@utils/keyboard';

/** 按代码块展示执行状态、输出和输入框。发送输入后核对运行编号，避免迟到的响应清空下一次运行的输入。 */
export default function CodeBlockExecution({ blockKey, language, source, filePath, fileName }) {
  const { t } = useTranslation();
  const run = useCodeBlockRunStore((state) => state.blocks[blockKey] || EMPTY_BLOCK_RUN);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const pendingInput = useRef(null);
  const composing = useRef(false);
  useEffect(() => {
    pendingInput.current = null; composing.current = false; setSending(false); setInput('');
  }, [run.runId]);
  const running = isBlockRunning(run.status);
  const stale = run.runId && (run.source !== source || run.language !== language);
  /** 向正在运行的代码块提交输入。 */
  const submit = async (event) => {
    event.preventDefault();
    if (composing.current || pendingInput.current) return;
    const token = { runId: run.runId };
    const submitted = input;
    pendingInput.current = token;
    setSending(true);
    try {
      if (await scriptRunner.sendBlockInput(blockKey, submitted)
        && useCodeBlockRunStore.getState().blocks[blockKey]?.runId === token.runId) {
        setInput((current) => current === submitted ? '' : current);
      }
    } finally {
      if (pendingInput.current === token) { pendingInput.current = null; setSending(false); }
    }
  };
  return <CodeBlockExecutionView run={run} running={running} stale={stale}
    onToggle={() => running ? scriptRunner.stopBlock(blockKey) : scriptRunner.runBlock({
      key: blockKey, language, source, filePath, fileName,
    })}
    onClear={() => useCodeBlockRunStore.getState().clear(blockKey)}>
      {run.status === 'running' && <form onSubmit={submit}>
        <span className="md-code-execution__prompt" aria-hidden="true"><svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" width="12" height="12"><path d="M704 514.368a52.864 52.864 0 0 1-15.808 37.888L415.872 819.2a55.296 55.296 0 0 1-73.984-2.752 52.608 52.608 0 0 1-2.816-72.512l233.6-228.928-233.6-228.992a52.736 52.736 0 0 1-17.536-53.056 53.952 53.952 0 0 1 40.192-39.424c19.904-4.672 40.832 1.92 54.144 17.216l272.32 266.88c9.92 9.792 15.616 23.04 15.808 36.8z" fill="currentColor" /></svg></span><input aria-label={t('codeBlock.input')} value={input}
          placeholder={t('console.inputPlaceholder')} onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !composing.current && !isImeComposing(event)
              && (event.repeat || pendingInput.current)) event.preventDefault();
          }}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
        <Tooltip title={t('console.send')} placement="top" mouseEnterDelay={0.3}>
          <button type="submit" disabled={sending} aria-label={t('console.sendLabel')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" />
            </svg>
          </button>
        </Tooltip>
      </form>}
  </CodeBlockExecutionView>;
}
