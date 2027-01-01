import { Tooltip } from '@components/ui/Popups';
import { useLayoutEffect, useRef, useState } from 'react';
import ChevronIcon from '@components/ui/ChevronIcon';
import { entrySize } from './paths';
import { layout } from '@components/ui/layout';
import FileTypeIcon from '@components/ui/FileTypeIcon';
import { canPreview } from './thumbnails';

const columns = ['name', 'modified', 'type', 'size'];
const rowHeight = 31;
const tileHeight = 94;

/** 只在相邻两列之间重新分配宽度，表头和虚拟行同时更新。 */
function resizeColumns(event) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const handle = event.currentTarget;
  const parent = handle.closest('.wp-list');
  const cells = Array.from(handle.closest('.wp-columns').children).filter((cell) => cell.offsetWidth);
  const index = cells.indexOf(handle.parentElement);
  if (!cells[index + 1]) return;
  const width = cells[index].offsetWidth;
  const next = cells[index + 1].offsetWidth;
  const start = event.clientX;
  handle.setPointerCapture(event.pointerId);
  /** 限定最小列宽，其余空间由名称列吸收。 */
  handle.onpointermove = (e) => {
    const delta = Math.max((index ? 62 : 96) - width, Math.min(next - 62, e.clientX - start));
    if (index) parent.style.setProperty('--wp-' + cells[index].dataset.column, (width + delta) + 'px');
    parent.style.setProperty('--wp-' + cells[index + 1].dataset.column, (next - delta) + 'px');
  };
  /** 离开分割线也要结束拖动。 */
  handle.onlostpointercapture = () => { handle.onpointermove = null; };
}

/** 同一文件的列表、图标和详细信息窗格共用侧栏图标。 */
export function EntryIcon({ file, size, loader, edge }) {
  const canvas = useRef(null);
  const picture = loader && canPreview(file);
  useLayoutEffect(() => {
    const node = canvas.current;
    if (!picture || !node) return;
    node.hidden = true;
    return loader(file, edge, (pixels) => {
      const context = node.getContext('2d');
      if (!context) return;
      node.width = pixels.width;
      node.height = pixels.height;
      context.putImageData(pixels, 0, 0);
      node.hidden = false;
    });
  }, [picture, loader, file, edge]);
  const icon = <FileTypeIcon fileName={file.name} filePath={file.path} isFolder={file.is_dir} size={size} />;
  return picture ? <div className="wp-image">
    <canvas ref={canvas} hidden role="img" aria-label={file.name} />
    <div>{icon}</div>
  </div> : icon;
}

/** 只渲染可见行和上下缓冲行，选择和快捷键按完整排序结果定位。 */
export default function PickerList({ items, pickerText, selected, onSelect, onOpen, onAll, tiles, multiple, sort, onSort,
  message, dates, onContextMenu, viewport, clear, recursive, directory, disabled, loader }) {
  const [cursor, setCursor] = useState(-1);
  const prefix = useRef({ text: '', at: 0 });
  const band = useRef(null);
  const [box, setBox] = useState({ top: 0, width: 0, height: 380 });
  useLayoutEffect(() => {
    const el = viewport.current;
    /** 布局变化时重算每排图标数。 */
    const measure = () => setBox({ top: el.scrollTop, width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure);
    measure();
    return () => { observer.disconnect(); el.removeEventListener('scroll', measure); };
  }, [viewport]);
  useLayoutEffect(() => {
    prefix.current.text = '';
    viewport.current.scrollTop = 0;
    setCursor(-1);
  }, [directory, viewport, tiles]);
  const large = tiles === 'thumbnails';
  const across = tiles ? Math.max(1, Math.floor(box.width / (large ? 164 : 105))) : 1;
  const height = large ? 166 : tiles ? tileHeight : rowHeight;
  const first = Math.max(0, Math.floor(box.top / height) - 3);
  const last = Math.ceil((box.top + box.height) / height) + 3;
  /** 在文件列表中移动焦点，不触发编辑器快捷键。 */
  function onKey(event) {
    const { key, ctrlKey } = event;
    if (!items.length || disabled || event.nativeEvent.isComposing) return;
    if (ctrlKey && key.toLowerCase() === 'a' && multiple) {
      event.preventDefault();
      onAll();
      return;
    }
    if (key === 'Enter' && !event.altKey && (selected.size || items[cursor])) {
      event.preventDefault();
      onOpen(items[cursor] && (!selected.size || selected.has(items[cursor].path)) ? items[cursor] :
        items.find((file) => selected.has(file.path)));
      return;
    }
    if (key === ' ' && items[cursor]) {
      event.preventDefault();
      onSelect(cursor, event);
      return;
    }
    const step = { ArrowDown: across, ArrowUp: -across, ArrowLeft: -1, ArrowRight: 1,
      PageDown: Math.floor(box.height / height) * across, PageUp: -Math.floor(box.height / height) * across };
    let index = cursor;
    if (key === 'Home') index = 0;
    else if (key === 'End') index = items.length - 1;
    else if (!event.altKey && key in step) index = index < 0 ? 0 : index + step[key];
    else if (!ctrlKey && !event.altKey && key.length === 1 && key !== ' ') {
      const now = performance.now();
      const text = (now - prefix.current.at < 850 ? prefix.current.text : '') + key.toLowerCase();
      prefix.current = { text, at: now };
      const cycle = [...text].every((char) => char === text[0]);
      const term = cycle ? text[0] : text;
      const start = Math.max(0, index + (cycle ? 1 : 0));
      for (let i = 0; i < items.length; i++) {
        const candidate = (i + start) % items.length;
        if (items[candidate].name.toLowerCase().startsWith(term)) { index = candidate; break; }
        if (i === items.length - 1) return;
      }
    } else return;
    event.preventDefault();
    index = Math.max(0, Math.min(index, items.length - 1));
    setCursor(index);
    if (!ctrlKey || event.shiftKey || !multiple) onSelect(index, event);
    const top = Math.floor(index / across) * height;
    if (top < box.top) viewport.current.scrollTop = top;
    else if (top + height > box.top + box.height) viewport.current.scrollTop = top + height - box.height;
  }
  /** 从空白处拉框多选。使用虚拟行坐标，滚动后仍能覆盖已移出视口的项目。 */
  function startBand(event) {
    if (event.button !== 0 || disabled || event.target.closest('[role=option]')) return;
    const el = viewport.current;
    const box = el.getBoundingClientRect();
    if (event.clientX - box.left >= el.clientWidth) return;
    el.focus({ preventScroll: true });
    if (!event.ctrlKey) { clear(); setCursor(-1); }
    if (!multiple || !items.length) return;
    const overlay = band.current;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top + el.scrollTop;
    const start = event.ctrlKey ? items.filter((item) => selected.has(item.path)) : [];
    el.setPointerCapture(event.pointerId);
    /** 根据首尾行列求交集，不依赖未渲染行的 DOM。 */
    el.onpointermove = (e) => {
      if (e.clientY < box.top || e.clientY > box.bottom) el.scrollTop += e.clientY < box.top ? -height : height;
      const endX = Math.max(0, Math.min(el.clientWidth, e.clientX - box.left));
      const endY = Math.max(0, Math.min(box.height, e.clientY - box.top)) + el.scrollTop;
      const left = Math.min(x, endX);
      const top = Math.min(y, endY);
      Object.assign(overlay.style, { display: 'block', left: left + 'px', top: top + 'px',
        width: Math.abs(x - endX) + 'px', height: Math.abs(y - endY) + 'px' });
      const group = [...start];
      const w = (el.clientWidth - 12) / across;
      const from = Math.max(0, Math.floor((left - 6) / w));
      const to = Math.min(across - 1, Math.floor((Math.max(x, endX) - 6) / w));
      for (let row = Math.floor(top / height); row <= Math.floor(Math.max(y, endY) / height); row++) {
        for (let col = from; col <= to; col++) {
          const file = items[row * across + col];
          if (file) group.push(file);
        }
      }
      onAll(group);
    };
    /** 选框只在拖动期间绘制，不参与文档排版。 */
    el.onlostpointercapture = () => { el.onpointermove = null; overlay.style.display = 'none'; };
  }
  return <section className="wp-list">
    {!tiles && <div className="wp-columns">
      {columns.map((column) => <button type="button" key={column} data-column={column} onClick={() => onSort(column)}>
        {pickerText(column)}{column === sort.key && <ChevronIcon className={'wp-chevron ' + (sort.desc ? 'wp-down' : 'wp-up')} />}
        {column !== 'size' && <span className="wp-resizer" onPointerDown={resizeColumns} onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            for (const key of columns) e.target.closest('.wp-list').style.removeProperty('--wp-' + key);
          }} />}
      </button>)}
    </div>}
    <div className="wp-viewport" ref={viewport} tabIndex={0} role="listbox" aria-label={pickerText('list')}
      aria-multiselectable={multiple} onKeyDown={onKey} onPointerDown={startBand} onContextMenu={onContextMenu}
      aria-activedescendant={items[cursor] ? 'wp-file-' + cursor : undefined}>
      <div className="wp-band" ref={band} />
      {message ? <p className="wp-empty">{message}</p> :
        <div className={large ? 'wp-tiles wp-thumbnails' : tiles ? 'wp-tiles' : 'wp-rows'}
          {...layout.pickerRows(Math.ceil(items.length / across) * height, first * height, across)}>
          {items.slice(first * across, last * across).map((file, i) => {
            const index = first * across + i;
            return <Tooltip key={file.path} title={recursive ? file.path : file.name}>
              <div id={'wp-file-' + index} role="option" aria-selected={selected.has(file.path)}
              data-cursor={index === cursor || undefined} data-hidden={file.hidden || undefined}
              aria-posinset={index + 1} aria-setsize={items.length}
              onClick={(event) => {
                if (disabled) return;
                viewport.current.focus({ preventScroll: true });
                setCursor(index);
                onSelect(index, event);
              }}
              onContextMenu={() => setCursor(index)}
              onDoubleClick={() => onOpen(file)}>
              <span><EntryIcon file={file} size={large ? 64 : tiles ? 42 : 17} loader={tiles ? loader : null}
                edge={large ? 320 : 160} /><span>{file.name}</span></span>
              {!tiles && <>
                <span>{file.modified ? dates.format(file.modified * 1000) : ''}</span>
                <span>{file.type}</span><span>{entrySize(file)}</span>
              </>}
              </div>
            </Tooltip>;
          })}
        </div>}
    </div>
  </section>;
}
