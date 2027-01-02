import Icon from './ConsoleIcon';
import { layout } from '@components/ui/layout';
import * as React from 'react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { open } from '@/services/fileDialog';
import useEditorStore, { getEditorViewMode, useEditorViewMode } from '@store/useEditorStore';
import useFileStore from '@store/useFileStore';
import useScriptStore, { isScriptRunning } from '@store/useScriptStore';
import { useToolPreview } from './useToolPreview';
import { getScriptLanguage, scriptRunner } from '@/services/scriptRunner';
import { isImeComposing } from '@utils/keyboard';
import { isCapturingShortcut } from '@/configs/hotkeys';
import { useHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import { consoleAvailable, outputToolsAvailable, terminalSupported } from '@utils/consoleSupport';
import { lazyWithRetry } from '@utils/lazyWithRetry';
import useProblemsStore, { selectFileProblems } from '@store/useProblemsStore';
import ProblemsPanel, { ProblemIcon } from './ProblemsPanel';
import './output-console.scss';

// 语言名（JavaScript/Python/C#/Java/Kotlin）在中英文界面里写法一致，保持模块级常量。
const LABELS = { javascript: 'JavaScript', python: 'Python', csharp: 'C#', java: 'Java', kotlin: 'Kotlin', rust: 'Rust' };
const TerminalPane = lazyWithRetry(() => import('./TerminalPane'));

/** 推导终端的初始工作目录。 */
function terminalDirectory(folder, filePath = '') {
  const separator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  const path = folder || filePath.slice(0, separator + 1);
  if (!path) return null;
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed && !/^[a-z]:$/i.test(trimmed) ? trimmed : path;
}

/** 协调脚本输出、文件诊断和集成终端。收起面板后保留快捷键监听和已创建的终端会话。 */
export default function OutputConsole() {
  const { t } = useTranslation();
  const { matchAction, keybindingOf } = useHotkeys();
  const STATUS = { idle: t('console.status.idle'), preparing: t('console.status.preparing'), running: t('console.status.running'), stopping: t('console.status.stopping'), stopped: t('console.status.stopped'), success: t('console.status.success'), error: t('console.status.error') };
  const RUNTIME_HINTS = { csharp: t('console.runtimeHint.csharp'), java: t('console.runtimeHint.java'), kotlin: t('console.runtimeHint.kotlin'), rust: t('console.runtimeHint.rust') };
  const live = useScriptStore();
  const preview = useToolPreview((s) => s.preview);
  const state = preview ?? live;
  const problemsState = useProblemsStore();
  const terminalEnabled = terminalSupported();
  const tabs = useEditorStore((s) => s.tabRenderList);
  const activeId = useEditorStore((s) => s.activeTabId);
  const viewMode = useEditorViewMode();
  const folder = useFileStore((s) => s.currentDir);
  const active = tabs.find((tab) => tab.id === activeId);
  const outputEnabled = outputToolsAvailable(viewMode, active);
  // 原窗口可能已有终端。示例无路径，不能因切换目录而替用户启动另一个 shell。
  const [manualId, setManualId] = useState(null);
  const tourId = active?.tour ? active.id : null;
  useEffect(() => {
    if (!tourId) return;
    return useScriptStore.subscribe((next, previous) => {
      if (next.open !== previous.open || next.toolTab !== previous.toolTab || next.runId !== previous.runId) {
        useToolPreview.getState().preview?.dismiss();
        setManualId(tourId);
      }
    });
  }, [tourId]);
  const visible = !!preview || ((!tourId || manualId === tourId) && live.open && (terminalEnabled || outputEnabled));
  const tool = preview ? preview.toolTab : terminalEnabled && !outputEnabled ? 'terminal' :
    live.toolTab === 'terminal' && !terminalEnabled ? 'output' : live.toolTab;
  const isOutput = tool === 'output';
  const isTerminal = tool === 'terminal';
  const directory = terminalDirectory(folder, active?.path || '');
  const [terminalDirectories, setTerminalDirectories] = useState([]);
  const showTerminal = visible && isTerminal && !preview;
  const directories = showTerminal && !terminalDirectories.includes(directory)
    ? [...terminalDirectories, directory] : terminalDirectories;
  const problemCount = selectFileProblems(problemsState, active).length;
  const canRun = Boolean(getScriptLanguage(active?.name));
  const running = isScriptRunning(state.status);
  const [showSettings, setSettingsOpen] = useState(false);
  const settingsOpen = showSettings && !preview;
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const pendingInput = useRef(null);
  const [copied, setCopied] = useState(false);
  const outputRef = useRef(null);
  const followOutput = useRef(true);
  const resize = useRef(null);
  const panelRef = useRef(null);
  const resizeFrame = useRef(0);
  const inputComposing = useRef(false);
  /** 结束面板高度调整。 */
  const finishResize = () => {
    const drag = resize.current;
    if (!drag) return;
    resize.current = null;
    cancelAnimationFrame(resizeFrame.current);
    resizeFrame.current = 0;
    const panel = panelRef.current;
    if (panel) {
      panel.style.height = `${drag.next}px`;
      delete panel.dataset.resizing;
      panel.dispatchEvent(new Event('console:resize-end'));
    }
    document.documentElement.classList.remove('moki-console-resizing');
    useScriptStore.getState().setHeight(drag.next);
  };
  useEffect(() => () => {
    cancelAnimationFrame(resizeFrame.current);
    document.documentElement.classList.remove('moki-console-resizing');
  }, []);
  useEffect(() => {
    if (showTerminal) setTerminalDirectories((opened) => opened.includes(directory) ? opened : [...opened, directory]);
  }, [directory, showTerminal]);
  useEffect(() => {
    for (const document of Object.values(useProblemsStore.getState().documents)) {
      if (document.tabId && !document.filePath && !tabs.some((tab) => tab.id === document.tabId)) {
        useProblemsStore.getState().forgetDocument(document.key);
      }
    }
  }, [tabs]);
  useEffect(() => {
    if ((preview || (live.open && followOutput.current)) && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [preview, live.open, state.logs, state.toolTab, settingsOpen]);
  useEffect(() => {
    followOutput.current = true; inputComposing.current = false;
    pendingInput.current = null; setSending(false); setInput('');
  }, [live.runId]);
  useEffect(() => {
    /** 解析运行命令的快捷键。 */
    const shortcut = (event) => {
      if (event.target?.closest?.('dialog.moki-picker')) return;
      if (isCapturingShortcut() || isImeComposing(event)) return;
      const action = matchAction(event, 'app')?.id;
      if (action === 'toggleConsole') {
        event.preventDefault(); event.stopPropagation(); const current = useScriptStore.getState();
        const demonstration = useToolPreview.getState().preview;
        if (demonstration) return demonstration.dismiss();
        // 没有代码编辑器或语言不受支持时，快捷键不产生任何效果，避免在
        // 后续切换到支持的文件时突然弹出控制台。
        const editor = useEditorStore.getState();
        const activeTab = editor.tabRenderList.find((tab) => tab.id === editor.activeTabId);
        if (consoleAvailable(getEditorViewMode(editor), activeTab)) current.setOpen(!current.open);
      } else if (action === 'showProblems') {
        event.preventDefault(); event.stopPropagation();
        const editor = useEditorStore.getState();
        const activeTab = editor.tabRenderList.find((tab) => tab.id === editor.activeTabId);
        if (outputToolsAvailable(getEditorViewMode(editor), activeTab)) useScriptStore.getState().setToolTab('problems');
      }
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [matchAction]);
  // 控制台不再常驻编辑器底部：关闭时整块面板（含折叠工具条）都隐藏，
  // 需要时通过标签栏按钮或 Ctrl+J / Ctrl+Shift+M 呼出。组件保持挂载，
  // 以便快捷键和问题文档清理逻辑在收起状态下继续生效。
  if (!visible && !terminalDirectories.length) return null;
  /** 切换输出或终端工具。 */
  const selectTool = (tab) => {
    if (preview) {
      if (tool === tab) preview.dismiss();
      else preview.choose(tab);
    } else if (tool === tab) live.setOpen(false);
    else live.setToolTab(tab);
  };

  /** 选择本地运行程序。 */
  const browse = async (language) => {
    try {
      const selected = await open({ multiple: false, title: t('console.chooseRuntime', { language: LABELS[language] }), filters: [{ name: t('console.executableFilter'), extensions: ['exe', '*'] }] });
      if (typeof selected === 'string') live.setRuntimePath(language, selected);
    } catch (error) { live.append('stderr', `${error?.message || error}\n`); }
  };
  /** 向当前进程提交输入。 */
  const send = async (event) => {
    event.preventDefault();
    if (preview) return preview.choose('output');
    if (inputComposing.current || pendingInput.current) return;
    const token = { runId: live.runId };
    const submitted = input;
    pendingInput.current = token;
    setSending(true);
    try {
      if (await scriptRunner.sendInput(submitted) && useScriptStore.getState().runId === token.runId) {
        // IPC 等待期间输入的下一条内容不能被上一条提交清空。
        setInput((current) => current === submitted ? '' : current);
      }
    } finally {
      if (pendingInput.current === token) { pendingInput.current = null; setSending(false); }
    }
  };
  /** 复制控制台输出。 */
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.logs.map((entry) => entry.text).join(''));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) { if (!preview) live.append('stderr', `${t('console.copyFailed', { error: error?.message || error })}\n`); }
  };
  return <React.Fragment>
    <section ref={panelRef} className="output-console" aria-label={t('console.aria.label')} data-tour-tool={preview?.step}
      data-open={visible ? 'true' : 'false'} {...layout.height(preview ? 178 : visible ? live.height : 0)}>
      {!preview && <div className="output-console__resize" role="separator" aria-label={t('console.aria.resize')}
        aria-orientation="horizontal" aria-valuemin={140} aria-valuemax={600} aria-valuenow={live.height} tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault(); live.setHeight(live.height + (event.key === 'ArrowUp' ? 20 : -20));
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const panel = panelRef.current;
          const height = panel.getBoundingClientRect().height;
          panel.dataset.resizing = '';
          panel.style.height = `${height}px`;
          resize.current = { y: event.clientY, height, next: height };
          document.documentElement.classList.add('moki-console-resizing');
          event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault();
        }}
        onPointerMove={(event) => {
          const drag = resize.current;
          if (!drag) return;
          drag.next = Math.max(140, Math.min(600, window.innerHeight * 0.65, drag.height + drag.y - event.clientY));
          if (!resizeFrame.current) resizeFrame.current = requestAnimationFrame(() => {
            resizeFrame.current = 0;
            if (resize.current && panelRef.current) panelRef.current.style.height = `${resize.current.next}px`;
          });
        }}
        onPointerUp={finishResize} onPointerCancel={finishResize} onLostPointerCapture={finishResize} />}
      <header className="output-console__header">
        <div className="output-console__tabs" role="tablist" aria-label={t('console.aria.tools')}>
          {terminalEnabled && <button type="button" role="tab" id="terminal-tab" aria-controls="terminal-panel" aria-selected={isTerminal}
            onClick={() => selectTool('terminal')}><Icon type="terminal" /><span>{t('terminal.title')}</span></button>}
          {outputEnabled && <><button type="button" role="tab" id="output-tab" aria-controls="output-panel" aria-selected={isOutput}
            onClick={() => selectTool('output')}><Icon type="console" /><span>{t('console.title')}</span></button>
          <button type="button" role="tab" id="problems-tab" disabled={!!preview} aria-controls="problems-panel" aria-selected={tool === 'problems'}
            onClick={() => selectTool('problems')}><ProblemIcon severity={2} /><span>{t('problems.title')}</span><span className="output-console__badge">{problemCount}</span></button></>}
        </div>
        <div className="output-console__actions">
          {isOutput && <>
          <Tooltip title={t('console.runtime')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" disabled={!!preview} className={settingsOpen ? 'is-active' : ''} onClick={() => setSettingsOpen(!settingsOpen)}
              aria-expanded={settingsOpen} aria-label={t('console.runtime')}><Icon type="runtime" /></button>
          </Tooltip>
          <Tooltip title={[t('console.runCurrent'), formatKeybinding(keybindingOf('runScript'))].filter(Boolean).join(' · ')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" aria-label={t('console.runCurrent')} disabled={!!preview || running || !canRun} onClick={() => scriptRunner.runCurrent()}><Icon type="run" /></button>
          </Tooltip>
          <Tooltip title={[t('console.stopCurrent'), formatKeybinding(keybindingOf('stopScript'))].filter(Boolean).join(' · ')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" aria-label={t('console.stopCurrent')} disabled={!!preview || !running || state.status === 'stopping'} onClick={() => scriptRunner.stop()}><Icon type="stop" /></button>
          </Tooltip>
          <Tooltip title={copied ? t('console.copied') : t('console.copy')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" aria-label={copied ? t('console.copied') : t('console.copy')} onClick={copy}><Icon type="copy" /></button>
          </Tooltip>
          <Tooltip title={t('console.clear')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" aria-label={t('console.clear')} disabled={!!preview} onClick={live.clear}><Icon type="clear" /></button>
          </Tooltip>
          </>}
          <Tooltip title={t('console.hide')} placement="top" mouseEnterDelay={0.3}>
            <button type="button" aria-label={t('console.hide')} onClick={() => { if (preview) return preview.dismiss(); inputComposing.current = false; live.setOpen(false); }}><Icon type="close" /></button>
          </Tooltip>
        </div>
      </header>
      {terminalEnabled && (directories.length > 0 || preview?.transcript) && <Suspense fallback={null}>
        {directories.map((cwd) => <TerminalPane key={cwd ?? 'home'} directory={cwd} active={showTerminal && cwd === directory} />)}
        {preview?.transcript && <TerminalPane active transcript={preview.transcript} />}
      </Suspense>}
      {visible && tool === 'problems' && <ProblemsPanel />}
      {isOutput && settingsOpen && <div className="output-console__settings" id="output-panel" role="tabpanel" aria-labelledby="output-tab">
        {Object.entries(LABELS).map(([language, label]) => <label key={language}>
          <span>{label}</span><input aria-label={t('console.runtimePath', { language: label })} value={live.runtimePaths[language] || ''}
            placeholder={RUNTIME_HINTS[language] || t('console.runtimeHint.default')}
            onChange={(event) => live.setRuntimePath(language, event.target.value)} />
          <button type="button" onClick={() => browse(language)}>{t('console.browse')}</button>
        </label>)}
      </div>}
      {/* 展开“运行环境”时输出区让位给设置面板，控制台高度不足时也不会溢出到底部状态栏上。 */}
      {isOutput && !settingsOpen && <div className="output-console__body" id="output-panel" role="tabpanel" aria-labelledby="output-tab" ref={outputRef} tabIndex={0} aria-label={t('console.aria.output')}
        onScroll={(event) => { if (preview) return; const el = event.currentTarget; followOutput.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {state.truncated && <div className="output-console__muted">{t('console.truncated')}</div>}
        {!state.logs.length && <div className="output-console__empty">{running ? t('console.waiting') : t('console.emptyHint')}</div>}
        <samp className="output-console__text">{state.logs.map((entry, index) => <span key={index} className={`output-console__${entry.kind}`}>{entry.text}</span>)}</samp>
      </div>}
      {isOutput && <footer className="output-console__footer">
        <span>{preview && `${t('onboarding.toolDemo')} · `}{state.status === 'idle' ? t('console.localRun') : `${STATUS[state.status]}${state.exitCode != null ? ` · ${t('console.exitCode', { code: state.exitCode })}` : ''}${state.elapsedMs ? ` · ${(state.elapsedMs / 1000).toFixed(2)} s` : ''}`}</span>
        {state.status === 'running' && <form onSubmit={send}>
          <span className="output-console__prompt" aria-hidden="true"><svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" width="12" height="12"><path d="M704 514.368a52.864 52.864 0 0 1-15.808 37.888L415.872 819.2a55.296 55.296 0 0 1-73.984-2.752 52.608 52.608 0 0 1-2.816-72.512l233.6-228.928-233.6-228.992a52.736 52.736 0 0 1-17.536-53.056 53.952 53.952 0 0 1 40.192-39.424c19.904-4.672 40.832 1.92 54.144 17.216l272.32 266.88c9.92 9.792 15.616 23.04 15.808 36.8z" fill="currentColor" /></svg></span><input aria-label={t('console.aria.input')} value={preview ? preview.input ?? '' : input} readOnly={!!preview} disabled={state.status !== 'running'}
            placeholder={t('console.inputPlaceholder')} onChange={(event) => { if (!preview) setInput(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !inputComposing.current && !isImeComposing(event)
                && (event.repeat || pendingInput.current)) event.preventDefault();
            }}
            onCompositionStart={() => { inputComposing.current = true; }}
            onCompositionEnd={() => { inputComposing.current = false; }} />
          <Tooltip title={t('console.send')} placement="top" mouseEnterDelay={0.3}>
            <button disabled={!preview && sending} type="submit" aria-label={t('console.sendLabel')}><Icon type="send" /></button>
          </Tooltip>
        </form>}
      </footer>}
    </section>
  </React.Fragment>;
}
