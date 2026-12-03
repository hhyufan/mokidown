import { afterEach, describe, expect, it, vi } from 'vitest';
import { compile } from 'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js';
import usePluginContributions from '@store/usePluginContributions';
import { getFileLanguage } from '@utils/fileLanguage';
import { pluginTokenRules, syncPluginLanguagesToMonaco } from './monacoPluginLanguages';
import { naiv5LanguageDefinition } from '../../plugins/examples/novelaiv5-prompt/src/language.mjs';

afterEach(() => {
  usePluginContributions.setState({ languages: [], languageRevision: 0 });
});

describe('plugin custom language support', () => {
  it('resolves file extensions and builds light/dark token rules', () => {
    usePluginContributions.getState().registerLanguage('community.novelaiv5.prompt', {
      id: 'naiv5',
      extensions: ['naiv5'],
      aliases: ['NovelAI V5'],
      monarch: { tokenizer: { root: [[{ __regex: '^#.*$', flags: '' }, 'comment']] } },
      tokenRules: [
        { token: 'naiv5.section', lightForeground: '#1D4ED8', darkForeground: '#60A5FA', fontStyle: 'bold' },
      ],
      signature: 'v1',
    });

    expect(getFileLanguage('portrait.naiv5')).toBe('naiv5');
    expect(pluginTokenRules(false)).toEqual([{ token: 'naiv5.section', foreground: '1D4ED8', fontStyle: 'bold' }]);
    expect(pluginTokenRules(true)).toEqual([{ token: 'naiv5.section', foreground: '60A5FA', fontStyle: 'bold' }]);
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

    usePluginContributions.getState().registerLanguage('community.novelaiv5.prompt', {
      id: 'naiv5',
      extensions: ['naiv5'],
      configuration: { comments: { lineComment: '#' } },
      monarch: { tokenizer: { root: [[{ __regex: '^#.*$', flags: '' }, 'comment']] } },
      tokenRules: [],
      signature: 'sig-1',
    });

    syncPluginLanguagesToMonaco(mockMonaco, refreshThemes);
    expect(mockMonaco.languages.register).toHaveBeenCalledWith({
      id: 'naiv5',
      extensions: ['.naiv5'],
      aliases: ['naiv5'],
    });
    const [, compiledMonarch] = mockMonaco.languages.setMonarchTokensProvider.mock.calls[0];
    expect(compiledMonarch.tokenizer.root[0][0]).toBeInstanceOf(RegExp);
    expect(refreshThemes).toHaveBeenCalledTimes(1);

    usePluginContributions.getState().clearPlugin('community.novelaiv5.prompt');
    syncPluginLanguagesToMonaco(mockMonaco, refreshThemes);
    expect(disposeTokens).toHaveBeenCalledTimes(1);
    expect(disposeConf).toHaveBeenCalledTimes(1);
  });

  it('compiles the naiv5 Monarch grammar with Monaco without attribute errors', () => {
    const compiled = compile('naiv5', naiv5LanguageDefinition.monarch);
    expect(compiled.languageId).toBe('naiv5');
    expect(compiled.tokenizer.root.length).toBeGreaterThan(0);
  });
});
