import { mkdir, writeFile, readFile, readdir, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, relative, join, basename, dirname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { intro, done, wizard } from './lib/plugin-wizard.mjs';

const root = resolve(import.meta.dirname, '..');
const templates = [
  {
    key: 'jimple',
    language: 'js',
    dir: '_template',
    title: 'JavaScript + DI',
    name: '文档摘要',
    hint: 'Jimple 容器与服务工厂',
  },
  {
    key: 'express',
    compatibility: true,
    dir: '_template',
    title: 'Express',
    name: '文档摘要',
    hint: '中间件、命令与事件路由',
  },
  {
    key: 'nest',
    language: 'ts',
    dir: '_nest',
    title: 'TypeScript + DI',
    name: '文档摘要',
    hint: '模块、控制器、构造器注入与视图',
  },
  {
    key: 'starter',
    dir: '_template',
    title: '组合函数 · 不启用 DI',
    name: '文档摘要',
    hint: '服务、命令、视图与状态栏',
  },
  {
    key: 'legacy',
    dir: '_template',
    title: '经典入口 · definePlugin()',
    name: '文档摘要',
    hint: '手动注册和卸载',
  },
  {
    key: 'command',
    language: 'js',
    dir: 'examples/command',
    title: '命令示例',
    name: '文档命令',
    hint: '最小命令与状态栏',
  },
  {
    key: 'reading',
    language: 'js',
    dir: 'examples/reading',
    title: '阅读助手',
    name: '阅读助手',
    hint: '选区编辑、设置与样式',
  },
  {
    key: 'style',
    language: 'js',
    dir: 'examples/markdown-style',
    title: 'Markdown 主题',
    name: '阅读样式',
    hint: '只写 CSS',
  },
];
const validate = {
  /** 验证项目目录名称和可用性。 */
  folder: (path) =>
    !path.trim() || /\p{Cc}/u.test(path)
      ? '请输入有效目录'
      : existsSync(path)
        ? 'Target directory already exists，请使用新目录'
        : '',
  /** 检查插件标识格式。 */
  id: (id) =>
    /^[a-z0-9][a-z0-9.-]{2,80}$/.test(id)
      ? ''
      : '插件标识需为 3 至 81 个小写字母、数字、点或短横线，以字母或数字开头',
  /** 检查显示名长度与控制字符。 */
  name: (name) =>
    name.trim() && name.length <= 80 && !/\p{Cc}/u.test(name)
      ? ''
      : '请输入 1 至 80 个字符的显示名称',
  /** 根据输入推导默认选项。 */
  suggest: (path) =>
    'local.' +
    (basename(path)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64) || 'plugin'),
};
/** 生成带缩进的配置文本。 */
const json = (data) => JSON.stringify(data, null, 2) + '\n';

/** 将语言长名与简写归一化，固定脚本示例保留自己的语言。 */
function languageKey(value) {
  if (value == null) return;
  const key = { ts: 'ts', typescript: 'ts', js: 'js', javascript: 'js' }[value.toLowerCase()];
  if (key !== 'ts' && key !== 'js') throw new Error('语言仅支持 ts 或 js');
  return key;
}

/** 从同一份模板派生 JS / JSX，保留文档注释，避免为两种语言复制视图逻辑。 */
async function scriptSource(path, javascript) {
  const text = await readFile(path, 'utf8');
  if (!javascript || path.endsWith('.js')) return text;
  const { transform } = await import('esbuild');
  const result = await transform(text.replaceAll('/**', '/*!'), {
    loader: path.endsWith('.tsx') ? 'tsx' : 'ts',
    jsx: 'preserve',
    target: 'es2022',
    legalComments: 'inline',
    charset: 'utf8',
  });
  return result.code
    .replaceAll('/*!', '/**')
    .replaceAll('./views/summary.js', './views/summary.jsx')
    .replaceAll('./features/preview.js', './features/preview.jsx');
}

/** 只输出所选服务风格用到的文件，经典入口不依赖组合函数。 */
async function writeSummarySources(project, source, template, ts) {
  const jimple = template.key === 'jimple';
  const files =
    template.key === 'legacy'
      ? { 'index.tsx': '../_variants/legacy.tsx', 'views/summary.tsx': 'src/views/summary.tsx' }
      : {
          'index.ts': template.key === 'express' ? '../_variants/express.ts' : 'src/index.ts',
          'views/summary.tsx': 'src/views/summary.tsx',
          'features/preview.tsx': 'src/features/preview.tsx',
          'services/stats.ts': jimple ? '../_variants/stats.js' : 'src/services/stats.ts',
          ...(jimple ? { 'di/container.js': '../_variants/jimple.js' } : {}),
          ...(template.key === 'express' ? {} : { 'features/status.ts': 'src/features/status.ts' }),
        };
  await mkdir(join(project, 'src'));
  for (const [name, path] of Object.entries(files)) {
    const file = ts ? name : name.replace('.ts', '.js');
    const output = join(project, 'src', file);
    await mkdir(dirname(output), { recursive: true });
    let code = await scriptSource(join(source, path), !ts);
    if (jimple && path.startsWith('src/'))
      code = code.replace('/services/stats.js', '/di/container.js');
    await writeFile(output, code);
  }
}

/** 同一开关按语言映射到唯一的注入实现，兼容旧命令指定的模板名。 */
function resolveTemplate({ template, language, di }) {
  if (di === true) {
    const target =
      (languageKey(language) ?? (template === 'jimple' ? 'js' : 'ts')) === 'js' ? 'jimple' : 'nest';
    if (template && template !== 'starter' && template !== target)
      throw new Error('该模板与所选语言的 DI 方案不兼容');
    return target;
  }
  if (di === false && ['nest', 'jimple'].includes(template))
    throw new Error('DI 模板不能与 --no-di 同时使用');
  return template ?? 'starter';
}

/** 直接调用旧接口且不指定任何选项时仍生成阅读助手，命令行默认生成文档摘要。 */
export async function createPluginProject(directory, id = 'example.reading', options = {}) {
  const key =
    options.language || options.template || options.di != null
      ? resolveTemplate(options)
      : 'reading';
  const template = templates.find((item) => item.key === key);
  if (!template) throw new Error('未知模板，请使用 --help 查看可用模板');
  const name = options.name ?? template.name;
  const error = validate.folder(directory) || validate.id(id) || validate.name(name);
  if (error) throw new Error(error);
  const project = resolve(directory);
  const source = join(root, 'plugins', template.dir);
  if (project.startsWith(source + sep)) throw new Error('请在模板目录之外创建项目');
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  const toolsPath = relative(project, join(root, 'scripts')).replaceAll('\\', '/');
  const sdkPath = relative(project, join(root, 'plugins/sdk')).replaceAll('\\', '/');
  const { sdkSource } = options;
  const language = languageKey(options.language) ?? template.language ?? 'ts';
  if (template.language && language !== template.language)
    throw new Error(
      template.key + ' 不支持所选语言，请使用 ' + template.language + ' 或 -t starter',
    );
  const ts = language === 'ts';
  const summary = template.dir === '_template';
  if (summary) manifest.entry = 'src/index.' + language + (template.key === 'legacy' ? 'x' : '');
  await mkdir(dirname(project), { recursive: true });
  await mkdir(project);
  // 目录由 mkdir 独占创建，复制时只向其中写入新条目，避免新版 Node 拒绝已有目标目录。
  /** 排除依赖、发行包及单独生成的文件。 */
  const include = (path) =>
    ![
      'manifest.json',
      'node_modules',
      'releases',
      'README.md',
      'package.json',
      'package-lock.json',
    ].includes(basename(path));
  for (const name of await readdir(source)) {
    if (!include(name) || (summary && name === 'src') || (!ts && name === 'tsconfig.json'))
      continue;
    await cp(join(source, name), join(project, name), {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: include,
    });
  }
  if (summary) await writeSummarySources(project, source, template, ts);
  await writeFile(
    join(project, 'manifest.json'),
    json({ ...manifest, id, name, strictSdkUI: true }),
  );
  await writeFile(
    join(project, 'package.json'),
    json({
      name: id,
      version: manifest.version,
      private: true,
      type: 'module',
      scripts: {
        dev: sdkSource ? 'mokidown-plugin dev' : 'node .moki.mjs dev',
        build: sdkSource ? 'mokidown-plugin build' : 'node .moki.mjs pack',
        'check:ui': sdkSource ? 'mokidown-plugin check' : 'node .moki.mjs check',
        check: ts ? 'npm run check:ui && tsc --noEmit' : 'npm run check:ui',
      },
      ...(template.key === 'jimple' ? { dependencies: { jimple: '1.5.0' } } : {}),
      devDependencies: {
        '@mokidown/sdk': sdkSource ?? 'file:' + sdkPath,
        ...(ts ? { typescript: '^5.9.3' } : {}),
      },
    }),
  );
  if (!sdkSource)
    await writeFile(
      join(project, '.moki.mjs'),
      `import { resolve } from 'node:path';\nimport { fileURLToPath, pathToFileURL } from 'node:url';\nconst action = process.argv[2];\nconst file = action === 'dev' ? 'plugin-dev.mjs' : 'package-plugin.mjs';\nconst target = process.env.MOKIDOWN_TOOLS ? pathToFileURL(resolve(process.env.MOKIDOWN_TOOLS, file)) : pathToFileURL(resolve(import.meta.dirname, ${JSON.stringify(toolsPath)}, file));\nprocess.argv = [process.execPath, fileURLToPath(target), '.', ...(action==='check'?['--check']:process.argv.slice(3))];\nawait import(target.href);\n`,
    );
  await writeFile(join(project, '.gitignore'), 'node_modules/\nreleases/\n');
  await writeFile(
    join(project, 'README.md'),
    [
      '# ' + name,
      '',
      template.title + ' · ' + template.hint,
      ...(summary || template.key === 'nest'
        ? ['界面组件放在 `src/views/summary.' + language + 'x`，修改组件后保存即可重载预览。']
        : []),
      ...(template.key === 'jimple'
        ? ['src/di/container.js 在每次激活时创建 Jimple 容器，src/services/stats.js 定义统计逻辑。']
        : []),

      ...(template.key === 'express'
        ? ['在入口用 app.use() 加入中间件，app.command() 注册命令，app.on() 监听事件。']
        : []),
      ...(template.key === 'nest'
        ? [
            '在 src/index.ts 中组装模块。src/services/stats.service.ts 导出共享服务，src/controllers/summary.ts 的控制器通过 @Inject 使用它。',
            '保留 experimentalDecorators。每次激活独立创建服务，定时器和订阅可在 onModuleDestroy 中清理。',
          ]
        : []),
      '',
      '运行 `npm install` 安装 SDK。' + (ts ? '使用 `npm run check` 检查类型。' : ''),
      '运行 `npm run check:ui` 按当前安装的 SDK 检查界面。dev、热更新和 build 自动执行。默认 strictSdkUI 为 true，如需局部例外请在定义上一行写 // @mokidown-allow-custom-ui。',
      '执行 `npm run dev`，到 MokiDown 的设置 → 插件 → 插件开发中连接本机地址。',
      ts || summary
        ? '打开 example.mnote 验证状态栏和预览。入口文件为 ' + manifest.entry + '。'
        : '',
      '运行 `npm run build`，在 `releases/plugins` 中取得单文件安装包。',
      sdkSource
        ? '请提交 package-lock.json。换一台机器后运行 `npm ci`，即可使用相同版本的 SDK 和构建工具。'
        : '移动工程后请更新本地 SDK 路径，并设置 MOKIDOWN_TOOLS 指向宿主的 scripts 目录。',
      '',
    ].join('\n'),
  );
  return project;
}

/** 启动本地或独立版脚手架。独立版将可安装的 SDK 地址写入生成项目。 */
export async function runCreate({ sdkSource, command = 'npm run plugin:create --' } = {}) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'string', short: 't' },
      language: { type: 'string', short: 'l' },
      style: { type: 'string' },
      di: { type: 'boolean' },
      'no-di': { type: 'boolean' },
      name: { type: 'string', short: 'n' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  intro();
  if (values.help) {
    console.log(
      '  ' + command + ' [目录] [插件标识] [-l ts|js] [--di|--no-di] [-t 模板] [-n 名称] [-y]\n',
    );
    console.log(
      '  --language / -l  ts 或 js，默认 ts。--di 启用依赖注入，TS 使用装饰器，JS 使用 Jimple。默认 --no-di。',
    );
    for (const item of templates.filter((item) => !item.compatibility))
      console.log('  ' + item.key.padEnd(10) + item.title + ' · ' + item.hint);
    console.log('\n  无参数启动向导。-y 使用默认配置，已有目录不会被覆盖。');
    return;
  }
  if (positionals.length > 2) throw new Error('仅接受目录和插件标识两个位置参数');
  const [directory, id] = positionals;
  if (values.style && values.template && values.style !== values.template)
    throw new Error('--style 和 --template 不能指定不同风格');
  if (values.di && values['no-di']) throw new Error('--di 和 --no-di 不能同时使用');
  const initial = {
    di: values['no-di'] ? false : values.di,
    directory,
    id,
    language: languageKey(values.language),
    template: values.style ?? values.template,
    name: values.name,
  };
  const useWizard = !directory && !values.yes && process.stdin.isTTY && process.stdout.isTTY;
  if (!directory && !values.yes && !useWizard)
    throw new Error('非交互终端请传入目录，或使用 --yes');
  if (initial.template != null && !templates.some((item) => item.key === initial.template))
    throw new Error('未知模板，请使用 --help 查看可用模板');
  const answers = useWizard ? await wizard(templates, initial, validate) : initial;
  const folder = answers.directory ?? 'my-moki-plugin';
  const template = resolveTemplate(answers);
  const project = await createPluginProject(folder, answers.id ?? validate.suggest(folder), {
    template,
    name: answers.name,
    language: answers.language,
    sdkSource,
  });
  done(
    relative(process.cwd(), project) || project,
    JSON.parse(await readFile(join(project, 'manifest.json'), 'utf8')),
    template,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCreate().catch((error) => {
    console.error('  ×  ' + error.message);
    process.exitCode = error.code === 'CANCELLED' ? 130 : 1;
  });
}
