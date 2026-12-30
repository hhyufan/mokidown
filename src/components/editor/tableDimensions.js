export const MAX_TABLE_ROWS = 100;
export const MAX_TABLE_COLUMNS = 30;

/** 将行列数转换为数字并校验整数范围，无效尺寸返回 null。 */
export function tableDimensions(rows, columns) {
  rows = Number(rows); columns = Number(columns);
  return Number.isInteger(rows) && rows >= 1 && rows <= MAX_TABLE_ROWS
    && Number.isInteger(columns) && columns >= 1 && columns <= MAX_TABLE_COLUMNS
    ? { rows, columns } : null;
}

/** 生成包含表头和分隔行的空 Markdown 表格。rows 包含表头，尺寸无效时返回空字符串。 */
export function tableMarkdown(rows, columns) {
  if (!tableDimensions(rows, columns)) return '';
  const line = `|${'   |'.repeat(columns)}\n`;
  return line + `|${' --- |'.repeat(columns)}\n` + line.repeat(rows - 1);
}
