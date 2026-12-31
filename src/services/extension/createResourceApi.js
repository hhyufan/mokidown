import i18n from '@/i18n';
import { normalizeServiceEndpoint, serviceAuth } from './serviceEndpoint';
import { invoke } from '@utils/tauriInvoke';
import { getBuffer } from '@utils/editorBuffer';
import useEditorStore from '@store/useEditorStore';
import { withFileMove, withFileOperation } from '../localFileGuard';
import { applyWorkspaceMove, hasOpenDestination } from '../workspaceMoves';
import { load } from '@tauri-apps/plugin-store';
import { isWindowsTauri } from '@utils/platform';
import { explorerPathKey } from '@utils/pathUtils';

/**
 * 按插件标识打开独立的持久存储。Windows 桌面开发模式使用单独目录。
 * @param {string} id 来自已校验清单的插件标识。
 * @returns {Promise<import('@tauri-apps/plugin-store').Store>} 可读写的存储实例，打开失败时向调用方传递原始错误。
 */
async function loadExtensionStorage(id) {
  const filename = `extension-${id}.json`;
  if (import.meta.env.DEV && isWindowsTauri()) {
    const directory = await invoke('development_extension_dir');
    return load(`${directory}/${filename}`);
  }
  return load(filename);
}

/**
 * 为单个插件处理存储、网络和工作区请求。存储需要 storage，网络需要 network，
 * 列目录及读取文件需要 workspace.read，写入与删除需要 workspace.write。
 * @param {import('../extensionBridge').ExtensionContext} context 含本次会话的服务地址、工作区、权限检查和待取消的网络请求集合。
 * @returns {(method:string,args:Object)=>Promise<unknown>} 接收完整方法名和参数对象，返回存储操作结果、网络响应或工作区操作结果。
 * 未授权、路径不合规、文档存在未保存修改或原生调用失败时，对应请求会被拒绝。
 */
export function createResourceApi({ pkg, settings, check, permit, pending }) {
  const abortable = new Map();
  let storage;
  return async (method, args) => {
    if (method.startsWith('storage.')) {
      permit('storage');
      // 打开失败时释放失效的 Promise，允许用户排除故障后在当前会话重试。
      storage ??= loadExtensionStorage(pkg.id).catch((error) => {
        storage = undefined;
        throw error;
      });
      const store = await storage;
      check();
      if (method === 'storage.keys')
        return (await store.keys()).filter((key) => /^[a-zA-Z0-9_.-]{1,80}$/.test(key));
      if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(args.key || '')) throw new Error('Invalid storage key');
      if (method === 'storage.get') return store.get(args.key);
      if (method === 'storage.delete') {
        const removed = await store.delete(args.key);
        check();
        await store.save();
        return removed;
      }
      if (method === 'storage.set') {
        if (JSON.stringify(args.value).length > 16 * 1024 * 1024)
          throw new Error('Plugin storage value too large');
        await store.set(args.key, args.value);
        check();
        await store.save();
        return true;
      }
    }
    if (method === 'net.cancel') {
      permit('network');
      const stop = abortable.get(args.task);
      stop?.();
      return !!stop;
    }
    if (method === 'net.request') {
      const task = Number.isSafeInteger(args.task) ? args.task : null;
      if (task !== null && abortable.has(task)) throw new Error('Duplicate network task');
      permit('network');
      if (!settings.endpoint) throw new Error('Configure a service URL first');
      if (
        typeof args.path !== 'string' ||
        !args.path.startsWith('/') ||
        args.path.startsWith('//') ||
        args.path.includes('\\')
      )
        throw new Error('Invalid API path');
      // 请求路径相对于已配置的服务目录解析。规范化后仍需同源并保留整个目录前缀。
      const base = `${normalizeServiceEndpoint(settings.endpoint)}/`;
      const url = new URL(args.path.slice(1), base);
      if (!url.href.startsWith(base) || url.origin !== new URL(base).origin)
        throw new Error('API request escaped the configured service');
      // 原生端按插件标识查找凭据。停用时桥接层按 pending 中的编号请求取消，
      // 已发出的请求仍可能由服务端处理。回执须再检查会话，最终由 finally 移除编号。
      const requestId = crypto.randomUUID();
      pending.add(requestId);
      try {
        const response = invoke('extension_http_request', {
          url: url.href,
          method: args.method || 'GET',
          body: args.body === undefined ? null : JSON.stringify(args.body),
          ...serviceAuth(pkg, settings),
          requestId,
        });
        const result =
          task === null
            ? await response
            : await Promise.race([
                response,
                new Promise((_, reject) => {
                  abortable.set(task, () => {
                    void invoke('extension_cancel_request', { requestId }).catch(() => {});
                    reject(new Error('REQUEST_CANCELLED: stopped'));
                  });
                }),
              ]);
        check();
        // 拒绝重定向与非 JSON 响应，其他状态码随数据交由插件处理。
        if (result.status >= 300 && result.status < 400)
          throw new Error(i18n.t('pluginErrors.redirect', { status: result.status }));
        try {
          return { status: result.status, data: JSON.parse(result.body) };
        } catch {
          throw new Error(i18n.t('pluginErrors.invalidResponse', { status: result.status }));
        }
      } finally {
        if (task !== null) abortable.delete(task);
        pending.delete(requestId);
      }
    }
    if (['fs.read', 'fs.write', 'fs.delete', 'fs.list', 'fs.moves', 'fs.move'].includes(method)) {
      const moving = method === 'fs.move';
      const write = moving || ['fs.write', 'fs.delete'].includes(method);
      permit(write ? 'workspace.write' : 'workspace.read');
      if (!settings.workspace) throw new Error('Choose a workspace first');
      /** 限制每个输入路径，同时避免经由移动记录泄露插件未获授权的文件名。 */
      const allowed = (value) =>
        pkg.fileExtensions?.some((ext) => value.toLowerCase().endsWith(`.${ext}`));
      if (method === 'fs.moves') {
        const moves = await invoke('extension_workspace', {
          root: settings.workspace,
          path: '',
          action: 'moves',
        });
        check();
        return moves.filter(({ from, to }) =>
          [from, to].every(
            (value) => allowed(value) && !value.split('/').some((part) => part.startsWith('.')),
          ),
        );
      }
      const path = String(args.path || '');
      const destination = moving ? String(args.destination || '') : '';
      for (const value of moving ? [path, destination] : [path]) {
        if (!value && method === 'fs.list') continue;
        if (
          value.includes('\\') ||
          value.includes('\0') ||
          value
            .split('/')
            .some((part) => !part || part === '.' || part === '..' || part.includes(':'))
        )
          throw new Error('Invalid relative path');
        if (method !== 'fs.list' && !allowed(value))
          throw new Error('File type is outside plugin permissions');
      }
      const root = settings.workspace.replace(/[\\/]+$/, '');
      const absolute = `${root}/${path}`;
      const target = `${root}/${destination}`;
      if (moving && !args.expectedHash) throw new Error('Missing source checksum');
      // 读取和列目录直接执行。写入和删除则要等同路径的操作及涉及该路径的目录移动结束，
      // 轮到执行时再核对会话和实时缓冲区。磁盘版本由原生端通过 expectedHash 校验。
      /** 向宿主分派授权资源操作。 */
      const operation = async () => {
        check();
        if (write) {
          // 与文件操作队列使用同一套路径规则，Windows 盘符与目录大小写差异不能绕过未保存检查。
          const key = explorerPathKey(absolute);
          const unsaved = useEditorStore
            .getState()
            .tabs.some(
              (tab) =>
                tab.path &&
                explorerPathKey(tab.path) === key &&
                (tab.modified || getBuffer(tab.id, tab.content) !== tab.content),
            );
          if (unsaved) throw new Error('File has unsaved editor changes');
          if (moving && hasOpenDestination(target)) throw new Error('Destination is open');
        }
        const result = await invoke('extension_workspace', {
          root: settings.workspace,
          path,
          action: method.slice(3),
          content: args.content ?? null,
          expectedHash: args.expectedHash ?? null,
          ...(moving && { destination }),
        });
        if (moving && result === true) {
          const windows = settings.workspace.includes('\\');
          applyWorkspaceMove(absolute, windows ? target.replaceAll('/', '\\') : target);
        }
        // 此时原生写入或删除可能已完成。停用检查只阻止继续处理结果，不能回滚磁盘。
        check();
        return result;
      };
      if (moving) return withFileMove([absolute, target], operation);
      return write ? withFileOperation(absolute, operation) : operation();
    }
    throw new Error(`Unknown plugin method: ${method}`);
  };
}
