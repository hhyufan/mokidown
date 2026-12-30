import { prepareMonacoHighlighting } from './monacoShikiAssets';

/**
 * 按首个文档的语言准备 Monaco 运行时。创建编辑器前应等待此任务完成，
 * 让开发和生产构建都先注册语言、主题和高亮适配器，或在初始化失败时使用备用主题。
 * 初始化状态保存在 Monaco 实例上，同一个实例共享正在进行的任务。
 */
export function prepareMonacoRuntime(language) {
  // 生产构建中并行加载 TextMate 资源和 Monaco，正式初始化时会复用资源请求。
  if (import.meta.env.PROD) void prepareMonacoHighlighting(language).catch(() => {});
  // 保留动态导入，避免把 Monaco 本体打进应用入口。
  return import('./monacoShiki').then(({ initMonacoShiki }) => initMonacoShiki(language));
}

/**
 * 并行等待活动文件和高亮器。只预取首屏附近的围栏，不为大文件重复扫描全文。
 * 文档加载失败或语法资源暂不可用时仍允许打开编辑器，后续分词会按需重试。
 */
async function warmMarkdownFences(activeRead) {
  try {
    const [tab, assets] = await Promise.all([activeRead, prepareMonacoHighlighting('markdown')]);
    if (tab?.content) await assets.loadMarkdownFences(tab.content.slice(0, 65536));
  } catch (error) {
    console.warn('[mokidown/highlight] Could not preload Markdown fences:', error);
  }
}

let editorLoad = null;
let loadedEditor = null;

/**
 * 预载源码编辑器模块，多个挂载点共享一次加载。导入失败后清除请求，允许再次尝试。
 */
export function preloadMonacoEditor(language, activeRead) {
  if (!editorLoad) {
    // 导入组件不会立即创建编辑器。代码可与高亮器并行加载，两者就绪后再交给 React。
    editorLoad = Promise.all([
      prepareMonacoRuntime(language),
      import('../components/editor/MonacoEditor'),
      language === 'markdown' && activeRead ? warmMarkdownFences(activeRead) : null,
    ])
      .then(([, module]) => {
        loadedEditor = module.default;
        return module;
      })
      .catch((error) => {
        editorLoad = null;
        throw error;
      });
  }
  return editorLoad;
}

/** 同步读取已预载的组件，未就绪时返回 null，避免预载完成后仍因 React.lazy 暂停一轮。 */
export function getLoadedMonacoEditor() {
  return loadedEditor;
}
