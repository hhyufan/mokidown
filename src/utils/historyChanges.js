export const historySourceDiffOptions = {
  ignoreTrimWhitespace: false,
  maxComputationTime: 5000,
};

/** 逐段列出所选差异在指定一侧覆盖的行范围。 */
function* selectedRanges(changes, selection, side) {
  if (!selection || !changes?.length) return;
  const selectedStart = selection.startLineNumber;
  // 跨行选区以首列结束时，末行没有被选中。
  const selectedEnd =
    selection.endLineNumber > selectedStart && selection.endColumn === 1
      ? selection.endLineNumber - 1
      : selection.endLineNumber;
  for (const change of changes) {
    const start =
      side === 'original' ? change.originalStartLineNumber : change.modifiedStartLineNumber;
    const end = side === 'original' ? change.originalEndLineNumber : change.modifiedEndLineNumber;
    if (!end) continue;
    const from = Math.max(selectedStart, start);
    const to = Math.min(selectedEnd, end);
    if (from <= to) yield { change, start, from, to };
  }
}

/** 提取差异块中新版超出旧版行数的新增部分，无额外行时返回 null。 */
export function historyAddition(change) {
  const {
    originalStartLineNumber,
    originalEndLineNumber,
    modifiedStartLineNumber,
    modifiedEndLineNumber,
  } = change;
  const paired = originalEndLineNumber ? originalEndLineNumber - originalStartLineNumber + 1 : 0;
  const firstAdded = modifiedStartLineNumber + paired;
  if (!modifiedEndLineNumber || firstAdded > modifiedEndLineNumber) return null;
  return { ...change, originalEndLineNumber: 0, modifiedStartLineNumber: firstAdded };
}

/** 保留差异块的替换或删除部分，截去新版末尾的额外新增行，纯新增块返回 null。 */
export function historyReplacement(change) {
  const { originalStartLineNumber: os, originalEndLineNumber: oe,
    modifiedStartLineNumber: ms, modifiedEndLineNumber: me } = change;
  if (!oe) return null;
  if (!me || oe - os >= me - ms) return change;
  return { ...change, modifiedEndLineNumber: ms + oe - os };
}

/** 检查指定一侧的非空选区是否覆盖差异行，跨行选区在末行首列结束时不计该行。 */
export function hasSelectedHistoryChanges(changes, selection, side) {
  if (
    !selection ||
    (selection.startLineNumber === selection.endLineNumber &&
      selection.startColumn === selection.endColumn)
  )
    return false;
  return !selectedRanges(changes, selection, side).next().done;
}

/**
 * 将选区触及的差异还原到当前文本，保留其他修改和当前换行格式。
 * 等长替换、纯新增和纯删除可按行恢复，其余不等长替换按整块恢复，避免错误配对。
 */
export function restoreSelectedHistoryChanges(
  original,
  modified,
  changes,
  selection,
  side = 'modified',
) {
  if (!selection || !changes?.length) return modified;
  const originalLines = original.split(/\r\n|\r|\n/);
  const emptyInsertion = !modified && changes.every((change) =>
    change.modifiedStartLineNumber === 0 && change.modifiedEndLineNumber === 0);
  const modifiedLines = emptyInsertion ? [] : modified.split(/\r\n|\r|\n/);
  const eol = modified.includes('\r\n') ? '\r\n' : modified.includes('\r') ? '\r' : '\n';
  const edits = [];
  for (const { change, start, from, to } of selectedRanges(changes, selection, side)) {
    const os = change.originalStartLineNumber,
      oe = change.originalEndLineNumber;
    const ms = change.modifiedStartLineNumber,
      me = change.modifiedEndLineNumber;
    const originalCount = oe === 0 ? 0 : oe - os + 1;
    const modifiedCount = me === 0 ? 0 : me - ms + 1;
    if (originalCount === modifiedCount && originalCount > 0) {
      const offset = from - start,
        count = to - from + 1;
      edits.push({
        at: ms - 1 + offset,
        count,
        lines: originalLines.slice(os - 1 + offset, os - 1 + offset + count),
      });
    } else if (modifiedCount === 0 && side === 'original') {
      edits.push({ at: ms, count: 0, lines: originalLines.slice(from - 1, to) });
    } else if (originalCount === 0 && side === 'modified') {
      edits.push({ at: from - 1, count: to - from + 1, lines: [] });
    } else {
      edits.push({
        at: me === 0 ? ms : ms - 1,
        count: modifiedCount,
        lines: oe === 0 ? [] : originalLines.slice(os - 1, oe),
      });
    }
  }
  if (edits.length === 0) return modified;
  for (const edit of edits.sort((a, b) => b.at - a.at))
    modifiedLines.splice(edit.at, edit.count, ...edit.lines);
  return modifiedLines.join(eol);
}
