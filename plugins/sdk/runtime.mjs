/** 宿主拒绝请求、等待超时、插件停止时，调用方可通过 code 分类处理。 */
export class PluginError extends Error {
  /** 保留宿主提供的错误码。未指定时使用通用的 PLUGIN_ERROR，便于区分插件错误和运行时异常。 */
  constructor(message, code = 'PLUGIN_ERROR') {
    super(message);
    this.name = 'PluginError';
    this.code = code;
  }
}

/** 将任意抛出值转成非空消息，避免宿主把空字符串误判为成功。转换失败时返回通用提示。 */
export function errorMessage(reason) {
  try {
    return String(reason?.message ?? reason ?? '') || 'Unknown plugin error';
  } catch {
    return 'Unknown plugin error';
  }
}

/** 构建插件已停止的错误。 */
const stopped = () => new PluginError('Plugin stopped', 'PLUGIN_STOPPED');
/** 将插件异常写入带来源的日志。 */
const report = (error) => console.error('[MokiDown plugin]', error);

/**
 * 宿主按类型和 id 替换注册项。同一个 id 的操作依次发送，失败时回退到上一个
 * 成功版本。每次注册有独立身份，即使复用相同回调，旧清理函数也不会删掉新版本。
 */
function createRegistrations(rpc, signal) {
  const owners = new Map();
  const changes = new Map();
  signal.addEventListener(
    'abort',
    () => {
      owners.clear();
      changes.clear();
    },
    { once: true },
  );

  /** 按登记项是否存在选择注册或移除请求。 */
  function submit(type, id, entry) {
    return entry ? rpc(type + '.register', entry.definition) : rpc(type + '.unregister', { id });
  }

  /** 按类型和标识串行更新注册项。 */
  function change(type, id, next, token) {
    const key = type + ':' + id;
    /** 检查会话状态后提交本次变更。 */
    const run = async () => {
      if (signal.aborted) throw stopped();
      const previous = owners.get(key);
      if (token && previous?.token !== token) return false;
      // 文件列表可能在注册响应前就发来首批文件。
      if (next) owners.set(key, next);
      else owners.delete(key);
      try {
        return await submit(type, id, next);
      } catch (error) {
        if (signal.aborted) throw error;
        if (previous) owners.set(key, previous);
        else owners.delete(key);
        if (error?.code === 'RPC_TIMEOUT' && (previous || next)) {
          // 本地超时后宿主仍可能执行请求。趁同名操作尚未出队，按端口顺序补发一次旧状态。
          // 直接提交，避免恢复请求再次超时时递归重试，也不延长调用方的等待时间。
          void submit(type, id, previous).catch((failure) => {
            if (!signal.aborted) report(failure);
          });
        }
        throw error;
      }
    };

    const pending = changes.get(key);
    const task = pending ? pending.then(run, run) : run();
    changes.set(key, task);
    /** 释放当前注册项的所有权。 */
    const release = () => {
      if (changes.get(key) === task) changes.delete(key);
    };
    task.then(release, release);
    return task;
  }

  return {
    /** 登记资源并提供撤销操作。 */
    async register(type, definition, callback) {
      if (signal.aborted) throw stopped();
      if (
        (type === 'command' || type === 'filePresentation' || type === 'inlineCompletion') &&
        typeof callback !== 'function'
      ) {
        throw new TypeError('A callback is required for ' + type);
      }
      // 在排队前固定注册内容，避免调用方后续改动影响发送或恢复。注销函数只需保留身份。
      const snapshot = structuredClone(definition);
      const { id } = snapshot;
      const token = {};
      await change(type, id, { definition: snapshot, callback, token });
      let released = false;
      return () => {
        if (released || signal.aborted) return;
        released = true;
        void change(type, id, null, token).catch((error) => {
          // 撤销失败时 change 已恢复原注册。允许调用方使用同一注销函数重试。
          released = false;
          if (!signal.aborted) report(error);
        });
      };
    },
    /** 移除指定类型的注册项。 */
    remove: (type, id) => change(type, id),
    /** 查找当前生效的自定义视图。 */
    view(id) {
      return owners.get('customEditor:' + id)?.callback;
    },
    /** 查找当前生效的命令。 */
    command(id) {
      const key =
        id.startsWith('filePresentation:') || id.startsWith('inlineCompletion:')
          ? id
          : 'command:' + id;
      return owners.get(key)?.callback;
    },
  };
}

/**
 * 每个端口有独立的请求编号、监听器和生命周期。RPC 的 id 与宿主发起命令的
 * requestId 属于两个方向，事件和命令不会消耗待处理的 RPC。
 */
export function connect(port, timeoutMs) {
  const controller = new AbortController();
  const { signal } = controller;
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  const cleanup = [];
  const registrations = createRegistrations(rpc, signal);

  /** 发送带请求标识的调用并等待响应。 */
  function rpc(method, args = {}) {
    if (signal.aborted) return Promise.reject(stopped());
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new PluginError('Plugin request timed out: ' + method, 'RPC_TIMEOUT'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {
        port.postMessage({ id, method, args });
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  const suggestions = new Map();
  signal.addEventListener(
    'abort',
    () => {
      for (const task of suggestions.values()) task.abort();
      suggestions.clear();
    },
    { once: true },
  );
  /** 执行宿主请求的命令回调。 */
  async function runCommand({ id, args, requestId }) {
    const callback = typeof id === 'string' && registrations.command(id);
    try {
      if (!callback) throw new PluginError('Unknown plugin command');
      const inline = id.startsWith('inlineCompletion:') && requestId != null;
      if (inline) suggestions.set(requestId, new AbortController());
      const value = await callback(
        inline ? { ...args, signal: suggestions.get(requestId).signal } : args,
      );
      if (requestId != null && !signal.aborted) {
        port.postMessage({ type: 'command-result', requestId, value });
      }
    } catch (error) {
      // 结果不可结构化克隆时，仍向宿主回传可序列化的失败原因。
      if (signal.aborted) return;
      if (requestId == null) report(error);
      else port.postMessage({ type: 'command-result', requestId, error: errorMessage(error) });
    } finally {
      suggestions.delete(requestId);
    }
  }

  /** 分派端口收到的响应和事件。 */
  function handle({ data }) {
    if (signal.aborted || !data) return;
    if (data.type === 'command-cancel') {
      suggestions.get(data.requestId)?.abort();
      suggestions.delete(data.requestId);
      return;
    }
    if (data.type === 'command') {
      void runCommand(data).catch(report);
      return;
    }
    if (data.type === 'event') {
      const callbacks = listeners.get(data.name);
      callbacks?.forEach((token, callback) => {
        Promise.resolve()
          .then(() => {
            if (!signal.aborted && callbacks.get(callback) === token) return callback(data.payload);
          })
          .catch(report);
      });
      return;
    }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    clearTimeout(request.timer);
    if (data.error != null) {
      request.reject(new PluginError(errorMessage(data.error), data.code || data.error.code));
    } else request.resolve(data.value);
  }

  /** 订阅事件并返回取消函数。 */
  function on(name, callback) {
    if (signal.aborted) return () => {};
    if (!listeners.has(name)) listeners.set(name, new Map());
    const callbacks = listeners.get(name);
    // 同一回调重复订阅仍只触发一次。旧的取消函数及已排队的通知只属于原订阅。
    const token = {};
    callbacks.set(callback, token);
    return () => {
      if (callbacks.get(callback) !== token) return;
      callbacks.delete(callback);
      if (!callbacks.size) listeners.delete(name);
    };
  }

  /** 执行清理回调并隔离异常。 */
  function runCleanup(callback) {
    try {
      Promise.resolve(callback()).catch(report);
    } catch (error) {
      report(error);
    }
  }

  /** 将回调绑定到会话结束时机。 */
  function onDispose(callback) {
    // 激活函数可能在页面关闭后才返回清理函数。
    if (signal.aborted) runCleanup(callback);
    else cleanup.push(callback);
    return callback;
  }

  /** 终止会话并清理等待中的调用。 */
  function dispose() {
    if (signal.aborted) return;
    controller.abort();
    port.removeEventListener('message', handle);
    port.removeEventListener('close', dispose);
    port.close();
    for (const { timer, reject } of pending.values()) {
      clearTimeout(timer);
      reject(stopped());
    }
    pending.clear();
    for (const callbacks of listeners.values()) callbacks.clear();
    listeners.clear();
    while (cleanup.length) runCleanup(cleanup.pop());
  }

  port.addEventListener('message', handle);
  port.addEventListener('close', dispose);
  port.start();
  return { rpc, registrations, on, onDispose, signal, dispose };
}
