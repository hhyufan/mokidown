import { completionQueue, useInlineAi } from '@/services/inlineCompletion';
import { sourceContext } from '@/services/inlineSuggestion';
import { highlightMonacoGhost } from './monacoGhostHighlight';
import i18n from '@/i18n';
import { showCompletionToolbar } from './inlineCompletionToolbar';

/** 只服务绑定的可写源码实例，普通文档与对比右栏各自确认焦点和模型。 */
export function bindMonacoInlineAi(monaco, editor) {
  const queue = completionQueue();
  const { languages, Range } = monaco;
  let provider;
  let visible;
  /** 使用编辑器原生补全指令，保留缩进、撤销和多行范围的计算。 */
  const run = (command) => editor.trigger('mokidown', 'editor.action.inlineSuggest.' + command, {});
  /** Monaco 可能暂时缓存被取消的候选，收起时不能留下可点击的旧操作。 */
  function clearVisible() {
    visible?.closeToolbar?.();
    visible?.disposeColors?.();
    visible = null;
  }
  let composing = false;
  /** 请求只读取选区附近的范围，保留文档原始缩进。 */
  async function provideInlineCompletions(model, position, context, token) {
    if (
      model !== editor.getModel() ||
      !editor.hasTextFocus() ||
      composing ||
      token.isCancellationRequested ||
      editor.getOption(monaco.editor.EditorOption.readOnly) ||
      editor.getSelections()?.length !== 1 ||
      !editor.getSelection()?.isEmpty()
    )
      return;
    const { config } = useInlineAi.getState();
    const language = model.getLanguageId();
    if (!(language === 'markdown' ? config.markdown : config.code)) return;
    const version = model.getVersionId();
    const listener = token.onCancellationRequested(queue.cancel);
    try {
      let input;
      const text = await queue.suggest(
        config,
        () => {
          if (model.isDisposed() || model.getVersionId() !== version) return;
          const offset = model.getOffsetAt(position);
          const start = model.getPositionAt(Math.max(0, offset - config.context));
          const end = model.getPositionAt(offset + config.context);
          const { insertSpaces, indentSize, tabSize } = model.getOptions();
          input = sourceContext({
            editor: 'monaco',
            language,
            indentUnit: insertSpaces ? ' '.repeat(indentSize || tabSize) : '\t',
            prefix: model.getValueInRange(Range.fromPositions(start, position)),
            suffix: model.getValueInRange(Range.fromPositions(position, end)),
          });
          return input;
        },
        context.triggerKind === languages.InlineCompletionTriggerKind.Explicit,
      );
      if (
        !text ||
        token.isCancellationRequested ||
        model !== editor.getModel() ||
        model.isDisposed() ||
        model.getVersionId() !== version ||
        !editor.hasTextFocus() ||
        !position.equals(editor.getPosition())
      )
        return;
      return {
        input,
        items: [{ insertText: text, range: Range.fromPositions(position, position) }],
      };
    } finally {
      listener.dispose();
    }
  }
  /** 原生候选真正显示后才启动着色，跳过被其他提供方覆盖的结果。 */
  function handleItemDidShow(list, item) {
    clearVisible();
    visible = list;
    list.disposeColors = highlightMonacoGhost(editor, item.insertText, list.input);
    list.closeToolbar = showCompletionToolbar(editor.getDomNode(), {
      /** 将当前建议交给 Monaco 原生事务。 */
      accept: () => run('commit'),
      /** 取消当前候选并重新获取相同位置的建议。 */
      retry: () => { run('hide'); run('trigger'); },
      /** 不写入正文，直接关闭预览。 */
      dismiss: () => run('hide'),
    });
  }
  /** 接受、撤销或销毁候选时清除临时的浏览器高亮。 */
  function freeInlineCompletions(list) {
    if (list === visible) clearVisible();
  }
  /** 只在用户启用时注册，切换来源后清除旧的可接受候选。 */
  function refresh() {
    clearVisible();
    queue.cancel();
    if (provider) {
      editor.trigger('mokidown', 'editor.action.inlineSuggest.hide', {});
      provider.dispose();
      provider = null;
    }
    if (useInlineAi.getState().config.enabled)
      provider = languages.registerInlineCompletionsProvider('*', {
        provideInlineCompletions,
        handleItemDidShow,
        freeInlineCompletions,
      });
  }
  // 统一显示宿主工具栏，避免鼠标移入时再弹出 Monaco 默认的第二个浮层。
  editor.updateOptions({ inlineSuggest: { showToolbar: 'never' } });
  refresh();
  const stop = useInlineAi.subscribe((next, prev) => {
    if (next.config !== prev.config || next.providers !== prev.providers) refresh();
  });
  const subscriptions = [
    editor.onDidBlurEditorText(queue.cancel),
    editor.onDidChangeModel(queue.cancel),
    editor.onDidCompositionStart(() => {
      composing = true;
      queue.cancel();
    }),
    editor.onDidCompositionEnd(() => {
      composing = false;
    }),
    editor.addAction({
      id: 'mokidown.inline.suggest',
      label: i18n.t('ai.trigger'),
      keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Backslash],
      /** 手动触发沿用 Monaco 自带的接受、撤销和关闭行为。 */
      run: () => {
        if (provider) editor.trigger('mokidown', 'editor.action.inlineSuggest.trigger', {});
      },
    }),
  ];
  return () => {
    stop();
    clearVisible();
    queue.cancel();
    provider?.dispose();
    subscriptions.forEach((item) => item.dispose());
  };
}
