import { findCropOffset } from './cropAlignment';

/** 默认以中心对齐。奇数差值多出的一像素放在右侧或下侧。 */
export function centeredBox(frame, { width, height }) {
  return {
    x: Math.floor((frame.width - width) / 2),
    y: Math.floor((frame.height - height) / 2),
    width,
    height,
  };
}

/** 从两份原始像素统计变化。混合色不能用作判断依据，例如不透明黑色变透明。 */
export function comparePixels(before, after, width, top, crop) {
  let changed = 0;
  let compared = 0;
  let matched = 0;
  for (let i = 0; i < before.length; i += 4) {
    const alpha = before[i + 3];
    if (!alpha && !after[i + 3]) continue;
    const different =
      alpha !== after[i + 3] ||
      before[i] !== after[i] ||
      before[i + 1] !== after[i + 1] ||
      before[i + 2] !== after[i + 2];
    if (different) changed++;
    if (!crop) continue;
    const x = ((i / 4) % width) - crop.x;
    const y = top + Math.floor(i / 4 / width) - crop.y;
    if (x >= 0 && x < crop.width && y >= 0 && y < crop.height) {
      compared++;
      if (!different) matched++;
    }
  }
  return { changed, compared, matched };
}

/** 分条比对原始像素，切换标签或收到新的磁盘版本时可以中断。 */
async function measure(ctx, frame, left, right, signal, crop) {
  const { width, height } = frame;
  /** 计算有效图片边界。 */
  const box = (item) => (item === crop?.source ? crop : centeredBox(frame, item));
  const leftBox = box(left);
  const rightBox = box(right);
  let changed = 0;
  let compared = 0;
  let matched = 0;
  /** 按原图坐标读取像素。 */
  const read = (item, bounds, y, rows) => {
    ctx.clearRect(0, 0, width, rows);
    ctx.drawImage(item.image, bounds.x, bounds.y - y);
    return ctx.getImageData(0, 0, width, rows).data;
  };
  for (let y = 0; y < height; y += ctx.canvas.height) {
    if (signal.aborted) return null;
    const rows = Math.min(ctx.canvas.height, height - y);
    const before = read(left, leftBox, y, rows);
    const after = read(right, rightBox, y, rows);
    const stats = comparePixels(before, after, width, y, crop);
    changed += stats.changed;
    compared += stats.compared;
    matched += stats.matched;
    if (y + rows < height)
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
  }
  return { leftBox, rightBox, changed, compared, matched, crop };
}

/** 只还原可完全包含的原尺寸裁剪。同尺寸图片里的位置变化属于差异。 */
export async function compareImages(left, right, signal) {
  const width = Math.max(left.width, right.width);
  const height = Math.max(left.height, right.height);
  const frame = { width, height };
  const strip = document.createElement('canvas');
  strip.width = width;
  strip.height = Math.min(height, Math.max(1, Math.floor(262144 / width)));
  const ctx = strip.getContext('2d', { willReadFrequently: true });
  try {
    /** 判断像素是否覆盖对应区域。 */
    const fills = (item) => item.width === width && item.height === height;
    if (fills(left) !== fills(right)) {
      const [full, source] = fills(left) ? [left, right] : [right, left];
      const offset = await findCropOffset(ctx, full, source, signal);
      if (signal.aborted) return null;
      if (offset) {
        const crop = { ...offset, width: source.width, height: source.height, source };
        const result = await measure(ctx, frame, left, right, signal, crop);
        if (!result) return null;
        // 允许少量标注，但不能只凭几处相同的图标或背景就移动整张图。
        if (result.matched >= result.compared * 0.85) return result;
      }
    }
    return await measure(ctx, frame, left, right, signal);
  } finally {
    strip.width = strip.height = 0;
  }
}

/** 只压暗裁剪框外已有的像素，保留透明背景和框内的原始颜色。 */
function shadeOutside(ctx, { x, y, width, height }, accent) {
  const { width: w, height: h } = ctx.canvas;
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(13, 23, 46, 0.58)';
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.rect(x, y, width, height);
  ctx.fill('evenodd');

  const stroke = Math.max(1, Math.round(Math.max(w, h) / 650));
  const length = Math.min(stroke * 10, width / 4, height / 4);
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineWidth = stroke;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.strokeRect(x - stroke / 2, y - stroke / 2, width + stroke, height + stroke);
  ctx.strokeStyle = accent;
  ctx.lineWidth = stroke * 2;
  ctx.beginPath();
  for (const dx of [1, -1]) {
    for (const dy of [1, -1]) {
      const cx = dx === 1 ? x - stroke : x + width + stroke;
      const cy = dy === 1 ? y - stroke : y + height + stroke;
      ctx.moveTo(cx + dx * length, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * length);
    }
  }
  ctx.stroke();
}

/** 显示、复制与导出共用同一张画布。切换呈现方式不重新搜索或统计像素。 */
export function paintDifference(canvas, result, highlightCrop) {
  const { left, right, leftBox, rightBox, crop, compared, matched } = result;
  const ctx = canvas.getContext('2d');
  ctx.save();
  try {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (highlightCrop && crop && compared === matched) {
      ctx.drawImage(crop.source === left ? right.image : left.image, 0, 0);
    } else {
      ctx.drawImage(left.image, leftBox.x, leftBox.y);
      ctx.globalCompositeOperation = 'difference';
      ctx.drawImage(right.image, rightBox.x, rightBox.y);
    }
    if (highlightCrop && crop) {
      if (compared !== matched) {
        // 局部标注仍显示差值，用淡淡的原图标明这些变化发生在哪里。
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.4;
        ctx.drawImage(crop.source.image, crop.x, crop.y);
        ctx.globalAlpha = 1;
      }
      shadeOutside(ctx, crop, getComputedStyle(canvas).getPropertyValue('--accent').trim());
    }
  } finally {
    ctx.restore();
  }
}
