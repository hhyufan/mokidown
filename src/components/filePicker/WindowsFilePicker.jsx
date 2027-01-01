import { Tooltip } from '@components/ui/Popups';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import appIcon from '@/assets/app-icon.png';
import ChevronIcon from '@components/ui/ChevronIcon';
import { parentDirectory } from '@utils/explorerPaths';
import { entrySize, crumbs, withExtension } from './paths';
import { IconButton, PickerIcon } from './PickerIcons';
import PickerList, { EntryIcon } from './PickerList';
import { filterName, usePicker } from './usePicker';
import PickerMenu from './PickerMenu';
import PickerPathField from './PickerPathField';
import PickerPlaces from './PickerPlaces';
import { canPreview, createThumbnailLoader } from './thumbnails';
import './picker.scss';

const views = new Map();

/** 标题栏拖动仅改变当前弹窗的位置，保留一段可供拖回的标题栏。 */
function dragWindow(event, dialog) {
  if (event.button !== 0 || event.target.closest('button')) return;
  const bounds = dialog.getBoundingClientRect();
  const x = event.clientX - bounds.x;
  const y = event.clientY - bounds.y;
  const bar = event.currentTarget;
  bar.setPointerCapture(event.pointerId);
  /** 拖动中把标题栏限制在当前可视区域。 */
  bar.onpointermove = (e) => {
    dialog.style.margin = '0';
    dialog.style.left = Math.max(0, Math.min(e.clientX - x, innerWidth - bounds.width)) + 'px';
    dialog.style.top = Math.max(0, Math.min(e.clientY - y, innerHeight - bounds.height)) + 'px';
  };
  /** 指针松开或捕获被取消后立即终止移动。 */
  bar.onlostpointercapture = () => { bar.onpointermove = null; };
}

/** 按 Win11 文件对话框的标题栏、导航、命令栏、分栏列表和文件名区排列操作。 */
export default function WindowsFilePicker({ dialog, mode, options, finish }) {
  const { t: translate, i18n } = useTranslation();
  /** 所有选择器子控件共享当前语言的翻译函数。 */
  const pickerText = useCallback((key, vars) => translate('picker.' + key, vars), [translate]);
  const p = usePicker(mode, options, finish, pickerText);
  const { history, directory, items, navigate, folder, save, multiple, selected } = p;
  const [address, setAddress] = useState(null);
  const [tiles, changeTiles] = useState(() => {
    const types = options.filters?.[0]?.extensions;
    if (mode !== 'directory' && types?.length && types.every((ext) => canPreview({ name: '.' + ext }))) return 'thumbnails';
    return views.get(mode) || false;
  });
  const loader = useMemo(createThumbnailLoader, []);
  /** 在当前窗口内分别记住三种选择器的视图，目录选择不会改变图片浏览布局。 */
  function setTiles(value) {
    views.set(mode, value);
    changeTiles(value);
  }
  const [preview, setPreview] = useState(false);
  const [menu, setMenu] = useState('');
  const [context, setContext] = useState(null);
  const opened = useRef(false);
  const list = useRef(null);
  const nameField = useRef(null);
  const search = useRef(null);
  const input = useRef(null);
  const trail = useRef(null);
  const parts = crumbs(directory);
  const currentName = parts.at(-1)?.name || pickerText('computer');
  const prompt = Boolean(p.overwrite || p.edit);
  const chosen = useMemo(() => items.filter((item) => selected.has(item.path)), [items, selected]);
  const current = chosen.length === 1 && chosen[0];
  const dates = useMemo(() => new Intl.DateTimeFormat(i18n.language, {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }), [i18n.language]);
  const editingAddress = address !== null;
  useLayoutEffect(() => {
    /** 取消固定或移除项目后原按钮会消失，焦点回落到对话框时仍响应 Esc。 */
    const cancel = (event) => {
      event.preventDefault();
      if (context) setContext(null);
      else if (menu) setMenu('');
      else p.cancel();
    };
    dialog.addEventListener('cancel', cancel);
    return () => dialog.removeEventListener('cancel', cancel);
  }, [dialog, p, context, menu]);
  useLayoutEffect(() => {
    const el = nameField.current;
    if (!p.loading && history.paths.length && !opened.current && el) {
      opened.current = true;
      el.focus();
      el.setSelectionRange(0, save && el.value.lastIndexOf('.') > 0 ? el.value.lastIndexOf('.') : el.value.length);
    }
  }, [p.loading, history.paths.length, save]);
  useLayoutEffect(() => {
    if (trail.current) trail.current.scrollLeft = trail.current.scrollWidth;
    if (editingAddress) input.current?.select();
  }, [directory, editingAddress]);
  useLayoutEffect(() => {
    if (!prompt) return;
    const el = dialog.querySelector('.wp-prompt input, .wp-prompt .wp-cancel');
    el?.focus();
    if (el?.select) el.setSelectionRange(0, p.edit?.files[0]?.is_dir || el.value.lastIndexOf('.') <= 0
      ? el.value.length : el.value.lastIndexOf('.'));
  }, [dialog, prompt, p.edit?.files]);
  /** 允许选择任意一次历史记录，浏览失败时不移动指针。 */
  function go(index) {
    if (index >= 0 && index < history.paths.length) void navigate(history.paths[index], index);
  }
  /** 按列切换排序，文件夹始终在前。 */
  function sortBy(key) {
    p.setSort({ key, desc: p.sort.key === key && !p.sort.desc });
  }
  /** 让路径栏和搜索栏的回车、Esc 独立于文件确认和应用快捷键。 */
  function keyDown(e) {
    e.stopPropagation();
    if (e.isComposing || e.nativeEvent.isComposing) return;
    const key = e.key.toLowerCase();
    const field = e.target;
    if (e.defaultPrevented) return;
    if (key === 'escape') {
      if (context) closeContext();
      else if (menu) setMenu('');
      else if (address !== null) setAddress(null);
      else if (p.query || p.listing.mask) { p.setQuery(''); p.clear(); }
      else p.cancel();
    } else if (prompt) {
      if (key !== 'enter' || field.tagName === 'BUTTON') return;
      if (p.overwrite) void p.accept(null, true);
      else void p.execute(p.edit);
    } else if (key === 'enter' && field === input.current) {
      setAddress(null);
      void p.openAddress(address);
    } else if (key === 'enter' && field === search.current) { p.clear(); void p.listing.search(); }
    else if (key === 'enter' && field === nameField.current) void p.accept();
    else if (e.altKey && key === 'p') setPreview((old) => !old);
    else if (e.altKey && key === (folder ? 'f' : 'n')) { nameField.current.focus(); nameField.current.select(); }
    else if (e.altKey && key === 't' && !folder) dialog.querySelector('#wp-filter').focus();
    else if (key === 'f3') { search.current.focus(); search.current.select(); }
    else if (key === 'f6') {
      const fields = [dialog.querySelector('.wp-address button'), search.current, list.current, nameField.current];
      const index = fields.indexOf(field);
      fields[(index + (e.shiftKey ? 3 : 1)) % fields.length]?.focus();
    }
    else if ((e.ctrlKey && key === 'l') || (e.altKey && key === 'd') || key === 'f4') setAddress(directory);
    else if (e.ctrlKey && (key === 'f' || key === 'e')) { search.current.focus(); search.current.select(); }
    else if (e.altKey && key === 'arrowleft') go(history.index - 1);
    else if (e.altKey && key === 'arrowright') go(history.index + 1);
    else if ((e.altKey && key === 'arrowup') || (key === 'backspace' && field.tagName !== 'INPUT')) {
      if (directory) void navigate(parentDirectory(directory));
    } else if (key === 'f5' || (key === 'r' && e.ctrlKey)) void p.refresh();
    else if (key === 'n' && e.ctrlKey && e.shiftKey && directory) beginFolder();
    else if (field.closest('.wp-viewport') && (key === 'contextmenu' || (key === 'f10' && e.shiftKey))) {
      openContext(e);
    } else if (field.closest('.wp-viewport') && directory) {
      const type = e.ctrlKey ? { c: e.shiftKey ? 'copy' : 'copyFiles', x: 'cut', v: 'paste' }[key]
        : e.altKey && key === 'enter' ? 'properties' : { f2: 'rename', delete: 'remove' }[key];
      if (!type) return;
      p.action(type, chosen);
    }
    else return;
    e.preventDefault();
  }
  /** 打开新建目录确认框。 */
  function beginFolder() {
    p.action('newFolder');
  }
  /** 根据右击位置确定操作对象，保留原有多选。 */
  function openContext(event, place) {
    event.preventDefault();
    if (p.loading || p.pending) return;
    const row = event.target.closest('[role=option]');
    const index = row ? Number(row.getAttribute('aria-posinset')) - 1 : -1;
    const file = items[index];
    const keyboard = !event.clientX && !event.clientY;
    const files = place ? [place] : file ? selected.has(file.path) ? chosen : [file] : keyboard ? chosen : [];
    if (file && !selected.has(file.path)) p.select(index, {});
    else if (!files.length) p.clear();
    const bounds = dialog.getBoundingClientRect();
    setMenu('');
    if (event.shiftKey && !keyboard && (directory || files.length)) return p.action('more', files, true);
    const boundsOfSelection = dialog.querySelector('.wp-viewport [aria-selected=true]')?.getBoundingClientRect();
    setContext({ files, place, x: keyboard ? 205 : event.clientX - bounds.left,
      y: keyboard ? (boundsOfSelection?.bottom ?? bounds.top + 120) - bounds.top : event.clientY - bounds.top });
  }
  /** 关闭右键菜单并把键盘定位还给文件列表。 */
  function closeContext() {
    setContext(null);
    dialog.querySelector('.wp-viewport')?.focus({ preventScroll: true });
  }
  /** 导航菜单和视图菜单共享同一个关闭规则。 */
  function dropdown(key, label, icon, children) {
    return <div className="wp-menu">
      <Tooltip title={pickerText(label)}><button type="button" aria-label={pickerText(label)} aria-expanded={menu === key}
        onClick={() => setMenu(menu === key ? '' : key)}>
        {icon ? <PickerIcon name={icon} /> : key === 'organize' ? pickerText(label) : null}<PickerIcon name="down" />
      </button></Tooltip>
      {menu === key && <div className="wp-dropdown" onClick={() => setMenu('')}>{children}</div>}
    </div>;
  }
  const target = p.edit?.files[0];
  return <div className="wp-shell" onKeyDown={keyDown} onMouseUp={(e) => {
    if (prompt || p.pending || ![3, 4].includes(e.button)) return;
    e.preventDefault();
    go(history.index + (e.button === 3 ? -1 : 1));
  }} onPointerDown={(event) => {
    if (!event.target.closest('.wp-menu')) setMenu('');
    if (!event.target.closest('.wp-context')) setContext(null);
  }}>
    <div className="wp-main" inert={prompt ? '' : undefined}>
      <header onPointerDown={(event) => dragWindow(event, dialog)} onDoubleClick={(event) => {
        if (!event.target.closest('button')) {
          dialog.removeAttribute('style');
          dialog.classList.toggle('wp-maximized');
        }
      }}>
        <img src={appIcon} alt="" /><span id="wp-title">{options.title || pickerText(mode)}</span>
        <IconButton label={pickerText('close')} icon="close" onClick={p.cancel} />
      </header>
      <div className="wp-nav">
        <IconButton icon="back" label={pickerText('back')} disabled={history.index <= 0} onClick={() => go(history.index - 1)} />
        <IconButton icon="forward" label={pickerText('forward')} disabled={history.index + 1 >= history.paths.length} onClick={() => go(history.index + 1)} />
        {dropdown('history', 'recent', null, history.paths.map((path, i) =>
          <button type="button" key={i} aria-pressed={history.index === i} onClick={() => go(i)}>{path || pickerText('computer')}</button>))}
        <IconButton icon="up" label={pickerText('up')} disabled={!directory} onClick={() => navigate(parentDirectory(directory))} />
        <div className="wp-address">
          {address !== null ?
            <PickerPathField address picker={p} aria-label={pickerText('address')} fieldRef={input} value={address} onValue={setAddress}
              onBlur={() => setAddress(null)} /> :
            <div className="wp-trail" ref={trail} onClick={(e) => {
              if (!e.target.closest('button')) setAddress(directory);
            }}>
              <button type="button" onClick={() => navigate('')} aria-label={pickerText('computer')}><PickerIcon name="computer" /></button>
              {!parts.length && <span>{pickerText('computer')}</span>}
              {parts.map((part) => <Tooltip key={part.path} title={part.path}><button type="button" onClick={() => navigate(part.path)}>
                <ChevronIcon className="wp-chevron" />{part.name}
              </button></Tooltip>)}
            </div>}
          <IconButton icon="down" label={pickerText('address')} aria-expanded={editingAddress}
            onMouseDown={(event) => event.preventDefault()} onClick={() => setAddress(editingAddress ? null : directory)} />
          <IconButton icon="refresh" label={pickerText('refresh')} onClick={p.refresh} />
        </div>
        <label className="wp-search"><input ref={search} aria-label={pickerText('search', { name: currentName })}
          placeholder={pickerText('search', { name: currentName })} value={p.query}
          onChange={(e) => { p.setQuery(e.target.value); p.clear(); }} />
          {p.query ? <IconButton icon="close" label={pickerText('reset')} onClick={() => { p.setQuery(''); p.clear(); }} />
            : <PickerIcon name="search" />}</label>
      </div>
      <div className="wp-tools">
        {dropdown('organize', 'organize', null, <>
          {['cut', 'copyFiles', 'paste', 'copy', 'rename', 'remove', 'properties'].map((item) =>
            <button type="button" key={item}
              disabled={item === 'copy' ? !directory && !chosen.length : item === 'paste' ? !directory
                : !directory || !chosen.length || (['rename', 'properties'].includes(item) && !current)}
              onClick={() => p.action(item, item === 'paste' ? [] : chosen)}>{pickerText(item)}</button>)}
          {multiple && <button type="button" onClick={() => p.selectAll()}>{pickerText('selectAll')}</button>}
          {directory && <button type="button" onClick={() => p.action('more')}>{pickerText('more')}</button>}
        </>)}
        <button type="button" disabled={!directory || p.loading} onClick={beginFolder}><PickerIcon name="newFolder" />{pickerText('newFolder')}</button>
        <span className="wp-spacer" />
        {dropdown('view', 'view', tiles || 'details', <>{['details', 'icons', 'thumbnails'].map((item) =>
          <button type="button" key={item} aria-pressed={(tiles || 'details') === item}
            onClick={() => setTiles(item === 'details' ? false : item)}>
            <PickerIcon name={item} />{pickerText(item)}
          </button>)}
          <button type="button" aria-pressed={p.hidden} onClick={p.toggleHidden}>{pickerText('hidden')}</button>
        </>)}
        <IconButton label={pickerText('preview')} icon="preview" aria-pressed={preview} onClick={() => setPreview(!preview)} />
      </div>
      <div className="wp-content">
        <PickerPlaces picker={p} pickerText={pickerText} onContextMenu={openContext} />
        <PickerList {...{ pickerText, items, selected, tiles, multiple, dates, loader }} viewport={list} clear={p.clear}
          recursive={p.listing.recursive} directory={directory} disabled={p.loading || p.pending} sort={p.sort} onSort={sortBy} onSelect={p.select} onContextMenu={openContext}
          onOpen={p.accept} onAll={p.selectAll} message={p.loading ? pickerText('loading') : !items.length ? pickerText(p.query ? 'none' : 'empty') : ''} />
        {preview && <div className="wp-preview">{current ? <>
          <EntryIcon file={current} size={60} loader={loader} edge={512} /><strong>{current.name}</strong><span>{current.type}</span>
          <span>{entrySize(current)}</span>{!!current.modified && <span>{dates.format(current.modified * 1000)}</span>}
        </> : pickerText('count', { count: selected.size || items.length })}</div>}
      </div>
      <footer>
        <div className={folder || save ? 'wp-fields wp-fields-wide' : 'wp-fields'}>
          <label htmlFor="wp-name">{pickerText(folder ? 'folderName' : 'fileName')}</label>
          <PickerPathField picker={p} id="wp-name" fieldRef={nameField} value={p.name} placeholder={folder ? currentName : ''}
            onValue={(value) => { p.clear(); p.setName(value); }} />
          {!folder && <>
            {save && <label htmlFor="wp-filter">{pickerText('saveType')}</label>}
            <div className="wp-filter">
            <select id="wp-filter" aria-label={pickerText(save ? 'saveType' : 'openType')} value={p.filterIndex}
              onChange={(e) => {
                const next = Number(e.target.value);
                const old = p.filters[p.filterIndex].extensions;
                const ext = p.name.split('.').at(-1).toLowerCase();
                if (save && old.includes(ext) && p.name.includes('.') && !p.filters[next].extensions.includes('*')) {
                  p.setName(withExtension(p.name.slice(0, -ext.length - 1), p.filters[next]));
                }
                p.clear();
                p.listing.setMask('');
                p.setFilterIndex(next);
              }}>
              {p.filters.map((filter, index) => <option key={index} value={index}>{filterName(filter, pickerText)}</option>)}
            </select>
            <PickerIcon name="down" />
            </div>
          </>}
        </div>
        <div className="wp-buttons">
          <span className="wp-error" role="alert">{!prompt && (p.error ? pickerText(p.error) : p.listing.searching ? pickerText('searching') : '')}</span>
          <button type="button" className="wp-primary" disabled={p.pending || p.loading || (!p.name.trim() && !selected.size && !(folder && directory))}
            onClick={() => p.accept()}>{pickerText(save ? 'saveAction' : mode)}</button>
          <button type="button" onClick={p.cancel}>{pickerText('cancel')}</button>
        </div>
      </footer>
    </div>
    {context && <PickerMenu {...{ context, pickerText, tiles, setTiles, sortBy }} picker={p} onClose={closeContext} />}
    {prompt && <div className="wp-shade"><div className="wp-prompt" role="alertdialog" aria-modal="true" aria-labelledby="wp-confirm">
      <strong id="wp-confirm">{p.overwrite ? pickerText('overwrite', { name: p.overwrite.split('\\').at(-1) }) : pickerText(p.edit.type)}</strong>
      {p.edit?.name != null && <input aria-label={pickerText(p.edit.type)} value={p.edit.name}
        onChange={(e) => { p.setEdit({ ...p.edit, name: e.target.value }); p.setError(''); }} />}
      {p.edit?.type === 'remove' && <span>{p.edit.files.length > 1 ? pickerText('confirmMany', { count: p.edit.files.length })
        : pickerText('confirmDelete', { name: target.name })}</span>}
      {p.edit?.type === 'properties' && <div className="wp-properties">
        <EntryIcon file={target} size={36} /><span>{target.path}</span>
        <span>{target.type} {entrySize(target)}</span>
        {!!target.modified && <span>{pickerText('modified')} {dates.format(target.modified * 1000)}</span>}
      </div>}
      {p.error && <span className="wp-error" role="alert">{pickerText(p.error)}</span>}
      <div className="wp-buttons">
        {p.edit?.type !== 'properties' && <button type="button" className="wp-primary" disabled={p.pending}
          onClick={() => p.overwrite ? p.accept(null, true) : p.execute(p.edit)}>
          {pickerText(p.overwrite ? 'replace' : p.edit.type.startsWith('new') ? 'create' : p.edit.type)}
        </button>}
        <button type="button" className="wp-cancel" onClick={p.cancel}>{pickerText(p.edit?.type === 'properties' ? 'ok' : 'cancel')}</button>
      </div>
    </div></div>}
  </div>;
}
