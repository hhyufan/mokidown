import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AutoComplete, Popover } from '@components/ui';
import { useTranslation } from 'react-i18next';
import useFileExtensionOptions from '@hooks/useFileExtensionOptions';
import { getNextNewFileName } from '@hooks/useFileManager';
import useFileStore from '@store/useFileStore';
import { isImeComposing } from '@utils/keyboard';
import {
  DEFAULT_FILE_EXTENSION,
  normalizeFileExtension,
  normalizeNewFileStem,
} from '@utils/newFileDefaults';
import { untitledFileName } from '@utils/untitledFileName';
import FileTypeIcon from './FileTypeIcon';
import './folder-file-defaults-popover.scss';

/**
 * 右键新建按钮时编辑当前目录默认文件名和扩展名。建议的递增编号仅用于预览，不写入默认值。
 * 回车或点击新建时校验并保存，失败时保留输入。点击外部尝试保存后关闭，按 Escape 放弃本次草稿。
 * @param {Object} props 目录和触发内容。
 * @param {string} props.directory 目录路径，作为本机文件偏好的存储键。
 * @param {import('react').ReactNode} props.children 原有新建入口，实际创建文件仍由该入口负责。
 * @returns {import('react').ReactNode} 带右键设置的入口，缺少目录时原样返回 children。
 */
export default function FolderFileDefaultsPopover({ directory, children }) {
  const { t } = useTranslation();
  const options = useFileExtensionOptions();
  const [draft, setDraft] = useState(null);
  const [nextFile, setNextFile] = useState(null);
  const [filterOptions, setFilterOptions] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const nameInput = useRef(null);
  const selectedOption = useRef(false);
  const open = draft !== null;
  const nameEdited = draft?.nameEdited ?? false;
  const stem = normalizeNewFileStem(draft?.stem ?? '');
  const extension = normalizeFileExtension(draft?.extension ?? '');
  const effectiveExtension = extension || DEFAULT_FILE_EXTENSION;
  const suggestedName =
    !nameEdited &&
    nextFile &&
    nextFile.directory === directory &&
    nextFile.stem === stem &&
    nextFile.extension === effectiveExtension
      ? nextFile.suggestion
      : null;
  const displayedStem = suggestedName?.index > 1 ? suggestedName.stem : (draft?.stem ?? '');
  const namePlaceholder = t('sidebar.explorer.newFilePlaceholder');

  useEffect(() => {
    if (!directory || !open || nameEdited || !stem || extension === null) return undefined;
    let cancelled = false;
    void getNextNewFileName(directory, { stem, extension: effectiveExtension })
      .then((suggestion) => {
        if (!cancelled) setNextFile({ directory, stem, extension: effectiveExtension, suggestion });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [directory, open, nameEdited, stem, extension, effectiveExtension]);

  useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => {
      const input = nameInput.current;
      const active = document.activeElement;
      if (!input || (active !== input && active?.closest('.folder-file-defaults-popup'))) return;
      input.focus({ preventScroll: true });
      input.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useLayoutEffect(() => {
    const input = nameInput.current;
    if (open && !nameEdited && input && document.activeElement === input) input.select();
  }, [open, nameEdited, displayedStem]);

  if (!directory) return children;

  /** 保存文件夹下新建文件的默认值。 */
  const save = () =>
    draft === null || useFileStore.getState().setFolderFileDefaults(directory, draft);
  /** 显式确认草稿。校验未通过时返回 false，保持浮层打开并标出无效字段。 */
  const commit = () => {
    if (!save()) {
      setShowErrors(true);
      return false;
    }
    setDraft(null);
    return true;
  };
  /** 输入法组字期间把 Escape 留给输入法，其余情况只关闭当前浮层。 */
  const cancelOnEscape = (event) => {
    if (event.key === 'Escape' && !isImeComposing(event)) {
      event.stopPropagation();
      event.preventDefault();
      setDraft(null);
    }
  };

  return (
    <Popover
      trigger="contextMenu"
      placement="bottomLeft"
      arrow={false}
      classNames={{ root: 'workspace-compare-popup folder-file-defaults-popup' }}
      open={open}
      destroyOnHidden
      onOpenChange={(visible) => {
        setShowErrors(false);
        if (visible) {
          setFilterOptions(false);
          setNextFile(null);
          const defaults = useFileStore.getState().getFolderFileDefaults(directory);
          setDraft({ stem: defaults.stem, extension: defaults.extension.slice(1) });
        } else {
          save();
          setDraft(null);
        }
      }}
      content={
        <div className="folder-file-defaults-row">
          <FileTypeIcon
            fileName={suggestedName?.name ?? untitledFileName(1, effectiveExtension, stem)}
            size={16}
          />
          <div className="folder-file-defaults-name">
            <label className="folder-file-defaults-segment">
              <span aria-hidden="true">{displayedStem || namePlaceholder}</span>
              <input
                ref={nameInput}
                className="folder-file-defaults-control folder-file-defaults-input"
                autoFocus
                onFocus={(event) => {
                  if (!nameEdited) event.currentTarget.select();
                }}
                aria-label={t('file.folderDefaultName')}
                aria-invalid={(showErrors && stem === null) || undefined}
                autoComplete="off"
                spellCheck={false}
                placeholder={namePlaceholder}
                value={displayedStem}
                onChange={(event) =>
                  setDraft({ ...draft, stem: event.target.value, nameEdited: true })
                }
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (isImeComposing(event)) return;
                  cancelOnEscape(event);
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commit();
                  }
                }}
              />
            </label>
            <span aria-hidden="true">.</span>
            <div className="folder-file-defaults-segment folder-file-defaults-extension">
              <span aria-hidden="true">{draft?.extension || DEFAULT_FILE_EXTENSION.slice(1)}</span>
              <div className="folder-file-defaults-control">
                <AutoComplete
                  variant="borderless"
                  aria-label={t('file.folderDefaultExtension')}
                  aria-invalid={(showErrors && extension === null) || undefined}
                  value={draft?.extension ?? ''}
                  options={options.map(({ value }) => ({
                    value: value.slice(1),
                    label: value.slice(1),
                  }))}
                  filterOption={(value, option) =>
                    !filterOptions ||
                    option.value
                      .toLowerCase()
                      .includes(value.trim().replace(/^\./, '').toLowerCase())
                  }
                  defaultActiveFirstOption={false}
                  popupMatchSelectWidth={false}
                  getPopupContainer={(trigger) => trigger.parentElement}
                  onChange={(value) => {
                    setFilterOptions(true);
                    setDraft({ ...draft, extension: value.replace(/^\./, '') });
                  }}
                  onSelect={() => {
                    selectedOption.current = true;
                  }}
                  onInputKeyDown={(event) => {
                    selectedOption.current = false;
                    if (isImeComposing(event)) event.stopPropagation();
                    else cancelOnEscape(event);
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (
                      event.key === 'Enter' &&
                      !selectedOption.current &&
                      !isImeComposing(event)
                    ) {
                      event.preventDefault();
                      commit();
                    }
                  }}
                >
                  <input
                    type="text"
                    className="folder-file-defaults-input"
                    placeholder={DEFAULT_FILE_EXTENSION.slice(1)}
                    spellCheck={false}
                  />
                </AutoComplete>
              </div>
            </div>
          </div>
        </div>
      }
    >
      <span
        className="folder-file-defaults-trigger"
        onClickCapture={(event) => {
          // 在新建按钮读取目录默认值前提交草稿，校验失败时阻止本次创建。
          if (open && !commit()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {children}
      </span>
    </Popover>
  );
}
