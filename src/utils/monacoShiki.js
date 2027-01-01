/**
 * Shiki 用 TextMate 语法和 One Light、One Dark Pro 主题为 Monaco 提供高亮。
 * Markdown 围栏内的代码也能按各自语言分词，不再只给围栏标记上色。
 *
 * 适配器既注册分词器，也会接管 create 和 setTheme，生成的词法类型取决于当前主题。
 * 如果先创建编辑器，首屏可能仍使用原有的 Monarch 分词器。组件代码可以并行预载，
 * 首个实例必须等 prepareMonacoRuntime 完成后再创建。
 */
import * as monaco from 'monaco-editor';
import { registerMgtreeLanguage, treeTokenRules } from './mgtreeLanguage';
import { pluginTokenRules } from '@/services/monacoPluginLanguages';
import { disableBundledLanguageServices } from './monacoBuiltinServices';
import { DARK_THEME_NAME, LIGHT_THEME_NAME, prepareMonacoHighlighting } from './monacoShikiAssets';

/** 源码编辑器和界面状态共用的主题标识。 */
export { DARK_THEME_NAME, LIGHT_THEME_NAME };

// Vite 热更新后 Monaco 仍保留适配器改写过的方法。原始方法、就绪状态与初始化任务
// 一起挂在同一实例上，避免新模块再次包装旧方法。
const RUNTIME_KEY = Symbol.for('mokidown.monaco.shiki.runtime');
const runtime = (monaco.editor[RUNTIME_KEY] ||= {
  ready: false,
  promise: null,
  shikiThemes: null,
  create: monaco.editor.create,
  setTheme: monaco.editor.setTheme,
});

// 查找替换面板覆盖正文，避免展开时在首行上方插入留白并推低整篇文档。
// 只注册一次，统一覆盖源码、阅读、嵌入式编辑器和差异视图两侧。
runtime.findOverlay ??= monaco.editor.onDidCreateEditor?.((editor) => {
  editor.updateOptions({ find: { addExtraSpaceOnTop: false } });
});

/** Monaco 会把长网址按分词和换行拆成多个 span。用原链接的范围让它们响应同一次悬停。 */
function bindLinkHover(editor) {
  const highlight = editor.createDecorationsCollection();
  editor.onMouseMove(({ target }) => {
    const { position, element } = target;
    if (
      !position ||
      !element?.classList.contains('detected-link') ||
      element.classList.contains('moki-link-range')
    )
      return;
    const link = editor
      .getModel()
      ?.getDecorationsInRange(monaco.Range.fromPositions(position))
      .find(({ options }) => options.inlineClassName === 'detected-link');
    if (link)
      highlight.set([{ range: link.range, options: { inlineClassName: 'moki-link-range' } }]);
  });
  // 移出时由 CSS 收回底线，避免为每个 mouseleave 重建行。内容变动后不复用旧范围。
  editor.onDidChangeModelContent(() => {
    if (highlight.length) highlight.clear();
  });
}
runtime.linkHover ??= monaco.editor.onDidCreateEditor?.(bindLinkHover);

/** 把内置主题别名映射到项目使用的明暗主题。 */
function normalizeThemeName(name) {
  if ([LIGHT_THEME_NAME, 'vs', 'hc-light'].includes(name)) return LIGHT_THEME_NAME;
  if ([DARK_THEME_NAME, 'vs-dark', 'hc-black'].includes(name)) return DARK_THEME_NAME;
  return readPreferredThemeName();
}
/** 在高亮资源就绪前切换到可用的内置主题。 */
const fallbackSetTheme = (name) => runtime.setTheme(normalizeThemeName(name));
/** 高亮器尚未就绪时仍允许创建编辑器。 */
const fallbackCreate = (element, options, overrides) =>
  runtime.create(element, { ...options, theme: normalizeThemeName(options?.theme) }, overrides);

/** 为明暗主题补充光标和选区等界面颜色。 */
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
  // 备用主题沿用正式名称，热更新时不会把 vs 传给只认识 Shiki 主题的旧方法。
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
 * 合并知识树和插件语言的额外配色，它们的分词规则独立于 Shiki。
 * TextMate 主题主要描述语法色，需继承 Monaco 基础主题以补全查找框、悬浮提示等控件的颜色。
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
    // 缩略图直接在画布上绘制背景，仅设 CSS 透明仍会遮住编辑区的背景图。
    colors: { ...monacoTheme.colors, ...themeOverrides(dark) },
    rules: [...(monacoTheme.rules || []), ...treeTokenRules(dark), ...pluginTokenRules(dark)],
  };
}

/**
 * 插件语言变化时，从保存的原始主题重新生成深浅两套规则，避免重复叠加。
 * Shiki 尚未就绪时沿用基础主题，更新后重新应用当前界面选用的主题。
 */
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
    /* 编辑器尚未挂载时允许暂时无法切换主题。 */
  }
}

/**
 * 语言可能来自刚粘贴的围栏或稍后切换到的文档。只观察 Monaco 正在分词的行，
 * 不订阅整篇文档的每次编辑。Shiki 补齐嵌入语法后会重建 Markdown 语法对象，
 * 需通过公开的分词器注册接口刷新旧行状态。合并同批请求，不改动模型或撤销栈。
 */
function markdownProvider(provider, loadMarkdownFences) {
  let pending = 0;
  let changed = false;
  let registration;
  const wrapped = {
    /** 创建供逐行语法着色使用的初始状态。 */
    getInitialState: () => provider.getInitialState(),
    /** 使用高亮器为当前行生成令牌与续行状态。 */
    tokenize(line, state) {
      const loading = loadMarkdownFences(line);
      if (loading) {
        pending++;
        void loading
          .then(
            () => {
              changed = true;
            },
            (error) => console.warn('[mokidown/highlight] Markdown grammar unavailable:', error),
          )
          .finally(() => {
            if (--pending || !changed) return;
            changed = false;
            const old = registration;
            registration = monaco.languages.setTokensProvider('markdown', wrapped);
            old?.dispose();
          });
      }
      return provider.tokenize(line, state);
    },
  };
  return wrapped;
}

/**
 * 按首个文档的语言初始化分词器与主题。并发调用共享一次初始化，成功后无需重复注册。
 * 加载失败时记录错误，恢复使用基础主题的创建和切换方法，下次调用可重试。
 *
 * @param {string} [language] 首个文档的语言标识，默认预备 Markdown 及其嵌入语法。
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

      const { highlighter, adapter, loaded, providers, loadLanguage, loadMarkdownFences } =
        await prepareMonacoHighlighting(language);
      const { shikiToMonaco, textmateThemeToMonacoTheme } = adapter;

      // 先在可写副本上安装适配器，避免中途失败后公开接口引用尚未加载的主题。
      const shikiEditor = { ...monaco.editor, create: runtime.create, setTheme: runtime.setTheme };
      // 先注册全部分词器。首个文档未用到的语法交给 Monaco 在首次使用时加载。
      const shikiLanguages = {
        getLanguages: monaco.languages.getLanguages,
        /** 注册指定语言的 Monaco 分词提供者。 */
        setTokensProvider(id, original) {
          const provider =
            id === 'markdown' ? markdownProvider(original, loadMarkdownFences) : original;
          if (loaded.has(id)) return monaco.languages.setTokensProvider(id, provider);
          return monaco.languages.registerTokensProviderFactory(id, {
            /** 按当前高亮主题创建编辑器实例。 */
            async create() {
              try {
                await loadLanguage(id);
                return provider;
              } catch (error) {
                // Monaco 还会在模型激活时自行触发工厂且不等待结果。返回空值让该语言退回纯文本。
                console.warn(`[mokidown/highlight] Grammar unavailable for ${id}:`, error);
                return null;
              }
            },
          });
        },
      };
      shikiToMonaco(
        {
          ...highlighter,
          /** 列出已就绪且可直接着色的语言。 */
          getLoadedLanguages: () => [...providers],
        },
        { editor: shikiEditor, languages: shikiLanguages },
      );

      // 保存原始主题，合并知识树和插件规则后再替换公开方法。
      runtime.shikiThemes = {};
      for (const themeName of [LIGHT_THEME_NAME, DARK_THEME_NAME]) {
        const baseTheme = textmateThemeToMonacoTheme(highlighter.getTheme(themeName));
        runtime.shikiThemes[themeName] = baseTheme;
        monaco.editor.defineTheme(themeName, withMgtreeRules(themeName, baseTheme));
      }

      /** 规范化外部传入的主题标识。 */
      const normalizeTheme = (name) =>
        highlighter.getLoadedThemes().includes(name) ? name : normalizeThemeName(name);
      /** 使运行时主题切换同步更新语法着色。 */
      monaco.editor.setTheme = (name) => shikiEditor.setTheme(normalizeTheme(name));
      /** 在创建编辑器时接入已加载的高亮资源。 */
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
 * 检查 Shiki 适配器是否安装成功。使用备用主题时编辑器可用，但此处返回 false。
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
