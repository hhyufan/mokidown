import i18n from '@/i18n';
import { invoke } from '@utils/tauriInvoke';
import { getBuffer, setBuffer } from '@utils/editorBuffer';
import useEditorStore from '@store/useEditorStore';
import useHistoryStore from '@store/useHistoryStore';
import useVersionListStore from '@store/useVersionListStore';
import { getPluginDocuments } from '../pluginDocuments';
import { getFileName } from '@utils/pathUtils';
import { validateStatusActions } from '../pluginStatusActions';
import { readPluginImageAsset, pickPluginImages } from '../pluginAssets';
import {
  getPluginDocument,
  applyPluginEdits,
  getPluginSelection,
  setPluginSelection,
} from '../pluginEditor';

/**
 * 为对比视图和版本列表定位已有标签。统一路径分隔符后可按完整路径或工作区相对路径查找。
 * @param {string|undefined} workspace 插件获准访问的工作区根目录，用来生成相对路径。
 * @param {string|undefined} path 指定文件路径，省略时使用活动标签。
 * @returns {Object|undefined} 找到的标签，未打开相应文件时返回 undefined。
 */
function findOpenTab(workspace, path) {
  const state = useEditorStore.getState();
  /** 规范化插件编辑请求参数。 */
  const normalize = (value) => String(value || '').replace(/\\/g, '/');
  const target = normalize(path);
  const info = getPluginDocuments(state, workspace).find((entry) =>
    target ? normalize(entry.path) === target || entry.relativePath === target : entry.active,
  );
  return state.tabs.find((entry) => entry.id === info?.id);
}

/**
 * 处理文档、选区、图片、对比视图和剪贴板请求。第二版清单用 editor.read 读取文档或查看对比，
 * 用 editor.write 修改正文、设置选区或聚焦标签。写入剪贴板需独立的 clipboard.write 权限。
 * @param {import('../extensionBridge').ExtensionContext} context 提供清单、工作区、权限和停用检查。
 * @returns {(method:string,args:Object)=>Promise<unknown>} 接收完整方法名和参数对象，按操作返回快照、资源、编辑结果或布尔值。
 * 读取不存在的文档或选区可返回 null。权限不足、目标过期或不支持所请求的操作时拒绝请求。
 */
export function createEditorApi({ pkg, settings, permit, check }) {
  return async (method, args) => {
    if (method === 'editor.getActiveDocument') {
      if (pkg.format === 'mokidown-extension-v2') permit('editor.read');
      return getPluginDocument();
    }
    if (method === 'editor.getDocument') {
      permit('editor.read');
      return getPluginDocument(args.documentId);
    }
    if (method === 'editor.getSelection') {
      permit('editor.read');
      return getPluginSelection(args.documentId);
    }
    // 设置选区和应用编辑均使用读取快照时的 expectedChecksum，以及左闭右开的 UTF-16 偏移。
    if (method === 'editor.setSelection') {
      permit('editor.write');
      return setPluginSelection(args, check);
    }
    if (method === 'editor.focusDocument') {
      permit('editor.write');
      if (!useEditorStore.getState().tabs.some((tab) => tab.id === args.documentId))
        throw new Error(i18n.t('pluginErrors.documentClosed'));
      useEditorStore.getState().setActiveTab(args.documentId);
      return true;
    }
    if (method === 'editor.listDocuments') {
      permit('editor.read');
      return getPluginDocuments(useEditorStore.getState(), settings.workspace);
    }
    // 重载同时需要编辑权限和工作区读取权限。只处理未修改的工作区文件，
    // 磁盘返回后再检查会话和正文，避免覆盖等待期间产生的编辑。
    if (method === 'editor.reloadDocument') {
      permit('editor.write');
      permit('workspace.read');
      const state = useEditorStore.getState();
      const tab = state.tabs.find((item) => item.id === args.documentId);
      const info = getPluginDocuments(state, settings.workspace).find(
        (item) => item.id === args.documentId,
      );
      if (
        !tab ||
        !info?.relativePath ||
        tab.modified ||
        getBuffer(tab.id, tab.content) !== tab.content
      )
        throw new Error('Document has unsaved changes or is outside the workspace');
      const snapshot = tab.content;
      const result = await invoke('extension_workspace', {
        root: settings.workspace,
        path: info.relativePath,
        action: 'read',
        content: null,
        expectedHash: null,
      });
      check();
      const current = useEditorStore.getState().tabs.find((item) => item.id === tab.id);
      // 另存为可能保留标签 ID 及正文。此时旧路径的迟到响应不应替换或关闭新路径的文档。
      if (
        !current ||
        current.path !== tab.path ||
        current.modified ||
        current.content !== snapshot ||
        getBuffer(tab.id, current.content) !== snapshot
      )
        throw new Error('Document changed while reloading');
      // 磁盘文件已不存在时关闭原标签并返回 false。空字符串仍是有效正文。
      if (result.content === null) {
        useEditorStore.getState().closeTab(tab.id);
        return false;
      }
      if (typeof result.content !== 'string') throw new Error('Document is unavailable');
      setBuffer(tab.id, result.content);
      useEditorStore.getState().replaceTabContent(tab.id, { content: result.content });
      return true;
    }
    if (method === 'editor.applyEdits') {
      permit('editor.write');
      return applyPluginEdits(args, check);
    }
    if (method === 'editor.readImageAsset') {
      permit('editor.read');
      return readPluginImageAsset(args.documentId, args.src, settings.workspace);
    }
    // 两种权限任选其一即可打开系统选图框。用户取消时返回空数组。
    if (method === 'editor.pickImages') {
      if (
        !pkg.permissions.includes('editor.write') &&
        !pkg.permissions.includes('ui.customEditors')
      ) {
        throw new Error('PERMISSION_DENIED: editor.write');
      }
      return pickPluginImages(args);
    }
    if (method === 'clipboard.writeText') {
      permit('clipboard.write');
      const text = String(args.text ?? '');
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      throw new Error('Clipboard is unavailable');
    }
    // 对比页和版本列表只关联已打开的文档，不会为插件另行打开路径或写入磁盘。
    if (method === 'editor.showDiff') {
      if (pkg.format === 'mokidown-extension-v2') permit('editor.read');
      if (typeof args.content !== 'string') throw new Error('Missing remote content');
      const tab = findOpenTab(settings.workspace, args.path);
      if (!tab) throw new Error('Open the document before comparing');
      useHistoryStore.getState().setDiff({
        tabId: tab.id,
        timestamp: Number.isFinite(args.timestamp) ? args.timestamp : Date.now(),
        content: String(args.content),
        originalName: getFileName(args.originalName).slice(0, 255) || undefined,
        label: String(args.label || ''),
        actionLabel: args.actionLabel ? String(args.actionLabel).slice(0, 80) : '',
        pluginId: pkg.id,
        actions: validateStatusActions(args.actions),
        rev: Number.isSafeInteger(args.rev) ? args.rev : null,
      });
      return true;
    }
    if (method === 'editor.showVersions') {
      if (pkg.format === 'mokidown-extension-v2') permit('editor.read');
      const tab = findOpenTab(settings.workspace, args.path);
      if (!tab) throw new Error('Open the document first');
      useVersionListStore.getState().show({
        pluginId: pkg.id,
        tabId: tab.id,
        path: tab.path || String(args.path || ''),
        title: String(args.title || tab.name || ''),
        items: Array.isArray(args.items)
          ? args.items.slice(0, 100).map((item) => ({
              id: String(item.id || '').slice(0, 128),
              timestamp: Number.isFinite(item.timestamp) ? item.timestamp : null,
              bytes: Number.isFinite(item.bytes) ? item.bytes : null,
              restored: item.restored === true,
              label: String(item.label || item.id || '').slice(0, 160),
              meta: String(item.meta || '').slice(0, 160),
              rev: Number.isSafeInteger(item.rev) ? item.rev : null,
              originalName: getFileName(item.originalName).slice(0, 255) || undefined,
              content: typeof item.content === 'string' ? item.content : null,
              actionLabel: item.actionLabel ? String(item.actionLabel).slice(0, 80) : '',
              applyIcon: item.applyIcon === 'cloud-download' ? 'cloud-download' : '',
            }))
          : [],
      });
      return true;
    }
    if (method === 'editor.onDidSave') {
      // 宿主直接广播保存事件，无需另存监听器。
      return true;
    }
    throw new Error(`Unknown plugin method: ${method}`);
  };
}
