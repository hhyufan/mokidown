import { DefaultLinesDiffComputer } from 'monaco-editor/esm/vs/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer.js';
import { historySourceDiffOptions } from '../../utils/historyChanges';
import { alignBlocks, parseDocument } from './markdownHistoryModel';

/** 标记参与变化的文档行。 */
function markLines(range, innerChanges, side, lines) {
  const marks = [];
  const byLine = new Map();
  for (const change of innerChanges) {
    const { startLineNumber, endLineNumber, startColumn, endColumn } = change[side];
    const first = Math.max(range.startLineNumber, startLineNumber);
    const last = Math.min(range.endLineNumberExclusive - 1, endLineNumber);
    for (let line = first; line <= last; line++) {
      const from = line === startLineNumber ? startColumn : 1;
      const to = line === endLineNumber ? endColumn : lines[line - 1].length + 1;
      if (to <= from) continue;
      if (!byLine.has(line)) byLine.set(line, []);
      byLine.get(line).push({ from, to });
    }
  }
  for (let line = range.startLineNumber; line < range.endLineNumberExclusive; line++) {
    if (lines[line - 1].trim()) marks.push({ line, inline: byLine.get(line) ?? [] });
  }
  return marks;
}

/** 汇总区块内的变更范围。 */
function describeHunk({ original, modified, innerChanges }, left, right) {
  // 沿用 Monaco 的 getLineChanges 行号约定，插入或删除时空侧的结束行记为 0。
  const change = {
    originalStartLineNumber: original.startLineNumber - Number(original.isEmpty),
    originalEndLineNumber: original.isEmpty ? 0 : original.endLineNumberExclusive - 1,
    modifiedStartLineNumber: modified.startLineNumber - Number(modified.isEmpty),
    modifiedEndLineNumber: modified.isEmpty ? 0 : modified.endLineNumberExclusive - 1,
  };
  const inline = original.isEmpty || modified.isEmpty ? [] : innerChanges ?? [];
  return {
    key: `${original.startLineNumber}:${modified.startLineNumber}`,
    change,
    direction: original.isEmpty ? 'left' : 'right',
    originalRange: { start: original.startLineNumber, length: original.length },
    modifiedRange: { start: modified.startLineNumber, length: modified.length },
    originalChanges: markLines(original, inline, 'originalRange', left),
    modifiedChanges: markLines(modified, inline, 'modifiedRange', right),
  };
}

/** 解析并缓存原文档，返回可重复接收修改稿的比较函数。按源码差异计算行内标记，再按 Markdown 块对齐两侧。 */
export function createMarkdownHistoryComparison(originalSource) {
  const original = parseDocument(originalSource);
  const diffComputer = new DefaultLinesDiffComputer();

  return (modifiedSource) => {
    const modified = modifiedSource === originalSource ? original : parseDocument(modifiedSource);
    const changes = modified === original ? [] : diffComputer.computeDiff(original.lines, modified.lines, {
      ignoreTrimWhitespace: historySourceDiffOptions.ignoreTrimWhitespace,
      maxComputationTimeMs: historySourceDiffOptions.maxComputationTime,
      computeMoves: false,
    }).changes;
    const hunks = changes.map((change) => describeHunk(change, original.lines, modified.lines));
    return {
      identical: !hunks.length,
      rows: alignBlocks(original, modified, hunks),
      originalBlocks: original.anchors,
      modifiedBlocks: modified.anchors,
    };
  };
}
