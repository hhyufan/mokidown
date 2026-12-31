/** @file 把单个插件的消息端口连接到已授权的宿主 API，并管理本次会话的订阅与待处理请求。 */

import { finishPluginCommand } from '@utils/pluginBus';
import { invoke } from '@utils/tauriInvoke';
import { clearPluginStyles } from './pluginStyles';
import { createContributions } from './extension/createContributions';
import { createEditorApi } from './extension/createEditorApi';
import { createHostApi } from './extension/createHostApi';
import { createResourceApi } from './extension/createResourceApi';
import { createViewApi } from './extension/createViewApi';
import { subscribeHostEvents } from './extension/subscribeHostEvents';

/**
 * @typedef {Object} ExtensionEntry
 * @property {{id:string,name:string,format:string,version:string,script:string,permissions:string[],fileExtensions?:string[],configuration?:Object,bundledStyles?:Array<{id:string,target:string,css:string}>}} package 已校验的插件清单和运行资源。
 * @property {Object} settings 宿主保存的设置，不能直接透传给插件。
 * @property {boolean} [development] 是否运行开发版本。
 */

/**
 * @typedef {Object} ExtensionContext
 * @property {ExtensionEntry} entry 启动插件时的记录。
 * @property {ExtensionEntry['package']} pkg 当前清单，插件身份和权限始终以清单为准。
 * @property {Object} settings 启动时的设置，含工作区和服务地址。
 * @property {() => void} check 会话停用时抛出异常，异步操作继续写入前应重新检查。
 * @property {(permission:string) => void} permit 检查会话及清单权限，缺少授权时抛出 PERMISSION_DENIED。
 * @property {(message:Object) => void} send 通过本次会话的端口发送可克隆的消息。
 * @property {Set<string>} pending 已交给原生端且尚未结束的网络请求编号。
 */

/**
 * 按方法名的首段分发请求。路由只接受表内自有的命名空间，具体方法和权限由各处理器校验。
 * @param {ExtensionContext} context 当前插件会话，所有处理器共享同一套权限和生命周期检查。
 * @returns {(method:string,args?:Object)=>Promise<unknown>} 接收完整方法名及参数对象的分发函数。
 * @throws {Error} 分发时会话已停用、方法名无效或命名空间未知时抛出，处理器错误由桥接层统一回传。
 */
function createRouter(context) {
  const host = createHostApi(context);
  const editor = createEditorApi(context);
  const resources = createResourceApi(context);
  const contributions = createContributions(context);
  const views = createViewApi(context);
  const routes = {
    context: host,
    configuration: host,
    inlineCompletion: host,
    settings: host,
    host,
    markdown: host,
    theme: host,
    notifications: host,
    editor,
    clipboard: editor,
    storage: resources,
    net: resources,
    fs: resources,
    command: contributions,
    slots: contributions,
    statusBar: contributions,
    fileIcon: contributions,
    filePresentation: contributions,
    fileBadge: contributions,
    task: contributions,
    versions: contributions,
    language: views,
    customEditor: views,
    styles: views,
  };

  return (method, args = {}) => {
    context.check();
    if (typeof method !== 'string') throw new Error('Invalid plugin method');
    const [namespace] = method.split('.', 1);
    if (!Object.hasOwn(routes, namespace)) throw new Error(`Unknown plugin method: ${method}`);
    return routes[namespace](method, args);
  };
}

/**
 * 为单个已安装插件启动宿主端口并订阅事件。普通请求按到达顺序执行，以数字 id 关联结果。
 * 同一端口也可通过 send 下发宿主事件和命令，命令回执使用独立的 requestId。
 * @param {ExtensionEntry} entry 本次启用时的插件记录。替换插件或连接配置时应释放旧会话后重新创建。
 * @param {MessagePort} port 尚未分派给其他会话的宿主端口，桥接层负责启动和关闭。
 * @returns {{dispose:()=>void,send:(message:Object)=>void}} send 接收可结构化克隆的消息，停用后忽略发送。
 * 宿主卸载插件时应同时注销命令发送器、清空界面贡献并调用 dispose，重复释放不会影响新会话。
 */
export function createExtensionBridge(entry, port) {
  const { package: pkg, settings } = entry;
  let active = true;
  const pending = new Set();
  /** 检查桥接会话是否有效。 */
  const check = () => {
    if (!active) throw new Error('Plugin stopped');
  };
  /** 核对本次请求的插件权限。 */
  const permit = (permission) => {
    check();
    if (!pkg.permissions.includes(permission)) throw new Error(`PERMISSION_DENIED: ${permission}`);
  };
  /** 经会话端口回传宿主消息。 */
  const send = (message) => {
    if (active) port.postMessage(message);
  };
  const context = { entry, pkg, settings, check, permit, send, pending };
  const dispatch = createRouter(context);
  let queue = Promise.resolve();

  /** 将执行结果或可识别的错误码发回请求端。停用时丢弃尚未开始的请求和迟到的结果。 */
  async function respond({ id, method, args }) {
    if (!active) return;
    try {
      const value = await dispatch(method, args);
      send({ id, value });
    } catch (error) {
      const message = String(error?.message || error);
      send({
        id,
        error: message,
        code: /^([A-Z][A-Z_]+):/.exec(message)?.[1] || 'PLUGIN_ERROR',
      });
    }
  }

  /** 校验并分派扩展端请求。 */
  port.onmessage = ({ data }) => {
    if (!active) return;
    if (data?.type === 'command-result') {
      finishPluginCommand(pkg.id, data);
      return;
    }
    if (!Number.isSafeInteger(data?.id)) return;
    // 激活失败后 SDK 会立即关闭端口，上报不能排在未结束的网络请求或系统对话框之后。
    if (
      data.method === 'host.reportError' ||
      data.method === 'net.cancel' ||
      (data.method === 'net.request' && Number.isSafeInteger(data.args?.task))
    ) {
      void respond(data);
      return;
    }
    // 保留相邻写入与读取的先后关系。即使一次请求失败，后续操作也能继续。
    queue = queue.then(() => respond(data));
  };
  port.start();
  const stopEvents = subscribeHostEvents(context);

  /**
   * 先禁止新请求和迟到的回执，再撤销订阅、样式及端口，并请求原生端取消尚未完成的网络调用。
   * 已提交给系统的其他操作可能仍会完成，关闭端口不会回滚它们。
   */
  function dispose() {
    if (!active) return;
    active = false;
    port.onmessage = null;
    stopEvents();
    clearPluginStyles(pkg.id);
    port.close();
    for (const requestId of pending) {
      void invoke('extension_cancel_request', { requestId }).catch(() => {});
    }
    pending.clear();
  }

  return { dispose, send };
}
