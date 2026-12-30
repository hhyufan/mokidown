import { createRoot } from 'react-dom/client';
import useNotificationStore from '@store/useNotificationStore';
import Prism from '@utils/prismLanguages';
import { getLangDisplay } from '@utils/codeLanguageLabel';
import i18n from '@/i18n';
import MermaidRenderer from './MermaidRenderer';

/**
 * 在只读模式下增强代码块显示效果。
 *
 * 负责补充 Prism 高亮、Mermaid 渲染、语言标签与复制交互。
 *
 * @param {Element | null} container 代码块所在容器。
 * @param {{mermaidRoots: Map<Element, any>}} options 增强配置。
 * @returns {void}
 */
export function enhanceCodeBlocks(container, { mermaidRoots }) {
  if (!container) return;
  const notify = useNotificationStore.getState().notify;
  const seenMermaid = new Set();

  container.querySelectorAll('pre').forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code) return;

    const rawLang = (
      pre.dataset.language ||
      [...code.classList].find((item) => item.startsWith('language-'))?.replace('language-', '') ||
      ''
    )
      .toLowerCase()
      .replace(/^c#$/, 'csharp');

    if (rawLang) {
      pre.classList.add(`language-${rawLang}`);
      code.classList.add(`language-${rawLang}`);
    }

    if (rawLang === 'mermaid') {
      let target = pre.nextElementSibling;
      if (!target || !target.classList.contains('md-preview__milkdown-mermaid')) {
        target = document.createElement('div');
        target.className = 'md-preview__milkdown-mermaid';
        pre.after(target);
      }
      pre.style.display = 'none';
      let root = mermaidRoots.get(target);
      if (!root) {
        root = createRoot(target);
        mermaidRoots.set(target, root);
      }
      root.render(<MermaidRenderer code={code.textContent || ''} />);
      seenMermaid.add(target);
      return;
    }

    if (pre.style.display === 'none') pre.style.display = '';
    if (rawLang && rawLang !== 'mermaid' && !code.querySelector(':scope > .token')) {
      try {
        Prism.highlightElement(code);
      } catch (_) {
        // 语言声明格式异常或暂不支持时，不应影响整个编辑器继续工作。
      }
    }

    if (!rawLang || pre.querySelector(':scope > .lang-tag')) return;
    const tag = document.createElement('button');
    tag.type = 'button';
    tag.className = 'lang-tag';
    tag.textContent = getLangDisplay(rawLang);
    tag.dataset.mokiTooltip = i18n.t('editor.copyCode');
    tag.addEventListener('click', () => {
      navigator.clipboard
        .writeText(code.textContent || '')
        .then(() => {
          notify('success', i18n.t('preview.copiedToClipboard'), '', 2500);
        })
        .catch(() => {
          notify('error', i18n.t('preview.copyFailed'), '', 2500);
        });
    });
    pre.appendChild(tag);
  });

  mermaidRoots.forEach((root, node) => {
    if (seenMermaid.has(node)) return;
    root.unmount();
    mermaidRoots.delete(node);
    node.remove();
  });
}
