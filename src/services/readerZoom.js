const DEFAULT_FONT_SIZE = 14;
const DEFAULT_LINE_HEIGHT = 24;

/** 限制阅读字号的可用范围。 */
function clampFontSize(value) {
  return Math.max(10, Math.min(24, value));
}

/** 生成缩放后的排版设置。 */
function typographyUpdate(fontSize, lineHeight, nextFontSize) {
  return {
    fontSize: nextFontSize,
    lineHeight: Math.round((lineHeight / fontSize) * nextFontSize),
  };
}

/**
 * 按字号增量计算阅读器配置补丁，字号限制为 10 至 24，按原行高与字号的比例重新取整行高。
 * @param {object} config 当前排版设置。启用 previewZoomSync 时，编辑器和预览分别从各自字号同步步进。
 * @param {number} step 字号增量，负值表示缩小。
 * @returns {object} 可直接合并的配置字段，不修改传入的配置。
 */
export function buildReaderZoomUpdate(config, step) {
  const editorFontSize = config.fontSize || DEFAULT_FONT_SIZE;
  const editorLineHeight = config.lineHeight || DEFAULT_LINE_HEIGHT;
  const previewFontSize = config.previewFontSize || editorFontSize;
  const previewLineHeight = config.previewLineHeight || editorLineHeight;

  if (config.previewZoomSync) {
    const nextEditorSize = clampFontSize(editorFontSize + step);
    const nextPreviewSize = clampFontSize(previewFontSize + step);
    const editor = typographyUpdate(editorFontSize, editorLineHeight, nextEditorSize);
    const preview = typographyUpdate(previewFontSize, previewLineHeight, nextPreviewSize);
    return {
      fontSize: editor.fontSize,
      lineHeight: editor.lineHeight,
      previewFontSize: preview.fontSize,
      previewLineHeight: preview.lineHeight,
    };
  }

  const nextPreviewSize = clampFontSize(previewFontSize + step);
  return {
    previewFontSize: nextPreviewSize,
    previewLineHeight: Math.round((previewLineHeight / previewFontSize) * nextPreviewSize),
  };
}
