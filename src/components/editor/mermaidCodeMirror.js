import {
  acceptCompletion, autocompletion, closeCompletion, completionKeymap,
  insertCompletionText, pickedCompletion, snippet,
} from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, tooltips, ViewPlugin } from '@codemirror/view';
import useLspStore from '@store/useLspStore';
import { completionTypes, loadMermaidLanguage, tokenClass } from '@/services/mermaidLanguage/editor';

// 仅渲染语言服务支持的行内格式。图表文字和符号名来自外部文件，即使含 HTML 也按纯文本插入。
function documentation(parts) {
  const content = document.createElement('div');
  for (const { kind, text } of parts) {
    if (kind === 'text') content.append(text);
    else {
      const tag = document.createElement(kind === 'code' ? 'code' : 'strong');
      tag.textContent = text;
      content.append(tag);
    }
  }
  return content;
}

const glyphs = {
  keyword: 'K', variable: 'x', module: 'M', class: 'C', typeparameter: 'T',
  constant: '#', struct: '◇', property: 'P', value: '=', function: 'ƒ',
  operator: '→', snippet: '{}',
};
function completionIcon({ type }) {
  const icon = document.createElement('span');
  icon.className = 'mermaid-completion-icon';
  icon.dataset.kind = type;
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = glyphs[type] ?? '·';
  return icon;
}

const setTokens = StateEffect.define();
const tokens = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    const effect = transaction.effects.find(item => item.is(setTokens));
    return effect ? effect.value : value.map(transaction.changes);
  },
  provide: field => EditorView.decorations.from(field),
});

const highlight = ViewPlugin.fromClass(class {
  constructor(view) {
    this.refresh(view);
    this.unsubscribe = useLspStore.subscribe(state => {
      if (!state.enabled) closeCompletion(view);
    });
  }
  update(update) {
    if (update.docChanged) this.refresh(update.view);
  }
  async refresh(view) {
    const doc = view.state.doc;
    const source = doc.toString();
    const language = await loadMermaidLanguage();
    await language.prepareMermaid([source]);
    if (this.destroyed || view.state.doc !== doc) return;
    const marks = language.highlightMermaid(source).map(({ from, to, kind }) =>
      Decoration.mark({ class: tokenClass(kind) }).range(from, to));
    view.dispatch({ effects: setTokens.of(Decoration.set(marks)) });
  }
  destroy() {
    this.destroyed = true;
    this.unsubscribe();
  }
});

async function completions(context) {
  const { state, pos } = context;
  if (state.readOnly || !useLspStore.getState().enabled) return null;
  const line = state.doc.lineAt(pos);
  if (!context.explicit && !state.sliceDoc(line.from, pos).trim()) return null;
  const source = state.doc.toString();
  const language = await loadMermaidLanguage();
  await language.prepareMermaid([source]);
  if (context.aborted || !useLspStore.getState().enabled) return null;
  const { items } = language.completeMermaid(source, pos);
  if (!items.length) return null;
  return {
    from: pos,
    // 解析器已按前缀和上下文筛选候选项。语句末尾的箭头和节点等候选项可能有不同的替换范围。
    filter: false,
    options: items.map(item => ({
      label: item.label,
      detail: item.detail,
      info: item.documentation ? () => documentation(language.inlineMarkdown(item.documentation)) : undefined,
      type: completionTypes[item.kind]?.toLowerCase(),
      apply(view, completion) {
        if (view.state.doc !== state.doc) return;
        if (item.kind === 'snippet' || item.snippet) {
          snippet(item.insertText)(view, completion, item.from, item.to);
        } else {
          view.dispatch({
            ...insertCompletionText(view.state, item.insertText, item.from, item.to),
            annotations: pickedCompletion.of(completion),
          });
        }
      },
    })),
  };
}

// Milkdown 将扩展加载到对应语言的 CodeMirror Compartment 中。
// 方向键优先操作补全列表，再处理移出代码块的快捷键。
export const mermaidCodeLanguage = {
  name: 'Mermaid',
  alias: ['mermaid'],
  support: [
    tokens, highlight,
    autocompletion({
      override: [completions], defaultKeymap: false, interactionDelay: 0,
      icons: false,
      addToOptions: [{ render: completionIcon, position: 20 }],
      tooltipClass: () => 'moki-mermaid-completions',
      // 即使靠近窗口边缘，也让上下文帮助留在补全面板内。
      positionInfo: () => ({ class: 'mermaid-completion-help' }),
    }),
    Prec.highest(keymap.of([...completionKeymap, { key: 'Tab', run: acceptCompletion }])),
    tooltips({ parent: globalThis.document?.body }),
  ],
};
