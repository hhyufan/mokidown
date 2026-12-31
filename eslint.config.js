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
      // 文档示例与 SDK 的打包产物由 check:plugin-docs 核对，源文件继续参与检查。
      'public/docs/plugins/components.js',
      'public/docs/plugins/example-worker.js',
      'public/docs/plugins/sdk.mjs',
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
      '.dsh-tmp/**',
      '.codex-mde-server-editor/**',
    ],
  },
  // 浏览器回归由 Node 启动，同时会在页面内执行回调。
  {
    files: ['tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },
  // 页面夹具只在浏览器环境中运行。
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
  // 静态启动脚本由 public 直接提供，不经过 Vite。
  {
    files: ['public/**/*.js', 'docs/plugin-development/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'src/**/*.{js,jsx}',
      'installer/src/**/*.{js,jsx}',
      'installer/*.mjs',
      'notes-viewer/src/**/*.{js,jsx}',
      'notes-viewer/*.mjs',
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
    settings: { react: { version: 'detect' } },
    rules: {
      'react/jsx-uses-vars': 'error',
      'react/jsx-key': 'error',
      'react/jsx-no-duplicate-props': 'error',
      'react/jsx-no-undef': 'error',
      'react/no-unknown-property': 'error',
      'react/no-children-prop': 'error',
      'react/no-danger-with-children': 'error',
      'react/no-direct-mutation-state': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      'no-unreachable-loop': 'error',
      'react-refresh/only-export-components': ['error', { allowConstantExport: true }],
    },
  },
  {
    files: ['src/**/*.{js,jsx}', 'installer/src/**/*.{js,jsx}', 'notes-viewer/src/**/*.{js,jsx}'],
    rules: {
      'array-callback-return': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-constructor-return': 'error',
      'no-eval': 'error',
      'no-extend-native': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-new-wrappers': 'error',
      'no-promise-executor-return': 'error',
      'no-proto': 'error',
      'no-return-assign': ['error', 'always'],
      'no-self-compare': 'error',
      'no-sequences': 'error',
      'no-throw-literal': 'error',
      'no-unused-expressions': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-promise-reject-errors': 'error',
      'react/button-has-type': 'error',
      'react/jsx-no-comment-textnodes': 'error',
      'react/jsx-no-constructed-context-values': 'error',
      'react/no-find-dom-node': 'error',
      'react/no-invalid-html-attribute': 'error',
      'react/void-dom-elements-no-children': 'error',
    },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    ignores: ['**/*.{test,spec}.{js,jsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['antd', 'antd/**', '@ant-design/**', 'rc-image', 'rc-segmented'],
              message: '请复用 @components/ui 中的共享控件，让宿主和插件保持相同的外观与交互。',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name=/^(style|styles)$/]',
          message: '静态样式放到组件样式表。动态尺寸或位置通过共享布局组件传递。',
        },
      ],
    },
  },
];
