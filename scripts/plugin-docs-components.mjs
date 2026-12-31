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
    Object.entries(labels).filter(([k]) =>
      /^(agent\.|colorPicker\.|editor.mode.preview|editor.copyCode|preview\.|tasks\.|pluginUi\.|empty.pluginPreview\.|media\.|knowledgeTree\.|tree\.|noteLegend\.)/.test(
        k,
      ),
    ),
  );
  const src = resolve(root, 'src');
  const result = await build({
    entryPoints: [resolve(source, 'gallery.jsx')],
    outfile: 'components.js',
    write: false,
    loader: { '.woff2': 'dataurl' },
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
              JSON.stringify(
                path.endsWith('app-icon.png')
                  ? './app-icon.png'
                  : path.endsWith('moki-status-empty.png')
                    ? './moki-status-empty.png'
                    : './brand.webp',
              ),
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
          // 绘制示例只使用站点内的静态资源，禁止沙箱读取本机文件或发起外部图片请求。
          builder.onLoad({ filter: /[\\/]useConfigStore\.js$/ }, () => ({
            contents: 'export default select => select({fontSize: 15, lineHeight: 1.75})',
          }));
          builder.onLoad({ filter: /[\\/]useThemeStore\.js$/ }, () => ({
            contents: "export { default } from './browser-theme.js'",
            resolveDir: source,
          }));
          builder.onLoad({ filter: /[\\/]i18n[\\/]index\.js$/ }, () => ({
            contents: "export {default} from 'i18next'",
            resolveDir: source,
          }));
          builder.onLoad({ filter: /[\\/]useMarkdownImage\.js$/ }, () => ({
            contents:
              "export const useMarkdownImage = src => src === './brand.webp' ? {src} : null",
          }));
          // 网页只装载目录内预先编排的排版示例，桌面脚本执行器与图表引擎不随示例下载。
          builder.onLoad(
            {
              filter:
                /[\\/](CodeBlockExecution|MermaidRenderer|MarkdownTreeBlock|HtmlCodePreview)\.jsx$/,
            },
            () => ({
              contents: 'export default () => null',
            }),
          );
          builder.onLoad({ filter: /[\\/]scriptRunner\.js$/ }, () => ({
            contents: 'export const getCodeBlockLanguage = () => null',
          }));
          builder.onLoad({ filter: /[\\/]katex\.min\.css$/ }, async ({ path }) => ({
            loader: 'css',
            contents: (await readFile(path, 'utf8')).replace(
              /,url\([^)]+\.(?:woff|ttf)\) format\([^)]+\)/g,
              '',
            ),
          }));
          builder.onLoad({ filter: /[\\/]markdownAssets\.js$/ }, () => ({
            contents:
              "export const ALLOWED_IMAGE_PROTOCOLS = ['https']; export const rehypeNormalizeImageSrc = () => {}; export const markdownUrlTransform = s => s; export const resolveMarkdownAssetPath = () => null; export const loadMarkdownImageSrc = async src => ({src: src === './brand.webp' ? src : null})",
          }));
          builder.onLoad({ filter: /[\\/]imageFileEvents\.js$/ }, () => ({
            contents: 'export const watchImageFile = () => undefined',
          }));
          builder.onLoad({ filter: /[\\/]store[\\/]useNotificationStore\.js$/ }, () => ({
            contents:
              'const state = {notify() {}}; export default Object.assign(select => select(state), {getState: () => state})',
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
  await publish(
    'moki-status-empty.png',
    await readFile(resolve(src, 'assets/characters/moki-status-empty.png')),
  );
  await publish('app-icon.png', await readFile(resolve(src, 'assets/app-icon.png')));
}
