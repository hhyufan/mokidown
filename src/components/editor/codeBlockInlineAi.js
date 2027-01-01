import { language as codeLanguage, highlightingFor } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { highlightSuggestion, paintTokens } from './inlineCodeHighlight';
import { Prec, StateEffect } from '@codemirror/state';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import { completionQueue, useInlineAi } from '@/services/inlineCompletion';
import useConfigStore from '@store/useConfigStore';
import { showCompletionToolbar } from './inlineCompletionToolbar';
import { deferMilkdownLayout } from './milkdownPointer';

const candidate = StateEffect.define();

/** CodeMirror 的临时装饰只做语法着色，候选不进入执行器或 Markdown 序列化。 */
class CodeSuggestion extends WidgetType {
  /** 记录生成时的插入内容，保留换行和缩进。 */
  constructor(text, context) {
    super();
    this.text = text;
    this.context = context;
  }

  /** 复用代码块当前的语言解析器与主题，Mermaid 使用宿主语义分词。 */
  toDOM({ state }) {
    const span = document.createElement('span');
    span.className = 'moki-ai-ghost moki-ai-ghost--code';
    if (this.text.includes('\n')) span.classList.add('moki-ai-ghost--multiline');
    span.setAttribute('aria-hidden', 'true');
    const { prefix, suffix, language } = this.context;
    const parser = state.facet(codeLanguage)?.parser;
    if (parser && !/^mermaid$/i.test(language)) {
      const tokens = [];
      try {
        const tree = parser.parse(prefix + this.text + suffix);
        highlightTree(
          tree,
          {
            /** 让候选使用当前代码块注册的语法颜色。 */
            style: (tags) => highlightingFor(state, tags),
          },
          (from, to, className) =>
            tokens.push({ from: from - prefix.length, to: to - prefix.length, className }),
          prefix.length,
          prefix.length + this.text.length,
        );
        paintTokens(span, this.text, tokens);
      } catch {
        span.textContent = this.text;
      }
    } else void highlightSuggestion(span, this.text, this.context);
    return span;
  }
}

/** 为每个围栏编辑器建立独立的请求队列，只读取当前代码块，不把外围文档发给服务。 */
export function codeBlockInlineAi(active, languageFor) {
  return Prec.highest(
    ViewPlugin.define(
      (view) => {
        const queue = completionQueue();
        let disposed = false;
        let closeToolbar;
        let text = '';
        let accepting = false;
        /** 排除只读、隐藏、选区及输入法正在组词的编辑器。 */
        function ready() {
          const { selection, readOnly } = view.state;
          const { config } = useInlineAi.getState();
          return (
            !disposed &&
            active() &&
            config.enabled &&
            config.markdown &&
            !readOnly &&
            view.hasFocus &&
            !view.composing &&
            selection.ranges.length === 1 &&
            selection.main.empty
          );
        }
        /** 重用编辑器内置服务和插件来源。只允许原光标、原语言和原文档接收结果。 */
        async function suggest(manual) {
          if (!ready()) return;
          const { config } = useInlineAi.getState();
          const { doc, selection } = view.state;
          const { head } = selection.main;
          const language = languageFor(view);
          let context;
          const result = await queue.suggest(
            config,
            () => {
              if (!ready()) return;
              context = {
                editor: 'milkdown',
                language,
                indentUnit: useConfigStore.getState().insertSpaces ? ' '.repeat(view.state.tabSize) : '\t',
                prefix: doc.sliceString(Math.max(0, head - config.context), head),
                suffix: doc.sliceString(head, Math.min(doc.length, head + config.context)),
              };
              return context;
            },
            manual,
          );
          if (
            result &&
            ready() &&
            doc === view.state.doc &&
            selection.eq(view.state.selection) &&
            language === languageFor(view)
          )
            view.dispatch({ effects: candidate.of({ text: result, context }) });
        }
        /** 当焦点离开代码块或关闭服务时同时清除装饰和在途请求。 */
        function dismiss() {
          queue.cancel();
          if (!disposed && text) view.dispatch({ effects: candidate.of(null) });
        }
        /** 从代码块当前选区接受候选，保留原生撤销分组和滚动行为。 */
        function accept() {
          if (!text || !ready()) return;
          accepting = true;
          try {
            view.dispatch({
              ...view.state.replaceSelection(text),
              userEvent: 'input.complete',
              scrollIntoView: true,
            });
          } finally {
            accepting = false;
          }
        }
        /** 手动请求前移除旧代码，避免提交已经过期的结果。 */
        function retry() {
          dismiss();
          void suggest(true);
        }
        const unsubscribe = useInlineAi.subscribe((next, previous) => {
          if (next.config !== previous.config || next.providers !== previous.providers) dismiss();
        });
        return {
          decorations: Decoration.none,
          dismiss,
          /** 有候选才接收 Tab。代码块原有的缩进、跳出和语言提示按键继续由 CodeMirror 处理。 */
          keydown(event) {
            if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey || !ready())
              return false;
            if (event.altKey && event.code === 'Backslash') {
              retry();
            } else if (!event.altKey && event.key === 'Escape') {
              const visible = !!text;
              dismiss();
              if (!visible) return false;
            } else if (!event.altKey && event.key === 'Tab' && text) {
              accept();
            } else return false;
            event.stopPropagation();
            return true;
          },
          /** 用户更改选区后丢弃旧结果，接受操作本身不再次触发补全。 */
          update(update) {
            const previous = text;
            if (
              update.docChanged ||
              update.selectionSet ||
              (update.focusChanged && !view.hasFocus)
            ) {
              queue.cancel();
              if (text && !update.docChanged && !update.selectionSet &&
                  deferMilkdownLayout(view.dom, dismiss)) return;
              text = '';
              this.decorations = Decoration.none;
              if (update.docChanged && !accepting) void suggest(false);
            }
            for (const tr of update.transactions) {
              for (const effect of tr.effects) {
                if (!effect.is(candidate)) continue;
                text = effect.value?.text ?? '';
                this.decorations = text
                  ? Decoration.set([
                      Decoration.widget({
                        widget: new CodeSuggestion(text, effect.value.context),
                        side: 1,
                      }).range(update.state.selection.main.head),
                    ])
                  : Decoration.none;
              }
            }
            if (previous !== text) {
              closeToolbar?.();
              closeToolbar = text ? showCompletionToolbar(view.dom, { accept, retry, dismiss }) : null;
            }
          },
          /** 等待 CodeMirror 将最终组词写入当前文档。 */
          resume() {
            setTimeout(() => {
              if (!disposed) void suggest(false);
            }, 20);
          },
          /** Milkdown 虚拟滚动回收代码块时释放订阅。 */
          destroy() {
            disposed = true;
            closeToolbar?.();
            unsubscribe();
            queue.cancel();
          },
        };
      },
      {
        /** 将当前实例的装饰交给 CodeMirror 排版。 */
        decorations: (plugin) => plugin.decorations,
        eventHandlers: {
          /** 在代码块自身快捷键之前判断是否有候选。 */
          keydown(event) {
            return this.keydown(event);
          },
          /** 开始输入时不与原生候选框争夺按键。 */
          compositionstart() {
            this.dismiss();
          },
          /** 结束组词后再读取最终文本。 */
          compositionend() {
            this.resume();
          },
        },
      },
    ),
  );
}
