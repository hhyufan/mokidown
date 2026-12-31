import { plugin } from '@mokidown/sdk';
import { drawer } from './view.jsx';
import { runAgent, complete } from './model.mjs';

/** 每个插件实例在内存中维护独立会话，停用后释放，不持久化对话与文档。 */
export default plugin(async ({ api }) => {
  const state = {
    history: [],
    attached: false,
    task: null,
    change: null,
    status: '',
    documentId: null,
  };
  /** 单次提交完整抽屉，所有交互由宿主回传注册命令。 */
  const render = () =>
    api.slots.set('agent.sidebar', { position: 'editor.drawer', items: [drawer(state)] });
  /** 取消现有提案并删除此前的文档上下文。 */
  function clear() {
    state.history = [];
    state.change = null;
    state.status = '';
    state.documentId = null;
  }
  /** 在发送时固定授权范围，停止或停用后忽略迟到结果。 */
  async function message({ value }) {
    if (value?.type === 'stop') {
      state.task?.abort();
      return;
    }
    if (state.change || state.task || value?.type !== 'send' || !value.text?.trim()) return;
    if (value.text.length > 4000) {
      state.status = '单条消息最多 4000 个字符。';
      return render();
    }
    const controller = (state.task = new AbortController());
    try {
      const doc = state.attached ? await api.editor.getActiveDocument() : null;
      if (state.attached && !doc) {
        state.status = '请先打开可编辑的文档。';
        return;
      }
      if (doc && state.documentId && doc.id !== state.documentId) clear();
      state.documentId = doc?.id;
      state.history = [...state.history.slice(-10), { role: 'user', content: value.text }];
      /** 更新本轮工具进度，不将工具返回的正文显示为对话。 */
      const progress = async (text) => {
        state.status = text;
        await render();
      };
      await progress('正在思考…');
      const result = await runAgent(api, {
        history: state.history,
        doc,
        signal: controller.signal,
        progress,
      });
      controller.signal.throwIfAborted();
      state.history.push({ role: 'assistant', content: result.text });
      state.change = result.change;
      state.status = '';
    } catch {
      state.status = controller.signal.aborted
        ? '已停止。'
        : '服务未响应，请检查插件地址、密钥和模型配置。';
    } finally {
      state.task = null;
      if (!api.signal.aborted) await render();
    }
  }
  /** 必须仍是提案所属文档且原文未变，宿主在应用时再次核对校验值。 */
  async function apply() {
    const change = state.change;
    if (!change || state.task) return;
    state.change = null;
    state.task = new AbortController();
    try {
      const doc = await api.editor.getActiveDocument();
      if (doc?.id !== change.documentId || doc.checksum !== change.checksum)
        throw new Error('STALE');
      await api.editor.applyEdits(doc.id, change.checksum, [change.edit]);
      state.status = '修改已应用到编辑器。';
    } catch {
      state.status = '文档已切换、已修改或不可写。提案已失效，请重新生成。';
    } finally {
      state.task = null;
      if (!api.signal.aborted) await render();
    }
  }
  await api.commands.register('agent.message', '发送或停止', message);
  await api.commands.register('agent.apply', '应用修改', apply);
  await api.commands.register('agent.discard', '放弃修改', () => {
    if (!state.task) {
      state.change = null;
      state.status = '已放弃。';
      return render();
    }
  });
  await api.commands.register('agent.attach', '切换文档上下文', ({ value }) => {
    if (!state.task && !state.change) {
      clear();
      state.attached = value === true;
      return render();
    }
  });
  await api.commands.register('agent.clear', '清空对话', () => {
    if (!state.task) {
      clear();
      return render();
    }
  });
  if (await api.capabilities.has('editor.inlineCompletion')) {
    await api.inlineCompletion.register({ id: 'suggest', title: '文档续写' }, (request) =>
      complete(api, request),
    );
  }
  await render();
  return () => state.task?.abort();
});
