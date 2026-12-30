import { invoke } from '@utils/tauriInvoke';
import { listen } from '@tauri-apps/api/event';

const connections = new Map();
let subscription;
/** 确保语言服务事件只绑定一次。 */
async function ensureEvents() {
  if (!subscription)
    subscription = listen('lsp-message', ({ payload }) => {
      connections.get(payload.sessionId)?.receive(payload);
    }).catch((error) => {
      subscription = null;
      throw error;
    });
  return subscription;
}

/**
 * 一个原生语言服务器会话对应一个 JSON-RPC 连接。共享事件监听器按会话标识分发消息，
 * 写入按发起顺序串行执行，响应按请求编号独立结算。编辑器解绑时须调用 dispose。
 */
export class LspConnection {
  /**
   * 分配独立的会话标识和写入队列。调用 start 后才会启动原生进程。
   * @param {Function} [onNotification] 接收服务端通知及已处理的服务端请求，参数为方法名和参数对象。
   * @param {Function} [onExit] 服务端退出或报错时，在连接清理前接收日志摘要或错误说明。
   * @param {object} [configuration] 用于回答服务端的 workspace/configuration 查询。
   */
  constructor(onNotification = () => {}, onExit = () => {}, configuration = {}) {
    this.id = crypto.randomUUID();
    this.nextId = 0;
    this.pending = new Map();
    this.queue = Promise.resolve();
    this.onNotification = onNotification;
    this.onExit = onExit;
    this.configuration = configuration;
    this.closed = false;
    this.logs = '';
  }
  /**
   * 先建立事件订阅再启动服务。启动期间若连接已关闭，收到结果后立即停止服务并拒绝本次启动。
   * @param {object} request 插件、语言、文件和源码等启动参数，会话标识由连接填入。
   * @returns {Promise<object>} 原生端返回的文档 URI、工作区和初始化信息。订阅或启动失败时拒绝。
   */
  async start(request) {
    await ensureEvents();
    if (this.closed) throw new Error('LSP connection closed');
    connections.set(this.id, this);
    try {
      this.document = await invoke('start_lsp', { request: { ...request, sessionId: this.id } });
      if (this.closed) {
        await invoke('stop_lsp', { sessionId: this.id });
        throw new Error('LSP connection closed');
      }
      return this.document;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  /**
   * 保持写入顺序。已取消的排队请求直接跳过，通知和服务端请求的回复仍照常发送。
   * @param {object} message 待写入的 JSON-RPC 消息，默认补上协议版本。
   * @param {object} [request] 本地请求的发送状态，用于区分排队期间和开始写入后的取消。
   * @returns {Promise<void>} 写入或跳过后完成。连接已关闭或写入出错时拒绝，后续消息仍可出队。
   */
  send(message, request = null) {
    const write = this.queue.then(() => {
      if (this.closed) throw new Error('LSP connection closed');
      if (request) {
        if (!this.pending.has(message.id)) return;
        request.started = true;
      }
      return invoke('send_lsp', { sessionId: this.id, message: { jsonrpc: '2.0', ...message } });
    });
    this.queue = write.catch(() => {});
    return write;
  }
  /** 发送无需服务端回复的通知。返回的 Promise 在写入后完成，连接关闭或写入失败时拒绝。 */
  notify(method, params) {
    return this.send({ method, params });
  }
  /**
   * 发出请求并等待对应响应。取消和超时都会先结束本地等待，再尽力通知服务端取消。
   * @param {string} method LSP 方法名。
   * @param {object} params 对应方法的参数。
   * @param {object} [token] Monaco 提供的取消令牌。
   * @param {number} [timeout=15000] 从发起请求开始计时，包含等待写入的时间，单位为毫秒。
   * @returns {Promise<unknown>} 服务端的 result。写入失败、协议错误、连接关闭、取消或超时时拒绝。
   */
  request(method, params, token, timeout = 15000) {
    if (this.closed || token?.isCancellationRequested)
      return Promise.reject(new Error('LSP request cancelled'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const request = { started: false, cancellation: null };
      /** 结算等待中的语言请求。 */
      const finish = (error, result) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        request.cancellation?.dispose();
        if (error) reject(error);
        else resolve(result);
      };
      /** 中止请求并释放对应监听。 */
      const cancel = (reason) => {
        if (!this.pending.has(id)) return;
        finish(new Error(reason));
        if (request.started) this.notify('$/cancelRequest', { id }).catch(() => {});
      };
      const timer = setTimeout(() => cancel(`LSP request timed out: ${method}`), timeout);
      this.pending.set(id, finish);
      try {
        request.cancellation = token?.onCancellationRequested(() =>
          cancel('LSP request cancelled'),
        );
      } catch (error) {
        finish(error);
        return;
      }
      // 部分令牌在订阅过程中同步触发取消，回调先于订阅句柄返回。
      if (!this.pending.has(id)) {
        request.cancellation?.dispose();
        return;
      }
      this.send({ id, method, params }, request).catch((error) => finish(error));
    });
  }
  /**
   * 按事件类型收集日志、处理退出或分发协议消息。连接关闭后忽略迟到的事件。
   * 响应按编号结束本地等待。服务端请求的回复先入队，再通知调用方，未知方法仅回复协议错误。
   */
  receive({ kind, message }) {
    if (this.closed) return;
    if (kind === 'log') {
      this.logs = `${this.logs}${message}`.slice(-8192);
      return;
    }
    if (kind === 'exit' || kind === 'error') {
      this.onExit(
        this.logs.trim() ||
          (kind === 'exit'
            ? `Language server exited (${message ?? 'unknown exit code'})`
            : String(message)),
      );
      this.dispose();
      return;
    }
    if (kind !== 'message') return;
    if (message.method) {
      if (message.id != null) {
        let result = null;
        switch (message.method) {
          case 'workspace/configuration':
            result = (message.params?.items || []).map(({ section }) => {
              if (!section || section === 'rust-analyzer') return this.configuration;
              return (
                section.split('.').reduce((value, key) => value?.[key], this.configuration) ?? null
              );
            });
            break;
          case 'workspace/workspaceFolders':
            result = this.document ? [{ uri: this.document.rootUri, name: 'workspace' }] : [];
            break;
          case 'client/registerCapability':
          case 'client/unregisterCapability':
          case 'window/workDoneProgress/create':
            break;
          case 'workspace/diagnostic/refresh':
            break;
          case 'workspace/applyEdit':
            result = { applied: false, failureReason: 'Workspace edits are not supported' };
            break;
          case 'window/showMessageRequest':
            break;
          default:
            this.send({
              id: message.id,
              error: { code: -32601, message: `Unsupported client method: ${message.method}` },
            }).catch(() => {});
            return;
        }
        this.send({ id: message.id, result }).catch(() => {});
      }
      this.onNotification(message.method, message.params);
    } else if (message.id != null) {
      this.pending.get(message.id)?.(
        message.error ? new Error(message.error.message) : null,
        message.result,
      );
    }
  }
  /** 幂等关闭连接，移除会话路由并拒绝所有待处理请求。原生进程在后台停止。 */
  dispose() {
    if (this.closed) return;
    this.closed = true;
    connections.delete(this.id);
    for (const finish of [...this.pending.values()]) finish(new Error('LSP connection closed'));
    invoke('stop_lsp', { sessionId: this.id }).catch(() => {});
  }
}
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    for (const connection of connections.values()) connection.dispose();
    subscription?.then((stop) => stop());
  });
