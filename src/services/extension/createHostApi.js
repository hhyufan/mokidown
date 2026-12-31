import {
  registerInlineProvider,
  removeInlineProvider,
  useInlineAi,
  completionPreferences,
} from '../inlineCompletion';
import { hostThemeTokens } from '../hostThemeTokens';
import i18n from '@/i18n';
import useExtensionStore from '@store/useExtensionStore';
import useThemeStore from '@store/useThemeStore';
import useNotificationStore from '@store/useNotificationStore';
import {
  SDK_VERSION,
  pluginCapabilities,
  publicPluginConfiguration,
} from '../../../shared/plugin-api.mjs';

/**
 * 统一处理沙箱、SDK 和宿主发现的启动错误。正式插件停用，开发插件保留更新轮询。
 * @param {import('../extensionBridge').ExtensionEntry} entry 启动时的安装记录。
 * @param {string} message 显示在插件设置页的失败原因，最多保留 500 个字符。
 */
export function reportExtensionFailure(entry, message) {
  const store = useExtensionStore.getState();
  const id = entry.package.id;
  store.setRuntimeError(id, String(message || 'Plugin activation failed').slice(0, 500));
  if (!entry.development) store.toggle(id, false);
}

/**
 * 处理能力查询、公开配置、主题读取、启动错误和通知。使用 context 获取 API 版本及当前清单允许的能力。
 * 通知需 ui.notifications 权限，每个会话在任意 10 秒内最多显示 8 条。
 * @param {import('../extensionBridge').ExtensionContext} context 本次启动记录、权限检查和事件发送入口。
 * @returns {(method:string,args:Object)=>Promise<unknown>} 按方法返回会话信息、公开设置或主题。错误上报和通知成功时返回 true。
 * 权限不足、超出通知频率或方法未知时拒绝请求。
 */
export function createHostApi({ entry, permit, check, send }) {
  const { package: pkg, settings } = entry;
  let notices = [];
  return async (method, args) => {
    if (method === 'context') {
      // 提供稳定的工作区标识供插件区分配置，不直接返回本机目录名。
      const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(settings.workspace || ''),
      );
      check();
      return {
        endpoint: settings.endpoint || '',
        workspace: Boolean(settings.workspace),
        workspaceId: Array.from(new Uint8Array(bytes))
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join(''),
        version: 1,
        apiVersion: 1,
        sdkVersion: SDK_VERSION,
        capabilities: pluginCapabilities(pkg.permissions),
        theme: useThemeStore.getState().theme,
        development: Boolean(entry.development),
        permissions: pkg.permissions,
      };
    }
    if (method === 'inlineCompletion.register' || method === 'inlineCompletion.unregister') {
      permit('editor.read');
      if (method === 'inlineCompletion.register') registerInlineProvider(send, pkg, args);
      else removeInlineProvider(send, args.id);
      return true;
    }
    if (method === 'settings.getInlineCompletion' || method === 'settings.get') {
      permit('editor.read');
      const inlineCompletion = {
        ...completionPreferences(),
        hasKey: useInlineAi.getState().config.stored,
      };
      if (method === 'settings.getInlineCompletion') return inlineCompletion;
      const { getLocalSettingsSnapshot } = await import('@utils/settingsSnapshot');
      check();
      return { ...getLocalSettingsSnapshot(), inlineCompletion };
    }
    if (method === 'configuration.get') {
      // 普通设置允许在运行中变更，优先读取最新配置，再过滤密钥和目录字段。
      const liveSettings =
        useExtensionStore.getState().installed.find((item) => item.package.id === pkg.id)
          ?.settings || settings;
      return publicPluginConfiguration(pkg, liveSettings);
    }
    if (method === 'configuration.update') {
      // 只写入清单允许修改的公开字段。回调事件与请求响应使用同一份过滤结果。
      const next = useExtensionStore.getState().updatePublicSettings(pkg.id, args.patch);
      send({ type: 'event', name: 'configurationChanged', payload: next });
      return next;
    }
    if (method === 'markdown.analyze') {
      if (typeof args.text !== 'string' || args.text.length > 512 * 1024)
        throw new Error('Expected Markdown text up to 524288 UTF-16 units');
      const [{ parseMarkdownAnalysis }, { extractItems }, { markdownFences }] = await Promise.all([
        import('@components/editor/markdownSections'),
        import('@utils/markdownOutline'),
        import('@utils/knowledgeTree'),
      ]);
      const { blocks, folds } = parseMarkdownAnalysis(args.text);
      return {
        blocks,
        folds,
        outline: extractItems(args.text, blocks),
        fences: markdownFences(args.text).map(({ language, line, source }) => ({
          language,
          line,
          source,
        })),
      };
    }
    if (method === 'markdown.languages') {
      const { default: prism } = await import('@utils/prismLanguages');
      return Object.keys(prism.languages)
        .filter((key) => typeof prism.languages[key] === 'object')
        .sort();
    }
    if (method === 'theme.tokens') return hostThemeTokens();
    if (method === 'theme.get') return useThemeStore.getState().theme;
    if (method === 'host.reportError') {
      reportExtensionFailure(entry, args.message);
      return true;
    }
    if (method === 'notifications.show') {
      permit('ui.notifications');
      notices = notices.filter((time) => time > Date.now() - 10000);
      if (notices.length >= 8) throw new Error(i18n.t('pluginErrors.rateLimited'));
      notices.push(Date.now());
      const tone = ['success', 'warning', 'error', 'info'].includes(args.tone) ? args.tone : 'info';
      useNotificationStore
        .getState()
        .notify(
          tone,
          pkg.name,
          String(args.message || '').slice(0, 500),
          Math.min(10000, Math.max(1500, Number(args.duration) || 4000)),
        );
      return true;
    }
    throw new Error(`Unknown plugin method: ${method}`);
  };
}
