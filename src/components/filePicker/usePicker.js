import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import useFileStore from '@store/useFileStore';
import { parentDirectory, explorerPathKey } from '@utils/explorerPaths';
import { useDirectoryRefresh, useListing } from './useListing';
import { availableName, expandPath, typedNames, matchesFilter, resolvePath, rootOf, sortEntries, validName, withExtension } from './paths';
import { refreshWorkspace, runPickerAction } from './operations';

const previous = new Map();
const empty = [];
const all = { extensions: ['*'] };

/** 文件类型显示与后缀筛选共用同一份来源，保留调用方给出的插件和媒体格式。 */
export function filterName(filter, pickerText) {
  const name = filter.name === 'All Files' || !filter.name ? pickerText('all') : filter.name;
  return name + ' (' + filter.extensions.map((ext) => '*.' + ext).join('; ') + ')';
}

/** 管理 Windows 对话框的一次导航和选择会话，目录请求只接纳最后一次结果。 */
export function usePicker(mode, options, finish, pickerText) {
  const folder = mode === 'directory';
  const save = mode === 'save';
  const multiple = !save && !!options.multiple;
  const filters = options.filters?.length ? options.filters : [all];
  const suggested = options.defaultPath || '';
  const initialName = folder || /[\\/]$/.test(suggested) ? '' : suggested.split(/[\\/]/).at(-1);
  const [filterIndex, setFilterIndex] = useState(() => {
    const exact = filters.findIndex((f) => !f.extensions.includes('*') && matchesFilter(initialName, f));
    const any = filters.findIndex((f) => f.extensions.includes('*'));
    return exact >= 0 ? exact : Math.max(0, any);
  });
  const filter = filters[filterIndex];
  const [locations, setLocations] = useState({ folders: [], drives: [] });
  const [history, setHistory] = useState({ paths: [], index: -1 });
  const [entries, setEntries] = useState(empty);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [overwrite, setOverwrite] = useState('');
  const [edit, setEdit] = useState(null);
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [name, setName] = useState(initialName);
  const [sort, setSort] = useState({ key: 'name', desc: false });
  const version = useRef(0);
  const anchor = useRef(null);
  const directory = history.paths[history.index] || '';
  const workspace = useFileStore.getState().currentDir;
  const listing = useListing(directory, entries, hidden, setError);
  const { reset } = listing;
  useDirectoryRefresh(directory, hidden, loading || pending || Boolean(edit || overwrite || listing.query), setEntries, setSelected);
  const items = useMemo(() => {
    return sortEntries(listing.files.filter((file) =>
      file.is_dir || /\.lnk$/i.test(file.name) || (!folder && (listing.mask || matchesFilter(file.name, filter))),
    ).map((file) => ({
      ...file,
      type: file.drive ? pickerText('drive') : file.is_dir ? pickerText('folder')
        : ((file.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() || '') + ' ' + pickerText('file')).trim(),
    })), sort.key, sort.desc);
  }, [listing.files, listing.mask, folder, filter, sort, pickerText]);

  /** 删除当前目录遗留的选择，保存模式下允许带着文件名换目录。 */
  const clear = useCallback(() => {
    anchor.current = null;
    setSelected(new Set());
    setError('');
    if (!save) setName('');
  }, [save]);

  /** 导航成功后才更新历史，无法访问的位置不改变当前列表。 */
  const navigate = useCallback(async (path, index, places = locations, initial = false, showHidden = hidden) => {
    const ticket = ++version.current;
    setLoading(true);
    setError('');
    try {
      const files = path ? (await invoke('picker_list', { directory: path, hidden: showHidden, query: '' })).entries
        : places.drives.map((drive) => ({ name: pickerText('drive') + ' (' + drive.slice(0, 2) + ')', path: drive, is_dir: true, drive: true }));
      if (ticket !== version.current) return;
      setEntries(files);
      setHistory((old) => {
        if (index != null) return { ...old, index };
        if (old.paths[old.index] === path) return old;
        return { paths: [...old.paths.slice(0, old.index + 1), path], index: old.index + 1 };
      });
      reset();
      setHidden(showHidden);
      clear();
      if (initial) setName(initialName);
    } catch {
      if (ticket !== version.current) return;
      if (initial) return navigate('', undefined, places);
      setError('inaccessible');
    } finally {
      if (ticket === version.current) setLoading(false);
    }
  }, [locations, pickerText, clear, initialName, hidden, reset]);

  useEffect(() => {
    let active = true;
    /** 退出后不再应用迟到的目录结果。 */
    const invalidate = () => { version.current++; };
    invoke('picker_locations').then(async (places) => {
      if (!active) return;
      if (rootOf(workspace) && !places.folders.some(([, path]) => explorerPathKey(path) === explorerPathKey(workspace))) {
        places.folders = [['workspace', workspace], ...places.folders];
      }
      setLocations(places);
      const hint = rootOf(suggested) && initialName && await invoke('get_file_info', { path: suggested }).catch(() => null);
      if (!active) return;
      const start = (rootOf(suggested) && (folder || !initialName || hint?.is_dir ? suggested : parentDirectory(suggested)))
        || previous.get(mode) || places.folders.find(([key]) => key === 'workspace')?.[1]
        || places.folders.find(([key]) => key === 'documents')?.[1] || '';
      await navigate(start ? resolvePath('', start) : '', undefined, places, true, Boolean(places.hidden));
      if (active && hint?.is_dir) setName('');
    }).catch(() => { if (active) { setError('inaccessible'); setLoading(false); } });
    return () => { active = false; invalidate(); };
    // 会话启动时只读取一次初始目录，后续导航由用户操作驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 同步系统快捷入口和当前目录。 */
  function refresh() {
    setRevision((old) => old + 1);
    return navigate(directory);
  }

  /** 保持资源管理器的 Ctrl 切换和 Shift 区间选择行为。 */
  function select(index, event) {
    const file = items[index];
    const next = new Set();
    if (multiple && (folder || !file.is_dir)) {
      if (event.ctrlKey) for (const path of selected) next.add(path);
      const from = event.shiftKey && anchor.current ? items.findIndex((item) => item.path === anchor.current) : -1;
      if (from >= 0) {
        for (const item of items.slice(Math.min(index, from), Math.max(index, from) + 1)) {
          if (folder || !item.is_dir) next.add(item.path);
        }
      } else if (next.has(file.path)) next.delete(file.path);
      else next.add(file.path);
    } else next.add(file.path);
    if (!event.shiftKey || !anchor.current) anchor.current = file.path;
    setSelected(next);
    setError('');
    if (!save || !file.is_dir) {
      setName(!folder && file.is_dir ? '' : selectionName(next));
    }
  }

  /** 多选时在文件名栏按系统习惯用引号分隔名称。 */
  function selectionName(paths) {
    const names = [...paths].map((path) => listing.recursive ? path : path.split('\\').at(-1) || path);
    return names.length > 1 ? names.map((item) => '"' + item + '"').join(' ') : names[0] || '';
  }

  /** 只选择筛选后可见且符合选择模式的项目。 */
  function selectAll(group = items) {
    const paths = new Set(group.filter((item) => folder ? item.is_dir : !item.is_dir).map((item) => item.path));
    setSelected(paths);
    setName(selectionName(paths));
  }

  /** 路径栏中的文件和目录分别走确认、导航流程，绝不交给外壳作为命令执行。 */
  async function openAddress(value) {
    const path = resolvePath(directory, expandPath(value, locations));
    if (!path) return setError('invalid');
    const file = await invoke('get_file_info', { path }).catch(() => null);
    if (file?.is_file) return accept({ ...file, path });
    await navigate(path);
  }

  /** 确认目录或文件，保存时在原位置二次确认，始终将未写入的路径交给调用方。 */
  async function accept(target, replace = false) {
    if (pending || loading) return;
    if (target?.is_dir) return navigate(target.path);
    const picked = selected.size && items.find((item) => selected.has(item.path));
    if (!target && picked?.is_dir && !folder) return navigate(picked.path);
    let paths;
    if (replace) paths = [overwrite];
    else if (target && (!multiple || !selected.has(target.path))) paths = [target.path];
    else if (selected.size) paths = [...selected];
    else if (!name.trim() && folder) paths = [directory];
    else if (!name.trim()) return setError('invalid');
    else if (!folder && /[*?]/.test(name) && !/[\\/:"]/.test(name)) {
      reset();
      listing.setMask(name.trim());
      return;
    }
    setError('');
    setPending(true);
    try {
      if (!paths) {
        const names = typedNames(name, multiple);
        if (!names.length) return setError('invalid');
        paths = [];
        for (const typed of names) {
          const raw = resolvePath(directory, expandPath(typed, locations));
          if (!raw) return setError('invalid');
          const local = explorerPathKey(parentDirectory(raw)) === explorerPathKey(directory);
          const match = local ? entries.find((file) => explorerPathKey(file.path) === explorerPathKey(raw))
            : await invoke('get_file_info', { path: raw }).catch(() => null);
          if (match?.is_dir && !folder) {
            if (names.length !== 1) return setError('invalid');
            return navigate(raw);
          }
          const candidate = folder || match ? raw : withExtension(raw, filter);
          if (!paths.some((path) => explorerPathKey(path) === explorerPathKey(candidate))) paths.push(candidate);
        }
      }
      if (paths.some((path) => !path)) return setError('invalid');
      if (!replace) {
        for (const [i, path] of paths.entries()) {
          if (!/\.lnk$/i.test(path)) continue;
          const dest = await invoke('picker_shortcut', { path });
          const meta = await invoke('get_file_info', { path: dest });
          if (meta.is_dir && paths.length === 1) return navigate(dest);
          paths[i] = dest;
        }
      }
      if (!save && !folder && !listing.mask && paths.some((path) => !matchesFilter(path, filter))) return setError('wrongType');
      await invoke('picker_accept', { paths, mode, overwrite: replace });
      previous.set(mode, folder ? paths[0] : parentDirectory(paths[0]));
      finish(multiple ? paths : paths[0]);
    } catch (reason) {
      if (reason === 'directory' && paths?.length === 1) return navigate(paths[0]);
      if (reason === 'overwrite' && paths?.length === 1) return setOverwrite(paths[0]);
      setOverwrite('');
      setError(['invalid', 'missing', 'notFolder'].includes(reason) ? reason : 'inaccessible');
    } finally {
      setPending(false);
    }
  }

  /** 文件操作期间不并发提交，失败时保留输入并在原处提示。 */
  async function execute(action) {
    if (pending || !action) return;
    const { type, name: target } = action;
    if (target != null && !validName(target)) return setError('invalid');
    if (type === 'properties' && edit) return setEdit(null);
    const parent = type === 'rename' ? parentDirectory(action.files[0].path) : directory;
    const change = ['newFolder', 'newFile', 'rename', 'paste', 'remove'].includes(type);
    if (target && parent === directory && entries.some((file) => file.name.toLowerCase() === target.toLowerCase() && file !== action.files[0]
      && (type !== 'rename' || file.path !== action.files[0].path))) return setError('exists');
    setPending(true);
    setError('');
    try {
      if (type === 'properties' || type === 'more') {
        const result = await invoke('picker_shell', { directory, paths: action.files.map((file) => file.path),
          properties: type === 'properties', extended: Boolean(action.extended) });
        if (result === 'open') {
          setPending(false);
          return accept(action.files[0]);
        }
        if (result === 'rename' || result === 'remove') {
          setEdit({ type: result, files: action.files, name: result === 'rename' ? action.files[0].name : undefined });
        } else if (result === 'refresh') {
          await refresh();
          void refreshWorkspace().catch(() => {});
        }
        return;
      }
      await runPickerAction(action, parent);
      setEdit(null);
      if (change) {
        await navigate(type === 'newFolder' ? resolvePath(parent, target) : parent);
        if (target && type !== 'newFolder' && (!folder || action.files[0]?.is_dir)) {
          setSelected(new Set([resolvePath(parent, target)]));
          if (!action.files[0]?.is_dir || folder) setName(target);
        }
      }
    } catch (reason) {
      if (type === 'properties' && action.files.length) return setEdit(action);
      const key = reason?.message || reason;
      if (type === 'paste' || type === 'remove') await navigate(directory);
      setError(['exists', 'invalid', 'noFiles', 'copiedOnly'].includes(key) ? key : 'inaccessible');
    } finally {
      if (change) void refreshWorkspace().catch(() => {});
      setPending(false);
    }
  }

  /** 固定操作对象，重命名和删除期间即使列表滚动也不改变目标。 */
  function action(type, files = [], extended = false) {
    if (pending || loading) return;
    setError('');
    let initial = files[0]?.name;
    if (type === 'newFolder' || type === 'newFile') {
      initial = availableName(pickerText(type === 'newFolder' ? 'newFolder' : 'untitled'), entries);
      files = [];
    }
    if (type === 'rename' && files.length !== 1) return;
    if (['remove', 'cut', 'copyFiles', 'properties'].includes(type) && !files.length) return;
    if (['newFile', 'newFolder', 'rename', 'remove'].includes(type)) {
      setEdit({ type, files, name: type === 'remove' ? undefined : initial });
    } else void execute({ type, files, extended });
  }

  /** 先关闭当前确认步骤，最外层取消与系统选择器一样返回 null。 */
  function cancel() {
    if (pending) return;
    if (!overwrite && !edit) return finish(null);
    setOverwrite('');
    setEdit(null);
    setError('');
  }
  return { folder, save, multiple, filters, filterIndex, setFilterIndex, locations, history, loading, pending,
    error, setError, overwrite, edit, setEdit, query: listing.query, setQuery: reset, selected, name, setName, sort, setSort,
    /** 沿用当前位置刷新隐藏项目，不产生新的历史项。 */
    toggleHidden: () => navigate(directory, undefined, locations, false, !hidden),
    hidden, openAddress, listing, entries, revision, refresh,
    directory, items, clear, navigate, select, selectAll, accept, action, execute, cancel };
}
