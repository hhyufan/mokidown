import {
  DARK_THEME_NAME,
  LIGHT_THEME_NAME,
  prepareMonacoHighlighting,
} from '@utils/monacoShikiAssets';
import { loadMermaidLanguage, tokenClass } from '@/services/mermaidLanguage/editor';

/** 在光标两侧的真实词法环境中分词，只返回落在待插入文本内的区间。 */
export async function suggestionTokens(text, { language, prefix = '', suffix = '' }) {
  const before = prefix.replace(/\r\n?/g, '\n');
  const source = before + text + suffix.replace(/\r\n?/g, '\n');
  const lang = language?.trim().toLowerCase();
  const spans = [];
  /** 截断跨过光标的标识符或字符串，保留与正文中相同的语义颜色。 */
  function add(from, to, colors) {
    if (from < before.length + text.length && to > before.length)
      spans.push({
        from: Math.max(0, from - before.length),
        to: Math.min(text.length, to - before.length),
        ...colors,
      });
  }
  if (!lang || lang === 'plaintext') return spans;
  if (lang === 'mermaid' || lang === 'mmd') {
    const service = await loadMermaidLanguage();
    await service.prepareMermaid([source]);
    for (const { from, to, kind } of service.highlightMermaid(source))
      add(from, to, { className: tokenClass(kind) });
  } else {
    const assets = await prepareMonacoHighlighting(lang);
    if (!assets.providers.has(lang)) return spans;
    await assets.loadLanguage(lang);
    if (lang === 'markdown') await assets.loadMarkdownFences(source);
    if (!assets.loaded.has(lang)) return spans;
    const { tokens } = assets.highlighter.codeToTokens(source, {
      lang,
      themes: { light: LIGHT_THEME_NAME, dark: DARK_THEME_NAME },
      defaultColor: false,
    });
    for (const line of tokens)
      for (const { offset, content, htmlStyle } of line)
        add(offset, offset + content.length, {
          light: htmlStyle?.['--shiki-light'],
          dark: htmlStyle?.['--shiki-dark'],
        });
  }
  return spans;
}

/** 仅用文本节点绘制高亮，永远不把模型返回的 HTML 当作可执行标记。 */
export function paintTokens(element, text, tokens) {
  const fragment = document.createDocumentFragment();
  let pos = 0;
  for (const { from, to, className, light, dark } of tokens) {
    if (from > pos) fragment.append(text.slice(pos, from));
    const span = document.createElement('span');
    if (className) span.className = className;
    else {
      span.className = 'moki-ai-token';
      span.style.setProperty('--ghost-light', light);
      span.style.setProperty('--ghost-dark', dark);
    }
    span.textContent = text.slice(from, to);
    fragment.append(span);
    pos = to;
  }
  if (pos < text.length) fragment.append(text.slice(pos));
  element.replaceChildren(fragment);
}

/** 异步分词失败时保持原文，候选已销毁则丢弃着色结果。 */
export async function highlightSuggestion(element, text, context) {
  element.textContent = text;
  try {
    const tokens = await suggestionTokens(text, context);
    if (tokens.length && element.isConnected && element.textContent === text)
      paintTokens(element, text, tokens);
  } catch {
    // 未注册的语言也能以纯文本预览并接受。
  }
}
