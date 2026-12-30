import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';
import i18n from '@/i18n';
import useEditorStore from '@store/useEditorStore';
import useScriptStore, { isScriptRunning } from '@store/useScriptStore';
import { isImeComposing } from '@utils/keyboard';
import { matchesHotkey } from '@hooks/useHotkeys';
import useCodeBlockRunStore, { isBlockRunning } from '@store/useCodeBlockRunStore';

const BLOCK_LANGUAGES = {
  js: 'javascript', javascript: 'javascript',
  py: 'python', python: 'python',
  cs: 'csharp', csharp: 'csharp', 'c#': 'csharp',
  java: 'java',
  kt: 'kotlin', kts: 'kotlin', kotlin: 'kotlin',
  rs: 'rust', rust: 'rust',
};
/** 读取 Markdown 围栏信息的首个词，将代码块语言别名统一为运行器标识，无法执行时返回 null。 */
export function getCodeBlockLanguage(info = '') {
  const key = String(info).trim().split(/\s+/)[0].toLowerCase();
  return Object.hasOwn(BLOCK_LANGUAGES, key) ? BLOCK_LANGUAGES[key] : null;
}

const LANGUAGES = { cs: 'csharp', js: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', java: 'java', kt: 'kotlin', kts: 'kotlin', rs: 'rust' };
/** 按文件名最后一段扩展名查找脚本运行器，忽略大小写，无法识别时返回 null。 */
export function getScriptLanguage(name = '') {
  const key = name.split('.').pop()?.toLowerCase();
  return Object.hasOwn(LANGUAGES, key) ? LANGUAGES[key] : null;
}

let subscription;
const blockRuns = new Map();
const pendingInputs = new Map();
/** 接收并分发对应脚本的输出。 */
function receiveOutput(payload) {
  const key = blockRuns.get(payload.runId);
  if (key) {
    useCodeBlockRunStore.getState().receive(key, payload);
    if (payload.kind === 'exit') blockRuns.delete(payload.runId);
  } else useScriptStore.getState().receive(payload);
}
/** 向指定运行实例传入文本。 */
async function writeInput(runId, text, receive, isCurrent) {
  if (pendingInputs.has(runId)) return false;
  const events = [];
  pendingInputs.set(runId, events);
  try {
    // 程序可能在 IPC 返回前就输出下一轮提示；先暂存它，成功后按输入、响应顺序回显。
    await invoke('write_script_input', { runId, text });
    receive({ runId, kind: 'stdin', text: `${text}\n` });
    return isCurrent();
  } catch (error) {
    receive({ runId, kind: 'stderr', text: `${error?.message || error}\n` });
    return false;
  } finally {
    pendingInputs.delete(runId);
    events.forEach(receiveOutput);
  }
}
/** 复用脚本执行事件订阅。 */
async function ensureEvents() {
  if (!subscription) {
    subscription = listen('script-output', ({ payload }) => {
      const pending = pendingInputs.get(payload.runId);
      if (pending) pending.push(payload);
      else receiveOutput(payload);
    })
      .catch((error) => { subscription = null; throw error; });
  }
  return subscription;
}

/**
 * 协调独立脚本和文档内代码块的执行。脚本使用全局运行状态，代码块按 key 隔离，并由 runId 区分每次启动。
 * 启动方法只等待宿主接收请求，进程输出与退出由事件回传。停止或写入输入时须匹配当前运行实例。
 */
export const scriptRunner = {
  /** 启动当前代码块。 */
  async runBlock({ key, language, source, filePath, fileName }) {
    const store = useCodeBlockRunStore.getState();
    if (isBlockRunning(store.blocks[key]?.status)) return;
    const runId = crypto.randomUUID();
    store.prepare(key, { runId, language, source, fileName });
    blockRuns.set(runId, key);
    try {
      if (!['javascript', 'python', 'csharp', 'java', 'kotlin', 'rust'].includes(language)) throw new Error(i18n.t('console.unsupportedBlock'));
      if (!window.__TAURI_INTERNALS__) throw new Error(i18n.t('codeBlock.desktopOnly'));
      await ensureEvents();
      await invoke('start_script', { request: { runId, language, source, filePath: filePath || null,
        runtimePath: useScriptStore.getState().runtimePaths[language] || null, cacheKey: key } });
      if (useCodeBlockRunStore.getState().blocks[key]?.status === 'stopping') await invoke('stop_script', { runId });
    } catch (error) {
      store.receive(key, { runId, kind: 'stderr', text: `${error?.message || error}\n` });
      store.receive(key, { runId, kind: 'exit', exitCode: null });
      blockRuns.delete(runId);
    }
  },
  /** 终止指定代码块。 */
  async stopBlock(key) {
    const store = useCodeBlockRunStore.getState();
    const current = store.blocks[key];
    if (!current || !isBlockRunning(current.status)) return;
    const { runId, status } = current;
    store.setStatus(key, runId, 'stopping');
    try { await invoke('stop_script', { runId }); }
    catch (error) {
      store.receive(key, { runId, kind: 'stderr', text: `${error?.message || error}\n` });
      if (isBlockRunning(useCodeBlockRunStore.getState().blocks[key]?.status)) store.setStatus(key, runId, status);
    }
  },
  /** 提交代码块交互输入。 */
  async sendBlockInput(key, text) {
    const store = useCodeBlockRunStore.getState();
    const current = store.blocks[key];
    if (current?.status !== 'running') return false;
    return writeInput(current.runId, text, (event) => store.receive(key, event),
      () => useCodeBlockRunStore.getState().blocks[key]?.runId === current.runId);
  },
  /** 执行当前文件。 */
  async runCurrent() {
    const state = useScriptStore.getState();
    if (isScriptRunning(state.status)) { state.setToolTab('output'); return; }
    const tab = useEditorStore.getState().getActiveTab();
    const language = getScriptLanguage(tab?.name);
    const runId = crypto.randomUUID();
    state.prepare({ runId, fileName: tab?.name || '', language });
    try {
      if (!language) throw new Error(i18n.t('console.unsupportedFile'));
      if (!window.__TAURI_INTERNALS__) throw new Error(i18n.t('console.desktopOnly'));
      await ensureEvents();
      await invoke('start_script', { request: {
        runId, language, source: tab.content || '', filePath: tab.path || null,
        runtimePath: state.runtimePaths[language] || null,
      } });
      // 若用户在监听器初始化期间请求停止，进程启动后立即补发停止命令。
      if (useScriptStore.getState().status === 'stopping') await invoke('stop_script', { runId });
    } catch (error) {
      useScriptStore.getState().receive({ runId, kind: 'stderr', text: `${error?.message || error}\n` });
      useScriptStore.getState().receive({ runId, kind: 'exit', exitCode: null });
    }
  },
  /** 终止当前脚本会话。 */
  async stop() {
    const { runId, status } = useScriptStore.getState();
    if (!runId || !isScriptRunning(status)) return;
    useScriptStore.setState({ status: 'stopping' });
    try { await invoke('stop_script', { runId }); }
    catch (error) {
      useScriptStore.getState().receive({ runId, kind: 'stderr', text: `${error?.message || error}\n` });
      const current = useScriptStore.getState();
      if (current.runId === runId && isScriptRunning(current.status)) useScriptStore.setState({ status });
    }
  },
  /** 提交当前会话的标准输入。 */
  async sendInput(text) {
    const { runId, status } = useScriptStore.getState();
    if (!runId || status !== 'running') return false;
    return writeInput(runId, text, (event) => useScriptStore.getState().receive(event),
      () => useScriptStore.getState().runId === runId);
  },
};

/**
 * 处理运行或停止脚本的快捷键。输入法组合期间不拦截，按住重复触发时只消费事件。
 * @returns {boolean} 匹配并阻止默认行为时返回 true，命令异步执行。
 */
export function handleScriptShortcut(event) {
  if (isImeComposing(event)) return false;
  const action = matchesHotkey(event, 'runScript', 'stopScript');
  if (!action) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) {
    if (action === 'stopScript') scriptRunner.stop();
    else scriptRunner.runCurrent();
  }
  return true;
}

if (import.meta.hot) import.meta.hot.dispose(() => { subscription?.then((stop) => stop()); });
