import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { materialIconIndex } from './scripts/material-icon-index.mjs';
import { javascriptMethods } from './scripts/javascript-methods.mjs';
import { monacoLocalization } from './scripts/monaco-localization.mjs';
import { resolve } from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'node:url';
import { checkOfficialPluginResources } from './scripts/official-plugin-resources.mjs';

// Monaco 内置的 marked.js 引用了未随 npm 包发布的源码映射。
// 在 Vite 读取文件前去掉引用并返回空映射，避免开发服务器反复读取不存在的文件。
const stripMonacoBrokenSourcemaps = {
  name: 'strip-monaco-broken-sourcemaps',
  enforce: 'pre',
  /** 读取并转换命中的源模块。 */
  load(id) {
    if (id.includes('\x00')) return null;
    const cleanId = id.split('?')[0].replace(/\\/g, '/');
    if (cleanId.includes('monaco-editor') && /\/marked(\.umd)?\.js$/.test(cleanId)) {
      try {
        const code = readFileSync(cleanId, 'utf-8').replace(/\/\/[#@]\s*sourceMappingURL=\S+/g, '');
        return {
          code,
          map: { version: 3, sources: [], names: [], mappings: '', file: cleanId.split('/').pop() },
        };
      } catch {
        return null;
      }
    }
    return null;
  },
};

const host = process.env.TAURI_DEV_HOST;

// 站点通过 iframe 嵌入体验版。构建时根据标记启用浏览器文件访问和降级提示，桌面端不引入这段代码。
const webDemo = process.env.VITE_WEB_DEMO === '1';

/** 为网页版演示注册入口处理。 */
const webDemoEntry = (enabled) => ({
  name: 'web-demo-entry',
  /** 仅在演示构建中注入页面入口。 */
  transformIndexHtml(html) {
    if (!enabled) return html;
    return {
      html,
      tags: [
        {
          tag: 'script',
          injectTo: 'head-prepend',
          children: 'window.process = { env: { NODE_ENV: "production" } };',
        },
      ],
    };
  },
});

// 应用版本在构建期注入。版本号以 tauri.conf.json 为准，由 npm run version:sync
// 同步到 package.json，所以这里读 package.json 是可靠的。
// 用 import.meta.env.VITE_* 的形式而不是裸的全局常量：前者在 eslint 下天然合法，
// 后者要额外声明 globals，而且在 vitest 里拿不到值。
const appVersion = JSON.parse(readFileSync(resolve(__dirname, './package.json'), 'utf-8')).version;

export default defineConfig(async ({ mode }) => ({
  plugins: [
    {
      name: 'verify-official-plugin-resources',
      apply: 'build',
      /** 构建前核对官方插件资源。 */
      buildStart: () => checkOfficialPluginResources(),
    },
    webDemoEntry(mode === 'demo' || webDemo),
    stripMonacoBrokenSourcemaps,
    monacoLocalization(),
    javascriptMethods(),
    materialIconIndex(),
    react(),
  ],

  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
    __MOKI_WEB_DEMO__: JSON.stringify(mode === 'demo' || webDemo),
    // Milkdown 的 components 依赖 Vue 的 esm-bundler 构建；显式注入 feature flags，
    // 避免 Vue 在 WebView 控制台输出未定义警告。
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
  },

  resolve: {
    dedupe: [
      '@milkdown/core',
      '@milkdown/ctx',
      '@milkdown/utils',
      '@milkdown/prose',
      '@milkdown/preset-gfm',
      'prosemirror-model',
      'prosemirror-state',
      'prosemirror-tables',
      'prosemirror-view',
    ],
    alias: {
      '@': resolve(__dirname, './src'),
      '@components': resolve(__dirname, './src/components'),
      '@layout': resolve(__dirname, './src/components/layout'),
      '@ui': resolve(__dirname, './src/components/ui'),
      '@assets': resolve(__dirname, './src/assets'),
      '@styles': resolve(__dirname, './src/assets/styles'),
      '@hooks': resolve(__dirname, './src/hooks'),
      '@utils': resolve(__dirname, './src/utils'),
      '@store': resolve(__dirname, './src/store'),
      // Markdown 分析还会在无 DOM 的后台线程里运行，因此固定使用不依赖 document 的实现。
      'decode-named-character-reference': fileURLToPath(
        import.meta.resolve('decode-named-character-reference'),
      ),
    },
  },

  build: {
    // WKWebView 和 Android 系统内核的更新常滞后于桌面 Chromium。
    target: ['chrome105', 'edge105', 'safari16.4'],
    // Tauri 从本地读取资源。关闭预加载脚本和自动注入的模块预加载标签，
    // 避免未打开文档时就读取、解析 Monaco 等可选的大型依赖。
    modulePreload: false,
    // 懒加载组件的样式随对应脚本载入，避免阻塞首屏。
    cssCodeSplit: true,
    minify: 'terser',
    chunkSizeWarningLimit: 5000,
    reportCompressedSize: false,
    terserOptions: {
      // 每个压缩线程都要解析大模块，限制并行度以降低多核环境下的峰值内存。
      maxWorkers: 3,
      compress: {
        drop_console: false,
        drop_debugger: false,
      },
    },
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        dragPreview: resolve(__dirname, 'drag-preview.html'),
      },
      output: {
        // 大依赖独立分块，按功能加载。使用函数分组，避免把 Vite 的公共辅助函数
        // 打入 Monaco，导致入口在高亮和主题初始化之前执行编辑器代码。
        /** 按依赖用途划分构建分块。 */
        manualChunks(id) {
          if (id.includes('\x00vite/preload-helper')) return 'vite-preload-helper';
          if (id.replace(/\\/g, '/').endsWith('/src/i18n/language.js')) return 'app-language';
          if (!id.includes('node_modules')) return undefined;

          // 将 React 运行时与组件库、插件分开。
          const norm = id.replace(/\\/g, '/');
          const pkgMatch = norm.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
          const pkgName = pkgMatch ? pkgMatch[1] : '';

          // Monaco 的语言、快捷键等通过模块副作用注册。只保留一个模块实例，
          // 确保编辑器、分词器和按键服务共享同一份注册表。
          if (pkgName === 'monaco-editor') return 'monaco-vendor';
          if (pkgName === 'axios') return 'axios-vendor';
          // 只读窗口无需加载 Milkdown 运行时。
          if (pkgName.startsWith('@milkdown/')) return 'milkdown-vendor';
          // 大纲和源码折叠只需要语法解析，避免连带加载预览的 KaTeX 和 HTML 渲染器。
          // micromark 的数学扩展从同一入口导出语法和 HTML。后者引用 KaTeX，归入
          // 渲染分块后，Rollup 可从解析入口移除这条未使用的再导出，避免循环加载。
          if (norm.endsWith('/micromark-extension-math/lib/html.js')) return 'markdown-vendor';
          // 富文本编辑器直接调用 KaTeX。单独分块，避免为公式引入整套 React Markdown 渲染器。
          if (pkgName === 'katex') return 'katex-vendor';
          // 解析器和预览共用 unist 遍历工具，放在解析器一侧可避免分块循环依赖。
          if (
            pkgName.startsWith('unist-util-') ||
            ['unified', 'remark-parse', 'remark-gfm', 'remark-math'].includes(pkgName)
          )
            return 'markdown-parser';
          if (
            pkgName === 'react-markdown' ||
            pkgName === 'rehype-raw' ||
            pkgName === 'rehype-highlight' ||
            pkgName === 'rehype-katex' ||
            pkgName === 'rehype-sanitize'
          )
            return 'markdown-vendor';
          if (pkgName === 'shiki' || pkgName === '@shikijs/monaco') return 'highlight-vendor';
          if (
            pkgName === '@tauri-apps/api' ||
            pkgName === '@tauri-apps/plugin-fs' ||
            pkgName === '@tauri-apps/plugin-dialog' ||
            pkgName === '@tauri-apps/plugin-store'
          )
            return 'tauri-vendor';
          if (
            pkgName === 'react-i18next' ||
            pkgName === 'i18next' ||
            pkgName === 'i18next-browser-languagedetector'
          )
            return 'i18n-vendor';
          // 只匹配 React 运行时和直接依赖。其余名称含 react 的包沿用上面的分组或交给 Rollup 自动处理。
          if (
            pkgName === 'react' ||
            pkgName === 'react-dom' ||
            pkgName === 'scheduler' ||
            pkgName === 'use-sync-external-store' ||
            pkgName === 'object-assign'
          )
            return 'react-vendor';
          return undefined;
        },
      },
    },
  },

  optimizeDeps: {
    entries: ['index.html', 'showcase.html'],
    // 预先处理按需加载的 Shiki 及其 Monaco 桥，避免首次打开编辑器时触发 Vite 二次优化和整页重载。
    include: [
      'shiki',
      '@shikijs/monaco',
      // Milkdown 的计时器按 Symbol 识别，核心和按需插件需要共用同一次预构建。
      '@milkdown/kit/core',
      '@milkdown/kit/utils',
      '@milkdown/kit/preset/commonmark',
      '@milkdown/kit/component/code-block',
      '@milkdown/kit/plugin/clipboard',
      '@milkdown/kit/plugin/history',
      '@milkdown/react',
      // 一起预处理 GFM 与独立表格入口，保证 CellSelection 只在同一个 ProseMirror 状态实例中注册一次。
      '@milkdown/kit/preset/gfm',
      '@milkdown/kit/prose',
      '@milkdown/kit/prose/commands',
      '@milkdown/kit/prose/gapcursor',
      '@milkdown/kit/prose/history',
      '@milkdown/kit/prose/inputrules',
      '@milkdown/kit/prose/keymap',
      '@milkdown/kit/prose/model',
      '@milkdown/kit/prose/schema-list',
      '@milkdown/kit/prose/state',
      '@milkdown/kit/prose/tables',
      '@milkdown/kit/prose/view',
      'prosemirror-state',
      'prosemirror-tables',
      // 图表引擎及其语法解析器在首次绘图时才会加载。
      'agentic-mermaid/browser/lazy',
      'agentic-mermaid/svg/styles',
      '@mermaid-js/diagram-agentflow/language',
      '@mermaid-js/core/preprocess',
      '@mermaid-js/core/parser-kit',
      '@mermaid-js/diagram-zenuml',
      '@mermaid-js/language-service',
      '@mermaid-js/diagram-flowchart/language',
      'mermaid',
    ],
    // 排除 Monaco 的预构建，确保高亮、主题和编辑器引用同一个模块实例。
    exclude: ['monaco-editor'],
  },

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // 保留 Vite 的默认限制，并防止开发服务器公开本地草稿和 WebView 数据。
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.cache/**'] },
    host: host || false,
    /** 指定调试时忽略的源码映射。 */
    sourcemapIgnoreList: (sourcePath) => sourcePath.includes('node_modules'),
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**', '**/.cache/**'],
    },
  },
}));
