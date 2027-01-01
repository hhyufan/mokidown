/** 将与 README 共用的实拍画面压缩成官网首屏所需的 WebP，保持画幅与壁纸不变。 */
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(
  process.env.MDE_SCREENSHOT_RUNTIME
    ? path.join(process.env.MDE_SCREENSHOT_RUNTIME, 'package.json')
    : import.meta.url,
);
const sharp = require('sharp');
await mkdir('site/showcase', { recursive: true });
for (const name of [
  'welcome-light',
  'welcome-dark',
  'editor',
  'editor-dark',
  'diagram',
  'search-results',
  'language-hover',
  'comparison',
  'tree',
  'plugins',
]) {
  const image = sharp('screenshots/' + name + '.png');
  const { width, height } = await image.metadata();
  if (width !== 1600 || height !== 1000)
    throw Error('Unexpected screenshot dimensions for ' + name);
  await image.webp({ quality: 90, smartSubsample: true }).toFile('site/showcase/' + name + '.webp');
}
