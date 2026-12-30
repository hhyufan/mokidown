import { build } from 'esbuild';
import { compile } from 'sass-embedded';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { guides } from '../docs/plugin-development/component-guides.js';
import { ui } from '../plugins/sdk/index.mjs';

/** 打包插件组件参考页共用的渲染器、示例运行环境和主题样式。 */
export async function publishGallery({ root, source, publish, runner }) {
  for (const name of new Set([...ui.components, ...Object.keys(guides)])) {
    const guide = guides[name];
    if (!ui.components.includes(name) || !guide?.title || !guide?.description || !guide?.fields)
      throw Error('SDK 与组件文档不一致：' + name);
  }
  const labels = JSON.parse(await readFile(resolve(root, 'src/i18n/locales/zh_cn.json'), 'utf8'));
  const translations = Object.fromEntries(
    Object.entries(labels).filter(([k]) => /^(colorPicker\.|editor.mode.preview|tasks\.)/.test(k)),
  );
  const src = resolve(root, 'src');
  const result = await build({
    entryPoints: [resolve(source, 'gallery.jsx')],
    outfile: 'components.js',
    write: false,
    jsx: 'automatic',
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    minify: true,
    define: {
      __PRACTICE_WORKER__: JSON.stringify(runner),
      'process.env.NODE_ENV': '"production"',
      __DOC_LABELS__: JSON.stringify(translations),
    },
    alias: Object.fromEntries(
      ['@', '@components', '@utils', '@store', '@hooks'].map((n) => [n, resolve(src, n.slice(1))]),
    ),
    plugins: [
      {
        name: 'plugin-docs-browser',
        /** 为示例打包器注册样式与图片加载器。 */
        setup(builder) {
          builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({
            loader: 'css',
            contents: compile(path, {
              style: 'expanded',
              logger: {
                /** 静默处理示例样式编译警告。 */
                warn() {},
                /** 忽略样式编译器的调试输出。 */
                debug() {},
              },
            }).css,
          }));
          builder.onLoad({ filter: /\.(png|webp)$/ }, ({ path }) => ({
            contents:
              'export default ' +
              JSON.stringify(path.endsWith('app-icon.png') ? './app-icon.png' : './brand.webp'),
          }));
          builder.onLoad(
            { filter: /[\\/]ui[\\/](JsonCodeEditor|ImageViewer)\.jsx$/ },
            ({ path }) => {
              const name = path.endsWith('ImageViewer.jsx') ? 'ImageViewer' : 'JsonCodeEditor';
              return {
                contents: 'export { ' + name + ' as default } from "./browser-fields.jsx"',
                resolveDir: source,
              };
            },
          );
          // 网页预览没有工作区、原生通知和文件类型资源。保留宿主的组件映射和属性过滤。
          builder.onLoad({ filter: /[\\/]ui[\\/](FileTypeIcon|FolderTypeIcon)\.jsx$/ }, () => ({
            contents: 'export default () => null',
          }));
          builder.onLoad({ filter: /[\\/]store[\\/]useNotificationStore\.js$/ }, () => ({
            contents:
              'export default select => select({notify: (_,title,body) => console.warn(title,body)})',
          }));
        },
      },
    ],
  });
  for (const file of result.outputFiles)
    await publish(
      file.path.endsWith('.css') ? 'components.css' : 'components.js',
      file.text.replace(/^ +\t/gm, '    '),
    );
  await publish('app-icon.png', await readFile(resolve(src, 'assets/app-icon.png')));
}
