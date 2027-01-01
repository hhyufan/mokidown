import { $prose, $view } from '@milkdown/kit/utils';
import { tableCellSchema, tableHeaderSchema, tableSchema } from '@milkdown/kit/preset/gfm';
import { parserCtx } from '@milkdown/kit/core';
import { Fragment, Slice } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state';
import { CellSelection, TableMap } from '@milkdown/kit/prose/tables';
import i18n from '@/i18n';
import { MAX_TABLE_ROWS, MAX_TABLE_COLUMNS, tableDimensions } from './tableDimensions';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import TablePicker from './TablePicker';
import { matchesHotkey } from '@hooks/useHotkeys';
import { markdownPopupScroller } from './editorPopupPlacement';
import { characterEscapeMarkName, writeInlineContent } from './milkdownRawText';
import { tsvToMarkdownTable } from './milkdownMarkdownPaste';
import { mathMarkName } from './milkdownMathMark';

/**
 * 鼠标离开表格后延迟收起工具的时长。
 *
 * 短暂延迟避免鼠标擦过边缘时让布局反复收放。
 */
const TOOL_HIDE_DELAY = 180;

/** 创建首行为表头的空表格，rows 包含表头。尺寸超限时返回 null。 */
export function createEditingTable(schema, rows, columns) {
  if (!tableDimensions(rows, columns)) return null;
  return schema.nodes.table.create(null, Array.from({ length: rows }, (_, row) => (
    schema.nodes[row ? 'table_row' : 'table_header_row'].create(null,
      Array.from({ length: columns }, () => schema.nodes[row ? 'table_cell' : 'table_header'].createAndFill()))
  )));
}

/** 将整表、单元格或文本选区换算为表格位置和行列范围。下边界和右边界不包含在内。 */
export function editingTableContext(state) {
  const { selection } = state;
  let table, pos;
  if (selection instanceof NodeSelection && selection.node.type.name === 'table') {
    table = selection.node; pos = selection.from;
  } else {
    const $cell = selection instanceof CellSelection ? selection.$anchorCell : selection.$from;
    for (let depth = $cell.depth; depth > 0; depth--) {
      if ($cell.node(depth).type.name === 'table') { table = $cell.node(depth); pos = $cell.before(depth); break; }
    }
  }
  if (!table) return null;
  const map = TableMap.get(table);
  let top = 0, bottom = map.height, left = 0, right = map.width;
  if (selection.node !== table) {
    /** 计算单元格在表格内的偏移。 */
    const cellOffset = ($cell) => {
      if (selection instanceof CellSelection) return $cell.pos - pos - 1;
      for (let depth = $cell.depth; depth > 0; depth--) {
        if (['cell', 'header_cell'].includes($cell.node(depth).type.spec.tableRole)) return $cell.before(depth) - pos - 1;
      }
      return map.map[0];
    };
    const anchor = map.findCell(cellOffset(selection instanceof CellSelection ? selection.$anchorCell : selection.$from));
    const head = selection instanceof CellSelection ? map.findCell(cellOffset(selection.$headCell)) : anchor;
    top = Math.min(anchor.top, head.top); bottom = Math.max(anchor.bottom, head.bottom);
    left = Math.min(anchor.left, head.left); right = Math.max(anchor.right, head.right);
  }
  return { table, pos, map, top, bottom, left, right };
}

/** 换算单元格的文档位置。 */
function cellPosition(table, pos, row, col) {
  const map = TableMap.get(table);
  return pos + 1 + map.map[row * map.width + col];
}

/**
 * 按当前选区选择、增删行列或调整整表尺寸。省略 dispatch 可检查命令是否适用。
 * 删除全部行或列时以空段落替换表格，为光标保留落点。
 */
export function editTable(state, dispatch, action, dimensions) {
  const context = editingTableContext(state);
  if (!context) return false;
  const { table, pos, map, top, bottom, left, right } = context;
  if (action === 'selectRow' || action === 'selectColumn') {
    const first = cellPosition(table, pos, action === 'selectRow' ? top : 0, action === 'selectRow' ? 0 : left);
    const last = cellPosition(table, pos, action === 'selectRow' ? bottom - 1 : map.height - 1, action === 'selectRow' ? map.width - 1 : right - 1);
    dispatch?.(state.tr.setSelection(CellSelection.create(state.doc, first, last)));
    return true;
  }
  if (action === 'resize' && !tableDimensions(dimensions?.rows, dimensions?.columns)) return false;
  let grid = Array.from({ length: map.height }, (_, row) => Array.from({ length: map.width }, (_, col) => {
    const offset = map.map[row * map.width + col], rect = map.findCell(offset);
    return rect.top === row && rect.left === col ? table.nodeAt(offset) : null;
  }));
  let row = top, col = left;
  switch (action) {
    case 'addRowBefore': grid.splice(top, 0, Array(map.width).fill(null)); break;
    case 'addRowAfter': grid.splice(bottom, 0, Array(map.width).fill(null)); row = bottom; break;
    case 'addColumnBefore': grid.forEach((cells) => cells.splice(left, 0, null)); break;
    case 'addColumnAfter': grid.forEach((cells) => cells.splice(right, 0, null)); col = right; break;
    case 'deleteRow': grid.splice(top, bottom - top); break;
    case 'deleteColumn': grid.forEach((cells) => cells.splice(left, right - left)); break;
    case 'resize':
      grid = Array.from({ length: dimensions.rows }, (_, r) => Array.from({ length: dimensions.columns }, (_, c) => grid[r]?.[c] || null));
      break;
    case 'pasteCells': {
      const source = dimensions?.table;
      if (source?.type.name !== 'table') return false;
      const height = Math.max(map.height, top + source.childCount);
      const width = Math.max(map.width, left + source.firstChild.childCount);
      if (!tableDimensions(height, width)) return false;
      grid = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => {
        const current = grid[r]?.[c];
        const pasted = source.maybeChild(r - top)?.maybeChild(c - left);
        return current && pasted ? current.copy(pasted.content) : pasted || current || null;
      }));
      break;
    }
    case 'deleteTable': grid = []; break;
    default: return false;
  }
  if (!grid.length || !grid[0].length) {
    const tr = state.tr.replaceWith(pos, pos + table.nodeSize, state.schema.nodes.paragraph.create());
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
    return true;
  }
  if (!tableDimensions(grid.length, grid[0].length)) return false;
  const rows = grid.map((cells, r) => state.schema.nodes[r ? 'table_row' : 'table_header_row'].create(null,
    cells.map((cell, c) => {
      const type = state.schema.nodes[r ? 'table_cell' : 'table_header'];
      const attrs = { ...cell?.attrs, colspan: 1, rowspan: 1, colwidth: null,
        alignment: grid[0][c]?.attrs.alignment || table.firstChild.child(Math.min(c, table.firstChild.childCount - 1)).attrs.alignment };
      return cell ? type.create(attrs, cell.content, cell.marks) : type.createAndFill(attrs);
    })));
  const next = table.type.create(table.attrs, rows);
  row = Math.min(row, rows.length - 1); col = Math.min(col, grid[0].length - 1);
  const tr = state.tr.replaceWith(pos, pos + table.nodeSize, next);
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, cellPosition(next, pos, row, col) + 2)).scrollIntoView());
  return true;
}

/** 按未转义的竖线拆分简写表头，保留各格中的链接、行内代码和其他富文本。 */
function splitHeaderCells(paragraph) {
  const cells = [[]];
  paragraph.forEach((child) => {
    if (!child.isText || child.marks.some((mark) => mark.type.name === characterEscapeMarkName)) {
      cells.at(-1).push(child);
      return;
    }
    const code = child.marks.some((mark) => mark.type.name === 'inlineCode');
    const parts = code ? [child.text] : child.text.split(/(?<!\\)\|/);
    parts.forEach((part, index) => {
      if (index) cells.push([]);
      if (part) cells.at(-1).push(paragraph.type.schema.text(part.replace(/\\\|/g, '|'), child.marks));
    });
  });
  if (cells.length < 3 || cells[0].length || cells.at(-1).length) return null;
  return cells.slice(1, -1).map((children) => {
    const cell = paragraph.type.create(null, children);
    const text = cell.textBetween(0, cell.content.size, '', '\ufffc');
    const start = text.length - text.trimStart().length;
    return cell.cut(start, start + text.trim().length);
  });
}

/** 处理建表简写、末格续行和整行整列删除。输入法确认候选或操作工具栏时放行按键。 */
export function handleTableKeyDown(view, event) {
  if (!view.editable || view.composing || event.isComposing || event.keyCode === 229) return false;
  if (event.target instanceof Element && event.target.closest('.moki-table__tools')) return false;
  const { selection } = view.state;
  const { $from, empty } = selection;
  const context = editingTableContext(view.state);
  if (['Enter', ' '].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    && !context && empty && $from.parent.type.name === 'paragraph' && $from.parentOffset === $from.parent.content.size) {
    const text = $from.parent.textContent;
    const size = text.match(/^(?:\|(\d+)[xX×](\d+)\||\/table\s+(\d+)[xX×](\d+))$/);
    const headers = event.key === 'Enter' && !size && /^\|.+\|$/.test(text) ? splitHeaderCells($from.parent) : null;
    const dimensions = size ? tableDimensions(Number(size[2] || size[4]), Number(size[1] || size[3])) : headers && tableDimensions(2, headers.length);
    if (dimensions) {
      let table = createEditingTable(view.state.schema, dimensions.rows, dimensions.columns);
      if (headers) {
        const header = view.state.schema.nodes.table_header_row.create(null,
          headers.map((paragraph) => view.state.schema.nodes.table_header.create(null, paragraph)));
        table = table.type.create(null, [header, table.child(1)]);
      }
      const pos = $from.before();
      const tr = view.state.tr.replaceWith(pos, $from.after(), table);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 4)).scrollIntoView());
      event.preventDefault(); return true;
    }
  }
  if (!context) return false;
  const inCell = selection instanceof TextSelection && $from.sameParent(selection.$to);
  if (inCell && matchesHotkey(event, 'markdownLineBreak')) {
    const br = view.state.schema.nodes.hardbreak.create();
    view.dispatch(view.state.tr.replaceSelectionWith(br, false).scrollIntoView());
    event.preventDefault(); return true;
  }
  // 上一次 Tab 会选中目标格的文字；此时再次 Tab 与光标停在末格时一样续行。
  if (inCell && matchesHotkey(event, 'markdownNextCellOrIndent')
    && context.bottom === context.map.height && context.right === context.map.width) {
    if (!editTable(view.state, view.dispatch, 'addRowAfter')) return false;
    const next = editingTableContext(view.state);
    const first = cellPosition(next.table, next.pos, next.map.height - 1, 0) + 2;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, first)).scrollIntoView());
    event.preventDefault(); return true;
  }
  if (['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
    let action;
    let hasContent = false;
    context.table.descendants((node) => { if (node.isText ? node.text.trim() : node.isLeaf) hasContent = true; });
    if (selection.node === context.table || (!hasContent && selection.empty)) action = 'deleteTable';
    else if (selection instanceof CellSelection) {
      if (selection.isRowSelection() && selection.isColSelection()) action = 'deleteTable';
      else if (selection.isRowSelection()) action = 'deleteRow';
      else if (selection.isColSelection()) action = 'deleteColumn';
    }
    if (action) { event.preventDefault(); return editTable(view.state, view.dispatch, action); }
  }
  return false;
}

/** 在单个格内粘贴多行纯文字时保留换行，只有明确的表格数据才能覆盖相邻格。 */
function pasteIntoCell(view, event, ctx) {
  const { state } = view;
  const { selection, schema } = state;
  if (!view.editable || !(selection instanceof TextSelection)
    || !selection.$from.sameParent(selection.$to) || !editingTableContext(state)) return false;
  const data = event.clipboardData;
  if (!data || data.files?.length || data.getData('text/html')) return false;
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
  if (!text.includes('\n')) return false;
  /** 用同一个粘贴事务标记文字和表格，方便整次撤销。 */
  const paste = (tr) => view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
  if (text.includes('\t') || text.includes('|')) {
    const doc = ctx.get(parserCtx)(tsvToMarkdownTable(text) || text);
    if (doc?.childCount === 1 && doc.firstChild.type.name === 'table'
      && editTable(state, paste, 'pasteCells', { table: doc.firstChild })) return true;
  }
  const children = [];
  text.split('\n').forEach((line, index) => {
    if (index) children.push(schema.nodes.hardbreak.create());
    if (line) children.push(schema.text(line));
  });
  paste(state.tr.replaceSelection(new Slice(Fragment.fromArray(children), 0, 0)));
  return true;
}

/** 跨格时 ProseMirror 只保证选区末端可见，横向补足被裁掉的格首，同时保持正文滚动位置。 */
function revealNavigatedCell(view, previous) {
  if (view.isDestroyed || view.state.selection.eq(previous) || !view.hasFocus()) return;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection)) return;
  const { node } = view.domAtPos(selection.head);
  const cell = (node instanceof Element ? node : node.parentElement)?.closest('th,td');
  const scroller = cell?.closest('.moki-table__scroll');
  if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
  const rect = cell.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();
  if (rect.width > bounds.width) return;
  if (rect.left < bounds.left) scroller.scrollLeft += rect.left - bounds.left;
  else if (rect.right > bounds.right) scroller.scrollLeft += rect.right - bounds.right;
}

export const milkdownTableKeys = $prose((ctx) => new Plugin({
  props: {
    handleDOMEvents: {
      /** 等各插件完成 Tab、Shift+Tab 或自定义跨格命令后再核对目标格。 */
      keydown(view, event) {
        if (!view.editable || view.composing || event.isComposing || event.keyCode === 229) return false;
        const { selection } = view.state;
        const role = selection.$from.node(-1)?.type.spec.tableRole;
        if ((role === 'cell' || role === 'header_cell') && (matchesHotkey(event, 'markdownNextCellOrIndent')
          || matchesHotkey(event, 'markdownPrevCellOrOutdent'))) {
          requestAnimationFrame(() => revealNavigatedCell(view, selection));
        }
        return false;
      },
    },
    handleKeyDown: handleTableKeyDown,
    /** 在通用表格插件把每行误当作独立单元格前处理纯文本。 */
    handlePaste: (view, event) => pasteIntoCell(view, event, ctx),
  },
}));

/** 在合并转义标记前只处理新输入的普通文字，避免链接和粗体中的竖线反复转义。 */
function escapeCellText(content) {
  let parts;
  content.forEach((child, _, index) => {
    if (!child.isText || child.marks.some((mark) =>
      mark.type.name === characterEscapeMarkName || mark.type.name === 'inlineCode')) return;
    // 公式的 \| 本身是双竖线命令。新输入的单竖线用等价的 \vert 表达，避免改成双竖线。
    const escaped = child.marks.some((mark) => mark.type.name === mathMarkName)
      ? child.text.replace(/(?<!\\)((?:\\\\)*)\|/g, '$1\\vert ')
      : child.text.replace(/(?<!\\)(\\*)\|/g, '$1$1\\|').replace(/\r\n?|\n/g, '<br>');
    if (escaped === child.text) return;
    parts ??= [...content.content];
    parts[index] = child.type.schema.text(escaped, child.marks);
  });
  return parts ? Fragment.fromArray(parts) : content;
}

/** 单元格只有一个段落，直接写入其行内内容，避免段落规则吞掉末尾换行。 */
function serializeEditingCell(state, node) {
  state.openNode('tableCell');
  writeInlineContent(state, escapeCellText(node.firstChild.content), { table: true });
  state.closeNode();
}

/** 保留仅有表头的表格，并使编辑产生的换行、竖线按 GFM 单元格规则写回。 */
export function configureEditingTables(ctx) {
  ctx.update(tableSchema.key, (getSchema) => (editorCtx) => ({ ...getSchema(editorCtx), content: 'table_header_row table_row*' }));
  for (const cell of [tableHeaderSchema, tableCellSchema]) {
    ctx.update(cell.key, (getSchema) => (editorCtx) => {
      const schema = getSchema(editorCtx);
      return { ...schema, toMarkdown: { ...schema.toMarkdown, runner: serializeEditingCell } };
    });
  }
}

/** 编辑表格与临时预览共享同一滚动容器，行列操作仅在正式的节点视图中注册。 */
export function createTableFrame(node) {
  const dom = document.createElement('div'); dom.className = 'moki-table tableWrapper';
  dom.style.setProperty('--moki-table-columns', node.firstChild.childCount);
  const scroll = document.createElement('div'); scroll.className = 'moki-table__scroll';
  const table = document.createElement('table'), contentDOM = document.createElement('tbody'); table.append(contentDOM); scroll.append(table);
  dom.append(scroll);
  return { dom, scroll, contentDOM };
}

export const milkdownTableView = $view(tableSchema.node, () => (initialNode, view, getPos) => {
  let node = initialNode, pickerRoot = null, hoverCell = null, disposed = false;
  const { dom, scroll, contentDOM } = createTableFrame(initialNode);
  const controls = document.createElement('div'); controls.className = 'moki-table__tools'; controls.contentEditable = 'false';
  controls.hidden = !view.editable;
  const panel = document.createElement('div'); panel.className = 'moki-table__picker';
  dom.append(controls); controls.append(panel);
  /** 保证表格操作具有可用的单元格选区。 */
  const ensureCell = (row = 0, col = 0) => {
    const pos = getPos();
    if (!view.editable || typeof pos !== 'number') return false;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPosition(node, pos, row, col) + 2)));
    return true;
  };
  /** 卸载表格尺寸选择器。 */
  const closePicker = () => {
    if (!pickerRoot) return;
    const root = pickerRoot; pickerRoot = null;
    edit.setAttribute('aria-expanded', 'false');
    queueMicrotask(() => root.unmount());
    if (!disposed && !dom.matches(':hover')) hideToolsSoon();
  };
  /** 生成带表格操作的控制按钮。 */
  const button = (label, className, action) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = className;
    button.dataset.mokiTooltip = label; button.setAttribute('aria-label', label);
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', action); return button;
  };
  const edit = button(i18n.t('table.resize'), 'moki-table__edit', () => {
    if (pickerRoot) { closePicker(); return; }
    const pos = getPos();
    if (!view.editable || typeof pos !== 'number') return;
    if (editingTableContext(view.state)?.pos !== pos) ensureCell();
    edit.setAttribute('aria-expanded', 'true');
    pickerRoot = createRoot(panel);
    pickerRoot.render(createElement(TablePicker, {
      anchor: edit,
      scroller: markdownPopupScroller(dom),
      initialRows: node.childCount, initialColumns: node.firstChild.childCount, resize: true,
      onDismiss: closePicker,
      /** 关闭当前选取面板。 */
      onClose: () => { closePicker(); view.focus(); },
      /** 按选定尺寸创建表格。 */
      onInsert: (rows, columns) => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        if (editingTableContext(view.state)?.pos !== pos) ensureCell();
        editTable(view.state, view.dispatch, 'resize', { rows, columns }); closePicker(); view.focus();
      },
    }));
  });
  edit.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18M15 3v18M3 15h18"/></svg>';
  edit.setAttribute('aria-expanded', 'false');
  controls.append(edit);
  /** 把表格操作提交给编辑器。 */
  const insert = (axis) => {
    if (!hoverCell) return;
    const { row, col } = hoverCell;
    if (!ensureCell(row, col)) return;
    editTable(view.state, view.dispatch, axis === 'row' ? 'addRowAfter' : 'addColumnAfter'); view.focus();
  };
  const addRow = button(i18n.t('table.addRowAfter'), 'moki-table__insert moki-table__insert--row', () => insert('row'));
  const addCol = button(i18n.t('table.addColumnAfter'), 'moki-table__insert moki-table__insert--column', () => insert('column'));
  addRow.textContent = '+'; addCol.textContent = '+'; addRow.hidden = true; addCol.hidden = true; controls.append(addRow, addCol);
  /** 横向滚动或修改表格后丢弃旧单元格坐标，移动到新单元格时再显示对应操作。 */
  const clearInsertionTarget = () => {
    hoverCell = null;
    addRow.hidden = true;
    addCol.hidden = true;
  };
  scroll.addEventListener('scroll', clearInsertionTarget);
  contentDOM.addEventListener('pointermove', (event) => {
    const cell = event.target.closest('th,td');
    if (!cell || !view.editable) return;
    hoverCell = { row: cell.parentElement.rowIndex, col: cell.cellIndex };
    const box = dom.getBoundingClientRect(), rect = cell.getBoundingClientRect();
    addRow.hidden = node.childCount >= MAX_TABLE_ROWS;
    addCol.hidden = node.firstChild.childCount >= MAX_TABLE_COLUMNS;
    addRow.style.top = `${rect.bottom - box.top}px`;
    addCol.style.left = `${Math.min(rect.right, scroll.getBoundingClientRect().right) - box.left}px`;
  });
  // 调整尺寸的面板打开或接收键盘输入时，保持工具栏可用。
  let hideTimer = null;
  /** 展示当前表格工具。 */
  const showTools = () => {
    if (!view.editable) return;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    dom.classList.add('moki-table--tools-visible');
  };
  /** 延后隐藏以便指针移入工具区。 */
  const hideToolsSoon = () => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (pickerRoot) return;
      dom.classList.remove('moki-table--tools-visible');
      clearInsertionTarget();
    }, TOOL_HIDE_DELAY);
  };
  dom.addEventListener('pointerenter', showTools);
  dom.addEventListener('pointerleave', hideToolsSoon);

  return {
    dom, contentDOM,
    /** 同步工具位置和选区状态。 */
    update(next) {
      if (next.type !== node.type) return false;
      if (next.firstChild.childCount !== node.firstChild.childCount) {
        dom.style.setProperty('--moki-table-columns', next.firstChild.childCount);
      }
      node = next;
      if (!view.editable) closePicker();
      controls.hidden = !view.editable;
      clearInsertionTarget();
      return true;
    },
    /** 隔离表格工具的输入事件。 */
    stopEvent: (event) => controls.contains(event.target),
    /** 忽略工具容器的内部变化。 */
    ignoreMutation: (mutation) => controls.contains(mutation.target) || (mutation.type === 'attributes' && mutation.target === dom),
    /** 卸载面板及表格监听。 */
    destroy() {
      disposed = true;
      if (hideTimer) clearTimeout(hideTimer);
      dom.removeEventListener('pointerenter', showTools);
      dom.removeEventListener('pointerleave', hideToolsSoon);
      closePicker();
    },
  };
});

