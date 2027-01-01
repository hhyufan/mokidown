/** 在独立进程中用编辑器的语言服务与绘图引擎编译离线海报，避免安装时加载整个 Monaco 和 Mermaid。 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM();
for (const name of [
  'DOMParser',
  'XMLSerializer',
  'Element',
  'SVGElement',
  'HTMLElement',
  'document',
  'window',
  'Node',
]) {
  globalThis[name] = window[name];
}
const root = process.cwd();
const vite = await createServer({
  root,
  configFile: false,
  logLevel: 'silent',
  resolve: { alias: { '@utils': root + '/src/utils', '@': root + '/src' } },
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});

/** 编辑器按光标前后的完整源码为建议着色。提前编译同一组词法区间，采纳时只需移除幽灵样式。 */
async function completionExample(vite) {
  const { suggestionTokens } = await vite.ssrLoadModule(
    '/src/components/editor/inlineCodeHighlight.js',
  );
  const before = ['export function total(items: number[]) {', '  let sum = 0;'];
  const suggestion = ['  for (const item of items) {', '    sum += item;', '  }'];
  const after = ['  return sum;', '}'];
  const source = [...before, ...suggestion, ...after].join('\n');
  const tokens = await suggestionTokens(source, { language: 'typescript' });
  if (!tokens.length) throw new Error('Missing TypeScript grammar for the completion poster');
  let start = 0;
  /** 按行保存文本和主题色，让缩进、运算符与正文使用同一套高亮。 */
  function line(text) {
    const end = start + text.length;
    const spans = tokens
      .filter((t) => t.from >= start && t.from < end)
      .map(({ from, to, light, dark }) => ({ text: source.slice(from, to), light, dark }));
    if (spans.map((span) => span.text).join('') !== text)
      throw new Error('Incomplete highlight for ' + text);
    start = end + 1;
    return spans;
  }
  return { before: before.map(line), suggestion: suggestion.map(line), after: after.map(line) };
}

try {
  const { prepareMermaid, highlightMermaid } = await vite.ssrLoadModule(
    '/src/services/mermaidLanguage/index.js',
  );
  const { renderMermaid } = await vite.ssrLoadModule('/src/utils/renderMermaid.js');
  const { prepareMonacoHighlighting, LIGHT_THEME_NAME, DARK_THEME_NAME } = await vite.ssrLoadModule(
    '/src/utils/monacoShikiAssets.js',
  );
  const { highlighter } = await prepareMonacoHighlighting('markdown');
  const frames = {};
  const fence = '```';

  for (const locale of ['zh', 'en']) {
    const labels = JSON.parse(await readFile('installer/src/posters.' + locale + '.json', 'utf8'));
    const initial = 'flowchart TD\n  A[' + labels.draft + '] --> B[' + labels.review + ']';
    const sources = [
      initial,
      ...[labels.publish, labels.archive].map((end) => initial + '\n  B --> C[' + end + ']'),
    ];
    await prepareMermaid(sources);
    frames[locale] = [];
    for (const source of sources) {
      const markdown = fence + 'mermaid\n' + source + '\n' + fence;
      const theme = {};
      for (const [mode, name] of [
        ['light', LIGHT_THEME_NAME],
        ['dark', DARK_THEME_NAME],
      ]) {
        const { svg, engine } = await renderMermaid(source, { isDark: mode === 'dark' });
        if (engine !== 'agentic') throw new Error('Expected Moki drawing style for ' + source);
        const { tokens } = highlighter.codeToTokens(markdown, { lang: 'markdown', theme: name });
        theme[mode] = { svg, fence: tokens[0][0].color, foreground: tokens[1][0].color };
      }
      frames[locale].push({ source, tokens: highlightMermaid(source), theme });
    }
  }
  const completion = await completionExample(vite);
  process.stdout.write(JSON.stringify({ diagrams: frames, completion }));
} finally {
  await vite.close();
  window.close();
}
