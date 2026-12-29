import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { monacoLocalization } from './scripts/monaco-localization.mjs';
import { resolve } from 'path';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'node:url';
import { checkOfficialPluginResources } from './scripts/official-plugin-resources.mjs';

// Monaco ships a vendored copy of marked.js with a //# sourceMappingURL=marked.umd.js.map
// comment, but the .map file is not included in the npm package. Vite's loadAndTransform
// tries to extract the source map from the loaded code and errors with ENOENT. We intercept
// the file in a load hook, strip the sourceMappingURL comment, AND return a valid empty
// source map so Vite's `map == null` guard short-circuits and the extraction never runs.
const stripMonacoBrokenSourcemaps = {
  name: 'strip-monaco-broken-sourcemaps',
  enforce: 'pre',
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

// The marketing site (mde-server) embeds the built app in a browser iframe.
// Those builds set VITE_WEB_DEMO=1 so browser-only file access and friendly
// fallbacks are compiled in; the desktop app never sees them.
const webDemo = process.env.VITE_WEB_DEMO === '1';

const webDemoEntry = (enabled) => ({
  name: 'web-demo-entry',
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
      buildStart: () => checkOfficialPluginResources(),
    },
    webDemoEntry(mode === 'demo' || webDemo),
    stripMonacoBrokenSourcemaps,
    monacoLocalization(),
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
      // Markdown parsing runs inside workers too, where the browser export has no DOM.
      'decode-named-character-reference': fileURLToPath(
        import.meta.resolve('decode-named-character-reference'),
      ),
    },
  },

  build: {
    // WKWebView and Android System WebView can lag behind Chromium Evergreen.
    target: ['chrome105', 'edge105', 'safari16.4'],
    // Disable BOTH the polyfill and the auto-injected `<link rel="modulepreload">`
    // tags. Reasoning:
    //   1) The polyfill is unnecessary on Tauri's modern WebViews.
    //   2) Vite preloads the dependencies of *every* dynamic import (e.g. it
    //      eagerly preloads monaco-vendor because LazyMonacoEditor exists).
    //      In a Tauri app the assets are read from disk over a custom
    //      protocol, so there's no network latency to hide — modulepreload
    //      only adds fetch+parse cost for code that may never run during
    //      this session (the user might never open the editor). For our
    //      heaviest chunk (monaco-vendor ≈ 3.3 MB) this saved up to a full
    //      second of V8 parse time off the cold-start path.
    modulePreload: false,
    // CSS for lazy chunks (Monaco, etc.) shouldn't block first paint.
    cssCodeSplit: true,
    minify: 'terser',
    chunkSizeWarningLimit: 5000,
    reportCompressedSize: false,
    terserOptions: {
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
        // Keep the entry chunk as small as possible. Heavy deps go into
        // their own vendor chunks so they only download/parse on demand.
        //
        // Use a function instead of Rollup's object form so Vite's internal
        // preload helper does not accidentally get placed into monaco-vendor.
        // If the entry imports that helper from monaco-vendor, Monaco executes
        // at app startup before the highlight/theme bootstrap can run.
        manualChunks(id) {
          if (id.includes('\x00vite/preload-helper')) return 'vite-preload-helper';
          if (id.replace(/\\/g, '/').endsWith('/src/i18n/language.js')) return 'app-language';
          if (!id.includes('node_modules')) return undefined;

          // Path normalization — avoid greedy `id.includes('react')` matches
          // that previously sucked in random "react-*" siblings (e.g.
          // react-html-attributes) into react-vendor. Those drag in their
          // own dependencies on antd, which then makes react-vendor
          // statically import antd-vendor — a circular ESM cycle that the
          // Android WebView surfaces as `Cannot read properties of
          // undefined (reading 'createContext')` because antd-vendor is
          // forced to evaluate before react-vendor finishes initializing.
          const norm = id.replace(/\\/g, '/');
          const pkgMatch = norm.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
          const pkgName = pkgMatch ? pkgMatch[1] : '';

          // Keep Monaco in exactly one chunk. Monaco registers its editor
          // contributions, languages and keybindings as module side effects, so
          // it must never be duplicated across chunks: a second copy would
          // create an editor whose tokenizers and keybinding service are
          // registered on a different module registry.
          if (pkgName === 'monaco-editor') return 'monaco-vendor';
          if (pkgName === 'axios') return 'axios-vendor';
          // Read-only windows must never download the Milkdown runtime.
          if (pkgName.startsWith('@milkdown/')) return 'milkdown-vendor';
          if (
            pkgName === 'react-markdown' ||
            pkgName === 'katex' ||
            pkgName === 'remark-gfm' ||
            pkgName === 'remark-math' ||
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
          if (
            pkgName === 'antd' ||
            pkgName === '@ant-design/icons' ||
            pkgName === '@ant-design/cssinjs'
          )
            return 'antd-vendor';
          // ONLY the real React runtime + things React depends on. Anything
          // else with "react" in its package name (react-i18next,
          // react-markdown, react-html-attributes, react-material-vscode-icons,
          // react-diff-viewer, …) falls through to be handled by the
          // matching rule above or auto-chunked by Rollup.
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
    // Shiki and its Monaco bridge are loaded lazily by the highlight bootstrap.
    // Pre-bundling them keeps a cold `vite dev` start from discovering them
    // mid-session and triggering an extra full reload.
    include: [
      'shiki',
      '@shikijs/monaco',
      // Optimize the GFM and standalone table entry points together. Both
      // share one CellSelection registration with the same ProseMirror state.
      '@milkdown/kit/preset/gfm',
      '@milkdown/kit/prose/state',
      '@milkdown/kit/prose/tables',
      'prosemirror-state',
      'prosemirror-tables',
      // Both engines and the syntax parser are discovered only on the first diagram.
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
    // Monaco is intentionally served/processed as source: the highlight and
    // theme bootstrap must run against the same module instance the editor is
    // created from, and esbuild prebundling would duplicate it.
    exclude: ['monaco-editor'],
  },

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Keep the standard exclusions and prevent serving local drafts or WebView data.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.cache/**'] },
    host: host || false,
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
