import { build } from 'esbuild';
import { strictSdkUI, retainUiDirectives } from '../../shared/plugin-ui-policy.mjs';
import { pluginUiCheck } from './plugin-ui-check.mjs';
import { resolveProjectSdk } from './plugin-ui-schema.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import {
  canonicalPackage,
  PACKAGE_DIGEST_MODE,
  validatePluginPackage,
} from '../../shared/plugin-package.mjs';

/** 根据插件工程清单打包脚本与样式，生成带摘要的 v2 包。返回清单、包文本、摘要与文件名。 */
export async function packagePlugin(projectDirectory, { outDirectory, minify = true } = {}) {
  const project = resolve(projectDirectory);
  const manifest = JSON.parse(await readFile(resolve(project, 'manifest.json'), 'utf8'));
  /** 判断目标路径是否在允许的目录内。 */
  const inside = (path) => {
    const absolute = resolve(project, path);
    const rel = relative(project, absolute);
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\'))
      throw new Error('Plugin source path escaped its project');
    return absolute;
  };
  const strict = strictSdkUI(manifest);
  const sdk = await resolveProjectSdk(project);
  const tokens = new Set();
  const entry =
    !manifest.entry && manifest.styles?.length ? null : inside(manifest.entry || 'src/index.mjs');
  // 旧入口在导入时自行握手。只有 SDK 2 的组合描述需要宿主入口挂载。
  const contents = entry
    ? `import * as entry from ${JSON.stringify(entry)};
       import { definePlugin } from '@mokidown/sdk';
       const definition = Reflect.get(entry, 'default');
       if (definition?.kind === 'mokidown.plugin') definePlugin(definition);`
    : "import { definePlugin, plugin } from '@mokidown/sdk'; definePlugin(plugin());";
  const bundle = await build({
    plugins: strict ? [pluginUiCheck(project, sdk, tokens)] : [],
    logLevel: 'silent',
    stdin: { contents, resolveDir: project, sourcefile: 'mokidown-entry.mjs' },
    jsx: 'automatic',
    jsxImportSource: '@mokidown/sdk',
    outfile: 'plugin.js',
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    minify,
    legalComments: 'none',
    metafile: true,
    loader: { '.webp': 'dataurl' },
    alias: {
      '@mokidown/sdk/jsx-runtime': sdk.jsx,
      '@mokidown/sdk': sdk.runtime,
    },
  });
  if (Object.values(bundle.metafile.outputs).some((output) => output.imports.length))
    throw new Error('Plugin must bundle all JavaScript dependencies');
  const stylesheet = bundle.outputFiles.find((file) => file.path.endsWith('.css'));
  if (stylesheet)
    throw new Error('Declare CSS in manifest.styles instead of importing it as JavaScript');
  const styles = [];
  for (const style of manifest.styles || [])
    styles.push({
      id: style.id,
      target: style.target || 'markdown',
      css: await readFile(inside(style.path), 'utf8'),
    });
  const { entry: _entry, styles: _styles, ...metadata } = manifest;
  const raw = {
    ...metadata,
    format: 'mokidown-extension-v2',
    apiVersion: 1,
    fileExtensions: metadata.fileExtensions || [],
    assets: {
      script: retainUiDirectives(bundle.outputFiles[0].text.replace(/\r\n/g, '\n'), tokens),
      styles,
    },
  };
  const digest = createHash('sha256').update(canonicalPackage(raw)).digest('hex');
  raw.integrity = { mode: PACKAGE_DIGEST_MODE, sha256: digest };
  validatePluginPackage(raw, sdk.schema);
  const text = `${JSON.stringify(raw)}\n`;
  const filename = `${raw.id}-${raw.version}-${digest.slice(0, 16)}.mokiplugin.json`;
  if (outDirectory) {
    await mkdir(outDirectory, { recursive: true });
    await writeFile(resolve(outDirectory, filename), text);
  }
  return { manifest: raw, text, digest, filename };
}
