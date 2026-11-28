export const LIGHT_THEME_NAME = 'one-light';
export const DARK_THEME_NAME = 'one-dark-pro';

// Include embedded grammars so fenced Markdown is highlighted on the first visit.
const LANGUAGES = [
  'markdown',
  'javascript',
  'typescript',
  'json',
  'html',
  'css',
  'scss',
  'python',
  'java',
  'c',
  'cpp',
  'csharp',
  'go',
  'rust',
  'ruby',
  'php',
  'shell',
  'yaml',
  'xml',
  'sql',
  'lua',
  'kotlin',
  'swift',
  'powershell',
  'ini',
];

// The full Markdown set used to load these as embedded grammars. Keep their
// Monaco providers available when starting directly in a different language.
const EMBEDDED = ['regexp', 'glsl', 'graphql', 'jsx', 'tsx', 'haml'];
let request;

export function prepareMonacoHighlighting(language = 'markdown') {
  request ??= Promise.all([import('shiki'), import('@shikijs/monaco')])
    .then(async ([{ createHighlighter, bundledLanguagesInfo = [] }, adapter]) => {
      const ids = new Set([...LANGUAGES, ...EMBEDDED]);
      for (const { id, aliases = [] } of bundledLanguagesInfo) {
        if (ids.has(id) || aliases.some((alias) => ids.has(alias))) {
          ids.add(id);
          aliases.forEach((alias) => ids.add(alias));
        }
      }
      const langs = language === 'markdown' ? LANGUAGES : ids.has(language) ? [language] : [];
      const highlighter = await createHighlighter({
        themes: [DARK_THEME_NAME, LIGHT_THEME_NAME],
        langs,
      });
      const loaded = new Set(highlighter.getLoadedLanguages());
      const providers = new Set([...ids, ...loaded]);
      const pending = new Map();
      const loadLanguage = (id) => {
        if (loaded.has(id)) return Promise.resolve();
        if (!pending.has(id)) {
          const task = highlighter.loadLanguage(...(id === 'markdown' ? LANGUAGES : [id]))
            .then(() => highlighter.getLoadedLanguages().forEach((name) => loaded.add(name)))
            .finally(() => pending.delete(id));
          pending.set(id, task);
        }
        return pending.get(id);
      };
      return { highlighter, adapter, loaded, providers, loadLanguage };
    })
    .catch((error) => {
      request = undefined;
      throw error;
    });
  return request;
}
