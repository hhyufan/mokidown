import { afterEach, describe, expect, it, vi } from 'vitest';
import { compile } from 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js';
import usePluginContributions from '@store/usePluginContributions';
import { getFileLanguage } from '@utils/fileLanguage';
import { pluginTokenRules, syncPluginLanguagesToMonaco } from './monacoPluginLanguages';
import { exampleLanguageDefinition } from '../../tests/fixtures/example-editor-plugin/language.mjs';

afterEach(() => {
  usePluginContributions.setState({ languages: [], languageRevision: 0 });
});

describe('plugin custom language support', () => {
  it('resolves file extensions and builds light/dark token rules', () => {
    usePluginContributions.getState().registerLanguage('example.editor', {
      id: 'demo',
      extensions: ['demo'],
      aliases: ['Example'],
      monarch: { tokenizer: { root: [[{ __regex: '^#.*$', flags: '' }, 'comment']] } },
      tokenRules: [
        { token: 'demo.section', lightForeground: '#1D4ED8', darkForeground: '#60A5FA', fontStyle: 'bold' },
      ],
      signature: 'v1',
    });

    expect(getFileLanguage('portrait.demo')).toBe('demo');
    expect(pluginTokenRules(false)).toEqual([{ token: 'demo.section', foreground: '1D4ED8', fontStyle: 'bold' }]);
    expect(pluginTokenRules(true)).toEqual([{ token: 'demo.section', foreground: '60A5FA', fontStyle: 'bold' }]);
  });

  it('registers Monarch providers on Monaco and disposes on removal', () => {
    const disposeTokens = vi.fn();
    const disposeConf = vi.fn();
    const mockMonaco = {
      languages: {
        getLanguages: vi.fn(() => []),
        register: vi.fn(),
        setMonarchTokensProvider: vi.fn(() => ({ dispose: disposeTokens })),
        setLanguageConfiguration: vi.fn(() => ({ dispose: disposeConf })),
      },
    };
    const refreshThemes = vi.fn();

    usePluginContributions.getState().registerLanguage('example.editor', {
      id: 'demo',
      extensions: ['demo'],
      configuration: { comments: { lineComment: '#' } },
      monarch: { tokenizer: { root: [[{ __regex: '^#.*$', flags: '' }, 'comment']] } },
      tokenRules: [],
      signature: 'sig-1',
    });

    syncPluginLanguagesToMonaco(mockMonaco, refreshThemes);
    expect(mockMonaco.languages.register).toHaveBeenCalledWith({
      id: 'demo',
      extensions: ['.demo'],
      aliases: ['demo'],
    });
    const [, compiledMonarch] = mockMonaco.languages.setMonarchTokensProvider.mock.calls[0];
    expect(compiledMonarch.tokenizer.root[0][0]).toBeInstanceOf(RegExp);
    expect(refreshThemes).toHaveBeenCalledTimes(1);

    usePluginContributions.getState().clearPlugin('example.editor');
    syncPluginLanguagesToMonaco(mockMonaco, refreshThemes);
    expect(disposeTokens).toHaveBeenCalledTimes(1);
    expect(disposeConf).toHaveBeenCalledTimes(1);
  });

  it('compiles the demo Monarch grammar with Monaco without attribute errors', () => {
    const compiled = compile('demo', exampleLanguageDefinition.monarch);
    expect(compiled.languageId).toBe('demo');
    expect(compiled.tokenizer.metadata.length).toBeGreaterThan(0);
  });
});

it('resolves SDK roles against the active host palette and keeps legacy colors as fallback', () => {
  usePluginContributions.getState().registerLanguage('test.paint', {
    id: 'paint',
    extensions: ['paint'],
    signature: 'v1',
    tokenRules: [
      { token: 'paint.key', role: 'teal', foreground: 'aaaaaa' },
      { token: 'paint.value', role: 'unknown', foreground: '112233' },
    ],
  });
  expect(pluginTokenRules(false)).toEqual([
    { token: 'paint.key', foreground: '0F766E' },
    { token: 'paint.value', foreground: '112233' },
  ]);
  expect(pluginTokenRules(true)[0].foreground).toBe('2DD4BF');
});
