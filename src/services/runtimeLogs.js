import { create } from 'zustand';
import { invoke as nativeInvoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import i18n from '@/i18n';
import useNotificationStore from '@store/useNotificationStore';

const limit = 200;
const repeatWindow = 5000;
const fetchWarningWindow = 120000;
let sequence = 0;
let lastNotification = -Infinity;
const origin = crypto.randomUUID();
let sharedVersion = -1;
let syncActive = false;
let logQueue = Promise.resolve();

/** 合并其他窗口的日志快照。 */
function applySharedLogs(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.entries) || snapshot.version < sharedVersion) return;
  sharedVersion = snapshot.version;
  useRuntimeLogStore.setState({ entries: snapshot.entries });
}

/** 同步运行日志缓冲。 */
function synchronize(command, args) {
  if (!syncActive) return;
  // 保持同一窗口的记录/清空顺序，桥接失败不能递归产生新错误日志。
  logQueue = logQueue
    .then(() => nativeInvoke(command, args))
    .then(applySharedLogs)
    .catch(() => {});
}

export const useRuntimeLogStore = create((set) => ({
  entries: [],
  open: false,
  /** 展开运行日志面板，查看当前窗口已收到的记录。 */
  show: () => set({ open: true }),
  /** 收起面板，保留已有日志供稍后查看或导出。 */
  hide: () => set({ open: false }),
  /** 立即清空本窗口记录，并向原生端请求同步清空共享日志。 */
  clear: () => {
    set({ entries: [] });
    synchronize('clear_runtime_logs');
  },
}));

/**
 * 将指定运行日志连同格式版本和导出时间写成 JSON 报告。
 * @returns {Promise<boolean>} 原生保存对话框取消时返回 false。文件写入成功或浏览器已触发下载时返回 true。
 */
export async function exportRuntimeLogs(entries) {
  const name = `mokidown-errors-${new Date().toISOString().slice(0, 10)}.json`;
  const data = JSON.stringify(
    { schemaVersion: 1, exportedAt: new Date().toISOString(), entries },
    null,
    2,
  );
  if (window.__TAURI_INTERNALS__) {
    const path = await save({
      defaultPath: name,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (!path) return false;
    await writeTextFile(path, data);
  } else {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return true;
}

/** 清理日志中的不可用内容。 */
function clean(value, length) {
  return String(value || '')
    .slice(0, length)
    .replace(/\b(Bearer\s+)[^\s,;"']+/gi, '$1[redacted]')
    .replace(
      /([?&](?:access_token|refresh_token|token|api[_-]?key|password)=)[^&#\s]+/gi,
      '$1[redacted]',
    );
}

/** 区分正常取消与运行异常。 */
function isCancellation(value) {
  return (
    /^(?:Canceled|CancellationError|AbortError)$/.test(value?.name || '') ||
    /^(?:canceled|cancelled|aborted)$/i.test(value?.message || value || '')
  );
}

/**
 * 记录运行日志并同步到其他窗口。同一来源的同级同详情记录合并计数并置顶。
 * WebView 重试网络请求的警告在两分钟内合并，其余沿用五秒窗口。
 * @param {object} entry 包含 message、来源和可选的调用栈及详情。原生日志可附 nativeId。
 * @param {boolean} [entry.announce=true] 是否允许错误提示。关闭仅抑制通知，日志仍可在面板查看。
 */
export function reportRuntimeLog({
  level = 'error',
  source = 'WebView',
  message,
  stack,
  detail,
  timestamp = Date.now(),
  announce = true,
  nativeId,
}) {
  if (!message || isCancellation(message)) return;
  const entry = {
    id: `${origin}:${++sequence}`,
    level,
    source,
    timestamp,
    nativeId,
    message: clean(message, 4096),
    stack: clean(stack, 10000),
    detail: clean(detail, 1024),
    count: 1,
  };
  const windowMs = entry.level === 'warning' && entry.source === 'WebView' && entry.message === 'Failed to fetch'
    ? fetchWarningWindow
    : repeatWindow;
  useRuntimeLogStore.setState(({ entries }) => {
    const index = entries.findIndex(
      (item) =>
        item.message === entry.message &&
        item.level === entry.level &&
        item.source === entry.source &&
        item.detail === entry.detail &&
        Math.abs(entry.timestamp - item.timestamp) <= windowMs,
    );
    if (index < 0) return { entries: [entry, ...entries].slice(0, limit) };
    const previous = entries[index];
    return {
      entries: [
        {
          ...previous,
          ...entry,
          id: previous.id,
          stack: entry.stack || previous.stack,
          count: previous.count + 1,
        },
        ...entries.filter((_, i) => i !== index),
      ],
    };
  });
  synchronize('record_runtime_log', { entry });
  const now = Date.now();
  if (announce && level === 'error' && now - lastNotification >= repeatWindow) {
    lastNotification = now;
    queueMicrotask(() =>
      useNotificationStore.getState().notify('error', i18n.t('runtimeLogs.reported'), '', 6000, {
        label: i18n.t('runtimeLogs.view'),
        run: useRuntimeLogStore.getState().show,
      }),
    );
  }
}

/** 将 React 错误及其组件栈写入日志，保留 JavaScript 调用栈以便分别定位组件和抛错代码。 */
export function reportReactError(error, info) {
  if (isCancellation(error)) return;
  reportRuntimeLog({
    source: 'React',
    message: error?.message || String(error),
    stack: error?.stack,
    detail: info?.componentStack,
  });
}

/**
 * 按原生命令和失败原因记录错误或警告，不额外触发通知。只提取命令名和相关路径，避免记录完整参数。
 * @param {string} command 失败的宿主命令。
 * @param {unknown} reason 命令拒绝时的错误、消息或结构化失败原因。
 * @param {object} [args] 原调用参数，用于定位关联文件。
 */
export function reportTauriFailure(command, reason, args) {
  if (isCancellation(reason)) return;
  const message = typeof reason === 'string' ? reason : reason?.message || 'Tauri command failed';
  const missingPath = /os error (?:2|3)\b|not found|No such file/i.test(message);
  // 正文文件消失时由编辑器展示缺失或受阻状态，避免自动保存和标签切换重复写入同一错误。
  if (command === 'read_file_content' && missingPath) return;
  const filePath = args?.filePath || args?.path;
  const missingImage = command === 'read_binary_file' && missingPath;
  reportRuntimeLog({
    source: 'Tauri',
    detail: filePath ? `${command} ${filePath}` : command,
    announce: false,
    level: missingImage || ['missing', 'binary', 'not-file', 'too-large'].includes(reason?.kind)
      ? 'warning'
      : 'error',
    message: missingImage && filePath ? `${message} (${filePath})` : message,
    stack: reason?.stack,
  });
}

/** 只识别 Tauri 退回可用 postMessage 通道的告警，原生调用最终失败仍由调用方报告。 */
function isIpcFallback(method, args) {
  return method === 'warn'
    && window.__TAURI_INTERNALS__
    && typeof window.ipc?.postMessage === 'function'
    && args[0] === 'IPC custom protocol failed, Tauri will now use the postMessage interface instead'
    && args[1] instanceof TypeError && args[1].message === 'Failed to fetch';
}

/**
 * 接收启动阶段积压的日志并包装 console.warn 和 console.error，同时保留原控制台输出。
 * @returns {Function} 解除本次安装的启动回调和控制台包装，不覆盖后续安装的其他处理器。
 */
export function installRuntimeLogging() {
  const bootstrap = window.__mokiRuntimeLogs;
  /** 接收应用初始化早期的日志。 */
  const acceptBootstrapLog = (entry) => queueMicrotask(() => reportRuntimeLog(entry));
  if (bootstrap) {
    bootstrap.accept = acceptBootstrapLog;
    bootstrap.pending.forEach(reportRuntimeLog);
    bootstrap.pending.length = 0;
    /** 提供启动阶段的日志快照。 */
    bootstrap.export = () => exportRuntimeLogs(useRuntimeLogStore.getState().entries);
  }
  const original = { warn: console.warn, error: console.error };
  const wrapped = {};
  for (const method of ['warn', 'error']) {
    /** 转发控制台调用并保存日志。 */
    wrapped[method] = (...args) => {
      original[method].apply(console, args);
      if (isIpcFallback(method, args)) return;
      const error = args.find((arg) => arg instanceof Error);
      const strings = args.filter((arg) => typeof arg === 'string');
      if (isCancellation(error) || /^The above error occurred in the /.test(strings[0])) return;
      const message = error?.message || strings.join(' ');
      // 开发时热重载可能使 Tauri 异步回调失去接收端。忽略这类工具链消息和 Vue 编译标记警告。
      if (
        /Couldn't find callback id/.test(message) ||
        /__VUE_(?:OPTIONS_API|PROD_DEVTOOLS|PROD_HYDRATION_MISMATCH_DETAILS)__/.test(message) ||
        // Chromium 在 ResizeObserver 回调改布局时给出的良性循环警告，不是应用错误。
        /ResizeObserver loop/.test(message)
      )
        return;
      // React 可能在渲染期间调用 console；延后发布，避免同步更新任务面板。
      const entry = {
        source: /^Warning: /.test(strings[0]) ? 'React' : 'WebView',
        level: method === 'warn' || /^Warning: /.test(strings[0]) ? 'warning' : 'error',
        message,
        stack: error?.stack,
        detail: error ? strings.join(' ') : '',
      };
      queueMicrotask(() => reportRuntimeLog(entry));
    };
    console[method] = wrapped[method];
  }
  return () => {
    if (bootstrap?.accept === acceptBootstrapLog) {
      bootstrap.accept = null;
      bootstrap.export = null;
    }
    for (const method of ['warn', 'error']) {
      if (console[method] === wrapped[method]) console[method] = original[method];
    }
  };
}

/**
 * 在原生窗口间同步日志。先监听共享变更再读取快照，随后补传当前窗口启动阶段积累的记录。
 * @returns {Function|undefined} 停止同步并退订事件的函数。非原生环境不启动。
 */
export function startRuntimeLogSync() {
  if (!window.__TAURI_INTERNALS__) return;
  let disposed = false;
  let stop;
  sharedVersion = -1;
  syncActive = true;
  const local = useRuntimeLogStore.getState().entries.slice().reverse();
  void listen('runtime-logs:changed', ({ payload }) => {
    if (!disposed) applySharedLogs(payload);
  })
    .then(async (unlisten) => {
      stop = unlisten;
      if (disposed) {
        stop();
        return;
      }
      // 先订阅再取快照；版本号防止晚到的旧快照覆盖新日志。
      const snapshot = await nativeInvoke('shared_runtime_logs');
      if (disposed) return;
      applySharedLogs(snapshot);
      for (const entry of local) synchronize('record_runtime_log', { entry });
    })
    .catch(() => {});
  return () => {
    disposed = true;
    syncActive = false;
    stop?.();
  };
}

/**
 * 在可见的原生窗口按递增游标读取新日志，上一轮完成后才安排下一轮。读取失败时停止轮询。
 * @returns {Function|undefined} 清理定时器并丢弃迟到结果的函数。非原生环境不启动。
 */
export function startNativeLogPolling() {
  if (!window.__TAURI_INTERNALS__) return;
  let cursor = 0;
  let disposed = false;
  let busy = false;
  let timer;
  /** 定期读取原生运行日志。 */
  const poll = async () => {
    if (disposed || busy) return;
    busy = true;
    try {
      if (!document.hidden) {
        const entries = await nativeInvoke('read_runtime_logs', { after: cursor });
        if (disposed || !Array.isArray(entries)) return;
        for (const entry of entries) {
          cursor = Math.max(cursor, entry.id);
          // 启动时更新检查可能因离线或镜像不可达而失败，跳过此类记录以免淹没其他错误。
          if (/failed to check for updates/i.test(entry.message || '')) continue;
          reportRuntimeLog({ ...entry, source: 'Tauri', detail: entry.target, nativeId: entry.id });
        }
      }
      if (!disposed) timer = setTimeout(poll, 2500);
    } catch {
      // 旧版宿主可能缺少日志读取命令，停止轮询后前端日志仍可使用。
    } finally {
      busy = false;
    }
  };
  void poll();
  return () => {
    disposed = true;
    clearTimeout(timer);
  };
}
