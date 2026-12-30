/** 通过应用的实际导出函数取得双倍分辨率 PNG，覆盖背景、代码、页眉与水印。 */
export async function exportCodeCard(mode) {
  const { renderCodeSnapshotCanvas, tokenizeSnapshotCode } =
    await import('/src/utils/snapshotExport.js');
  const { DEFAULT_QUICK_SNAPSHOT_PREFS } = await import('/src/store/useSnapshotStore.js');
  const code = [
    'export function greet(name) {',
    '\tif (!name) {',
    '\t  return "Hello, Moki!";',
    '\t}',
    '\treturn `Hello, ${name}!`;',
    '}',
  ].join('\n');
  const dark = mode === 'dark';
  const language = 'javascript';
  const tokens = await tokenizeSnapshotCode(code, language, dark);
  const canvas = await renderCodeSnapshotCanvas({
    ...DEFAULT_QUICK_SNAPSHOT_PREFS,
    tokens,
    dark,
    language,
    title: 'greet.js',
  });
  return canvas.toDataURL('image/png').split(',')[1];
}
