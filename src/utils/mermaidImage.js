import { canvasToPngBlob } from './imageExport';

const svgType = 'image/svg+xml';

function svgUrl(markup) {
  return 'data:' + svgType + ';charset=utf-8,' + encodeURIComponent(markup);
}

/** 取已渲染的图，保留原始坐标系、标记和主题，移除仅用于适配正文宽度的缩放。 */
export function captureMermaidImage(source) {
  const svg = source.cloneNode(true);
  const box = source.viewBox.baseVal;
  const { width, height } = box.width > 0 && box.height > 0 ? box : source.getBoundingClientRect();
  if (!width || !height) throw new Error('Empty Mermaid diagram');
  if (!box.width || !box.height) svg.setAttribute('viewBox', [0, 0, width, height].join(' '));
  for (const property of ['width', 'height', 'max-width', 'max-height']) {
    svg.style.removeProperty(property);
  }
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));

  const style = getComputedStyle(source);
  svg.style.color = style.color;
  svg.style.fontFamily = style.fontFamily;
  for (const name of ['--font-app', '--text', '--accent', '--border', '--bg']) {
    const value = style.getPropertyValue(name).trim();
    if (value) svg.style.setProperty(name, value);
  }
  // 图表本身通常透明，独立打开后也需要与线条、标签匹配的纸色。
  if (style.backgroundColor === 'rgba(0, 0, 0, 0)') {
    svg.style.backgroundColor = source.parentElement.dataset.mermaidPaper || 'var(--bg, white)';
  }
  const markup = new XMLSerializer().serializeToString(svg);
  return { markup, src: svgUrl(markup), width, height };
}

/** 纯文本粘贴得到完整 XML，同时为支持 SVG 剪贴板类型的绘图软件提供矢量内容。 */
export async function copyMermaidSvg({ markup }) {
  if (window.ClipboardItem?.supports?.(svgType) && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        [svgType]: new Blob([markup], { type: svgType }),
        'text/plain': new Blob([markup], { type: 'text/plain' }),
      })]);
      return;
    } catch {
      // 部分 WebView 声明支持 SVG，却只允许写入文本。
    }
  }
  await navigator.clipboard.writeText(markup);
}

/** 从矢量原图栅格化，独立于预览窗口大小、平移和旋转。小图保证长边至少 3200px。 */
export async function mermaidPng({ width, height, markup }) {
  const edge = Math.max(width, height);
  const scale = Math.min(
    Math.max(4, 3200 / edge),
    8192 / edge,
    Math.sqrt(32_000_000 / (width * height)),
  );
  const pixelWidth = Math.max(1, Math.round(width * scale));
  const pixelHeight = Math.max(1, Math.round(height * scale));
  // 保留 viewBox，在解码前明确输出尺寸，避免 WebView 先按小图栅格化再放大。
  const svg = new DOMParser().parseFromString(markup, svgType).documentElement;
  svg.setAttribute('width', String(pixelWidth));
  svg.setAttribute('height', String(pixelHeight));
  const image = new Image();
  image.src = svgUrl(new XMLSerializer().serializeToString(svg));
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  try {
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasToPngBlob(canvas);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
