import { fontStack, lineHeight } from './paint';

/** 将元素边界换算为相对画布坐标。 */
function relativeRect(frame, { x, y, width, height }) {
  return {
    left: ((x - frame.x) / frame.width) * 100 + '%',
    top: ((y - frame.y) / frame.height) * 100 + '%',
    width: (width / frame.width) * 100 + '%',
    height: (height / frame.height) * 100 + '%',
  };
}

/** 按当前画面范围生成选区的百分比定位样式。 */
export function boxProps(frame, box) {
  return { style: relativeRect(frame, box) };
}

/** 将画布尺寸、缩放和平移状态映射到图片层样式。 */
export function paperProps(frame, transform) {
  return {
    style: {
      transform: 'translate(' + transform.x + 'px,' + transform.y + 'px)',
      '--sheet-width': frame.width + 'px',
      '--sheet-ratio': frame.width / frame.height,
      '--sheet-zoom': transform.scale,
    },
  };
}

/** 根据原图坐标、剩余空间与字体设置定位多行文本输入框。 */
export function typeProps(frame, text, options) {
  const { size, bold, color, backdrop } = options;
  return {
    style: {
      ...relativeRect(frame, {
        ...text.a,
        width: frame.x + frame.width - text.a.x,
        height: Math.max(
          size * lineHeight,
          Math.min(
            frame.y + frame.height - text.a.y,
            (text.value.split('\n').length + 0.3) * size * lineHeight,
          ),
        ),
      }),
      fontFamily: fontStack,
      fontWeight: bold ? 700 : 500,
      fontSize: (100 * size) / frame.width + 'cqw',
      lineHeight,
      color,
      caretColor: color,
      backgroundColor: backdrop || 'transparent',
    },
  };
}
