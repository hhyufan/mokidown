import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import react from 'eslint-plugin-react';

export default [
  {
    ignores: [
      'dist/**',
      'dist-app/**',
      'archive/**',
      'node_modules/**',
      'src-tauri/target/**',
      'installer/dist/**',
      'installer/src-tauri/gen/**',
      // 额外命名的 Cargo 目标目录（例如 target-monaco-fix）同样是构建产物。
      'src-tauri/target-*/**',
      'src-tauri/gen/**',
      'showcase/**',
      'mde-tauri/**',
      // 仓库根目录下的同级目录/临时产物，不属于本应用，各自有自己的构建与 lint
      // 配置。不排除它们会让 `eslint .` 把别的工程算进来（并因此报出成百上千条
      // 与本应用无关的错误）。
      'outputs/**',
      'sites/**',
      'site/**',
      'miaogu-notepad/**',
      // 独立设计工具与站点截图脚本，各自在 Node/浏览器里跑，不属于应用源码。
      'design/**',
      'notes-viewer/**',
      'site-shots/**',
      // 本地构建/缓存产物（未纳入仓库），避免本地 `npm run ci` 把缓存算进来。
      'artifacts/**',
      'mokidown/**',
      // 同级的 Android 伴侣工程，自成一个 Gradle/Jetpack 项目，不参与本应用的 lint。
      'novelaiv5-android/**',
      'releases/**',
      '.dbg/**',
      // 本地探测脚本与跑 smoke 用的二进制（marksman.exe）都放在这里，
      // 属于开发期临时产物；git 已经忽略它，eslint 的忽略列表也要跟上，
      // 否则 `eslint .` 会把临时脚本算进项目并报出一堆 no-undef。
      '.cache/**',
      '.codex-mde-server-editor/**',
    ],
  },
  // Browser regression tests run in Node and evaluate browser callbacks.
  {
    files: ['tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },
  // Browser scaffolds are modules that only ever run inside the page.
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
    },
  },
  js.configs.recommended,
  {
    files: ['plugins/**/*.mjs', 'shared/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }] },
  },
  {
    files: ['plugins/**/client/*.mjs', 'plugins/**/src/*.mjs', 'plugins/sdk/*.mjs', 'shared/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
  // Static startup scripts are served directly from public, outside Vite.
  {
    files: ['public/**/*.js', 'docs/plugin-development/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'src/**/*.{js,jsx}',
      'installer/src/**/*.{js,jsx}',
      'installer/*.mjs',
      'vite.config.js',
      'scripts/**/*.mjs',
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, __MOKI_WEB_DEMO__: 'readonly' },
    },
    plugins: { react, 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      'react/jsx-uses-vars': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-useless-escape': 'off',
      'no-regex-spaces': 'off',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
];
