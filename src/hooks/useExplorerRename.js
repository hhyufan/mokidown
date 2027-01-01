import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { splitFileName } from '@utils/pathUtils';

/** 目录视图和项目树共用改名草稿，按原路径提交，防止排序变化后改到相邻条目。 */
export default function useExplorerRename(currentDir, renameEntry) {
  const { t } = useTranslation();
  const [entry, setEntry] = useState(null);
  const [stem, setStem] = useState('');
  const [extension, setExtension] = useState('');
  const pending = useRef(null);
  const inputRef = useRef(null);
  useEffect(() => { setEntry(null); }, [currentDir]);

  /** 文件保留可选的后缀框，目录始终将含点的名称作为整体选中。 */
  function start(file, index) {
    if (pending.current) return;
    const parts = file.is_dir ? { stem: file.name, extension: '' } : splitFileName(file.name);
    setStem(parts.stem);
    setExtension(parts.extension);
    setEntry({ file, index });
  }

  /** 同一次编辑的回车和失焦只提交一次，失败时保留名称供用户修正。 */
  async function commit() {
    if (!entry || pending.current) return;
    const name = (stem + extension).trim();
    if (!name || name === entry.file.name) {
      setEntry(null);
      return;
    }
    pending.current = entry;
    try {
      const result = await renameEntry(entry.file.path, name);
      if (result?.ok) setEntry((current) => current === entry ? null : current);
      else if (document.activeElement === document.body) inputRef.current?.focus();
    } finally {
      pending.current = null;
    }
  }

  /** 右键菜单和 F2 使用同一入口，不依赖当前打开的文件或树选择。 */
  function menuItems(file, index) {
    return [{
      key: 'rename',
      label: t(file.is_dir ? 'sidebar.explorer.renameFolder' : 'sidebar.explorer.renameFile'),
      shortcut: 'F2',
      /** 在右键命中的行打开输入框。 */
      run: () => start(file, index),
    }];
  }

  return {
    entry, start, menuItems,
    field: {
      autoFocus: true, inputRef, stem, extension, directory: entry?.file.is_dir,
      onStemChange: setStem, onExtensionChange: setExtension, onCommit: commit,
      /** 允许丢弃尚未提交的改名草稿。 */
      onCancel: () => { if (!pending.current) setEntry(null); },
    },
  };
}
