/** @file 图片预览的几何计算。坐标以窗格中心为原点，位移使用 CSS 像素。 */

/**
 * 初始位置居中，缩放基准是适配窗格后的布局尺寸。
 * @typedef {Object} ImageTransform
 * @property {number} x 水平位移。
 * @property {number} y 垂直位移。
 * @property {number} scale 相对于布局尺寸的缩放倍数。
 * @property {number} rotate 旋转角度，按 90 度递增或递减。
 * @property {boolean} flipX 是否水平翻转。
 * @property {boolean} flipY 是否垂直翻转。
 */
export const initialTransform = Object.freeze({
  x: 0,
  y: 0,
  scale: 1,
  rotate: 0,
  flipX: false,
  flipY: false,
});
/** 仅旋转和翻转会改变导出的像素，查看位置和缩放不写入图片。 */
export function hasImageOrientationChange({ rotate, flipX, flipY }) {
  return flipX !== flipY || (rotate + (flipX ? 180 : 0)) % 360 !== 0;
}

export const MIN_SCALE = 0.7;
export const MAX_SCALE = 50;

/** 将变换结果限制在指定边界。 */
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * 以指定锚点为中心缩放，在分栏编辑时也使用预览窗格自身的坐标。
 * @param {ImageTransform} previous 缩放前的变换。
 * @param {number} scale 目标倍数。
 * @param {{x:number,y:number}|null} point 指针或双指中心，省略时保持图片中心位置。
 * @param {number} [min=0.7] 允许的最小倍数。
 * @param {number} [max=50] 允许的最大倍数。
 * @returns {ImageTransform} 限制倍数后的变换，倍数未变时复用原对象。
 */
export function zoomAt(previous, scale, point, min = MIN_SCALE, max = MAX_SCALE) {
  const next = clamp(scale, min, max);
  if (next === previous.scale) return previous;
  const ratio = next / previous.scale;
  // 工具栏缩放保持平移后的位置，滚轮和双指操作提供明确的锚点。
  const x = point?.x ?? previous.x;
  const y = point?.y ?? previous.y;
  return {
    ...previous,
    x: x + (previous.x - x) * ratio,
    y: y + (previous.y - y) * ratio,
    scale: next,
  };
}

/**
 * 按旋转后的宽高限制平移，窗格或图片尺寸尚不可用时保持当前状态。
 * @param {ImageTransform} transform 待约束的图片变换。
 * @param {{width:number,height:number}} image 变换前的布局尺寸。
 * @param {{width:number,height:number}} viewport 预览窗格尺寸。
 * @returns {ImageTransform} 位移在允许范围内时复用原对象。
 */
export function constrainToPane(transform, image, viewport) {
  if (!image?.width || !image.height || !viewport?.width || !viewport.height) return transform;
  const sideways = transform.rotate % 180 !== 0;
  const width = (sideways ? image.height : image.width) * transform.scale;
  const height = (sideways ? image.width : image.height) * transform.scale;
  // 横向适配时图宽恰好等于窗格宽度，仍留出有限的平移余量。窗格裁切超出的部分。
  const panRoom = Math.min(viewport.width / 8, 96);
  const dx = Math.max(Math.abs(width - viewport.width) / 2, panRoom);
  const dy = Math.abs(height - viewport.height) / 2;
  const x = clamp(transform.x, -dx, dx);
  const y = clamp(transform.y, -dy, dy);
  return x === transform.x && y === transform.y ? transform : { ...transform, x, y };
}

/**
 * 将平移、缩放、翻转和旋转按固定顺序组合成 img 可直接使用的样式属性。
 * @param {ImageTransform} transform 经过窗格边界约束的变换。
 * @returns {{style: import('react').CSSProperties}} 传给图片元素的属性。
 */
export function imageTransformProps({ x, y, scale, rotate, flipX, flipY }) {
  const sx = flipX ? -scale : scale;
  const sy = flipY ? -scale : scale;
  return {
    style: { transform: `translate3d(${x}px, ${y}px, 0) scale(${sx}, ${sy}) rotate(${rotate}deg)` },
  };
}
