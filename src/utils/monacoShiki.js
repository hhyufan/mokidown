/**
 * Monaco syntax-highlighting bootstrap.
 *
 * Highlighting is provided by Shiki: real TextMate grammars for every language
 * the app can open, coloured by the One Dark Pro / One Light themes.
 *
 * Why TextMate matters here: Monaco's own Markdown support is a Monarch lexer,
 * which only understands Markdown punctuation — the code inside ``` fenced
 * blocks stays flat and uncoloured. Shiki installs TextMate tokenizers, so
 * embedded grammars highlight the code inside fences exactly like the One
 * Dark / One Light themes do in an editor.
 *
 * Ordering is the whole point of this module. `shikiToMonaco()` both installs
 * the tokenizers and monkey-patches `monaco.editor.setTheme` / `.create`, and
 * Shiki's tokenizer derives Monaco token types from the *currently active*
 * Shiki theme. If an editor is created before that patch is in place — which is
 * what used to happen, because the highlighter takes a while to load and the
 * editor was mounted first — the editor keeps Monaco's Monarch tokenizers and
 * unpainted tokens. Startup preloading can import the editor component in
 * parallel, but only exposes it after `prepareMonacoRuntime()` resolves, so
 * the patch and tokenizers are in place before the first editor exists.
 */
import * as monaco from 'monaco-editor';
import { registerMgtreeLanguage, treeTokenRules } from './mgtreeLanguage';
import { pluginTokenRules } from '@/services/monacoPluginLanguages';
import { disableBundledLanguageServices } from './monacoBuiltinServices';
import { DARK_THEME_NAME, LIGHT_THEME_NAME, prepareMonacoHighlighting } from './monacoShikiAssets';

/** Theme identifiers referenced by `MonacoEditor` and persisted UI state. */
export { DARK_THEME_NAME, LIGHT_THEME_NAME };

// Monaco keeps Shiki's patched methods across Vite module replacement. Keep its
// readiness and single initialization task on the same instance as those methods.
const RUNTIME_KEY = Symbol.for('mokidown.monaco.shiki.runtime');
const runtime = (monaco.editor[RUNTIME_KEY] ||= {
  ready: false,
  promise: null,
  shikiThemes: null,
  create: monaco.editor.create,
  setTheme: monaco.editor.setTheme,
});

// The find drawer overlays the document. Monaco otherwise adds a view zone
// above line one and moves all lines when Replace opens, even in a short file.
// Register once across HMR for source, reader, embedded and both diff editors.
runtime.findOverlay ??= monaco.editor.onDidCreateEditor?.(editor => {
  editor.updateOptions({ find: { addExtraSpaceOnTop: false } });
});

function normalizeThemeName(name) {
  if ([LIGHT_THEME_NAME, 'vs', 'hc-light'].includes(name)) return LIGHT_THEME_NAME;
  if ([DARK_THEME_NAME, 'vs-dark', 'hc-black'].includes(name)) return DARK_THEME_NAME;
  return readPreferredThemeName();
}
const fallbackSetTheme = (name) => runtime.setTheme(normalizeThemeName(name));
const fallbackCreate = (element, options, overrides) =>
  runtime.create(element, { ...options, theme: normalizeThemeName(options?.theme) }, overrides);

function themeOverrides(dark) {
  const caret = dark ? '#528bff' : '#526fff';
  const selection = dark ? '#67769660' : '#9090963c';
  const colors = {
    'minimap.background': '#00000000',
    'editor.lineHighlightBackground': '#00000000',
    'editor.selectionBackground': selection,
    'editor.inactiveSelectionBackground': selection,
    'editorCursor.foreground': caret,
    'editorMultiCursor.primary.foreground': caret,
    'editorMultiCursor.secondary.foreground': caret,
  };
  for (let level = 0; level < 6; level++) {
    colors[`editorIndentGuide.background${level + 1}`] = '#00000000';
    colors[`editorIndentGuide.activeBackground${level + 1}`] = '#00000000';
  }
  return colors;
}

if (!runtime.ready) {
  // These names stay safe even when Shiki cannot load. Never send `vs` to a
  // previously patched Shiki setter during hot replacement.
  for (const [name, dark] of [
    [LIGHT_THEME_NAME, false],
    [DARK_THEME_NAME, true],
  ]) {
    monaco.editor.defineTheme(name, {
      base: dark ? 'vs-dark' : 'vs',
      inherit: true,
      colors: themeOverrides(dark),
      rules: [...treeTokenRules(dark), ...pluginTokenRules(dark)],
    });
  }
  monaco.editor.setTheme = fallbackSetTheme;
  monaco.editor.create = fallbackCreate;
}

/**
 * Shiki 主题名 → 是否深色。
 *
 * @param {string} themeName Monaco/Shiki 主题名。
 * @returns {boolean} 深色主题时为 true。
 */
function isDarkTheme(themeName) {
  return themeName === DARK_THEME_NAME;
}

/**
 * 读取当前应使用的主题名（浅色为默认值）。
 *
 * @returns {string} 主题名。
 */
function readPreferredThemeName() {
  const theme = typeof document !== 'undefined' ? document.documentElement.dataset.theme : '';
  return theme === 'dark' ? DARK_THEME_NAME : LIGHT_THEME_NAME;
}

/**
 * 给 Shiki 生成的主题补上 `mgtree` 的配色规则。
 *
 * `mgtree` 是本应用自定义语言，不属于 Shiki，它由 `registerMgtreeLanguage` 的
 * Monarch 分词器提供 token，因此必须有自己的主题规则，否则这棵树的层级颜色会丢。
 *
 * 同时把 `inherit` 打开：Shiki 的 TextMate 主题只描述语法色，缺少 `--vscode-*`
 * 这类控件变量，完全继承会导致查找框、悬浮提示的前景色变成透明。
 *
 * @param {string} themeName 主题名。
 * @param {object} monacoTheme `textmateThemeToMonacoTheme` 的转换结果。
 * @returns {object} 可直接交给 `monaco.editor.defineTheme` 的主题数据。
 */
function withMgtreeRules(themeName, monacoTheme) {
  const dark = isDarkTheme(themeName);
  return {
    ...monacoTheme,
    inherit: true,
    // The minimap paints its background into a canvas; CSS transparency alone
    // cannot expose the editor surface (including a custom background image).
    colors: { ...monacoTheme.colors, ...themeOverrides(dark) },
    rules: [...(monacoTheme.rules || []), ...treeTokenRules(dark), ...pluginTokenRules(dark)],
  };
}

export function refreshMonacoThemes() {
  for (const [themeName, dark] of [
    [LIGHT_THEME_NAME, false],
    [DARK_THEME_NAME, true],
  ]) {
    const baseTheme = runtime.shikiThemes?.[themeName];
    if (baseTheme) {
      monaco.editor.defineTheme(themeName, withMgtreeRules(themeName, baseTheme));
    } else {
      monaco.editor.defineTheme(themeName, {
        base: dark ? 'vs-dark' : 'vs',
        inherit: true,
        colors: themeOverrides(dark),
        rules: [...treeTokenRules(dark), ...pluginTokenRules(dark)],
      });
    }
  }
  try {
    monaco.editor.setTheme(readPreferredThemeName());
  } catch {
    /* Ignore if Monaco editor is not mounted yet. */
  }
}

/**
 * 初始化 Monaco 的语言与主题注册。
 *
 * 整个流程只执行一次；失败时退化为 Monaco 内置主题并显式上报，而不是静默留下一个
 * 没有颜色的编辑器。
 *
 * @returns {Promise<void>} 注册完成（或失败并已上报）后解析。
 */
export function initMonacoShiki(language) {
  disableBundledLanguageServices(monaco);
  if (runtime.ready) return Promise.resolve();
  if (runtime.promise) return runtime.promise;

  runtime.promise = (async () => {
    try {
      registerMgtreeLanguage(monaco);

      const { highlighter, adapter, loaded, providers, loadLanguage } =
        await prepareMonacoHighlighting(language);
      const { shikiToMonaco, textmateThemeToMonacoTheme } = adapter;

      // Patch a private, writable API first. A partial bootstrap failure must not
      // leave Monaco's public create/setTheme methods calling an unloaded theme.
      const shikiEditor = { ...monaco.editor, create: runtime.create, setTheme: runtime.setTheme };
      // Let the adapter build every real tokenizer while only resolving the
      // first document's grammar. Monaco loads the others on first use.
      const shikiLanguages = {
        getLanguages: monaco.languages.getLanguages,
        setTokensProvider(id, provider) {
          if (loaded.has(id)) return monaco.languages.setTokensProvider(id, provider);
          return monaco.languages.registerTokensProviderFactory(id, {
            async create() {
              await loadLanguage(id);
              return provider;
            },
          });
        },
      };
      shikiToMonaco({
        ...highlighter, getLoadedLanguages: () => [...providers],
      }, { editor: shikiEditor, languages: shikiLanguages });

      // 给已加载的主题合并 mgtree 规则，再提交安全的公共方法。
      runtime.shikiThemes = {};
      for (const themeName of [LIGHT_THEME_NAME, DARK_THEME_NAME]) {
        const baseTheme = textmateThemeToMonacoTheme(highlighter.getTheme(themeName));
        runtime.shikiThemes[themeName] = baseTheme;
        monaco.editor.defineTheme(themeName, withMgtreeRules(themeName, baseTheme));
      }

      const normalizeTheme = (name) =>
        highlighter.getLoadedThemes().includes(name) ? name : normalizeThemeName(name);
      monaco.editor.setTheme = (name) => shikiEditor.setTheme(normalizeTheme(name));
      monaco.editor.create = (element, options, overrides) =>
        shikiEditor.create(
          element,
          { ...options, theme: normalizeTheme(options?.theme) },
          overrides,
        );
      monaco.editor.setTheme(readPreferredThemeName());
      runtime.ready = true;
    } catch (error) {
      monaco.editor.create = fallbackCreate;
      monaco.editor.setTheme = fallbackSetTheme;
      console.error(
        '[mokidown/highlight] Shiki bootstrap failed, falling back to Monaco built-in themes:',
        error,
      );
    }
  })().finally(() => {
    if (!runtime.ready) runtime.promise = null;
  });

  return runtime.promise;
}

/**
 * 判断 Monaco 的语言与主题是否已经注册完成。
 *
 * @returns {boolean} 注册完成时为 true。
 */
export function isMonacoShikiReady() {
  return runtime.ready;
}

/**
 * 根据主题模式返回应使用的 Monaco 主题名。
 *
 * @param {boolean} isDark 是否处于深色模式。
 * @returns {string} 已注册的主题名；Shiki 未就绪时使用同名的 Monaco 基础主题。
 */
export function getMonacoThemeName(isDark) {
  return isDark ? DARK_THEME_NAME : LIGHT_THEME_NAME;
}
