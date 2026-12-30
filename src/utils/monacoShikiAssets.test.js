// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createHighlighter } from 'shiki';

// 使用仓库锁定的真实 TextMate 语法。用轻量的宿主模拟隔离浏览器 IPC。
vi.mock('@utils/tauriInvoke', () => ({ invoke: vi.fn() }));

let resources;
afterEach(() => {
  resources?.highlighter.dispose();
  vi.resetModules();
});

it('只为 Markdown 加载基础语法，补齐围栏后与完整加载的配色一致', async () => {
  const { prepareMonacoHighlighting } = await import('./monacoShikiAssets');
  resources = await prepareMonacoHighlighting('markdown');
  const { loaded, highlighter, loadMarkdownFences } = resources;
  expect(loaded.has('cpp')).toBe(false);
  expect(loaded.has('ruby')).toBe(false);
  expect(loaded.has('typescript')).toBe(false);
  expect(loaded.has('yaml')).toBe(true);
  expect(loaded.has('javascript')).toBe(true);
  const fence = '```';
  const source = [
    '---',
    'theme: dark',
    '---',
    '# Example',
    '',
    fence + 'js',
    'const value = true;',
    fence,
    '',
    '~~~C++ {title="main.cpp"}',
    'int value = 42;',
    '~~~',
    '',
    '> ' + fence + 'Ts',
    '> const x: number = 1;',
    '> ' + fence,
    '',
    fence + 'cs',
    'public class File {}',
    fence,
    '',
    fence + 'py3',
    'def greeting(): pass',
    fence,
  ].join('\n');
  const theme = { lang: 'markdown', theme: 'one-light' };
  const before = highlighter.codeToTokens(source, theme).tokens;
  await loadMarkdownFences(source);
  const reference = await createHighlighter({
    themes: ['one-light'],
    langs: [
      'markdown',
      'html',
      'json',
      'yaml',
      'javascript',
      'cpp',
      'csharp',
      'python',
      'typescript',
    ],
  });
  try {
    /** 收集浅色主题令牌的颜色结果。 */
    const colors = (rows) =>
      rows.map((line) => line.map(({ content, color, fontStyle }) => [content, color, fontStyle]));
    const after = colors(highlighter.codeToTokens(source, theme).tokens);
    expect(after).not.toEqual(colors(before));
    expect(after).toEqual(colors(reference.codeToTokens(source, theme).tokens));
  } finally {
    reference.dispose();
  }
  expect(loaded.has('ruby')).toBe(false);
  expect(loaded.has('swift')).toBe(false);
});

it('共享加载、识别别名且只允许内置的围栏语言，失败后下次可重试', async () => {
  const { prepareMonacoHighlighting } = await import('./monacoShikiAssets');
  resources = await prepareMonacoHighlighting('markdown');
  const { highlighter, loaded, loadMarkdownFences } = resources;
  const loader = vi.spyOn(highlighter, 'loadLanguage');
  await loadMarkdownFences(
    '~~~unknown\n~~~constructor\n~~~__proto__\n~~~../../foo\n~~~\n' + '~'.repeat(30000),
  );
  expect(loader).not.toHaveBeenCalled();
  loader.mockRejectedValueOnce(new Error('offline'));
  await expect(loadMarkdownFences('~~~CXX')).rejects.toThrow('offline');
  await Promise.all([
    loadMarkdownFences('~~~C++'),
    loadMarkdownFences('~~~cpp'),
    loadMarkdownFences('~~~cxx'),
  ]);
  expect(loaded.has('cpp')).toBe(true);
  expect(loader).toHaveBeenCalledTimes(2);
});

it('先打开其他语言再导出代码和 Markdown 时仍有语法色', async () => {
  const { prepareMonacoHighlighting } = await import('./monacoShikiAssets');
  const { tokenizeSnapshotCode } = await import('./snapshotExport');
  resources = await prepareMonacoHighlighting('javascript');
  const python = 'def greet(name):';
  /** 收集另一组主题或语言对应的令牌颜色。 */
  const colors = (row) => new Set(row.map((token) => token.color)).size;
  const code = await tokenizeSnapshotCode(python, 'py', false);
  expect(colors(code[0])).toBeGreaterThan(1);
  const md = await tokenizeSnapshotCode('~~~rs\nfn main() {}\n~~~', 'md', true);
  expect(colors(md[1])).toBeGreaterThan(1);
  const unknown = await tokenizeSnapshotCode('hello', 'unknown', false);
  expect(unknown[0][0].content).toBe('hello');
});

it.each([true, false])('导出相反主题或分词失败后不改变 Monaco 颜色 (dark=%s)', async (dark) => {
  const { prepareMonacoHighlighting } = await import('./monacoShikiAssets');
  const { tokenizeSnapshotCode } = await import('./snapshotExport');
  resources = await prepareMonacoHighlighting('javascript');
  const { highlighter, adapter } = resources;
  let provider;
  const monaco = {
    editor: { defineTheme: vi.fn(), create: vi.fn(), setTheme: vi.fn() },
    languages: {
      /** 提供测试环境中编辑器已注册的语言。 */
      getLanguages: () => [{ id: 'javascript' }],
      /** 捕获为测试语言注册的分词提供者。 */
      setTokensProvider(_id, value) {
        provider = value;
      },
    },
  };
  adapter.shikiToMonaco(highlighter, monaco);
  monaco.editor.setTheme(dark ? 'one-dark-pro' : 'one-light');
  const source = 'const name = "Moki"; // hello';
  /** 对给定内容运行已注册的分词器。 */
  const tokens = () => provider.tokenize(source, provider.getInitialState()).tokens;
  const before = tokens();
  expect(before.length).toBeGreaterThan(3);
  const output = await tokenizeSnapshotCode('~~~py\nprint("hi")\n~~~', 'markdown', !dark);
  expect(output[1].length).toBeGreaterThan(1);
  expect(tokens()).toEqual(before);
  const other = dark ? 'one-light' : 'one-dark-pro';
  expect(() =>
    highlighter.codeToTokens(source, { lang: 'missing-language', theme: other }),
  ).toThrow(/missing-language/);
  expect(tokens()).toEqual(before);
});
