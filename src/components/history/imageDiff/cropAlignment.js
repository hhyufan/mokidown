// 只用少量有辨识度的颜色定位。重复纹理、透明背景和纯色块不能决定裁剪位置。
const grid = 16;
const maxHits = 64;
const minVotes = 4;

/** 在候选裁剪区域采样以判断原图偏移。 */
function sampleCrop(ctx, crop) {
  const samples = new Map();
  const cols = Math.min(grid, crop.width);
  const rows = Math.min(grid, crop.height);
  for (let row = 0; row < rows; row++) {
    const y = Math.floor(((row + 0.5) * crop.height) / rows);
    ctx.clearRect(0, 0, crop.width, 1);
    ctx.drawImage(crop.image, 0, y, crop.width, 1, 0, 0, crop.width, 1);
    const { data } = ctx.getImageData(0, 0, crop.width, 1);
    const pixels = new Uint32Array(data.buffer);
    for (let col = 0; col < cols; col++) {
      const x = Math.floor(((col + 0.5) * crop.width) / cols);
      if (!data[x * 4 + 3]) continue;
      const key = pixels[x];
      samples.set(key, samples.has(key) ? null : { x, y, hits: [] });
    }
  }
  for (const [key, point] of samples) if (!point) samples.delete(key);
  return samples;
}

/** 从两边的同色点推断平移。只有多个独立采样点指向同一位置时才尝试，合成时再验证整个区域。 */
export async function findCropOffset(ctx, full, crop, signal) {
  const samples = sampleCrop(ctx, crop);
  if (samples.size < minVotes) return null;
  const { width, height } = full;
  for (let top = 0; top < height; top += ctx.canvas.height) {
    if (signal.aborted) return null;
    const rows = Math.min(ctx.canvas.height, height - top);
    ctx.clearRect(0, 0, width, rows);
    ctx.drawImage(full.image, 0, -top);
    const pixels = new Uint32Array(ctx.getImageData(0, 0, width, rows).data.buffer);
    for (let i = 0; i < pixels.length; i++) {
      const point = samples.get(pixels[i]);
      if (!point) continue;
      const x = (i % width) - point.x;
      const y = top + Math.floor(i / width) - point.y;
      if (x < 0 || y < 0 || x + crop.width > width || y + crop.height > height) continue;
      if (point.hits.length < maxHits) point.hits.push(y * width + x);
      else samples.delete(pixels[i]);
    }
    if (samples.size < minVotes) return null;
    if (top + rows < height)
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
  }

  const votes = new Map();
  for (const { hits } of samples.values()) {
    for (const offset of hits) votes.set(offset, (votes.get(offset) || 0) + 1);
  }
  let best = 0;
  let second = 0;
  let match = null;
  for (const [offset, count] of votes) {
    if (count > best) {
      second = best;
      best = count;
      match = { x: offset % width, y: Math.floor(offset / width) };
    } else second = Math.max(second, count);
  }
  return best >= minVotes && best >= samples.size * 0.6 && best > second * 1.25 ? match : null;
}
