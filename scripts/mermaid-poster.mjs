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
  process.stdout.write(JSON.stringify(frames));
} finally {
  await vite.close();
  window.close();
}
