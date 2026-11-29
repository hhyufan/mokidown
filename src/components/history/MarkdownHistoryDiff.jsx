import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from 'antd';
import MarkdownComparisonEditor from './MarkdownComparisonEditor';
import { useMarkdownComparisonAlignment } from './useMarkdownComparisonAlignment';

export const HISTORY_FOLD_CONTEXT = 1;
export const HISTORY_FOLD_MINIMUM = 2;
const MARKDOWN_FOLD_MINIMUM = 4;
const comparisonSides = ['original', 'modified'];
const EMPTY_COMPARISON = { rows: [], originalBlocks: [], modifiedBlocks: [] };

const lineCount = (row) => row.lastModified - row.firstModified + 1;

function foldRows(rows, foldState, previous) {
  const visible = [];
  const collapsedRanges = [];
  const appendRows = (start, end) => {
    for (let i = start; i < end; i++) visible.push(rows[i]);
  };
  let collapsedCount = 0;
  let expandedCount = 0;
  const preserved =
    previous && (previous.foldState === foldState || foldState.overrides.size)
      ? previous.collapsedRanges
      : null;
  if (!preserved && !rows.some((row) => row.changed)) {
    return { visible: rows, collapsedCount, expandedCount, collapsedRanges };
  }
  let rangeIndex = 0;
  const previousRange = (row) => {
    if (!preserved || row.firstOriginal == null) return undefined;
    while (preserved[rangeIndex]?.[1] < row.firstOriginal) rangeIndex++;
    const range = preserved[rangeIndex];
    return range && row.firstOriginal >= range[0] && row.lastOriginal <= range[1]
      ? range
      : undefined;
  };
  for (let start = 0; start < rows.length;) {
    if (rows[start].changed || rows[start].firstModified == null) {
      visible.push(rows[start++]);
      continue;
    }
    const existingRange = previousRange(rows[start]);
    let end = start + 1;
    while (
      end < rows.length &&
      !rows[end].changed &&
      rows[end].firstModified != null &&
      previousRange(rows[end]) === existingRange
    )
      end++;
    // Keep a line of context next to changes without cutting into a Markdown block.
    const first =
      rows[start - 1]?.changed && lineCount(rows[start]) <= HISTORY_FOLD_CONTEXT
        ? start + 1
        : start;
    const last =
      rows[end]?.changed && lineCount(rows[end - 1]) <= HISTORY_FOLD_CONTEXT ? end - 1 : end;
    const group = rows.slice(first, last);
    const count = group.length ? group.at(-1).lastModified - group[0].firstModified + 1 : 0;
    const firstOriginal = group.find((row) => row.firstOriginal != null)?.firstOriginal;
    const lastOriginal = group.findLast((row) => row.lastOriginal != null)?.lastOriginal;
    if (
      firstOriginal == null ||
      count < MARKDOWN_FOLD_MINIMUM ||
      !group.some(({ hasContent }) => hasContent)
    ) {
      appendRows(start, end);
    } else {
      const hiddenStart = group[0].firstModified;
      const hiddenEnd = group.at(-1).lastModified;
      const key = `fold:${firstOriginal}:${lastOriginal}`;
      const expanded =
        foldState.overrides.get(key) ?? (preserved ? !existingRange : foldState.defaultExpanded);
      appendRows(start, first);
      if (expanded) {
        expandedCount++;
        visible.push({ ...group[0], expandedFold: { key } });
        appendRows(first + 1, last);
      } else {
        collapsedCount++;
        collapsedRanges.push([firstOriginal, lastOriginal]);
        visible.push({
          key,
          count,
          fold: true,
          firstModified: hiddenStart,
          lastModified: hiddenEnd,
          firstOriginal,
          lastOriginal,
        });
      }
      appendRows(last, end);
    }
    start = end;
  }
  return { visible, collapsedCount, expandedCount, collapsedRanges };
}

function comparisonLayout(rows, blocks, side) {
  const rowByLine = [];
  const foldedLines = [];
  const changes = [];
  const syncByLine = new Map();
  const suffix = side === 'original' ? 'Original' : 'Modified';
  for (const row of rows) {
    const start = row[`first${suffix}`];
    const end = row[`last${suffix}`];
    if (start == null) continue;
    if (row.fold) {
      for (let line = start; line <= end; line++) foldedLines[line] = true;
      continue;
    }
    for (let line = start; line <= end; line++) rowByLine[line] = row.key;
    for (const point of row.syncPoints ?? []) {
      syncByLine.set(point[side], { key: point.key, row: row.key, striped: point.gapSide === side });
    }
    for (const hunk of row.hunks) {
      for (const { line, inline } of hunk[`${side}Changes`]) changes[line] = inline;
    }
  }
  return { blocks, rowByLine, foldedLines, changes, syncByLine, side, keys: rows.map(({ key }) => key) };
}

function DiffCell({ row, side }) {
  const tone = side === 'original' ? 'removed' : 'added';
  const [firstLine, lastLine] = side === 'original'
    ? [row.firstOriginal, row.lastOriginal]
    : [row.firstModified, row.lastModified];
  const opposite = side === 'original' ? 'modified' : 'original';
  return (
    <div className="history-markdown-diff__cell" data-side={side}>
      {row.hunks.map((hunk) => {
        const marks = hunk[`${side}Changes`];
        const { start, length } = hunk[`${side}Range`];
        const tail = length > 0 && start + length - 1 === lastLine &&
          length < hunk[`${opposite}Range`].length;
        return (
          <DiffHunk
            key={hunk.key}
            side={side}
            tone={tone}
            marks={marks}
            start={start}
            length={length}
            tail={tail}
            empty={lastLine == null}
            atStart={firstLine === start}
            atEnd={lastLine === start + length - 1}
          />
        );
      })}
    </div>
  );
}

function DiffHunk({ side, tone, marks, start, length, tail, empty, atStart, atEnd }) {
  return (
    <>
      {(length > 0 || empty) && (
        <span
          className="history-markdown-diff__background"
          data-history-background
          data-side={side}
          data-kind={length > 0 ? tone : 'gap'}
          data-first-line={length > 0 ? marks[0]?.line ?? start : undefined}
          data-last-line={length > 0 ? marks.at(-1)?.line ?? start + length - 1 : undefined}
          data-row-start={atStart || undefined}
          data-row-end={atEnd || undefined}
          aria-hidden="true"
        />
      )}
      {marks.map(({ line }) => (
        <span className="history-markdown-diff__line" data-history-change-line={line}
          aria-hidden="true" key={line}>
          <span className="history-markdown-diff__marker">{tone === 'removed' ? '−' : '+'}</span>
        </span>
      ))}
      {tail && <span className="history-markdown-diff__gap-tail" aria-hidden="true" />}
    </>
  );
}

export default function MarkdownHistoryDiff({
  tabId,
  original,
  originalPath,
  modifiedPath,
  draftContent,
  comparison,
  typography,
  previewBoundsRef,
  hidden,
  foldState,
  ready,
  busy,
  onRevert,
  onToggleFold,
  onFoldSummary,
  onDraftChange,
  onAlignedChange,
}) {
  const { t } = useTranslation();
  const scrollRef = useRef(null);
  const previousFolds = useRef(null);
  const { rows, originalBlocks, modifiedBlocks } = comparison ?? EMPTY_COMPARISON;
  const { visible, collapsedCount, expandedCount, collapsedRanges } = useMemo(
    () => foldRows(rows, foldState, previousFolds.current),
    [rows, foldState],
  );
  useLayoutEffect(() => {
    if (comparison) previousFolds.current = { foldState, collapsedRanges };
  }, [comparison, foldState, collapsedRanges]);
  useEffect(() => () => onAlignedChange?.(false), [onAlignedChange]);
  useMarkdownComparisonAlignment(scrollRef, visible, () => onAlignedChange?.(true), Boolean(comparison));
  useEffect(() => {
    onFoldSummary({ collapsedCount, expandedCount });
  }, [collapsedCount, expandedCount, onFoldSummary]);
  const originalLayout = useMemo(
    () => comparisonLayout(visible, originalBlocks, 'original'),
    [visible, originalBlocks],
  );
  const modifiedLayout = useMemo(
    () => comparisonLayout(visible, modifiedBlocks, 'modified'),
    [visible, modifiedBlocks],
  );

  return (
    <div
      ref={scrollRef}
      className="history-markdown-diff history-markdown-draft"
      aria-busy={!ready}
      data-comparison-zoom="preview"
      hidden={hidden}
    >
      <div className="history-markdown-draft__layout">
        {visible.map((row) => {
          if (row.fold) {
            const action = t('history.expandHiddenLines', { count: row.count });
            return (
              <div
                className="history-markdown-diff__row"
                key={row.key}
                data-history-row={row.key}
                data-fold
              >
                {comparisonSides.map((side) => (
                  <button
                    key={side}
                    className="history-markdown-diff__fold"
                    type="button"
                    aria-label={action}
                    aria-expanded={false}
                    onClick={() => onToggleFold(row, true)}
                  >
                    <span className="codicon codicon-unfold" aria-hidden="true" />
                    <span>{t('history.hiddenLines', { count: row.count })}</span>
                  </button>
                ))}
              </div>
            );
          }
          return (
            <div
              className="history-markdown-diff__row"
              key={row.key}
              data-history-row={row.key}
              data-changed={row.changed || undefined}
            >
              {row.expandedFold &&
                comparisonSides.map((side) => (
                  <Tooltip
                    key={side}
                    title={t('history.foldUnchangedRegion')}
                    mouseEnterDelay={0.3}
                  >
                    <button
                      type="button"
                      className="history-markdown-diff__fold-action"
                      data-side={side}
                      aria-label={t('history.foldUnchangedRegion')}
                      aria-expanded={true}
                      onClick={() => onToggleFold(row.expandedFold, false)}
                    >
                      <span className="codicon codicon-fold" aria-hidden="true" />
                    </button>
                  </Tooltip>
                ))}
              {row.changed && (
                <>
                  <DiffCell side="original" row={row} />
                  <DiffCell side="modified" row={row} />
                </>
              )}
              {onRevert && ['left', 'right'].map((direction) => {
                const actions = row.hunks.filter((hunk) => hunk.direction === direction);
                const side = direction === 'right' ? 'original' : 'modified';
                const label = t(
                  direction === 'left' ? 'history.revertAddedBlock' : 'history.revertBlock',
                );
                return (
                  actions.length > 0 && (
                    <div
                      className="history-markdown-diff__revert-actions"
                      data-direction={direction}
                      key={direction}
                    >
                      {actions.map((hunk) => (
                        <Tooltip
                          key={hunk.key}
                          title={label}
                          placement="top"
                          mouseEnterDelay={0.3}
                        >
                          <button
                            type="button"
                            className="history-markdown-diff__revert"
                            data-history-line={hunk[`${side}Range`].start}
                            data-history-anchor-line={hunk[`${side}Changes`][0]?.line}
                            disabled={busy || !ready}
                            aria-label={label}
                            onClick={() => onRevert(hunk.change)}
                          >
                            <span
                              className={`codicon codicon-arrow-${direction}`}
                              aria-hidden="true"
                            />
                          </button>
                        </Tooltip>
                      ))}
                    </div>
                  )
                );
              })}
            </div>
          );
        })}
        <MarkdownComparisonEditor
          tabId={tabId}
          content={original}
          typography={typography}
          layout={comparison ? originalLayout : null}
          previewBoundsRef={previewBoundsRef}
          filePath={originalPath}
          readOnly
        />
        <MarkdownComparisonEditor
          tabId={tabId}
          side="modified"
          content={draftContent}
          typography={typography}
          filePath={modifiedPath}
          readOnly={!onDraftChange}
          layout={comparison && ready ? modifiedLayout : null}
          previewBoundsRef={previewBoundsRef}
          onDraftChange={onDraftChange}
          boundsRef={scrollRef}
          busy={busy}
        />
      </div>
    </div>
  );
}
