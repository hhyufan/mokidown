import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { explorerPathKey } from '@utils/explorerPaths';
import { expandPath, matchesFilter, resolvePath } from './paths';
import { EntryIcon } from './PickerList';

/** 为地址栏和文件名提供路径联想。只有输入后才展开，不抢首次打开对话框的焦点。 */
export default function PickerPathField({ picker, fieldRef, value, onValue, address = false, ...props }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(-1);
  const [options, setOptions] = useState([]);
  const { entries, directory, locations, folder, hidden, filterIndex, filters } = picker;
  const filter = filters[filterIndex];
  useEffect(() => {
    if (!expanded) return;
    const raw = value.replaceAll('/', '\\');
    if (/["*?]/.test(raw)) return;
    const split = raw.lastIndexOf('\\') + 1;
    const prefix = raw.slice(0, split);
    const term = raw.slice(split).toLowerCase();
    const parent = prefix ? resolvePath(directory, expandPath(prefix, locations)) : directory;
    let valid = true;
    /** 在大目录中只展示最相关的少量前缀候选，保留用户输入的相对路径。 */
    function fill(list) {
      if (!valid) return;
      const candidates = [];
      for (const file of list) {
        if (!file.name.toLowerCase().startsWith(term)) continue;
        if (!file.is_dir && !address && (folder || !matchesFilter(file.name, filter))) continue;
        const result = prefix + file.name + (file.is_dir ? '\\' : '');
        if (result !== raw) candidates.push({ ...file, result });
        if (candidates.length === 12) break;
      }
      setOptions(candidates);
    }
    const timer = setTimeout(() => {
      if (explorerPathKey(parent) === explorerPathKey(directory)) fill(entries);
      else if (parent) void invoke('picker_list', { directory: parent, hidden, query: '' })
        .then(({ entries: list }) => fill(list)).catch(() => fill([]));
    }, 110);
    return () => { valid = false; clearTimeout(timer); };
  }, [value, expanded, directory, entries, locations, hidden, folder, address, filter]);
  const visible = expanded && options.length > 0;
  /** 只更新输入框，不自动打开或覆盖文件。 */
  function complete(option) {
    setExpanded(false);
    setIndex(-1);
    onValue(option.result);
    fieldRef.current.focus();
  }
  return <div className={'wp-combo' + (address ? ' wp-combo-address' : '')}>
    <input {...props} ref={fieldRef} value={value} autoComplete="off" spellCheck={false}
      aria-autocomplete="list" role="combobox" aria-expanded={visible} aria-controls={visible ? id : undefined}
      aria-activedescendant={visible && index >= 0 ? id + index : undefined}
      onChange={(event) => {
        const text = event.target.value;
        setIndex(-1);
        setOptions([]);
        setExpanded(Boolean(text));
        onValue(text);
      }}
      onBlur={() => { setExpanded(false); props.onBlur?.(); }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (!visible || e.altKey || e.ctrlKey) return;
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          const next = index < 0 ? (e.key === 'ArrowDown' ? 0 : options.length - 1)
            : (index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
          setIndex(next);
          document.getElementById(id + next)?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Escape') setExpanded(false);
        else if (e.key === 'Tab' && !e.shiftKey) complete(options[Math.max(0, index)]);
        else if (e.key === 'Enter' && options[index]) complete(options[index]);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }} />
    {visible && <div className="wp-dropdown" role="listbox" id={id} onMouseDown={(e) => e.preventDefault()}>
      {options.map((opt, i) => <button type="button" tabIndex={-1} role="option" key={opt.path}
        id={id + i} aria-selected={i === index} onClick={() => complete(opt)}>
        <EntryIcon file={opt} size={16} />{opt.name}
      </button>)}
    </div>}
  </div>;
}
