import { $nodeSchema, $view } from '@milkdown/kit/utils';
import { closeHistory } from '@milkdown/kit/prose/history';
import i18n from '@/i18n';
import { matchesHotkey } from '@hooks/useHotkeys';
import { moveOutsideBlock } from './milkdownEditingFlow';
import { highlightSuggestion } from './inlineCodeHighlight';
import { deferMilkdownLayout } from './milkdownPointer';
import './milkdown-html.scss';

/** 为 HTML 块预览移除脚本、嵌入元素、内联事件和 javascript: 属性值，保留文档中的原始源码。 */
export function sanitizeMilkdownHtml(value) {
  const template = document.createElement('template');
  template.innerHTML = value;
  template.content.querySelectorAll('script, iframe, object, embed, link, meta').forEach((node) => node.remove());
  template.content.querySelectorAll('*').forEach((node) => {
    [...node.attributes].forEach((attr) => {
      if (attr.name.toLowerCase().startsWith('on') || attr.value.trim().toLowerCase().startsWith('javascript:')) node.removeAttribute(attr.name);
    });
  });
  return template.innerHTML;
}

export const htmlBlockSchema = $nodeSchema('html_block', () => ({
  group: 'block',
  atom: true,
  isolating: true,
  defining: true,
  attrs: { value: { default: '' } },
  parseDOM: [
    {
      tag: 'div[data-type="html_block"]',
      /** 提取 HTML 源码属性。 */
      getAttrs: (dom) => ({ value: dom.dataset.value || '' }),
    },
  ],
  /** 输出 HTML 块占位容器。 */
  toDOM: (node) => [
    'div',
    {
      'data-type': 'html_block',
      'data-value': node.attrs.value,
      class: 'md-preview__html-block',
      contenteditable: 'false',
    },
    node.attrs.value,
  ],
  parseMarkdown: {
    /** 匹配 Markdown 中的 HTML。 */
    match: (node) => node.type === 'mokiHtmlBlock',
    /** 将原始标记写入节点。 */
    runner: (state, node, type) => state.addNode(type, { value: node.value }),
  },
  toMarkdown: {
    /** 识别编辑器内的 HTML 节点。 */
    match: (node) => node.type.name === 'html_block',
    /** 还原 HTML 源码。 */
    runner: (state, node) => state.addNode('html', undefined, node.attrs.value),
  },
}));

export const htmlBlockView = $view(htmlBlockSchema.node, () => (initialNode, view, getPos) => {
  let node = initialNode;
  let editing = false;
  let firstInput = false;
  const dom = document.createElement('div');
  dom.className = 'md-preview__html-block'; dom.dataset.type = 'html_block'; dom.contentEditable = 'false';
  const preview = document.createElement('div'); preview.className = 'md-preview__html md-preview__html-block-preview';
  preview.tabIndex = -1;
  const button = document.createElement('button'); button.type = 'button'; button.className = 'md-preview__html-edit';
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-13 13H3v-5Z"/><path d="m14 5 5 5"/></svg>';
  button.setAttribute('aria-label', i18n.t('editor.editHtml')); button.dataset.mokiTooltip = i18n.t('editor.editHtml'); button.hidden = !view.editable;
  const input = document.createElement('textarea'); input.className = 'md-preview__html-input'; input.setAttribute('aria-label', i18n.t('editor.htmlContent')); input.hidden = true;
  input.spellcheck = false;
  const source = document.createElement('div');
  source.className = 'md-preview__html-source';
  const mirror = document.createElement('div');
  mirror.className = 'md-preview__html-highlight';
  mirror.setAttribute('aria-hidden', 'true');
  mirror.inert = true;
  source.append(mirror, input);
  const panel = document.createElement('div'); panel.className = 'md-preview__html-panel'; panel.hidden = true;
  const toolbar = document.createElement('div'); toolbar.className = 'md-preview__html-toolbar';
  const label = document.createElement('span'); label.textContent = 'HTML';
  const done = document.createElement('button'); done.type = 'button'; done.className = 'md-preview__html-done md-preview__icon-action';
  done.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
  done.setAttribute('aria-label', i18n.t('editor.finishHtml'));
  done.dataset.mokiTooltip = i18n.t('editor.finishHtml');
  toolbar.append(label, done); panel.append(toolbar, source); dom.append(preview, button, panel);
  /** 绘制受控的 HTML 预览。 */
  const render = () => {
    dom.dataset.value = node.attrs.value;
    preview.innerHTML = sanitizeMilkdownHtml(node.attrs.value);
    preview.dataset.empty = String(!preview.textContent.trim() && !preview.querySelector('img, video, audio, svg, hr, table'));
    if (input.value !== node.attrs.value) input.value = node.attrs.value;
  };
  /** 手动缩小输入框或移动光标时，让底层高亮与原生选区保持同步。 */
  const syncScroll = () => {
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  };
  /** 仅在源码面板打开时按文本节点着色，输入、选区和撤销始终由原生输入框处理。 */
  const refreshSource = () => {
    if (!CSS.supports('field-sizing', 'content')) {
      input.style.height = 'auto';
      input.style.height = `${Math.max(120, input.scrollHeight)}px`;
    }
    if (mirror.hidden) return;
    void highlightSuggestion(mirror, input.value, { language: 'html' });
    syncScroll();
  };
  /** 转入源码编辑态。 */
  const edit = () => {
    if (!view.editable) return;
    firstInput = true;
    editing = true; preview.hidden = true; panel.hidden = false; input.hidden = false; button.hidden = true;
    mirror.hidden = false;
    input.focus(); refreshSource();
  };
  /** 结束编辑并恢复预览。 */
  const finish = () => {
    if (!editing) return;
    editing = false; render(); input.hidden = true; panel.hidden = true; preview.hidden = false; button.hidden = !view.editable;
    mirror.replaceChildren();
  };
  /** 主动结束编辑时移到相邻正文，避免下一次输入替换整块 HTML 或改写标题。 */
  const exit = (direction) => {
    finish();
    const pos = getPos();
    if (typeof pos === 'number') moveOutsideBlock(view, { node, pos }, direction, { proseOnly: true });
  };
  button.addEventListener('click', edit);
  input.addEventListener('scroll', syncScroll);
  // 输入法组词时交还原生文字与下划线，确认后再用最新源码重绘。
  input.addEventListener('compositionstart', () => { mirror.hidden = true; });
  input.addEventListener('compositionend', () => {
    if (!editing) return;
    mirror.hidden = false;
    refreshSource();
  });
  input.addEventListener('input', () => {
    const pos = getPos();
    if (typeof pos !== 'number' || input.value === node.attrs.value) return;
    const tr = view.state.tr.setNodeMarkup(pos, undefined, { value: input.value });
    // 即使连续两次编辑间隔很短，也能撤销到上一次完成时的源码。
    if (firstInput) closeHistory(tr);
    firstInput = false;
    view.dispatch(tr);
  });
  done.addEventListener('click', () => exit(1));
  /** 原生点击发生之前不要恢复图片预览，切回原面板时撤销此次收起。 */
  const finishOutside = () => {
    if (dom.isConnected && !panel.contains(dom.ownerDocument.activeElement)) finish();
  };
  panel.addEventListener('focusout', (event) => {
    if (editing && !panel.contains(event.relatedTarget) &&
        !deferMilkdownLayout(view.dom, finishOutside)) finish();
  });
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    const shortcut = matchesHotkey(event, 'markdownExitBlock', 'markdownExitBlockAbove');
    if (event.key === 'Escape' || shortcut) {
      event.preventDefault();
      event.stopPropagation();
      exit(shortcut === 'markdownExitBlockAbove' ? -1 : 1);
    }
  });
  render();
  return {
    dom,
    /** 节点更新后重绘内容。 */
    update(nextNode) {
      if (nextNode.type !== node.type) return false;
      const changed = nextNode.attrs.value !== node.attrs.value; node = nextNode;
      if (changed) {
        if (editing) {
          dom.dataset.value = node.attrs.value;
          if (input.value !== node.attrs.value) input.value = node.attrs.value;
          refreshSource();
        } else render();
      }
      return true;
    },
    /** 隔离内嵌控件事件。 */
    stopEvent: (event) =>
      panel.contains(event.target) || button.contains(event.target) || preview.contains(event.target),
    /** 忽略预览内部结构变化。 */
    ignoreMutation: () => true,
  };
});
