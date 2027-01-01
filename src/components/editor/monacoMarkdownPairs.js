import useConfigStore from '@store/useConfigStore';
import { usesMarkdownHtmlService } from '@/services/monacoLsp';
import { isImeComposing } from '@utils/keyboard';
import { activeMarkdownPairs, inMarkdownCodeSpan, markdownAsteriskEdit, markdownBacktickEdit, markdownPairDeletion, markdownPairEnabled, matchingMarkdownBracket } from '@utils/markdownPairs';
import { completedFenceLanguage, readMarkdownFence } from '@utils/markdownCodeFence';

/** 只检查目标行之前的围栏，闭合标记须与开始标记同类且长度足够。 */
function insideFence(model, lineNumber) {
  let open = '';
  for (let line = 1; line < lineNumber; line++) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(model.getLineContent(line));
    if (!match) continue;
    const [, fence, rest] = match;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = '';
  }
  return Boolean(open);
}

/**
 * 按模型语言配置自动配对，为可写 Markdown 的单光标输入处理配对、删除和围栏补全。
 * 输入法组字时暂停补全，提交后再刷新语言菜单。解绑时一并还原为菜单预留的底部空间。
 */
export function bindMonacoMarkdownPairs(monaco, editor, showCodeLanguageMenu) {
  /** 确认活动模型使用 Markdown。 */
  const isMarkdown = () => editor.getModel()?.getLanguageId() === 'markdown';
  let composing = false, disposed = false, popupQueued = false;
  let popupKey = '', fenceContext;
  let originalPadding;
  /** 还原补全菜单占用的空间。 */
  const releaseRoom = () => {
    if (!originalPadding) return;
    const padding = originalPadding;
    originalPadding = undefined;
    editor.updateOptions({ padding });
  };
  /** 为围栏候选列表预留空间。 */
  const makeRoom = (distance) => {
    const scrollTop = editor.getScrollTop();
    const available = Math.max(0, editor.getScrollHeight() - editor.getLayoutInfo().height - scrollTop);
    if (distance > available) {
      const padding = editor.getOption(monaco.editor.EditorOption.padding);
      originalPadding ??= padding;
      editor.updateOptions({ padding: { ...padding, bottom: padding.bottom + Math.ceil(distance - available) } });
    }
    editor.setScrollTop(scrollTop + distance, monaco.editor.ScrollType.Immediate);
  };
  /** 随编辑器偏好更新配对选项。 */
  const updateOptions = () => {
    popupKey = '';
    fenceContext = null;
    showCodeLanguageMenu(null);
    // 整段 SVG 可能一次替换选区，仅允许引号包裹选区。
    const svg = /\.svg$/i.test(editor.getModel()?.uri?.path || '');
    editor.updateOptions({
      autoClosingBrackets: isMarkdown() || svg ? 'never' : 'languageDefined',
      autoSurround: svg ? 'quotes' : 'languageDefined',
      autoClosingDelete: isMarkdown() ? 'never' : 'auto',
    });
  };
  updateOptions();

  // 同一行内连续输入复用围栏状态。切换模型、整篇重置或修改更早的行时重新计算。
  /** 判断输入位置是否在代码区域。 */
  const inCode = (model, lineNumber) => {
    if (fenceContext?.model !== model || fenceContext.lineNumber !== lineNumber) {
      fenceContext = { model, lineNumber, inside: insideFence(model, lineNumber) };
    }
    return fenceContext.inside;
  };
  /** 读取当前插入位置。 */
  const cursor = () => {
    if (!isMarkdown() || composing || editor.getOption(monaco.editor.EditorOption.readOnly)) return null;
    const selections = editor.getSelections();
    if (selections?.length !== 1 || !selections[0].isEmpty()) return null;
    const { lineNumber, column } = editor.getPosition();
    const model = editor.getModel();
    return { model, lineNumber, column, line: model.getLineContent(lineNumber) };
  };
  /** 识别等待选择语言的围栏。 */
  const pendingFence = (position) => {
    if (!position || position.column !== position.line.length + 1
      || !markdownPairEnabled(activeMarkdownPairs(useConfigStore.getState()), '`')) return null;
    const pending = readMarkdownFence(position.line);
    return pending && !inCode(position.model, position.lineNumber) ? pending : null;
  };
  /** 将配对编辑提交到模型。 */
  const apply = (edits, lineNumber, column) => {
    editor.pushUndoStop();
    editor.executeEdits('markdown-smart-pairs', edits, [new monaco.Selection(lineNumber, column, lineNumber, column)]);
    editor.pushUndoStop();
  };
  /** 补齐代码围栏并应用语言。 */
  const commitFence = (position, { indent, fence }, language) => {
    const { lineNumber, column, model } = position;
    const text = [`${indent}${fence}${language}`, indent, `${indent}${fence}`].join(model.getEOL());
    apply([{ range: new monaco.Range(lineNumber, 1, lineNumber, column), text }], lineNumber + 1, indent.length + 1);
  };
  /** 让弹出列表跟随围栏状态。 */
  const syncPopup = () => {
    popupQueued = false;
    if (disposed) return;
    const position = cursor();
    const pending = pendingFence(position);
    const nextKey = pending ? `${position.lineNumber}:${position.line}` : '';
    if (nextKey === popupKey) return;
    popupKey = nextKey;
    if (!pending || !editor.hasTextFocus()) { showCodeLanguageMenu(null); return; }
    const { model, lineNumber, column } = position;
    /** 校验当前补全会话。 */
    const current = () => {
      if (disposed) return false;
      const now = cursor();
      return now?.model === model && now.lineNumber === lineNumber && now.column === column && now.line === position.line && pendingFence(now);
    };
    showCodeLanguageMenu({
      query: pending.language,
      scroller: editor.getDomNode(),
      makeRoom,
      releaseRoom,
      /** 判断点击目标是否在候选菜单内。 */
      containsTarget: (target) => editor.getDomNode()?.contains(target),
      onScroll: editor.onDidScrollChange,
      /** 计算菜单锚点。 */
      getAnchor: () => {
        if (!current()) return null;
        const start = editor.getScrolledVisiblePosition({ lineNumber, column: pending.indent.length + 1 });
        const point = editor.getScrolledVisiblePosition({ lineNumber, column });
        const box = editor.getDomNode()?.getBoundingClientRect();
        if (!start || !point || !box || point.top + point.height <= 0 || point.top >= box.height) return null;
        const top = box.top + point.top;
        return { left: box.left + start.left, top, bottom: top + point.height };
      },
      /** 确认代码语言。 */
      select: (language) => { if (current()) commitFence(position, pending, language); },
      /** 撤销自动补齐。 */
      undo: () => { if (current()) editor.trigger('markdown-smart-pairs', 'undo', null); },
      /** 恢复源码焦点。 */
      focus: () => { if (!disposed && editor.getModel() === model) editor.focus(); },
    });
  };
  /** 延迟更新语言候选。 */
  const schedulePopup = () => {
    if (popupQueued) return;
    popupQueued = true;
    queueMicrotask(syncPopup);
  };
  const disposables = [
    editor.onDidDispose(() => { disposed = true; originalPadding = undefined; }),
    editor.onDidChangeModel(updateOptions), editor.onDidChangeModelLanguage(updateOptions),
    editor.onDidChangeCursorPosition(schedulePopup),
    editor.onDidChangeModelContent((event) => {
      if (event.isFlush || event.changes.some(({ range }) => range.startLineNumber < fenceContext?.lineNumber)) fenceContext = null;
      schedulePopup();
    }),
    editor.onDidCompositionStart(() => { composing = true; }),
    editor.onDidCompositionEnd(() => { composing = false; schedulePopup(); }),
    editor.onKeyDown((event) => {
      const key = event.browserEvent;
      if (isImeComposing(key) || key.ctrlKey || key.metaKey || key.altKey) return;
      const position = cursor();
      if (!position) return;
      const preference = activeMarkdownPairs(useConfigStore.getState());
      const { model, lineNumber, column, line } = position;
      const offset = column - 1;
      /** 停止补全并释放菜单。 */
      const stop = () => { event.preventDefault(); event.stopPropagation(); };
      /** 构造配对符号的编辑范围。 */
      const range = (from, to) => new monaco.Range(lineNumber, from + 1, lineNumber, to + 1);
      /** 执行一次可撤销的配对操作。 */
      const edit = (edits, cursorColumn) => {
        stop();
        apply(edits, lineNumber, cursorColumn);
      };
      const enter = key.key === 'Enter' && !key.shiftKey;
      if (enter || /^[\w+.#-]$/.test(key.key)) {
        const pending = pendingFence(position);
        if (pending) {
          const next = enter ? pending : readMarkdownFence(line + key.key);
          const language = enter ? pending.language : next && completedFenceLanguage(next.language);
          if (language != null) {
            stop();
            commitFence(position, pending, language);
            return;
          }
        }
      }
      if (key.key === '`' && markdownPairEnabled(preference, '`')) {
        const action = markdownBacktickEdit(line, offset);
        if (action && !inCode(model, lineNumber)) {
          if (action.kind === 'skip') { stop(); editor.setPosition({ lineNumber, column: column + 1 }); }
          else edit([{ range: range(offset, offset), text: '`' }], column + (action.kind === 'fence' ? 2 : 0));
          return;
        }
      }
      if (key.key === '*' && markdownPairEnabled(preference, '*')) {
        const asterisk = markdownAsteriskEdit(line, offset);
        if (asterisk && !inCode(model, lineNumber) && !inMarkdownCodeSpan(line, offset)) {
          if (asterisk.text) edit([{ range: range(offset, offset), text: asterisk.text }], column + asterisk.advance);
          else { stop(); editor.setPosition({ lineNumber, column: column + asterisk.advance }); }
          return;
        }
      }
      if (!key.shiftKey && (key.key === 'Backspace' || key.key === 'Delete')) {
        const target = line[key.key === 'Backspace' ? offset - 1 : offset] || '';
        if (!markdownPairEnabled(preference, target)) return;
        const markup = /[*_~`]/.test(target);
        const pair = markdownPairDeletion(line, offset, key.key);
        if (pair && (!markup || !inCode(model, lineNumber))) {
          const removedBefore = pair.reduce((total, part) => total + Math.max(0, Math.min(part.to, offset) - part.from), 0);
          edit(pair.map((part) => ({ range: range(part.from, part.to), text: '' })), column - removedBefore);
        }
        return;
      }
      if (!markdownPairEnabled(preference, key.key)) return;
      const bracket = matchingMarkdownBracket(line, offset, key.key);
      if (!bracket) return;
      if (bracket.text) {
        edit([{ range: range(offset, offset), text: bracket.text }], column + bracket.advance);
        // executeEdits 不发出 Monaco 的 onDidType，补齐尖括号后需主动唤起标签候选。
        if (key.key === '<' && editor.getOption(monaco.editor.EditorOption.suggestOnTriggerCharacters)
          && usesMarkdownHtmlService(model, editor.getPosition())) {
          editor.trigger('markdown-smart-pairs', 'editor.action.triggerSuggest', { auto: true });
        }
      } else { stop(); editor.setPosition({ lineNumber, column: column + bracket.advance }); }
    }),
  ];
  return () => {
    disposed = true;
    disposables.forEach((item) => item.dispose());
    releaseRoom();
    showCodeLanguageMenu(null);
  };
}
