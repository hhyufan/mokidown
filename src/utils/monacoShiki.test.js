import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shikiToMonaco } from '@shikijs/monaco';

const mock = vi.hoisted(() => ({
  editor: { create: vi.fn(), setTheme: vi.fn(), defineTheme: vi.fn() },
  languages: {
    getLanguages: vi.fn(() => []),
    setTokensProvider: vi.fn(),
    registerTokensProviderFactory: vi.fn(),
  },
  createHighlighter: vi.fn(),
  highlighter: null,
  nativeCreate: null,
  nativeSetTheme: null,
}));
vi.mock('monaco-editor', () => ({ editor: mock.editor, languages: mock.languages }));
vi.mock('shiki', () => ({
  createHighlighter: mock.createHighlighter,
  bundledLanguagesInfo: [
    { id: 'javascript', aliases: ['js'] },
    { id: 'rust', aliases: ['rs'] },
  ],
}));
vi.mock('./mgtreeLanguage', () => ({
  registerMgtreeLanguage: vi.fn(),
  /** 取得树形语言的着色规则以校验主题覆盖。 */
  treeTokenRules: () => [],
}));
// The standalone editor runtime must not pull in the application's store graph.
vi.mock('@store/useLspStore', () => {
  throw new Error('Highlighter imported application stores');
});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  delete mock.editor[Symbol.for('mokidown.monaco.shiki.runtime')];
  mock.nativeCreate = mock.editor.create = vi.fn(() => ({ dispose: vi.fn() }));
  mock.nativeSetTheme = mock.editor.setTheme = vi.fn();
  mock.languages.getLanguages.mockReturnValue([]);
  document.documentElement.dataset.theme = 'light';
  const themes = {
    'one-light': { type: 'light', rules: [], colors: { 'minimap.background': '#ffffff' } },
    'one-dark-pro': { type: 'dark', rules: [], colors: { 'minimap.background': '#282c34' } },
  };
  mock.highlighter = {
    /** 列出模拟高亮器已加载的主题。 */
    getLoadedThemes: () => Object.keys(themes),
    /** 列出首次初始化时已加载的语言。 */
    getLoadedLanguages: () => [],
    /** 返回测试主题定义供 Monaco 转换。 */
    getTheme: (name) => {
      if (!themes[name]) throw new Error(`Theme ${name} not found`);
      return themes[name];
    },
    setTheme: vi.fn((name) => {
      if (!themes[name]) throw new Error(`Theme ${name} not found`);
      return { colorMap: ['', '#ffffff'] };
    }),
  };
  mock.createHighlighter.mockResolvedValue(mock.highlighter);
});
afterEach(() => vi.restoreAllMocks());

it('prepares the first code language and loads another real grammar on demand', async () => {
  mock.languages.getLanguages.mockReturnValue([{ id: 'javascript' }, { id: 'rust' }]);
  /** 在用例中切换已经就绪的语法集合。 */
  mock.highlighter.getLoadedLanguages = () => ['javascript'];
  mock.highlighter.loadLanguage = vi.fn().mockResolvedValue(undefined);
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki('javascript');
  expect(mock.createHighlighter).toHaveBeenCalledWith(
    expect.objectContaining({ langs: ['javascript'] }),
  );
  expect(mock.languages.setTokensProvider).toHaveBeenCalledWith('javascript', expect.any(Object));
  const [id, factory] = mock.languages.registerTokensProviderFactory.mock.calls[0];
  expect(id).toBe('rust');
  expect(mock.highlighter.loadLanguage).not.toHaveBeenCalled();
  expect(await factory.create()).toEqual(
    expect.objectContaining({ tokenize: expect.any(Function) }),
  );
  expect(mock.highlighter.loadLanguage).toHaveBeenCalledWith('rust');
});

it('单个按需语法加载失败时返回空分词器，避免 Monaco 内部产生未处理的拒绝', async () => {
  const failure = new Error('resource unavailable');
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mock.languages.getLanguages.mockReturnValue([{ id: 'rust' }]);
  mock.highlighter.loadLanguage = vi.fn().mockRejectedValueOnce(failure);
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki('javascript');
  const [id, factory] = mock.languages.registerTokensProviderFactory.mock.calls[0];
  expect(id).toBe('rust');
  await expect(factory.create()).resolves.toBeNull();
  expect(warning).toHaveBeenCalledWith(expect.stringContaining(id), failure);
  expect(runtime.isMonacoShikiReady()).toBe(true);
});

it('normalizes built-in theme aliases for the real Shiki adapter and editor creation', async () => {
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki();
  expect(() => mock.editor.setTheme('vs')).not.toThrow();
  expect(mock.highlighter.setTheme).toHaveBeenLastCalledWith('one-light');
  expect(() => mock.editor.create({}, { theme: 'vs-dark' })).not.toThrow();
  expect(mock.nativeCreate).toHaveBeenLastCalledWith({}, { theme: 'one-dark-pro' }, undefined);
  document.documentElement.dataset.theme = 'dark';
  mock.editor.create({});
  expect(mock.nativeCreate).toHaveBeenLastCalledWith({}, { theme: 'one-dark-pro' }, undefined);
});

it('registers complete fallback theme data before asynchronous initialization or diff editor creation', async () => {
  await import('./monacoShiki');
  expect(mock.editor.defineTheme.mock.calls).toHaveLength(2);
  for (const [name, theme] of mock.editor.defineTheme.mock.calls) {
    // Monaco's tokenTheme getter reads colors directly even with inherit enabled.
    expect(theme.colors['editor.foreground']).toBeUndefined();
    expect(theme.colors['editor.background']).toBeUndefined();
    expect(theme.colors['minimap.background']).toBe('#00000000');
    const selection = name === 'one-light' ? '#9090963c' : '#67769660';
    expect(theme.colors['editor.selectionBackground']).toBe(selection);
    expect(theme.colors['editor.inactiveSelectionBackground']).toBe(selection);
    expect(theme.colors['editorCursor.foreground']).toBe(
      name === 'one-light' ? '#526fff' : '#528bff',
    );
  }
});

it('keeps the minimap canvas transparent in both Shiki themes', async () => {
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki();
  for (const name of ['one-light', 'one-dark-pro']) {
    expect(mock.editor.defineTheme).toHaveBeenCalledWith(
      name,
      expect.objectContaining({
        colors: expect.objectContaining({ 'minimap.background': '#00000000' }),
      }),
    );
    const theme = mock.editor.defineTheme.mock.calls.filter(([id]) => id === name).at(-1)[1];
    expect(theme.colors['minimap.background']).toBe('#00000000');
    const caret = name === 'one-light' ? '#526fff' : '#528bff';
    const selection = name === 'one-light' ? '#9090963c' : '#67769660';
    expect(theme.colors).toMatchObject({
      'editor.selectionBackground': selection,
      'editor.inactiveSelectionBackground': selection,
      'editorCursor.foreground': caret,
      'editorMultiCursor.primary.foreground': caret,
      'editorMultiCursor.secondary.foreground': caret,
    });
  }
});

it('keeps readiness and patched methods across module replacement instead of bootstrapping twice', async () => {
  const first = await import('./monacoShiki');
  await Promise.all([first.initMonacoShiki(), first.initMonacoShiki()]);
  const create = mock.editor.create;
  vi.resetModules();
  const replaced = await import('./monacoShiki');
  expect(replaced.isMonacoShikiReady()).toBe(true);
  expect(replaced.getMonacoThemeName(false)).toBe('one-light');
  await replaced.initMonacoShiki();
  expect(mock.editor.create).toBe(create);
  expect(mock.createHighlighter).toHaveBeenCalledTimes(1);
  expect(() => mock.editor.create({}, { theme: replaced.getMonacoThemeName(false) })).not.toThrow();
});

it('can create an editor while replacing an older Shiki-patched module before initialization finishes', async () => {
  shikiToMonaco(mock.highlighter, mock);
  const runtime = await import('./monacoShiki');
  expect(runtime.isMonacoShikiReady()).toBe(false);
  expect(() => mock.editor.create({}, { theme: runtime.getMonacoThemeName(false) })).not.toThrow();
  expect(() => mock.editor.create({}, { theme: 'vs-dark' })).not.toThrow();
  expect(() => mock.editor.setTheme('vs')).not.toThrow();
  await runtime.initMonacoShiki();
  expect(() => mock.editor.setTheme('vs-dark')).not.toThrow();
});

it('keeps a working fallback and allows retry after bootstrap failure', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  mock.createHighlighter.mockRejectedValueOnce(new Error('resource unavailable'));
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki();
  expect(runtime.isMonacoShikiReady()).toBe(false);
  expect(mock.editor.defineTheme).toHaveBeenCalledWith(
    'one-light',
    expect.objectContaining({ base: 'vs', inherit: true }),
  );
  expect(() => mock.editor.create({}, { theme: runtime.getMonacoThemeName(false) })).not.toThrow();
  mock.editor.setTheme('vs-dark');
  expect(mock.nativeSetTheme).toHaveBeenLastCalledWith('one-dark-pro');
  expect(errors).toHaveBeenCalled();
  await runtime.initMonacoShiki();
  expect(runtime.isMonacoShikiReady()).toBe(true);
  expect(mock.createHighlighter).toHaveBeenCalledTimes(2);
});

it('does not leave public Monaco methods partially patched if Shiki throws while applying a theme', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mock.highlighter.setTheme.mockImplementationOnce(() => {
    throw new Error('theme initialization failed');
  });
  const runtime = await import('./monacoShiki');
  await runtime.initMonacoShiki();
  expect(() => mock.editor.create({}, { theme: runtime.getMonacoThemeName(true) })).not.toThrow();
  expect(mock.nativeCreate).toHaveBeenLastCalledWith({}, { theme: 'one-dark-pro' }, undefined);
  expect(() => mock.editor.setTheme('vs')).not.toThrow();
});
