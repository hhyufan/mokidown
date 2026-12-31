import { checkUiNodes } from '../../../shared/plugin-ui-policy.mjs';
import { validateSlot } from '../pluginSlots';
import useEditorStore from '@store/useEditorStore';
import i18n from '@/i18n';
import { sanitizePluginSvg } from '../pluginSvg';
import { validateStatusActions } from '../pluginStatusActions';
import usePluginContributions from '@store/usePluginContributions';
import useUpdateStore from '@store/useUpdateStore';

/**
 * 处理命令、状态栏、任务、文件展示和历史版本请求。宿主只登记描述，命令回调仍由插件 SDK 保存。
 * 同类贡献按插件及项目标识替换，历史版本按路径区分。停用时由 ExtensionHost 统一清理。
 * @param {import('../extensionBridge').ExtensionContext} context 提供当前插件清单及权限检查。
 * @returns {(method:string,args:Object)=>Promise<boolean>} 接收完整方法名和贡献描述，处理成功返回 true。
 * 权限不足、标识或图标无效、方法未知时拒绝请求。
 */
export function createContributions({ pkg, permit }) {
  return async (method, args) => {
    // 第二版清单按贡献类型分别授权，旧版兼容原有的命令和界面注册方式。
    if (method === 'command.register') {
      if (pkg.format === 'mokidown-extension-v2') permit('commands');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid command id');
      usePluginContributions
        .getState()
        .registerCommand(pkg.id, { id: args.id, title: String(args.title || args.id) });
      return true;
    }
    if (method === 'slots.set' || method === 'slots.remove') {
      permit('ui.slots');
      const state = usePluginContributions.getState();
      if (method === 'slots.remove') {
        state.removeContribution(pkg.id, 'slots', args.id);
        return true;
      }
      const slot = validateSlot(args);
      if (slot.position === 'editor.drawer' || slot.items.some((node) => node.id))
        permit('commands');
      checkUiNodes(pkg, args.items);
      if (
        slot.documentId &&
        !useEditorStore.getState().tabs.some((tab) => tab.id === slot.documentId)
      )
        return false;
      state.setSlot(pkg.id, slot);
      return true;
    }
    if (method === 'statusBar.addItem') {
      if (pkg.format === 'mokidown-extension-v2') permit('ui.statusBar');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid status item id');
      const icon = args.icon ? sanitizePluginSvg(args.icon) : '';
      usePluginContributions.getState().addStatusBarItem(pkg.id, {
        id: args.id,
        text: String(args.text || '').slice(0, 80),
        title: String(args.title || args.text || '').slice(0, 120),
        command: args.command || null,
        icon,
        tone: ['info', 'success', 'warning', 'error'].includes(args.tone) ? args.tone : 'info',
        busy: args.busy === true,
        actions: validateStatusActions(args.actions),
        documentId: typeof args.documentId === 'string' ? args.documentId : null,
        args: args.args,
      });
      return true;
    }
    if (method === 'fileIcon.add') {
      if (pkg.format === 'mokidown-extension-v2') permit('ui.fileIcons');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid file icon id');
      const svg = sanitizePluginSvg(args.svg);
      usePluginContributions.getState().addFileIcon(pkg.id, {
        id: args.id,
        extensions: Array.isArray(args.extensions)
          ? args.extensions.map((ext) => String(ext).toLowerCase()).slice(0, 32)
          : [],
        paths: Array.isArray(args.paths) ? args.paths.map((path) => String(path)) : [],
        svg,
      });
      return true;
    }
    if (method.startsWith('filePresentation.')) {
      permit('ui.filePresentation');
      const id = String(args.id || '');
      if (!/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(id)) throw new Error('Invalid file presentation id');
      const contributions = usePluginContributions.getState();
      if (method === 'filePresentation.register') {
        // 只允许清单声明过的扩展名，交集为空时保留现有提供者。
        const requested = Array.isArray(args.extensions) ? args.extensions : [];
        const extensions = (pkg.fileExtensions || []).filter((ext) => requested.includes(ext));
        if (!extensions.length)
          throw new Error('File presentation must match declared file extensions');
        // ExtensionHost 以首次成功登记为启动完成信号。校验通过前不能写入占位项，
        // 否则无效的提供者也会让宿主提前结束启动超时检查。
        contributions.registerFilePresentation(pkg.id, {
          id,
          extensions,
          /** 文件行的异步回执也必须遵守注册插件自己的 SDK 约束。 */
          checkTrailing: (nodes) => checkUiNodes(pkg, nodes),
        });
        return true;
      }
      if (method === 'filePresentation.refresh') {
        contributions.refreshFilePresentation(pkg.id, id);
        return true;
      }
      if (method === 'filePresentation.unregister') {
        contributions.removeContribution(pkg.id, 'filePresentations', id);
        return true;
      }
    }
    if (method === 'command.unregister') {
      usePluginContributions.getState().removeContribution(pkg.id, 'commands', args.id);
      return true;
    }
    if (method === 'statusBar.remove') {
      usePluginContributions.getState().removeContribution(pkg.id, 'statusBar', args.id);
      return true;
    }
    if (method === 'fileIcon.remove') {
      usePluginContributions.getState().removeContribution(pkg.id, 'fileIcons', args.id);
      return true;
    }
    if (method === 'fileBadge.add') {
      if (pkg.format === 'mokidown-extension-v2') permit('ui.fileIcons');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid file badge id');
      const svg = sanitizePluginSvg(args.svg);
      usePluginContributions.getState().addFileBadge(pkg.id, {
        id: args.id,
        title: String(args.title || i18n.t('extensions.defaultMarker')).slice(0, 80),
        extensions: Array.isArray(args.extensions)
          ? args.extensions.map((ext) => String(ext).toLowerCase()).slice(0, 32)
          : [],
        paths: Array.isArray(args.paths) ? args.paths.map((path) => String(path)) : [],
        svg,
      });
      return true;
    }
    if (method === 'fileBadge.remove') {
      usePluginContributions.getState().removeFileBadge(pkg.id, args.id);
      return true;
    }
    // 任务与状态栏共用 ui.statusBar 权限，只有显式指定 reveal 才打开任务面板。
    if (method === 'task.add') {
      if (pkg.format === 'mokidown-extension-v2') permit('ui.statusBar');
      if (!args.id || !/^[a-z0-9][a-z0-9.-]{1,80}$/i.test(args.id))
        throw new Error('Invalid task id');
      usePluginContributions.getState().setPluginTask(pkg.id, {
        id: args.id,
        title: String(args.title || '').slice(0, 120),
        status: String(args.status || '').slice(0, 160),
        tone: args.tone === 'warning' ? 'warning' : args.tone === 'error' ? 'error' : 'info',
        command: args.command || null,
        args: args.args,
        progress: Number.isFinite(args.progress) ? args.progress : undefined,
      });
      if (args.reveal === true) useUpdateStore.getState().showTasks();
      return true;
    }
    if (method === 'task.remove') {
      usePluginContributions.getState().removePluginTask(pkg.id, args.id);
      return true;
    }
    // 侧栏只保留最近提交的前 100 条版本元信息，打开对比时再由插件提供正文。
    if (method === 'versions.set') {
      if (pkg.format === 'mokidown-extension-v2') permit('editor.read');
      // 路径也是替换与移除时的标识。截断会让具有相同前缀的不同文档互相覆盖。
      const path = String(args.path || '');
      if (!path) throw new Error('Invalid version source path');
      usePluginContributions.getState().setVersionSource(pkg.id, {
        path,
        title: String(args.title || i18n.t('extensions.versions')).slice(0, 80),
        emptyText: String(args.emptyText || i18n.t('history.empty')).slice(0, 120),
        items: Array.isArray(args.items)
          ? args.items.slice(0, 100).map((item) => ({
              id: String(item.id || '').slice(0, 160),
              label: String(item.label || '').slice(0, 160),
              meta: String(item.meta || '').slice(0, 160),
              rev: Number.isSafeInteger(item.rev) ? item.rev : null,
              timestamp: Number.isFinite(item.timestamp) ? item.timestamp : null,
              bytes: Number.isFinite(item.bytes) ? item.bytes : null,
              restored: item.restored === true,
            }))
          : [],
      });
      return true;
    }
    if (method === 'versions.remove') {
      usePluginContributions.getState().removeVersionSource(pkg.id, String(args.path || ''));
      return true;
    }
    throw new Error(`Unknown plugin method: ${method}`);
  };
}
