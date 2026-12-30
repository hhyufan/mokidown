import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import CodeBlockExecution from './CodeBlockExecution';
import { getCodeBlockLanguage } from '@/services/scriptRunner';
import { codeBlockKey } from '@utils/markdownCodeBlocks';
import HtmlCodePreview from './HtmlCodePreview';

/**
 * 为代码块节点挂载执行控件或 HTML 预览，源码始终取自 ProseMirror 文档，避免混入高亮或输出文本。
 * 返回函数会停止观察并卸载各代码块的 React 根节点。
 */
export function attachCodeBlockExecutions({ root, getView, documentId, filePath, fileName }) {
  const mounts = new Map();
  let frame = 0;
  let disposed = false;
  /** 对齐代码块执行状态。 */
  const sync = () => {
    frame = 0;
    if (disposed) return;
    const view = getView();
    if (!view) return;
    const seen = new Set();
    let index = 0;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name !== 'code_block') return;
      const blockIndex = index++;
      const isHtml = /^(html?|xhtml)$/i.test(node.attrs.language || '');
      const language = isHtml ? 'html' : getCodeBlockLanguage(node.attrs.language);
      const host = view.nodeDOM(pos);
      if (!language || !(host instanceof HTMLElement) || !root.contains(host)) return false;
      seen.add(host);
      let mount = mounts.get(host);
      if (!mount) {
        const element = document.createElement('div');
        element.className = 'md-code-execution-mount';
        element.contentEditable = 'false';
        host.appendChild(element);
        mount = { element, react: createRoot(element), source: null };
        mounts.set(host, mount);
      }
      // Milkdown 虚拟化屏幕外的代码编辑器时会替换子节点，需重新附上控件。
      if (!host.contains(mount.element)) host.appendChild(mount.element);
      const source = node.textContent;
      const blockKey = codeBlockKey(documentId, blockIndex);
      if (mount.source !== source || mount.language !== language || mount.key !== blockKey) {
        Object.assign(mount, { source, language, key: blockKey });
        mount.react.render(isHtml ? createElement(HtmlCodePreview, { source, filePath })
          : createElement(CodeBlockExecution, { blockKey, language, source, filePath, fileName }));
      }
      return false;
    });
    for (const [host, mount] of mounts) {
      if (seen.has(host)) continue;
      mount.react.unmount(); mount.element.remove(); mounts.delete(host);
    }
  };
  /** 将连续运行状态更新合并。 */
  const schedule = () => { if (!disposed && !frame) frame = requestAnimationFrame(sync); };
  const observer = new MutationObserver((records) => {
    if (records.some((record) => !record.target.parentElement?.closest('.md-code-execution-mount') &&
      !record.target.closest?.('.md-code-execution-mount'))) schedule();
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-language'] });
  schedule();
  return () => {
    disposed = true; observer.disconnect(); cancelAnimationFrame(frame);
    for (const mount of mounts.values()) {
      // 父组件可能正在提交更新，等本轮提交结束再卸载嵌套的 React 根节点。
      queueMicrotask(() => { mount.react.unmount(); mount.element.remove(); });
    }
    mounts.clear();
  };
}
