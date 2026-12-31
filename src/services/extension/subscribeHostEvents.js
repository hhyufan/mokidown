import { removeInlineProvider, useInlineAi, completionPreferences } from '../inlineCompletion';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import useThemeStore from '@store/useThemeStore';
import { subscribe as subscribeBuffers } from '@utils/editorBuffer';
import { getPluginDocuments } from '../pluginDocuments';

/**
 * 立即发送不含正文的文档列表，随后仅在列表信息变化时重新发送。
 * 缓冲区变化按 120 毫秒防抖，事件仅携带仍处于打开状态的文档标识。
 * @param {string|undefined} workspace 计算工作区相对路径的根目录，工作区外的文档仍可出现在列表中。
 * @param {(message:Object)=>void} send 当前插件会话的事件发送函数。
 * @returns {() => void} 取消文档和缓冲区订阅，并丢弃尚未发送的变更。
 */
function observeDocuments(workspace, send) {
  let documentKey;
  let openIds;
  let timer;
  const changes = new Set();

  /** 光标或字符统计变化时先比较状态引用，跳过整份文档列表的构造和序列化。 */
  function publish(state, previous) {
    if (
      previous &&
      state.tabs === previous.tabs &&
      state.tabRenderList === previous.tabRenderList &&
      state.activeTabId === previous.activeTabId
    )
      return;

    const documents = getPluginDocuments(state, workspace);
    const key = JSON.stringify(documents);
    if (key === documentKey) return;
    documentKey = key;
    openIds = new Set(documents.map((document) => document.id));
    send({ type: 'event', name: 'documentsChanged', payload: documents });
  }

  publish(useEditorStore.getState());
  const stopDocuments = useEditorStore.subscribe(publish);
  const stopBuffers = subscribeBuffers((ids) => {
    for (const id of ids) {
      if (openIds.has(id)) changes.add(id);
    }
    if (!changes.size) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // 合并一轮输入，只通知期间未关闭的文档。
      const documentIds = [...changes].filter((id) => openIds.has(id));
      changes.clear();
      if (documentIds.length) {
        send({ type: 'event', name: 'documentContentChanged', payload: { documentIds } });
      }
    }, 120);
  });

  return () => {
    clearTimeout(timer);
    changes.clear();
    stopBuffers();
    stopDocuments();
  };
}

/**
 * 为一个插件会话订阅主题变化。主题初值通过 context 或 theme.get 查询，订阅仅在值改变时推送。
 * 只有拥有 editor.read 权限的插件才订阅文档列表和正文变化。
 * @param {import('../extensionBridge').ExtensionContext} context 提供清单权限、工作区和当前端口的发送函数。
 * @returns {() => void} 会话停用时调用，撤销本次创建的所有订阅和定时器。
 */
export function subscribeHostEvents({ pkg, settings, send }) {
  // 模型随标签关闭而释放，切到后台或卸载视图组件时保留。
  // 只声明 ui.customEditors 的插件也需要这项清理，因此与向插件发送文档列表的订阅分开。
  const views = pkg.permissions.includes('ui.customEditors');
  const slots = pkg.permissions.includes('ui.slots');
  const stopModels =
    views || slots
      ? useEditorStore.subscribe(({ tabs }, previous) => {
          if (tabs === previous.tabs) return;
          const state = usePluginContributions.getState();
          if (views) state.retainCustomEditorModels(pkg.id, tabs);
          if (slots) state.retainSlots(pkg.id, tabs);
        })
      : null;
  const stopCompletions = pkg.permissions.includes('editor.read')
    ? useInlineAi.subscribe(({ config }, prev) => {
        if (config !== prev.config)
          send({
            type: 'event',
            name: 'inlineSettingsChanged',
            payload: { ...completionPreferences(config), hasKey: config.stored },
          });
      })
    : null;
  const stopDocuments = pkg.permissions.includes('editor.read')
    ? observeDocuments(settings.workspace, send)
    : null;
  let previousTheme = useThemeStore.getState().theme;
  const stopTheme = useThemeStore.subscribe(({ theme }) => {
    if (theme === previousTheme) return;
    previousTheme = theme;
    send({ type: 'event', name: 'themeChanged', payload: theme });
  });
  return () => {
    stopCompletions?.();
    removeInlineProvider(send);
    stopModels?.();
    stopDocuments?.();
    stopTheme();
  };
}
