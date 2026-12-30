import { checkUiNodes, checkHtmlUi } from '../../../shared/plugin-ui-policy.mjs';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import { sendToCustomEditorViews } from '@utils/pluginCustomEditorBus';
import { setPluginStyle, removePluginStyle } from '../pluginStyles';

/**
 * 管理插件提供的语言、自定义编辑器和 Markdown 样式，分别使用 languages、ui.customEditors 和 styles.markdown 权限。
 * 所有注册、模型、消息和撤销操作都带有宿主确认的插件标识。停用时宿主移除贡献及其作用域样式。
 * @param {import('../extensionBridge').ExtensionContext} context 当前插件清单和权限检查。
 * @returns {(method:string,args:Object)=>Promise<boolean>} 消息未命中接收者、模型的视图已注销或文档已关闭时返回 false，其余成功操作返回 true。
 * 权限不足、定义校验失败、样式不合规或方法未知时拒绝请求。
 */
export function createViewApi({ pkg, permit }) {
  return async (method, args) => {
    if (method === 'language.register') {
      permit('languages');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,60}$/i.test(args.id))
        throw new Error('Invalid language id');
      const extensions = Array.isArray(args.extensions)
        ? args.extensions
            .map((ext) => String(ext).replace(/^\./, '').toLowerCase())
            .filter((ext) => /^[a-z0-9]{1,16}$/.test(ext))
            .slice(0, 32)
        : [];
      if (!extensions.length) throw new Error('Language must declare at least one extension');
      const features = {
        markdownImages: Boolean(args.features?.markdownImages),
        base64Fold: Boolean(args.features?.base64Fold),
        imagePasteAlt:
          typeof args.features?.imagePasteAlt === 'string'
            ? args.features.imagePasteAlt.slice(0, 80)
            : '',
      };
      // 语言签名覆盖分词、配色和编辑特性。长度限制基于序列化后的字符串长度。
      const signature = JSON.stringify({
        id: args.id,
        extensions,
        aliases: args.aliases || [],
        features,
        configuration: args.configuration || null,
        monarch: args.monarch || null,
        tokenRules: args.tokenRules || [],
      });
      if (signature.length > 256 * 1024) throw new Error('Language definition exceeds 256 KiB');
      usePluginContributions.getState().registerLanguage(pkg.id, {
        id: args.id,
        extensions,
        aliases: Array.isArray(args.aliases)
          ? args.aliases.map((item) => String(item).slice(0, 40)).slice(0, 16)
          : [args.id],
        features,
        configuration: args.configuration || null,
        monarch: args.monarch || null,
        tokenRules: Array.isArray(args.tokenRules) ? args.tokenRules.slice(0, 200) : [],
        signature,
      });
      return true;
    }
    if (method === 'language.unregister') {
      usePluginContributions.getState().removeLanguage(pkg.id, String(args.id || ''));
      return true;
    }
    if (method === 'customEditor.register') {
      permit('ui.customEditors');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid custom editor id');
      const extensions = Array.isArray(args.extensions)
        ? args.extensions
            .map((ext) => String(ext).replace(/^\./, '').toLowerCase())
            .filter((ext) => /^[a-z0-9]{1,16}$/.test(ext))
            .slice(0, 32)
        : [];
      if (!extensions.length) throw new Error('Custom editor must declare at least one extension');
      // 未显式选择类型时兼容旧模板，有 HTML 的使用沙箱视图，其余由宿主渲染声明式模型。
      const kind = args.kind === 'ui' || (!args.html && args.kind !== 'html') ? 'ui' : 'html';
      if (
        kind === 'html' &&
        (typeof args.html !== 'string' || !args.html.trim() || args.html.length > 2 * 1024 * 1024)
      )
        throw new Error('Invalid custom editor HTML template');
      if (kind === 'html') checkHtmlUi(pkg, args);
      // 同名 UI 视图更新时沿用各文档的模型，切到 HTML 时注册表会释放它们。
      // 先校验新模板，失败时保留旧视图及其模型。
      usePluginContributions.getState().registerCustomEditor(pkg.id, {
        id: args.id,
        title: String(args.title || args.id).slice(0, 80),
        extensions,
        kind,
        defaultMode: ['edit', 'preview', 'split'].includes(args.defaultMode)
          ? args.defaultMode
          : null,
        newFileMode: ['edit', 'preview', 'split'].includes(args.newFileMode)
          ? args.newFileMode
          : null,
        html: kind === 'html' ? args.html : '',
      });
      return true;
    }
    // 允许为未挂载的后台标签预先写入，但关闭后的异步结果不能重新占用内存。
    if (method === 'customEditor.setViewModel') {
      permit('ui.customEditors');
      if (
        !args.viewId ||
        typeof args.documentId !== 'string' ||
        !args.viewModel ||
        typeof args.viewModel !== 'object'
      ) {
        throw new Error('Invalid custom editor view model');
      }
      const contributions = usePluginContributions.getState();
      const viewId = String(args.viewId);
      const registered = contributions.customEditors.some(
        (view) => view.pluginId === pkg.id && view.id === viewId && view.kind === 'ui',
      );
      if (!registered || !useEditorStore.getState().tabs.some((tab) => tab.id === args.documentId))
        return false;
      checkUiNodes(pkg, args.viewModel.blocks);
      contributions.setCustomEditorModel(pkg.id, viewId, args.documentId, args.viewModel);
      return true;
    }
    if (method === 'customEditor.unregister') {
      usePluginContributions.getState().removeCustomEditor(pkg.id, String(args.id || ''));
      return true;
    }
    // 省略文档标识时广播给本插件同名的已挂载 HTML 视图。返回 true 只表示匹配到实例，
    // iframe 完成就绪握手前会丢弃消息，宿主不为它排队。
    if (method === 'customEditor.postMessage') {
      permit('ui.customEditors');
      return sendToCustomEditorViews(
        pkg.id,
        String(args.viewId || ''),
        typeof args.documentId === 'string' ? args.documentId : null,
        args.payload,
      );
    }
    if (method === 'styles.set') {
      permit('styles.markdown');
      setPluginStyle(pkg.id, args.id, args.target, args.css);
      return true;
    }
    if (method === 'styles.remove') {
      permit('styles.markdown');
      removePluginStyle(pkg.id, args.id);
      return true;
    }
    throw new Error(`Unknown plugin method: ${method}`);
  };
}
