import { pathOf, filled } from './paths';

export const fontStack = '"Poppins", "Source-HanSan", system-ui, sans-serif';
export const lineHeight = 1.32;

/** 先翻转再应用旋转矩阵，顺序与图片预览的 CSS 变换一致。 */
function paintSource(ctx, image, transform) {
  const { rotate, flipX, flipY } = transform;
  const { naturalWidth: w, naturalHeight: h } = image;
  ctx.save();
  ctx.translate((rotate % 180 ? h : w) / 2, (rotate % 180 ? w : h) / 2);
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.rotate((rotate * Math.PI) / 180);
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/** 缩小当前合成图，再无插值放大。每次涂抹只采样一次，不让笔迹之间互相污染。 */
export function mosaicSample(source, block) {
  const sample = document.createElement('canvas');
  sample.width = Math.max(1, Math.ceil(source.width / block));
  sample.height = Math.max(1, Math.ceil(source.height / block));
  const ctx = sample.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, sample.width, sample.height);
  return sample;
}

/** 用标注字体测量最宽文本行，并按行高计算整个标注的范围。 */
export function textBox(ctx, mark) {
  ctx.save();
  ctx.font = (mark.bold ? '700 ' : '500 ') + mark.size + 'px ' + fontStack;
  const lines = mark.text.split('\n');
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width), mark.size * 0.5);
  ctx.restore();
  return { x: mark.a.x, y: mark.a.y, width, height: lines.length * mark.size * lineHeight };
}

/** 按标注的工具类型、笔宽和颜色将单个标注绘制到位图。 */
export function paintMark(ctx, mark) {
  ctx.save();
  const { a, tool, color, width } = mark;
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = ctx.lineCap = 'round';
  if (tool === 'mosaic') {
    const { pixels, region } = mark;
    ctx.imageSmoothingEnabled = false;
    const pattern = ctx.createPattern(pixels, 'no-repeat');
    pattern.setTransform(
      new DOMMatrix()
        .translate(region.x, region.y)
        .scale(region.width / pixels.width, region.height / pixels.height),
    );
    ctx.strokeStyle = ctx.fillStyle = pattern;
  }
  if (tool !== 'text') {
    const path = new Path2D(pathOf(mark));
    if (filled(mark)) ctx.fill(path);
    else ctx.stroke(path);
  }
  if (tool === 'text') {
    const { size, text, bold, backdrop } = mark;
    if (backdrop) {
      const box = textBox(ctx, mark);
      const pad = size * 0.16;
      ctx.fillStyle = backdrop;
      ctx.beginPath();
      ctx.roundRect(a.x - pad, a.y - pad, box.width + 2 * pad, box.height + 2 * pad, pad);
      ctx.fill();
      ctx.fillStyle = color;
    }
    ctx.font = (bold ? '700 ' : '500 ') + size + 'px ' + fontStack;
    ctx.textBaseline = 'middle';
    text
      .split('\n')
      .forEach((line, i) => ctx.fillText(line, a.x, a.y + (i + 0.5) * size * lineHeight));
  }
  ctx.restore();
}

/** 仅在导出或马赛克取样时合成位图。 */
export function renderDocument(canvas, image, transform, { frame, marks }) {
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  ctx.translate(-frame.x, -frame.y);
  paintSource(ctx, image, transform);
  for (const mark of marks) paintMark(ctx, mark);
}
