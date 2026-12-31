/**
 * 宿主通过插件注册的发送函数向运行中的插件投递命令和事件。
 * 只有需要回执的命令才进入请求表，普通通知不占用计时器。
 */
const senders = new Map();
const requests = new Map();

/** 登记插件的消息发送函数，同一插件重新注册时以后一次为准。 */
export function registerPluginSender(pluginId, send) {
  senders.set(pluginId, send);
}

/** 插件停止时移除发送函数、清理计时器并拒绝该插件尚未完成的命令。 */
export function unregisterPluginSender(pluginId) {
  senders.delete(pluginId);
  for (const [id, request] of requests)
    if (request.pluginId === pluginId) {
      request.detach?.();
      clearTimeout(request.timer);
      requests.delete(id);
      request.reject(new Error('Plugin stopped'));
    }
}

/** 向运行中的插件发送带唯一请求标识的命令，返回异步执行结果。未启动、已停止或等待超时会拒绝请求。 */
export function executePluginCommand(pluginId, command, args, timeoutMs = 90000, signal) {
  const send = senders.get(pluginId);
  if (!send) return Promise.reject(new Error('Plugin is not running'));
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const requestId = crypto.randomUUID();
    const timer = setTimeout(() => {
      requests.get(requestId)?.detach?.();
      requests.delete(requestId);
      if (signal) send({ type: 'command-cancel', requestId });
      reject(new Error('Plugin command timed out'));
    }, timeoutMs);
    requests.set(requestId, { pluginId, resolve, reject, timer });
    /** 取消后移出回执表，迟到的回答不能跨请求生效。 */
    function cancel() {
      clearTimeout(timer);
      requests.delete(requestId);
      send({ type: 'command-cancel', requestId });
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
    const pending = requests.get(requestId);
    /** 请求完成后断开取消监听，避免持有已关闭的编辑器。 */
    pending.detach = () => signal?.removeEventListener('abort', cancel);
    send({ type: 'command', id: command, args, requestId });
  });
}

/** 按请求标识和插件身份核对回执，兑现结果或报告错误。迟到、重复或来自其他插件的回执直接忽略。 */
export function finishPluginCommand(pluginId, message) {
  const request = requests.get(message.requestId);
  if (!request || request.pluginId !== pluginId) return;
  request.detach?.();
  clearTimeout(request.timer);
  requests.delete(message.requestId);
  if (message.error) request.reject(new Error(String(message.error)));
  else request.resolve(message.value);
}

/** 向指定插件单向发送消息，插件未运行时跳过。 */
export function sendToPlugin(pluginId, message) {
  senders.get(pluginId)?.(message);
}

/** 向当前已注册的全部插件转发同一条消息，无需等待回执。 */
export function broadcastToPlugins(message) {
  for (const send of senders.values()) send(message);
}

export default { registerPluginSender, unregisterPluginSender, sendToPlugin, broadcastToPlugins };
