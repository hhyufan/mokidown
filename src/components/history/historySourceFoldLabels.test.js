import { expect, it } from 'vitest';
import i18n from '@/i18n';
import { mountHistorySourceFoldLabels } from './historySourceFoldLabels';

it.each([
  ['17 个隐藏的行', '1 个隐藏的行', '折叠未更改的区域'],
  ['17 hidden lines', '1 hidden lines', 'Fold Unchanged Region'],
])('本地化 Monaco 原生折叠标签“%s”，保留折叠更新与语言切换', async (initial, next, hint) => {
  const container = document.createElement('div');
  container.innerHTML = `
    <div class="monaco-editor"><div class="overlayWidgets">
      <div class="diff-hidden-lines"><div class="center">
        <div></div><div><span>${initial}</span><a role="button">+</a></div>
      </div></div>
      <div class="diff-hidden-lines-compact"><div class="text">${initial}</div></div>
      <div widgetid="editor.contrib.modesGlyphHoverWidget">
        <div class="hover-row"><div class="hover-contents"><p>${hint}</p></div></div>
        <div class="hover-row"><div class="hover-contents"><p>Other message</p></div></div>
      </div>
    </div></div>`;
  let lng = 'zh';
  const labels = mountHistorySourceFoldLabels(container, (key, options) =>
    i18n.t(key, { ...options, lng }),
  );
  const full = container.querySelector('.center span');
  const compact = container.querySelector('.text');
  const [foldHint, other] = container.querySelectorAll('.hover-row');
  try {
    expect(full).toHaveTextContent('已隐藏 17 行');
    expect(compact).toHaveTextContent('已隐藏 17 行');
    expect(foldHint).toHaveAttribute('data-history-native-fold-tooltip');
    expect(other).not.toHaveAttribute('data-history-native-fold-tooltip');

    compact.textContent = next;
    await Promise.resolve();
    expect(compact).toHaveTextContent('已隐藏 1 行');
    lng = 'en';
    labels.update();
    expect(full.textContent).toBe('17 hidden lines');
    expect(compact.textContent).toBe('1 hidden line');
  } finally {
    labels.dispose();
  }
});
