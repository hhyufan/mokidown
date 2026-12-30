import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const scenes = {
  welcome: '欢迎页',
  split: '分栏与大纲',
  milkdown: '富文本与图表',
  settings: '设置',
  snapshot: '快速截图 · 加载中',
  code: '快速截图 · 代码排版',
  export: '快速截图 · PNG 导出',
};
const names = Object.keys(scenes).flatMap((scene) => [scene + '-light', scene + '-dark']);
/** 计算图像内容摘要以便核对基准文件。 */
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 浏览器解码 PNG。比较原尺寸的全部 RGBA 通道，不忽略抗锯齿或颜色微差。 */
async function comparePixels([before, after]) {
  /** 将浏览器中的图片字节解码成可比较的像素数据。 */
  const decode = async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const pixels = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
    return { width, height, pixels };
  };
  const [a, b] = await Promise.all([decode(before), decode(after)]);
  if (a.width !== b.width || a.height !== b.height) throw new Error('改造前后截图尺寸不一致');
  let changed = 0,
    left = a.width,
    right = -1,
    top = a.height,
    bottom = -1;
  for (let i = 0; i < a.pixels.length; i++) {
    if (a.pixels[i] === b.pixels[i]) continue;
    changed++;
    const x = i % a.width,
      y = Math.floor(i / a.width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return {
    width: a.width,
    height: a.height,
    pixels: a.pixels.length,
    changed,
    bounds: changed ? { left, top, width: right - left + 1, height: bottom - top + 1 } : null,
  };
}

/**
 * 原有截图断言在匹配时不返回图片。稳定后再截一帧，额外对报告实际使用的 PNG 做严格断言。
 * 导出图直接使用应用生成的 PNG 字节。基准路径由 Playwright 解析，报告只读原图。
 */
export async function compareCapture(page, info, name, { style, subject = page, exportedPng }) {
  const path = info.snapshotPath(name + '.png', { kind: 'screenshot' });
  const before = await readFile(path);
  const actual = info.attachments.find(({ path }) => path?.endsWith(name + '-actual.png'));
  const after =
    exportedPng ??
    (actual
      ? await readFile(actual.path)
      : await subject.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css', style }));
  const stats = await page.evaluate(
    comparePixels,
    [before, after].map((bytes) => bytes.toString('base64')),
  );
  const target = join(info.project.outputDir, 'after', name);
  await writeFile(target + '.png', after);
  await writeFile(
    target + '.json',
    JSON.stringify({
      ...stats,
      beforeSha256: digest(before),
      afterSha256: digest(after),
    }),
  );
  return stats.changed;
}

/** 独立报告模式禁止更新快照。仅在本轮全部原图和统计均齐全时生成可离线分发的报告。 */
export default async function setup(config) {
  if (config.updateSnapshots !== 'none' || config.ignoreSnapshots) {
    throw new Error('生成报告时必须启用快照检查，且禁止更新基准。');
  }
  const { outputDir, testDir } = config.projects[0];
  const baseline = join(testDir, '../../.cache/visual-baseline', process.platform);
  const target = join(outputDir, 'after');
  await mkdir(target, { recursive: true });
  const originals = await Promise.all(names.map((name) => readFile(join(baseline, name + '.png'))));
  return async () => {
    const images = [],
      stats = [];
    for (const [index, name] of names.entries()) {
      const path = join(target, name);
      const before = originals[index];
      const after = await readFile(path + '.png').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!after) {
        console.warn('本轮截图不完整，未生成报告，缺少 ' + name);
        return;
      }
      const comparison = JSON.parse(await readFile(path + '.json', 'utf8'));
      if (comparison.beforeSha256 !== digest(before) || comparison.afterSha256 !== digest(after)) {
        throw new Error('比对期间截图发生变化，无法生成报告。');
      }
      const [scene, mode] = name.split('-');
      const row = { name, title: scenes[scene], mode, ...comparison };
      stats.push(row);
      images.push({ ...row, before: before.toString('base64'), after: after.toString('base64') });
    }
    await writeFile(join(outputDir, 'stats.json'), JSON.stringify(stats, null, 2) + '\n');
    const template = await readFile(new URL('./report.html', import.meta.url), 'utf8');
    await writeFile(
      join(outputDir, 'index.html'),
      template.replace('/* SCREENSHOTS */', JSON.stringify(images)),
    );
    console.log('截图对照报告已生成', join(outputDir, 'index.html'));
  };
}
