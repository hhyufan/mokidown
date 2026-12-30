import useLspStore from '@store/useLspStore';
import { completionTypes, loadMermaidLanguage, tokenClass } from '@/services/mermaidLanguage/editor';

/** 将图表坐标换算为模型范围。 */
function range(model, start, end) {
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(end);
  return {
    startLineNumber: from.lineNumber, startColumn: from.column,
    endLineNumber: to.lineNumber, endColumn: to.column,
  };
}

// 排除首尾围栏及闭合围栏前的换行。保留正文的原始行尾格式和最后一个可编辑列，包括空行的唯一一列。
/** 识别文档内的图表代码块。 */
function blocksOf(model, language) {
  const text = model.getValue();
  if (model.getLanguageId() === 'mermaid') return [{ text, start: 0 }];
  return language.mermaidFences(text).filter(block =>
    block.start && text[block.start - 1] === '\n' && (block.text || block.start === text.length))
    .map(block => block.start + block.text.length === text.length ? block
      : { start: block.start, text: block.text.replace(/\r?\n$/, '') });
}

/**
 * 为独立 Mermaid 模型或 Markdown 围栏绑定分词着色与上下文补全。
 * 异步结果按模型版本复用，区块内偏移换算成整篇源码位置。只读编辑器不注册补全。
 * @returns {() => void} 清除装饰、定时器及该编辑器持有的语言服务监听。
 */
export function bindMermaidMonaco(monaco, editor, readOnly = false) {
  const marks = editor.createDecorationsCollection();
  let disposed = false;
  let timer;
  let cache;
  let previous = new Map();

  /** 读取当前图表片段。 */
  async function read(model) {
    const version = model.getVersionId();
    const id = model.getLanguageId();
    if (cache?.model === model && cache.version === version && cache.id === id) return cache;
    if (id !== 'mermaid' && (id !== 'markdown' ||
      !model.findNextMatch('mermaid', { lineNumber: 1, column: 1 }, false, false, null, false))) {
      cache = { model, version, id, blocks: [] };
      return cache;
    }
    const language = await loadMermaidLanguage();
    if (disposed || editor.getModel() !== model || model.getVersionId() !== version || model.getLanguageId() !== id) return;
    cache = { model, version, id, language, blocks: blocksOf(model, language) };
    return cache;
  }

  /** 将图表标记绘制到模型。 */
  async function paint() {
    const model = editor.getModel();
    if (!model) return;
    const current = await read(model);
    if (!current || disposed || cache !== current) return;
    const { blocks, language } = current;
    const changed = blocks.filter(block => !previous.has(block.text));
    if (changed.length) await language.prepareMermaid(changed.map(block => block.text));
    if (disposed || cache !== current || editor.getModel() !== model || current.version !== model.getVersionId()) return;
    const next = new Map();
    const decorations = [];
    for (const block of blocks) {
      const spans = previous.get(block.text) ?? next.get(block.text) ?? language.highlightMermaid(block.text);
      next.set(block.text, spans);
      for (const { from, to, kind } of spans) {
        decorations.push({
          range: range(model, block.start + from, block.start + to),
          options: { inlineClassName: tokenClass(kind) },
        });
      }
    }
    previous = next;
    marks.set(decorations);
  }

  /** 清除上一次图表装饰。 */
  const reset = () => {
    clearTimeout(timer);
    cache = undefined;
    previous.clear();
    marks.clear();
    void paint();
  };
  const listeners = [
    editor.onDidChangeModel(reset),
    editor.onDidChangeModelLanguage(reset),
    editor.onDidChangeModelContent(() => {
      clearTimeout(timer);
      timer = setTimeout(paint, 65);
    }),
  ];
  if (!readOnly) {
    const { CompletionItemKind, CompletionItemInsertTextRule } = monaco.languages;
    listeners.push(monaco.languages.registerCompletionItemProvider(['markdown', 'mermaid'], {
      triggerCharacters: [' ', ':', '-', '=', '.', '&', '@', '{', ',', '>', '(', '[', '|', '"'],
      /** 提供当前位置可用的图表补全。 */
      async provideCompletionItems(model, position, _context, cancellation) {
        if (!useLspStore.getState().enabled || editor.getModel() !== model) return;
        const current = await read(model);
        if (!current || disposed || cancellation.isCancellationRequested) return;
        const offset = model.getOffsetAt(position);
        const block = current.blocks.find(({ start, text }) => start <= offset && offset <= start + text.length);
        if (!block) return;
        const { language } = current;
        await language.prepareMermaid([block.text]);
        if (disposed || editor.getModel() !== model || model.getVersionId() !== current.version ||
          cancellation.isCancellationRequested || !useLspStore.getState().enabled) return;
        const { items } = language.completeMermaid(block.text, offset - block.start);
        return {
          suggestions: items.map((item, i) => ({
            label: item.label,
            detail: item.detail,
            documentation: item.documentation ? { value: item.documentation } : undefined,
            kind: CompletionItemKind[completionTypes[item.kind]] ?? CompletionItemKind.Text,
            sortText: String(i).padStart(5, '0'),
            insertText: item.insertText,
            insertTextRules: item.kind === 'snippet' || item.snippet ? CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range: range(model, block.start + item.from, block.start + item.to),
          })),
        };
      },
    }));
  }
  void paint();
  return () => {
    disposed = true;
    clearTimeout(timer);
    for (const listener of listeners) listener.dispose();
    marks.clear();
  };
}
