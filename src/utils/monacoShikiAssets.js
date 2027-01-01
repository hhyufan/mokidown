export const LIGHT_THEME_NAME = 'one-light';
export const DARK_THEME_NAME = 'one-dark-pro';

// 文件语言和代码围栏共用白名单，用户输入的任意字符串都不能成为模块路径。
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

// 这些嵌入语法原本随 Markdown 一起加载。首个文档为其他语言时也需为它们保留注册入口。
const EMBEDDED = ['regexp', 'glsl', 'graphql', 'jsx', 'tsx', 'haml'];
// Markdown 引用 text.html.derivative，它会连同 HTML、CSS 和 JavaScript 一起注册。
// YAML 用于文档头，其余语言只在遇到对应围栏时载入。
// 例如 Ruby 的语法会传递引入 C++、TSX 等，不能仅因打开一篇笔记就全部预取。
const MARKDOWN_BASE = [loadMarkdownGrammar, 'html-derivative', 'yaml', 'json'];
const FENCE_ALIASES = new Map(
  [
    ['cpp', 'cxx'],
    ['c', 'h'],
    ['java', 'bsh'],
    ['go', 'golang'],
    ['ini', 'conf'],
    ['php', 'php3 php4 php5 phpt phtml aw ctp'],
    ['powershell', 'psm1 psd1 pwsh'],
    ['xml', 'xaml axaml xsd tld jsp pt cpt dtml rss opml'],
    ['sql', 'ddl dml'],
    ['shell', 'bashrc bash_profile bash_login profile bash_logout .textmate_init'],
    ['python', 'py3 rpy pyw cpy sconstruct sconscript gyp gypi re'],
    [
      'ruby',
      'rbx rjs rakefile rake cgi fcgi gemspec irbrc capfile ru prawn cheffile gemfile guardfile hobofile vagrantfile appraisals rantfile berksfile berksfile.lock thorfile puppetfile',
    ],
  ].flatMap(([id, aliases]) => aliases.split(' ').map((alias) => [alias, id])),
);

let request;

/**
 * 表格单元格只引用 Markdown 的 #inline 规则。在原有行内代码、自动链接等规则之后
 * 补入与正文相同的 HTML 语法，并保留转义的左尖括号。使用副本，避免改写 Shiki 缓存。
 */
async function loadMarkdownGrammar() {
  const { default: grammars } = await import('shiki/langs/markdown.mjs');
  return grammars.map((grammar) => {
    if (grammar.name !== 'markdown') return grammar;
    const { repository } = grammar;
    const { inline } = repository;
    const patterns = [
      ...inline.patterns,
      { name: 'constant.character.escape.markdown', match: '\\\\<' },
      { include: 'text.html.derivative' },
    ];
    return { ...grammar, repository: { ...repository, inline: { ...inline, patterns } } };
  });
}

/**
 * Shiki 批量分词会跳过空行，导致 HTML 块在空行后仍吞掉 Markdown 标题等内容。
 * 临时用一个空格驱动 TextMate 退出块，随后去掉占位并还原原文的 UTF-16 偏移。
 */
function tokenizeMarkdown(core, source, options) {
  const padding = [];
  const padded = source.replace(/\n(?=\r?\n)/g, (_, offset) => {
    padding.push(offset + 1 + padding.length);
    return '\n ';
  });
  const result = core.codeToTokens(padded, options);
  if (!padding.length) return result;

  let removed = 0;
  for (const line of result.tokens) {
    if (!line.length) continue;
    if (line[0].offset === padding[removed]) {
      line.length = 0;
      removed++;
    } else if (removed) {
      for (const token of line) token.offset -= removed;
    }
  }
  return result;
}

/**
 * Shiki 在分词时也会切换主题。Monaco 适配器则只在显式 setTheme 时重建颜色表。
 * 共享语法缓存，记录适配器最后成功设置的主题，同步导出完成后立即恢复它。
 * 不在异步资源准备前保存主题，避免加载期间用户切换的主题被旧值覆盖。
 */
function shareHighlighter(core) {
  let editorTheme;
  return {
    ...core,
    /** 切换语法着色所用的明暗主题。 */
    setTheme(theme) {
      const result = core.setTheme(theme);
      editorTheme = theme;
      return result;
    },
    /** 将源代码解析成带位置信息的着色令牌。 */
    codeToTokens(source, options) {
      try {
        if ((options?.lang === 'markdown' || options?.lang === 'md') && source.includes('<')) {
          return tokenizeMarkdown(core, source, options);
        }
        return core.codeToTokens(source, options);
      } finally {
        if (editorTheme && options?.theme !== editorTheme) core.setTheme(editorTheme);
      }
    },
  };
}

/**
 * 从当前行或待导出的 Markdown 中收集尚未就绪的围栏语法。只预取，不改写正文，
 * 围栏的实际范围、引用嵌套和转义一律由 TextMate 判断。连续标记即使没有语言名
 * 也要一次消费完，避免长串反引号引发正则反复回溯。
 */
function loadFences(source, languages, loaded, loadLanguage) {
  if (!source.includes('```') && !source.includes('~~~')) return;
  const pending = new Set();
  for (const [, token] of source.matchAll(/(?:`{3,}|~{3,})[^\S\r\n]*(?:\{\.)?([\w#+.-]*)/g)) {
    const name = token.toLowerCase();
    const id = FENCE_ALIASES.get(name) ?? languages.get(name);
    if (id && id !== 'markdown' && !loaded.has(id)) pending.add(loadLanguage(id));
  }
  if (pending.size) return Promise.all(pending);
}

/**
 * 复用一份高亮器与适配器。仅首次请求决定预载语法，未知语言只预载主题。
 * providers 包含支持的语言与别名，loaded 记录已加载的语法。后续按需调用
 * loadLanguage，同一语言的并发请求合并，初始化或单个语法加载失败后均可重试。
 */
export function prepareMonacoHighlighting(language = 'markdown') {
  request ??= Promise.all([import('shiki'), import('@shikijs/monaco')])
    .then(async ([{ createHighlighter, bundledLanguagesInfo = [] }, adapter]) => {
      const ids = new Set([...LANGUAGES, ...EMBEDDED]);
      const names = new Map([...ids].map((id) => [id, id]));
      for (const { id, aliases = [] } of bundledLanguagesInfo) {
        if (ids.has(id) || aliases.some((alias) => ids.has(alias))) {
          for (const name of [id, ...aliases]) {
            ids.add(name);
            names.set(name, id);
          }
        }
      }
      const langs =
        names.get(language) === 'markdown' ? MARKDOWN_BASE : ids.has(language) ? [language] : [];
      const highlighter = shareHighlighter(
        await createHighlighter({
          themes: [DARK_THEME_NAME, LIGHT_THEME_NAME],
          langs,
        }),
      );
      const loaded = new Set(highlighter.getLoadedLanguages());
      const providers = new Set([...ids, ...loaded]);
      const pending = new Map();
      /** 按需加载尚未注册的语言语法。 */
      const loadLanguage = (name) => {
        const id = names.get(name) ?? name;
        if (!providers.has(id) || loaded.has(id)) return Promise.resolve();
        if (!pending.has(id)) {
          const task = highlighter
            .loadLanguage(...(id === 'markdown' ? MARKDOWN_BASE : [id]))
            .then(() => highlighter.getLoadedLanguages().forEach((name) => loaded.add(name)))
            .finally(() => pending.delete(id));
          pending.set(id, task);
        }
        return pending.get(id);
      };
      /** 预加载 Markdown 围栏中出现的代码语言。 */
      const loadMarkdownFences = (source) => loadFences(source, names, loaded, loadLanguage);
      return { highlighter, adapter, loaded, providers, loadLanguage, loadMarkdownFences };
    })
    .catch((error) => {
      request = undefined;
      throw error;
    });
  return request;
}
